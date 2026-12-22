import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db, logActivity, TOPICS, topicName, transaction } from '../db/index.js';
import { requireAuth, requireInstructor } from '../auth/index.js';
import { isMember } from '../analytics/cohort.js';
import { validate } from './validate.js';
import { aiSettings, aiConfigured, AiError, AI_NOT_CONFIGURED } from '../ai/llm.js';
import { generateQuestions, QUIZ_QUESTION_COUNT, QUESTION_MARKS, DIFFICULTIES } from '../ai/descriptive.js';
import { drain, inBackground, refreshAttempt, BACKGROUND_BUDGET_MS, POLL_BUDGET_MS } from '../ai/answerQueue.js';
import { proctorRequirement, finishProctoring } from '../proctoring/service.js';

/**
 * Class quizzes: descriptive questions on one DSA topic, written by a model
 * and marked by two other models.
 *
 * Faculty pick a topic; the generator model drafts the questions with a model
 * answer and key points each; faculty edit or regenerate them and open the
 * quiz. Every member of the class answers once. Each answer is marked by two
 * grader models in the background (ai/answerQueue.js); its final mark is the
 * average, unless the two differ by more than the quiz's review threshold, in
 * which case it waits in the faculty review queue.
 *
 *   GET    /api/ai/status
 *   POST   /api/classes/:id/quizzes/generate            owner: draft questions (not saved)
 *   GET    /api/classes/:id/quizzes                     owner: all + stats; member: open + closed
 *   POST   /api/classes/:id/quizzes                     owner: save
 *   GET    /api/classes/:id/quizzes/:quizId             owner: full + results; member: questions / marks
 *   PUT    /api/classes/:id/quizzes/:quizId             owner: replace (only before anyone starts)
 *   PATCH  /api/classes/:id/quizzes/:quizId             owner: status, due date, threshold, title
 *   DELETE /api/classes/:id/quizzes/:quizId             owner
 *   GET    /api/classes/:id/quizzes/:quizId/results.csv owner
 *   GET    /api/classes/:id/quizzes/:quizId/students/:userId  owner: one student's marked answers
 *   POST   /api/classes/:id/quizzes/:quizId/start       member
 *   POST   /api/classes/:id/quizzes/:quizId/submit      member: { answers: [text, ...] }
 *   GET    /api/class-quizzes/mine                      member: every quiz across their classes
 *   GET    /api/class-quizzes/review                    faculty: answers waiting for a decision
 *   POST   /api/class-quizzes/answers/:answerId/review  faculty: set the final mark
 *   POST   /api/class-quizzes/answers/:answerId/regrade faculty: send back to the models
 */
export const classQuizzesRouter = Router();

const GRACE_MS = 2 * 60 * 1000;
const TOPIC_SLUGS = TOPICS.map((t) => t.slug);

const generateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many question generations in a short time. Please wait a few minutes.' },
});

const questionSchema = z.object({
  prompt: z.string().trim().min(5).max(2000),
  modelAnswer: z.string().trim().min(5).max(5000),
  keyPoints: z.array(z.string().trim().min(1).max(300)).max(10).optional().default([]),
  // Every question is worth QUESTION_MARKS; a marks value sent by older clients is ignored.
  marks: z.number().optional(),
});

/** Answers more than this many marks apart go to faculty (out of QUESTION_MARKS per question). */
const DEFAULT_REVIEW_THRESHOLD = 1.5;

const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'must be a valid date/time')
  .optional()
  .nullable();

const quizSchema = z.object({
  topic: z.enum(TOPIC_SLUGS),
  title: z.string().trim().min(1).max(120),
  description: z.string().max(2000).optional().default(''),
  status: z.enum(['draft', 'open']).optional().default('draft'),
  dueAt: isoDateTime,
  timeLimitMinutes: z.number().int().min(1).max(300).optional().nullable(),
  reviewThreshold: z.number().min(0).max(QUESTION_MARKS).optional().default(DEFAULT_REVIEW_THRESHOLD),
  generatorModel: z.string().max(200).optional().nullable(),
  questions: z.array(questionSchema).length(QUIZ_QUESTION_COUNT, `A quiz has exactly ${QUIZ_QUESTION_COUNT} questions.`),
});

const patchSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  status: z.enum(['draft', 'open', 'closed']).optional(),
  dueAt: isoDateTime,
  timeLimitMinutes: z.number().int().min(1).max(300).optional().nullable(),
  reviewThreshold: z.number().min(0).max(QUESTION_MARKS).optional(),
});

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

const newPublicId = () => `QZ-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
const ms = (iso) => (iso ? new Date(iso).getTime() : null);
const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

function effectiveStatus(quiz, now = Date.now()) {
  if (quiz.status === 'open' && quiz.due_at && now > ms(quiz.due_at)) return 'closed';
  return quiz.status;
}

function attemptDeadline(quiz, attempt) {
  // An appeal that was approved gives the time left at termination back, even past the due time.
  if (attempt?.deadline_override) return new Date(attempt.deadline_override).toISOString();
  const limits = [];
  if (quiz.due_at) limits.push(ms(quiz.due_at));
  if (quiz.time_limit_minutes && attempt?.started_at) limits.push(ms(attempt.started_at) + quiz.time_limit_minutes * 60_000);
  return limits.length ? new Date(Math.min(...limits)).toISOString() : null;
}

/** Keep marking going while someone is looking at marks that are still pending. */
async function nudgeQueue() {
  const pending = await db.get(
    "SELECT 1 AS x FROM class_quiz_answers WHERE status = 'queued' OR (status = 'grading' AND lease_until < NOW()) LIMIT 1",
  );
  if (pending) inBackground(drain(POLL_BUDGET_MS));
}

async function withClass(req, res, next) {
  try {
    const cls = await db.get('SELECT * FROM classes WHERE public_id = ?', req.params.id);
    if (!cls) return res.status(404).json({ error: 'Class not found.' });
    const isOwner = req.user.role === 'admin' || (req.user.role === 'instructor' && cls.instructor_id === req.user.id);
    const member = !isOwner && (await isMember(cls.id, req.user.id));
    if (!isOwner && !member) return res.status(404).json({ error: 'Class not found.' });
    req.class = cls;
    req.isOwner = isOwner;
    return next();
  } catch (err) {
    return next(err);
  }
}

function ownerOnly(req, res, next) {
  if (!req.isOwner) return res.status(403).json({ error: 'Only the faculty member who runs this class can do that.' });
  return next();
}

function memberOnly(req, res, next) {
  if (req.isOwner) return res.status(403).json({ error: 'Only students in this class answer its quizzes.' });
  return next();
}

async function withQuiz(req, res, next) {
  try {
    const quiz = await db.get('SELECT * FROM class_quizzes WHERE public_id = ? AND class_id = ?', req.params.quizId, req.class.id);
    if (!quiz || (!req.isOwner && quiz.status === 'draft')) return res.status(404).json({ error: 'Quiz not found.' });
    req.quiz = quiz;
    return next();
  } catch (err) {
    return next(err);
  }
}

const questionsOf = (quizId) => db.all('SELECT * FROM class_quiz_questions WHERE quiz_id = ? ORDER BY ordinal', quizId);
const memberCount = async (classId) => (await db.get('SELECT COUNT(*) AS n FROM class_members WHERE class_id = ?', classId)).n;

function quizSummary(q) {
  return {
    id: q.public_id,
    topic: q.topic_slug,
    topicName: topicName(q.topic_slug),
    title: q.title,
    description: q.description,
    status: effectiveStatus(q),
    storedStatus: q.status,
    dueAt: q.due_at,
    timeLimitMinutes: q.time_limit_minutes,
    reviewThreshold: q.review_threshold,
    generatorModel: q.generator_model,
    createdAt: q.created_at,
    updatedAt: q.updated_at,
  };
}

const ownerQuestion = (q) => ({
  ordinal: q.ordinal,
  prompt: q.prompt,
  modelAnswer: q.model_answer,
  keyPoints: JSON.parse(q.key_points_json || '[]'),
  marks: q.points,
});

/** One marked answer, as both faculty and (after submitting) the student see it. */
function answerView(a, { includeAnswer = true } = {}) {
  return {
    id: a.id,
    ordinal: a.ordinal,
    ...(includeAnswer ? { answer: a.answer } : {}),
    maxMarks: a.max_marks,
    status: a.status,
    graderA: a.grader_a_score == null ? null : { model: a.grader_a_model, score: a.grader_a_score, feedback: a.grader_a_feedback },
    graderB: a.grader_b_score == null ? null : { model: a.grader_b_model, score: a.grader_b_score, feedback: a.grader_b_feedback },
    average: a.average_score,
    difference: a.grader_a_score == null || a.grader_b_score == null ? null : Math.abs(a.grader_a_score - a.grader_b_score),
    finalScore: a.final_score,
    reviewComment: a.review_comment,
    reviewedAt: a.reviewed_at,
  };
}

async function insertQuestions(quizId, questions) {
  for (const [i, q] of questions.entries()) {
    await db.run(
      `INSERT INTO class_quiz_questions (quiz_id, ordinal, prompt, model_answer, key_points_json, points)
       VALUES (?, ?, ?, ?, ?, ?)`,
      quizId, i + 1, q.prompt, q.modelAnswer, JSON.stringify(q.keyPoints ?? []), QUESTION_MARKS,
    );
  }
}

/** Every class member with their attempt; per-question averages. */
async function resultsFor(quiz, questions) {
  const rows = await db.all(
    `SELECT u.id, u.display_name, u.email, u.srn, u.roll_no,
            a.id AS attempt_id, a.started_at, a.submitted_at, a.score, a.max_score, a.grading_status,
            a.violations, a.violation_log_json, a.ended_reason
       FROM class_members m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN class_quiz_attempts a ON a.user_id = u.id AND a.quiz_id = ?
      WHERE m.class_id = ?
      ORDER BY LOWER(u.display_name)`,
    quiz.id,
    quiz.class_id,
  );
  const maxScore = questions.reduce((s, q) => s + q.points, 0);
  const answers = await db.all(
    `SELECT ans.attempt_id, ans.ordinal, ans.status, ans.final_score, ans.average_score, ans.max_marks
       FROM class_quiz_answers ans JOIN class_quiz_attempts a ON a.id = ans.attempt_id
      WHERE a.quiz_id = ?`,
    quiz.id,
  );
  const byAttempt = new Map();
  for (const a of answers) {
    if (!byAttempt.has(a.attempt_id)) byAttempt.set(a.attempt_id, []);
    byAttempt.get(a.attempt_id).push(a);
  }

  const students = rows.map((r) => {
    const mine = (byAttempt.get(r.attempt_id) ?? []).sort((x, y) => x.ordinal - y.ordinal);
    // A provisional total from model averages while marking or review is still open.
    const provisional = mine.length ? round1(mine.reduce((s, a) => s + (a.final_score ?? a.average_score ?? 0), 0)) : null;
    return {
      id: r.id,
      name: r.display_name,
      email: r.email,
      srn: r.srn,
      status: r.submitted_at ? 'submitted' : r.started_at ? 'in_progress' : 'not_started',
      gradingStatus: r.grading_status,
      submittedAt: r.submitted_at,
      score: r.score,
      provisionalScore: provisional,
      maxScore: r.max_score ?? maxScore,
      percent: r.score != null && r.max_score ? Math.round((r.score / r.max_score) * 100) : null,
      needsReview: mine.filter((a) => a.status === 'needs_review' || a.status === 'error').length,
      perQuestion: mine.map((a) => ({ ordinal: a.ordinal, status: a.status, finalScore: a.final_score, average: a.average_score })),
      violations: r.violations ?? 0,
      violationLog: (() => { try { return JSON.parse(r.violation_log_json || '[]'); } catch { return []; } })(),
      endedReason: r.ended_reason ?? null,
    };
  });

  const submitted = students.filter((s) => s.status === 'submitted');
  const finished = students.filter((s) => s.percent != null);
  const perQuestion = questions.map((q) => {
    const marks = answers.filter((a) => a.ordinal === q.ordinal && a.final_score != null).map((a) => a.final_score);
    return {
      ordinal: q.ordinal,
      marked: marks.length,
      averageMarks: marks.length ? round1(marks.reduce((s, x) => s + x, 0) / marks.length) : null,
      needsReview: answers.filter((a) => a.ordinal === q.ordinal && (a.status === 'needs_review' || a.status === 'error')).length,
    };
  });

  return {
    summary: {
      members: students.length,
      submitted: submitted.length,
      inProgress: students.filter((s) => s.status === 'in_progress').length,
      notStarted: students.filter((s) => s.status === 'not_started').length,
      beingMarked: students.filter((s) => s.gradingStatus === 'grading').length,
      needsReview: answers.filter((a) => a.status === 'needs_review' || a.status === 'error').length,
      averagePercent: finished.length ? round1(finished.reduce((s, x) => s + x.percent, 0) / finished.length) : null,
      maxScore,
    },
    students,
    perQuestion,
  };
}

/**
 * The order one student sees a quiz's questions in: the same questions for
 * everyone, shuffled per student. Derived from the quiz and the student, so it
 * stays the same across reloads and devices without being stored.
 */
function shuffledFor(quiz, userId, questions) {
  const seed = crypto.createHash('sha256').update(`${quiz.public_id}:${userId}`).digest();
  const out = [...questions];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = seed.readUInt32BE((i * 4) % (seed.length - 3)) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * How the class did, for a student comparing their own result. Only once at
 * least MIN_FOR_CLASS_STATS students have a final mark, so one student's score
 * cannot be worked out from the average.
 */
const MIN_FOR_CLASS_STATS = 3;
async function classStatsFor(quiz) {
  const r = await db.get(
    `SELECT COUNT(*) AS n, AVG(score / NULLIF(max_score, 0)) AS avg_ratio, MAX(score / NULLIF(max_score, 0)) AS best_ratio
       FROM class_quiz_attempts WHERE quiz_id = ? AND score IS NOT NULL`,
    quiz.id,
  );
  const n = Number(r?.n ?? 0);
  if (n < MIN_FOR_CLASS_STATS) return { marked: n, minimum: MIN_FOR_CLASS_STATS };
  return {
    marked: n,
    minimum: MIN_FOR_CLASS_STATS,
    averagePercent: Math.round(Number(r.avg_ratio) * 1000) / 10,
    bestPercent: Math.round(Number(r.best_ratio) * 1000) / 10,
  };
}

/** The quiz as a student sees it, questions in that student's own order. */
async function studentView(quiz, questions, attempt, userId) {
  const status = effectiveStatus(quiz);
  const submitted = Boolean(attempt?.submitted_at);
  const revealModel = submitted && status === 'closed';
  // Proctored: the questions appear only once the student starts (and goes full screen).
  const showQuestions = submitted || Boolean(attempt?.started_at);
  let draft = null;
  if (attempt && !submitted && attempt.draft_json) {
    try { draft = JSON.parse(attempt.draft_json); } catch { draft = null; }
  }
  const answers = submitted
    ? await db.all('SELECT * FROM class_quiz_answers WHERE attempt_id = ? ORDER BY ordinal', attempt.id)
    : [];
  return {
    quiz: { ...quizSummary(quiz), questionCount: questions.length, maxScore: questions.reduce((s, q) => s + q.points, 0) },
    attempt: attempt
      ? {
          startedAt: attempt.started_at,
          submittedAt: attempt.submitted_at,
          deadline: submitted ? null : attemptDeadline(quiz, attempt),
          gradingStatus: attempt.grading_status,
          score: attempt.score,
          maxScore: attempt.max_score,
          violations: attempt.violations ?? 0,
          maxViolations: MAX_VIOLATIONS,
          endedReason: attempt.ended_reason ?? null,
          terminatedAt: attempt.terminated_at ?? null,
          draft, // { ordinal: text } saved on the server while answering
        }
      : null,
    proctoring: { maxViolations: MAX_VIOLATIONS },
    modelAnswersRevealed: revealModel,
    classStats: submitted ? await classStatsFor(quiz) : null,
    questions: showQuestions
      ? shuffledFor(quiz, userId, questions).map((q, i) => {
          const a = answers.find((x) => x.question_id === q.id);
          return {
            number: i + 1, // position in this student's paper
            ordinal: q.ordinal, // the question's own number; answers are sent against it
            prompt: q.prompt,
            marks: q.points,
            ...(revealModel ? { modelAnswer: q.model_answer, keyPoints: JSON.parse(q.key_points_json || '[]') } : {}),
            ...(a ? { result: answerView(a) } : {}),
          };
        })
      : null,
  };
}

function csvField(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Answer + its class, checked against the caller: faculty of that class, or an admin. */
async function answerForFaculty(req, res) {
  const id = Number(req.params.answerId);
  const row = Number.isInteger(id) && await db.get(
    `SELECT ans.*, qz.class_id, qz.public_id AS quiz_public_id, c.instructor_id, a.user_id
       FROM class_quiz_answers ans
       JOIN class_quiz_attempts a ON a.id = ans.attempt_id
       JOIN class_quizzes qz ON qz.id = a.quiz_id
       JOIN classes c ON c.id = qz.class_id
      WHERE ans.id = ?`,
    id,
  );
  if (!row || (req.user.role !== 'admin' && row.instructor_id !== req.user.id)) {
    res.status(404).json({ error: 'Answer not found.' });
    return null;
  }
  return row;
}

/* ------------------------------------------------------------------ *
 * AI
 * ------------------------------------------------------------------ */

classQuizzesRouter.get('/ai/status', requireAuth, requireInstructor, (req, res) => {
  const s = aiSettings();
  res.json({ configured: aiConfigured(), provider: s.provider, models: s.models });
});

classQuizzesRouter.post(
  '/classes/:id/quizzes/generate',
  requireAuth,
  withClass,
  ownerOnly,
  generateLimiter,
  validate(z.object({
    topic: z.enum(TOPIC_SLUGS),
    difficulty: z.enum(DIFFICULTIES).optional().default('mixed'),
    notes: z.string().max(500).optional().default(''),
    count: z.number().int().min(1).max(QUIZ_QUESTION_COUNT).optional().default(QUIZ_QUESTION_COUNT),
    avoid: z.array(z.string().max(2000)).max(20).optional().default([]),
  })),
  async (req, res, next) => {
    try {
      if (!aiConfigured()) return res.status(503).json({ error: AI_NOT_CONFIGURED });
      const r = await generateQuestions({ topicName: topicName(req.body.topic), ...req.body });
      await logActivity(req.user.id, 'class.quiz_generated', { class: req.class.public_id, topic: req.body.topic, count: req.body.count, model: r.model });
      return res.json(r);
    } catch (err) {
      if (err instanceof AiError) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },
);

/* ------------------------------------------------------------------ *
 * Listing
 * ------------------------------------------------------------------ */

classQuizzesRouter.get('/class-quizzes/mine', requireAuth, async (req, res, next) => {
  try {
    const rows = await db.all(
      `SELECT q.*, c.public_id AS class_public_id, c.name AS class_name,
              a.started_at, a.submitted_at, a.score, a.max_score, a.grading_status,
              (SELECT COUNT(*) FROM class_quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
              (SELECT COALESCE(SUM(qq.points), 0) FROM class_quiz_questions qq WHERE qq.quiz_id = q.id) AS total_marks
         FROM class_members m
         JOIN classes c ON c.id = m.class_id
         JOIN class_quizzes q ON q.class_id = c.id AND q.status <> 'draft'
         LEFT JOIN class_quiz_attempts a ON a.quiz_id = q.id AND a.user_id = m.user_id
        WHERE m.user_id = ?
        ORDER BY q.created_at DESC`,
      req.user.id,
    );
    if (rows.some((r) => r.grading_status === 'grading')) await nudgeQueue();
    res.json({
      quizzes: rows.map((r) => ({
        ...quizSummary(r),
        classId: r.class_public_id,
        className: r.class_name,
        questionCount: r.question_count,
        totalMarks: r.total_marks,
        attempt: r.started_at
          ? { startedAt: r.started_at, submittedAt: r.submitted_at, score: r.score, maxScore: r.max_score, gradingStatus: r.grading_status }
          : null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

classQuizzesRouter.get('/classes/:id/quizzes', requireAuth, withClass, async (req, res, next) => {
  try {
    if (req.isOwner) {
      const members = await memberCount(req.class.id);
      const rows = await db.all(
        `SELECT q.*,
                (SELECT COUNT(*) FROM class_quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
                (SELECT COUNT(*) FROM class_quiz_attempts a WHERE a.quiz_id = q.id AND a.submitted_at IS NOT NULL) AS submitted,
                (SELECT AVG(a.score / NULLIF(a.max_score, 0)) FROM class_quiz_attempts a
                  WHERE a.quiz_id = q.id AND a.score IS NOT NULL) AS avg_ratio,
                (SELECT COUNT(*) FROM class_quiz_answers ans JOIN class_quiz_attempts a ON a.id = ans.attempt_id
                  WHERE a.quiz_id = q.id AND ans.status IN ('needs_review', 'error')) AS needs_review
           FROM class_quizzes q WHERE q.class_id = ? ORDER BY q.topic_slug, q.created_at`,
        req.class.id,
      );
      return res.json({
        role: 'owner',
        topics: TOPICS,
        members,
        ai: { configured: aiConfigured(), models: aiSettings().models },
        quizzes: rows.map((r) => ({
          ...quizSummary(r),
          questionCount: r.question_count,
          submitted: r.submitted,
          needsReview: r.needs_review,
          averagePercent: r.avg_ratio == null ? null : Math.round(r.avg_ratio * 1000) / 10,
        })),
      });
    }

    const rows = await db.all(
      `SELECT q.*, a.started_at, a.submitted_at, a.score, a.max_score, a.grading_status,
              (SELECT COUNT(*) FROM class_quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count
         FROM class_quizzes q
         LEFT JOIN class_quiz_attempts a ON a.quiz_id = q.id AND a.user_id = ?
        WHERE q.class_id = ? AND q.status <> 'draft'
        ORDER BY q.topic_slug, q.created_at`,
      req.user.id,
      req.class.id,
    );
    return res.json({
      role: 'member',
      topics: TOPICS,
      quizzes: rows.map((r) => ({
        ...quizSummary(r),
        questionCount: r.question_count,
        attempt: r.started_at
          ? { startedAt: r.started_at, submittedAt: r.submitted_at, score: r.score, maxScore: r.max_score, gradingStatus: r.grading_status }
          : null,
      })),
    });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Faculty: create, edit, control
 * ------------------------------------------------------------------ */

classQuizzesRouter.post('/classes/:id/quizzes', requireAuth, withClass, ownerOnly, validate(quizSchema), async (req, res, next) => {
  try {
    const b = req.body;
    const quiz = await transaction(async () => {
      const row = await db.get(
        `INSERT INTO class_quizzes (public_id, class_id, topic_slug, title, description, status, due_at, time_limit_minutes,
                                    review_threshold, generator_model, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        newPublicId(), req.class.id, b.topic, b.title, b.description ?? '', b.status,
        b.dueAt ? new Date(b.dueAt).toISOString() : null, b.timeLimitMinutes ?? null,
        b.reviewThreshold, b.generatorModel ?? null, req.user.id,
      );
      await insertQuestions(row.id, b.questions);
      return row;
    });
    await logActivity(req.user.id, 'class.quiz_created', { class: req.class.public_id, quiz: quiz.public_id, topic: b.topic });
    res.status(201).json({ quiz: { ...quizSummary(quiz), questionCount: b.questions.length } });
  } catch (err) {
    next(err);
  }
});

classQuizzesRouter.get('/classes/:id/quizzes/:quizId', requireAuth, withClass, withQuiz, async (req, res, next) => {
  try {
    const questions = await questionsOf(req.quiz.id);
    if (req.isOwner) {
      await nudgeQueue();
      return res.json({
        role: 'owner',
        class: { id: req.class.public_id, name: req.class.name },
        quiz: quizSummary(req.quiz),
        questions: questions.map(ownerQuestion),
        results: await resultsFor(req.quiz, questions),
      });
    }
    const attempt = await db.get('SELECT * FROM class_quiz_attempts WHERE quiz_id = ? AND user_id = ?', req.quiz.id, req.user.id);
    if (attempt?.grading_status === 'grading') await nudgeQueue();
    return res.json({ role: 'member', class: { id: req.class.public_id, name: req.class.name }, ...(await studentView(req.quiz, questions, attempt, req.user.id)) });
  } catch (err) {
    return next(err);
  }
});

classQuizzesRouter.put(
  '/classes/:id/quizzes/:quizId',
  requireAuth, withClass, ownerOnly, withQuiz, validate(quizSchema),
  async (req, res, next) => {
    try {
      const b = req.body;
      const updated = await transaction(async () => {
        await db.get('SELECT id FROM class_quizzes WHERE id = ? FOR UPDATE', req.quiz.id);
        if (await db.get('SELECT 1 FROM class_quiz_attempts WHERE quiz_id = ? LIMIT 1', req.quiz.id)) return null;
        const row = await db.get(
          `UPDATE class_quizzes SET topic_slug = ?, title = ?, description = ?, status = ?, due_at = ?, time_limit_minutes = ?,
                  review_threshold = ?, generator_model = COALESCE(?, generator_model), updated_at = NOW()
            WHERE id = ? RETURNING *`,
          b.topic, b.title, b.description ?? '', b.status, b.dueAt ? new Date(b.dueAt).toISOString() : null,
          b.timeLimitMinutes ?? null, b.reviewThreshold, b.generatorModel ?? null, req.quiz.id,
        );
        await db.run('DELETE FROM class_quiz_questions WHERE quiz_id = ?', req.quiz.id);
        await insertQuestions(req.quiz.id, b.questions);
        return row;
      });
      if (!updated) {
        return res.status(409).json({
          error: 'Students have already started this quiz, so its questions can no longer change. You can still change its title, due date, review threshold or status.',
        });
      }
      await logActivity(req.user.id, 'class.quiz_updated', { class: req.class.public_id, quiz: req.quiz.public_id });
      return res.json({ quiz: { ...quizSummary(updated), questionCount: b.questions.length } });
    } catch (err) {
      return next(err);
    }
  },
);

classQuizzesRouter.patch(
  '/classes/:id/quizzes/:quizId',
  requireAuth, withClass, ownerOnly, withQuiz, validate(patchSchema),
  async (req, res, next) => {
    try {
      const b = req.body;
      if (b.status === 'draft' && req.quiz.status !== 'draft'
        && (await db.get('SELECT 1 FROM class_quiz_attempts WHERE quiz_id = ? LIMIT 1', req.quiz.id))) {
        return res.status(409).json({ error: 'Students have already started this quiz, so it cannot go back to draft. Close it instead.' });
      }
      const sets = [];
      const params = [];
      if (b.title !== undefined) { sets.push('title = ?'); params.push(b.title); }
      if (b.description !== undefined) { sets.push('description = ?'); params.push(b.description); }
      if (b.status !== undefined) { sets.push('status = ?'); params.push(b.status); }
      if (b.dueAt !== undefined) { sets.push('due_at = ?'); params.push(b.dueAt ? new Date(b.dueAt).toISOString() : null); }
      if (b.timeLimitMinutes !== undefined) { sets.push('time_limit_minutes = ?'); params.push(b.timeLimitMinutes); }
      if (b.reviewThreshold !== undefined) { sets.push('review_threshold = ?'); params.push(b.reviewThreshold); }
      if (sets.length === 0) return res.status(400).json({ error: 'Nothing to change.' });

      const row = await transaction(async () => {
        const updated = await db.get(`UPDATE class_quizzes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = ? RETURNING *`, ...params, req.quiz.id);
        if (b.reviewThreshold !== undefined) {
          // Re-apply the new threshold to answers the models marked and no
          // faculty member has decided on yet.
          const affected = await db.all(
            `UPDATE class_quiz_answers ans
                SET status = CASE WHEN ABS(ans.grader_a_score - ans.grader_b_score) > ? THEN 'needs_review' ELSE 'graded' END,
                    final_score = CASE WHEN ABS(ans.grader_a_score - ans.grader_b_score) > ? THEN NULL ELSE ans.average_score END
               FROM class_quiz_attempts a
              WHERE a.id = ans.attempt_id AND a.quiz_id = ? AND ans.status IN ('graded', 'needs_review')
              RETURNING ans.attempt_id`,
            b.reviewThreshold, b.reviewThreshold, req.quiz.id,
          );
          for (const id of new Set(affected.map((r) => r.attempt_id))) await refreshAttempt(id);
        }
        return updated;
      });
      await logActivity(req.user.id, 'class.quiz_changed', { class: req.class.public_id, quiz: req.quiz.public_id, ...b });
      return res.json({ quiz: quizSummary(row) });
    } catch (err) {
      return next(err);
    }
  },
);

classQuizzesRouter.delete('/classes/:id/quizzes/:quizId', requireAuth, withClass, ownerOnly, withQuiz, async (req, res, next) => {
  try {
    await db.run('DELETE FROM class_quizzes WHERE id = ?', req.quiz.id);
    await logActivity(req.user.id, 'class.quiz_deleted', { class: req.class.public_id, quiz: req.quiz.public_id });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

classQuizzesRouter.get('/classes/:id/quizzes/:quizId/results.csv', requireAuth, withClass, ownerOnly, withQuiz, async (req, res, next) => {
  try {
    const questions = await questionsOf(req.quiz.id);
    const { students } = await resultsFor(req.quiz, questions);
    const header = ['Student', 'Email', 'SRN', 'Status', 'Marking', 'Final score', 'Out of', 'Percent', 'Submitted at', 'Left the screen', 'Ended by proctoring',
      ...questions.map((q) => `Q${q.ordinal} (/${q.points})`)];
    const lines = [header.map(csvField).join(',')];
    for (const s of students) {
      const perQ = questions.map((q) => {
        const a = s.perQuestion.find((x) => x.ordinal === q.ordinal);
        if (!a) return '';
        if (a.finalScore != null) return a.finalScore;
        return a.status === 'needs_review' ? 'review' : a.status;
      });
      lines.push([
        s.name, s.email, s.srn ?? '', s.status.replace('_', ' '), s.gradingStatus ?? '',
        s.score ?? '', s.maxScore, s.percent ?? '', s.submittedAt ?? '', s.violations, s.endedReason === 'proctor_violations' ? 'yes' : '', ...perQ,
      ].map(csvField).join(','));
    }
    const base = `${req.class.name}-${req.quiz.title}`.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'quiz';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  } catch (err) {
    next(err);
  }
});

classQuizzesRouter.get('/classes/:id/quizzes/:quizId/students/:userId', requireAuth, withClass, ownerOnly, withQuiz, async (req, res, next) => {
  try {
    const userId = Number(req.params.userId);
    const student = Number.isInteger(userId) && await db.get('SELECT id, display_name, email, srn FROM users WHERE id = ?', userId);
    if (!student || !(await isMember(req.class.id, userId))) return res.status(404).json({ error: 'That student is not in this class.' });
    const attempt = await db.get('SELECT * FROM class_quiz_attempts WHERE quiz_id = ? AND user_id = ?', req.quiz.id, userId);
    const questions = await questionsOf(req.quiz.id);
    const answers = attempt ? await db.all('SELECT * FROM class_quiz_answers WHERE attempt_id = ? ORDER BY ordinal', attempt.id) : [];
    res.json({
      student: { id: student.id, name: student.display_name, email: student.email, srn: student.srn },
      quiz: quizSummary(req.quiz),
      attempt: attempt && { submittedAt: attempt.submitted_at, score: attempt.score, maxScore: attempt.max_score, gradingStatus: attempt.grading_status },
      questions: questions.map((q) => ({
        ...ownerQuestion(q),
        result: (() => { const a = answers.find((x) => x.question_id === q.id); return a ? answerView(a) : null; })(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Faculty review of disagreements
 * ------------------------------------------------------------------ */

classQuizzesRouter.get('/class-quizzes/review', requireAuth, requireInstructor, async (req, res, next) => {
  try {
    await nudgeQueue();
    const rows = await db.all(
      `SELECT ans.*, qq.prompt, qq.model_answer, qq.key_points_json,
              qz.public_id AS quiz_public_id, qz.title AS quiz_title, qz.topic_slug, qz.review_threshold,
              c.public_id AS class_public_id, c.name AS class_name,
              u.id AS student_id, u.display_name AS student_name, u.srn AS student_srn
         FROM class_quiz_answers ans
         JOIN class_quiz_questions qq ON qq.id = ans.question_id
         JOIN class_quiz_attempts a ON a.id = ans.attempt_id
         JOIN class_quizzes qz ON qz.id = a.quiz_id
         JOIN classes c ON c.id = qz.class_id
         JOIN users u ON u.id = a.user_id
        WHERE ans.status IN ('needs_review', 'error') AND (? OR c.instructor_id = ?)
        ORDER BY ans.created_at, ans.ordinal
        LIMIT 200`,
      req.user.role === 'admin',
      req.user.id,
    );
    res.json({
      items: rows.map((r) => ({
        ...answerView(r),
        lastError: r.status === 'error' ? r.last_error : null,
        question: { prompt: r.prompt, modelAnswer: r.model_answer, keyPoints: JSON.parse(r.key_points_json || '[]') },
        quiz: { id: r.quiz_public_id, title: r.quiz_title, topicName: topicName(r.topic_slug), reviewThreshold: r.review_threshold },
        class: { id: r.class_public_id, name: r.class_name },
        student: { id: r.student_id, name: r.student_name, srn: r.student_srn },
      })),
    });
  } catch (err) {
    next(err);
  }
});

classQuizzesRouter.post(
  '/class-quizzes/answers/:answerId/review',
  requireAuth, requireInstructor,
  validate(z.object({ score: z.number().min(0), comment: z.string().max(1000).optional().default('') })),
  async (req, res, next) => {
    try {
      const row = await answerForFaculty(req, res);
      if (!row) return undefined;
      if (req.body.score > row.max_marks) return res.status(400).json({ error: `The mark cannot be more than ${row.max_marks}.` });
      if (row.status === 'queued' || row.status === 'grading') {
        return res.status(409).json({ error: 'The models are still marking this answer.' });
      }
      const score = Math.round(req.body.score * 2) / 2;
      await db.run(
        `UPDATE class_quiz_answers SET final_score = ?, status = 'reviewed', review_comment = ?, reviewed_by = ?, reviewed_at = NOW()
          WHERE id = ?`,
        score, req.body.comment || null, req.user.id, row.id,
      );
      await refreshAttempt(row.attempt_id);
      await logActivity(req.user.id, 'class.quiz_answer_reviewed', { quiz: row.quiz_public_id, answer: row.id, score });
      const fresh = await db.get('SELECT * FROM class_quiz_answers WHERE id = ?', row.id);
      return res.json({ answer: answerView(fresh) });
    } catch (err) {
      return next(err);
    }
  },
);

classQuizzesRouter.post('/class-quizzes/answers/:answerId/regrade', requireAuth, requireInstructor, async (req, res, next) => {
  try {
    const row = await answerForFaculty(req, res);
    if (!row) return undefined;
    await db.run(
      `UPDATE class_quiz_answers
          SET status = 'queued', grade_attempts = 0, lease_until = NULL, last_error = NULL,
              grader_a_score = NULL, grader_a_feedback = NULL, grader_b_score = NULL, grader_b_feedback = NULL,
              average_score = NULL, final_score = NULL, review_comment = NULL, reviewed_by = NULL, reviewed_at = NULL
        WHERE id = ?`,
      row.id,
    );
    await refreshAttempt(row.attempt_id);
    inBackground(drain(BACKGROUND_BUDGET_MS));
    return res.json({ queued: true });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Students: take a quiz
 * ------------------------------------------------------------------ */

/** Leaving the quiz screen this many times hands the quiz in. */
const MAX_VIOLATIONS = 3;
/** Two reports this close together are one event (leaving full screen with Alt+Tab fires both). */
const VIOLATION_DEDUPE_MS = 2000;
const VIOLATION_TYPES = ['tab_hidden', 'window_blur', 'fullscreen_lost'];

const answersSchema = z.union([
  z.array(z.object({ ordinal: z.number().int().min(1), answer: z.string().max(6000) })).max(10),
  z.array(z.string().max(6000)).max(10),
]);

/** Answers sent as [{ ordinal, answer }] (any order) or plain strings in question-number order -> Map(ordinal -> text). */
function answersByOrdinal(questions, answers) {
  const byOrdinal = new Map();
  for (const [i, a] of (answers ?? []).entries()) {
    if (typeof a === 'string') byOrdinal.set(questions[i]?.ordinal, a);
    else byOrdinal.set(a.ordinal, a.answer);
  }
  return byOrdinal;
}

/**
 * Hand an attempt in: one answer row per question (blank answers are worth 0
 * at once), then marking starts. Call inside a transaction holding the
 * attempt row lock.
 */
async function handIn(attempt, questions, answerTexts, endedReason = null) {
  for (const [i, q] of questions.entries()) {
    const text = String(answerTexts[i] ?? '').trim();
    await db.run(
      `INSERT INTO class_quiz_answers (attempt_id, question_id, ordinal, answer, max_marks, status,
                                       grader_a_score, grader_b_score, average_score, final_score, graded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      attempt.id, q.id, q.ordinal, text, q.points,
      text ? 'queued' : 'graded',
      text ? null : 0, text ? null : 0, text ? null : 0, text ? null : 0, text ? null : new Date().toISOString(),
    );
  }
  await db.run(
    "UPDATE class_quiz_attempts SET submitted_at = NOW(), answers_json = ?, grading_status = 'grading', ended_reason = ?, draft_json = NULL WHERE id = ?",
    JSON.stringify(answerTexts), endedReason, attempt.id,
  );
}

async function afterHandIn(req, attemptId, questions, event) {
  await refreshAttempt(attemptId);
  inBackground(drain(BACKGROUND_BUDGET_MS));
  await logActivity(req.user.id, event, { class: req.class.public_id, quiz: req.quiz.public_id });
  // Handed in, however it happened: stop the camera session and the recording.
  await finishProctoring({ kind: 'quiz', scopeId: req.quiz.id, userId: req.user.id });
  const attempt = await db.get('SELECT * FROM class_quiz_attempts WHERE id = ?', attemptId);
  return studentView(req.quiz, questions, attempt, req.user.id);
}

/** The caller's started, not yet handed-in attempt, locked; or an error. */
async function liveAttemptLocked(req) {
  const attempt = await db.get('SELECT * FROM class_quiz_attempts WHERE quiz_id = ? AND user_id = ? FOR UPDATE', req.quiz.id, req.user.id);
  if (!attempt) return { error: 409, message: 'Start the quiz first.' };
  if (attempt.submitted_at) return { error: 409, message: 'You have already submitted this quiz.' };
  return { attempt };
}

classQuizzesRouter.post('/classes/:id/quizzes/:quizId/start', requireAuth, withClass, withQuiz, memberOnly, async (req, res, next) => {
  try {
    if (effectiveStatus(req.quiz) !== 'open') return res.status(409).json({ error: 'This quiz is closed.' });
    // With live proctoring switched on for this quiz, it will not begin until the
    // media server confirms the camera and microphone are publishing.
    const gate = await proctorRequirement({ kind: 'quiz', scopeId: req.quiz.id, classId: req.class.id, userId: req.user.id });
    if (gate) return res.status(gate.status).json({ error: gate.message, code: gate.code });
    await db.run(
      'INSERT INTO class_quiz_attempts (quiz_id, user_id) VALUES (?, ?) ON CONFLICT (quiz_id, user_id) DO NOTHING',
      req.quiz.id, req.user.id,
    );
    const attempt = await db.get('SELECT * FROM class_quiz_attempts WHERE quiz_id = ? AND user_id = ?', req.quiz.id, req.user.id);
    res.json(await studentView(req.quiz, await questionsOf(req.quiz.id), attempt, req.user.id));
  } catch (err) {
    next(err);
  }
});

const studentWriteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many requests. Please slow down.' },
});

/** Save the answers written so far, so a quiz handed in by proctoring is marked on them. */
classQuizzesRouter.post(
  '/classes/:id/quizzes/:quizId/draft',
  requireAuth, withClass, withQuiz, memberOnly, studentWriteLimiter,
  validate(z.object({ answers: answersSchema })),
  async (req, res, next) => {
    try {
      const questions = await questionsOf(req.quiz.id);
      const byOrdinal = answersByOrdinal(questions, req.body.answers);
      const draft = Object.fromEntries(questions.map((q) => [q.ordinal, byOrdinal.get(q.ordinal) ?? '']));
      const r = await db.run(
        'UPDATE class_quiz_attempts SET draft_json = ? WHERE quiz_id = ? AND user_id = ? AND submitted_at IS NULL',
        JSON.stringify(draft), req.quiz.id, req.user.id,
      );
      return res.json({ saved: (r.changes ?? r.rowCount ?? 0) > 0 });
    } catch (err) {
      return next(err);
    }
  },
);

/**
 * The browser reports that the student left the quiz screen: another tab,
 * another window, or out of full screen. This is detection, not prevention: no
 * web page can stop a tab switch, only notice it. The first two are warnings;
 * the third hands the quiz in with the answers sent with the report (or the
 * last saved draft).
 */
classQuizzesRouter.post(
  '/classes/:id/quizzes/:quizId/violation',
  requireAuth, withClass, withQuiz, memberOnly, studentWriteLimiter,
  validate(z.object({ type: z.enum(VIOLATION_TYPES), answers: answersSchema.optional() })),
  async (req, res, next) => {
    try {
      const questions = await questionsOf(req.quiz.id);
      const result = await transaction(async () => {
        const found = await liveAttemptLocked(req);
        if (found.error) return found;
        const { attempt } = found;

        let draft = {};
        try { draft = JSON.parse(attempt.draft_json || '{}') || {}; } catch { draft = {}; }
        if (req.body.answers) {
          const byOrdinal = answersByOrdinal(questions, req.body.answers);
          draft = Object.fromEntries(questions.map((q) => [q.ordinal, byOrdinal.get(q.ordinal) ?? draft[q.ordinal] ?? '']));
        }

        const last = attempt.last_violation_at ? new Date(attempt.last_violation_at).getTime() : 0;
        if (Date.now() - last < VIOLATION_DEDUPE_MS) {
          await db.run('UPDATE class_quiz_attempts SET draft_json = ? WHERE id = ?', JSON.stringify(draft), attempt.id);
          return { attemptId: attempt.id, count: attempt.violations, counted: false };
        }
        const count = (attempt.violations ?? 0) + 1;
        let log = [];
        try { log = JSON.parse(attempt.violation_log_json || '[]'); } catch { log = []; }
        log.push({ type: req.body.type, at: new Date().toISOString() });
        await db.run(
          'UPDATE class_quiz_attempts SET violations = ?, violation_log_json = ?, last_violation_at = NOW(), draft_json = ? WHERE id = ?',
          count, JSON.stringify(log.slice(-50)), JSON.stringify(draft), attempt.id,
        );
        if (count >= MAX_VIOLATIONS) {
          await handIn(attempt, questions, questions.map((q) => draft[q.ordinal] ?? ''), 'proctor_violations');
          return { attemptId: attempt.id, count, counted: true, terminated: true };
        }
        return { attemptId: attempt.id, count, counted: true };
      });
      if (result.error) return res.status(result.error).json({ error: result.message });

      const outcome = {
        count: result.count,
        max: MAX_VIOLATIONS,
        warningsLeft: Math.max(0, MAX_VIOLATIONS - result.count),
        counted: result.counted,
        terminated: Boolean(result.terminated),
      };
      if (result.terminated) {
        return res.json({ ...outcome, view: await afterHandIn(req, result.attemptId, questions, 'class.quiz_ended_by_proctoring') });
      }
      return res.json(outcome);
    } catch (err) {
      return next(err);
    }
  },
);

classQuizzesRouter.post(
  '/classes/:id/quizzes/:quizId/submit',
  requireAuth, withClass, withQuiz, memberOnly,
  // Either [{ ordinal, answer }] (any order: students see their own shuffled
  // order), or plain strings in question-number order.
  validate(z.object({ answers: answersSchema })),
  async (req, res, next) => {
    try {
      const questions = await questionsOf(req.quiz.id);
      const byOrdinal = answersByOrdinal(questions, req.body.answers);
      if (req.body.answers.length !== questions.length || questions.some((q) => !byOrdinal.has(q.ordinal))) {
        return res.status(400).json({ error: `Expected one answer for each of the ${questions.length} questions (send an empty string for a question you skip).` });
      }
      const answerTexts = questions.map((q) => byOrdinal.get(q.ordinal));

      const result = await transaction(async () => {
        const now = Date.now();
        const found = await liveAttemptLocked(req);
        if (found.error) return found;
        const { attempt } = found;
        if (req.quiz.status !== 'open') return { error: 409, message: 'This quiz is closed.' };
        const deadline = attemptDeadline(req.quiz, attempt);
        if (deadline && now > ms(deadline) + GRACE_MS) return { error: 409, message: 'Time is up for this quiz.' };
        await handIn(attempt, questions, answerTexts);
        return { attemptId: attempt.id };
      });

      if (result.error) return res.status(result.error).json({ error: result.message });
      return res.json(await afterHandIn(req, result.attemptId, questions, 'class.quiz_submitted'));
    } catch (err) {
      return next(err);
    }
  },
);

/* ------------------------------------------------------------------ *
 * Used by automatic proctoring (proctoring/detection.js)
 * ------------------------------------------------------------------ */

const loadQuiz = (quizId) => db.get('SELECT q.*, c.public_id AS class_public_id FROM class_quizzes q JOIN classes c ON c.id = q.class_id WHERE q.id = ?', quizId);

/**
 * End a quiz because automatic proctoring decided to: the answers on screen
 * (sent with the report, or the last saved draft) are handed in and marked
 * exactly like a normal hand-in. Returns null if it was already handed in.
 */
export async function terminateQuizAttempt({ quizId, user, answers, reason = 'proctor_ai' }) {
  const quiz = await loadQuiz(quizId);
  if (!quiz) return null;
  const questions = await questionsOf(quizId);
  const outcome = await transaction(async () => {
    const attempt = await db.get('SELECT * FROM class_quiz_attempts WHERE quiz_id = ? AND user_id = ? FOR UPDATE', quizId, user.id);
    if (!attempt || attempt.submitted_at) return null;
    let draft = {};
    try { draft = JSON.parse(attempt.draft_json || '{}') || {}; } catch { draft = {}; }
    if (answers) {
      const byOrdinal = answersByOrdinal(questions, answers);
      draft = Object.fromEntries(questions.map((q) => [q.ordinal, byOrdinal.get(q.ordinal) ?? draft[q.ordinal] ?? '']));
    }
    const deadline = attemptDeadline(quiz, attempt);
    const timeLeft = deadline ? Math.max(0, ms(deadline) - Date.now()) : null;
    await handIn(attempt, questions, questions.map((q) => draft[q.ordinal] ?? ''), reason);
    await db.run('UPDATE class_quiz_attempts SET terminated_at = NOW(), time_left_ms = ? WHERE id = ?', timeLeft, attempt.id);
    return { attemptId: attempt.id };
  });
  if (!outcome) return null;
  return { attemptId: outcome.attemptId, view: await afterHandIn({ user, quiz, class: { public_id: quiz.class_public_id } }, outcome.attemptId, questions, 'class.quiz_ended_by_proctoring') };
}

/**
 * Undo an automatic termination after an approved appeal: the answers go back
 * on screen as a draft, the marking rows are removed, and the clock resumes
 * with the time that was left. Returns false when there is nothing to undo.
 */
export async function reinstateQuizAttempt({ quizId, userId }) {
  const questions = await questionsOf(quizId);
  return transaction(async () => {
    const attempt = await db.get('SELECT * FROM class_quiz_attempts WHERE quiz_id = ? AND user_id = ? FOR UPDATE', quizId, userId);
    if (!attempt || !attempt.submitted_at || attempt.ended_reason !== 'proctor_ai') return false;
    let texts = [];
    try { texts = JSON.parse(attempt.answers_json || '[]'); } catch { texts = []; }
    const draft = Object.fromEntries(questions.map((q, i) => [q.ordinal, String(texts[i] ?? '')]));
    await db.run('DELETE FROM class_quiz_answers WHERE attempt_id = ?', attempt.id);
    const left = attempt.time_left_ms == null ? null : Number(attempt.time_left_ms);
    await db.run(
      `UPDATE class_quiz_attempts
          SET submitted_at = NULL, answers_json = NULL, score = NULL, max_score = NULL, grading_status = NULL,
              ended_reason = NULL, terminated_at = NULL, time_left_ms = NULL, draft_json = ?,
              deadline_override = ${left == null ? 'NULL' : "NOW() + (? || ' milliseconds')::interval"}
        WHERE id = ?`,
      ...(left == null ? [JSON.stringify(draft), attempt.id] : [JSON.stringify(draft), String(left), attempt.id]),
    );
    return true;
  });
}
