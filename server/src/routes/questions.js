import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db, TOPICS, DIFFICULTIES } from '../db/index.js';
import { config, hasAnthropicKey } from '../config.js';
import { requireAuth } from '../auth/index.js';
import { examSessionFor, recordViolation, saveSnapshot, attemptStatusFor, endAttempt, MAX_VIOLATIONS, endPracticeSession } from '../exam/watermark.js';
import { gradeSnapshot } from '../exam/finalise.js';
import { proctorRequirementForAssignment } from '../proctoring/service.js';
import { requirePermission } from '../auth/permissions.js';
import { validate, validateQuery } from './validate.js';
import { generateQuestion, publicQuestion, findQuestionByPublicId, hintsFor } from '../questions/generator.js';
import { ensureBankReady, pickFromBank, bankSize } from '../questions/bankLoader.js';
import {
  authorInstructorQuestion, canAccessQuestion, problemsByInstructor, setQuestionPublic,
  timedAssignmentFor, startTimedAttempt,
} from '../questions/instructorAuthor.js';
import { solutionDiversityFor } from '../analytics/solutionDiversity.js';
import { liveSessionFor } from '../analytics/liveSessions.js';
import { requireInstructor } from '../auth/index.js';
import { languageIds as execLanguageIds } from '../execution/languages.js';
import { CATEGORIES } from '../questions/schema.js';
import { questionStats } from '../analytics/calibration.js';
import { UNSPECIFIED_COMPLEXITY } from '../evaluation/scoring.js';
import { recommendNext, getSkillProfile } from '../analytics/skill.js';
import { languageIds } from '../execution/languages.js';

export const questionsRouter = Router();

const generateLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxGenerate,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many generation requests. Please wait a moment.' },
});

const generateBody = z.object({
  topic: z.enum(TOPICS.map((t) => t.slug)).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  language: z.enum(languageIds()).optional(),
});

/**
 * POST /api/questions/generate
 *
 * Picks a topic/difficulty adaptively when the caller does not specify them,
 * then generates and validates a fresh question.
 */
questionsRouter.post('/generate', requireAuth, generateLimiter, validate(generateBody), async (req, res, next) => {
  try {
    const recommendation = await recommendNext(req.user.id, req.body.topic);
    const topicSlug = req.body.topic ?? recommendation.topicSlug;
    const difficulty = req.body.difficulty ?? recommendation.difficulty;
    const profile = await getSkillProfile(req.user.id, topicSlug);

    // Without Anthropic credentials, serve from the built-in problem bank
    // instead of failing. Same questions, same hidden tests, same grading —
    // just a fixed set rather than freshly written ones.
    if (!hasAnthropicKey()) {
      await ensureBankReady();
      const question = await pickFromBank({ userId: req.user.id, topicSlug, difficulty });
      if (!question) {
        return res.status(503).json({
          error: 'No Anthropic credentials are configured and the built-in problem bank is empty.',
          code: 'no_questions_available',
        });
      }
      return res.status(201).json({
        question: await publicQuestion(question),
        source: 'bank',
        adaptive: {
          reason:
            question.topic_slug === topicSlug && question.difficulty === difficulty
              ? recommendation.reason
              : `No ${difficulty} ${topicSlug} problem was left in the built-in bank, so this is the closest match.`,
          topic: question.topic_slug,
          difficulty: question.difficulty,
        },
        notice: `Served from the built-in bank of ${bankSize()} problems. Add ANTHROPIC_API_KEY to .env to generate new problems on demand.`,
      });
    }

    const recentTitles = (
      await db.all(
        `SELECT question_title FROM submissions
         WHERE user_id = ? AND topic_slug = ?
         GROUP BY question_title
         ORDER BY MAX(submitted_at) DESC LIMIT 12`,
        req.user.id,
        topicSlug,
      )
    ).map((r) => r.question_title);

    const { question, validation } = await generateQuestion({
      userId: req.user.id,
      topicSlug,
      difficulty,
      language: req.body.language ?? req.user.preferred_language,
      skillLevel: req.user.skill_level,
      performance: profile
        ? { proficiency: profile.proficiency, attempts: profile.attempts, lastScore: profile.last_score }
        : null,
      recentTitles,
    });

    res.status(201).json({
      question: await publicQuestion(question),
      adaptive: {
        reason: req.body.topic || req.body.difficulty ? 'You chose this topic and difficulty.' : recommendation.reason,
        topic: topicSlug,
        difficulty,
      },
      validation: {
        hiddenTestCount: validation.stats.hiddenCount,
        categories: validation.stats.categories,
        referenceSlowestMs: validation.stats.referenceSlowestMs,
      },
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/questions — questions this user has seen, newest first. */
questionsRouter.get(
  '/',
  requireAuth,
  validateQuery(
    z.object({
      topic: z.string().optional(),
      difficulty: z.enum(DIFFICULTIES).optional(),
      // Raised above the bank size so the catalogue can be fetched in one page.
      limit: z.coerce.number().int().min(1).max(300).default(50),
    }),
  ),
  async (req, res, next) => {
    try {
      const { topic, difficulty, limit } = req.validatedQuery;
      const where = [
        `(
           q.created_by = ?
           OR q.source = 'bank'
           OR q.id IN (
             SELECT cp.question_id FROM class_problems cp
             JOIN class_members m ON m.class_id = cp.class_id
             WHERE m.user_id = ?
           )
         )`,
      ];
      const params = [req.user.id, req.user.id, req.user.id, req.user.id];
      if (topic) {
        where.push('q.topic_slug = ?');
        params.push(topic);
      }
      if (difficulty) {
        where.push('q.difficulty = ?');
        params.push(difficulty);
      }
      params.push(limit);

      const rows = await db.all(
        `SELECT q.*,
                (SELECT COUNT(*) FROM submissions s WHERE s.question_id = q.id AND s.user_id = ?) AS attempts,
                (SELECT MAX(score) FROM submissions s WHERE s.question_id = q.id AND s.user_id = ?) AS best_score
         FROM questions q
         WHERE ${where.join(' AND ')}
         ORDER BY q.created_at DESC
         LIMIT ?`,
        ...params,
      );

      // One aggregate query for every listed question's real solve rate,
      // rather than one query per row — this list can run to the hundreds.
      const ids = rows.map((r) => r.id);
      const solveRateById = new Map();
      if (ids.length) {
        const placeholders = ids.map(() => '?').join(',');
        (
          await db.all(
            `SELECT question_id,
                    COUNT(DISTINCT user_id) AS attempted,
                    COUNT(DISTINCT CASE WHEN verdict = 'Accepted' THEN user_id END) AS solved
             FROM submissions WHERE question_id IN (${placeholders})
             GROUP BY question_id`,
            ...ids,
          )
        ).forEach((r) => {
          solveRateById.set(
            r.question_id,
            r.attempted ? Math.round((r.solved / r.attempted) * 1000) / 10 : null,
          );
        });
      }

      res.json({
        questions: rows.map((q) => ({
          id: q.public_id,
          title: q.title,
          topic: q.topic_slug,
          difficulty: q.difficulty,
          source: q.source,
          timeComplexity: q.time_complexity,
          createdAt: q.created_at,
          attempts: q.attempts ?? 0,
          bestScore: q.best_score,
          solveRate: solveRateById.get(q.id) ?? null,
        })),
      });
    } catch (err) {
      next(err);
    }
  },
);


/**
 * POST /api/questions/author — instructor authors a problem directly.
 *
 * No test generator is required: the instructor supplies test cases one by
 * one, and the reference solution decides every expected output by being
 * executed against each of them twice (determinism check), exactly as the
 * generated-problem pipeline does. A newly authored problem is private to
 * its author until attached to a class — see POST /api/classes/:id/problems.
 */
const authorLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many problems authored in a short time. Please wait a moment.' },
});

const authorBody = z.object({
  title: z.string().trim().min(3).max(120),
  statement: z.string().trim().min(30).max(8000),
  inputFormat: z.string().trim().min(5).max(2000),
  outputFormat: z.string().trim().min(5).max(2000),
  constraints: z.array(z.string().trim().min(2).max(300)).min(1).max(8),
  topic: z.enum(TOPICS.map((t) => t.slug)),
  difficulty: z.enum(DIFFICULTIES),
  timeComplexity: z.string().trim().min(1).max(60).optional(),
  spaceComplexity: z.string().trim().min(1).max(60).optional(),
  referenceLanguage: z.enum(execLanguageIds()),
  referenceCode: z.string().min(10).max(200_000),
  tests: z
    .array(
      z.object({
        input: z.string().min(1).max(2 * 1024 * 1024),
        hidden: z.boolean().default(true),
        category: z.enum(CATEGORIES).optional(),
        explanation: z.string().trim().max(500).optional(),
      }),
    )
    .min(2)
    .max(40),
});

questionsRouter.post(
  '/author',
  requireAuth,
  requireInstructor,
  authorLimiter,
  validate(authorBody),
  async (req, res, next) => {
    try {
      const draft = {
        ...req.body,
        timeComplexity: req.body.timeComplexity || UNSPECIFIED_COMPLEXITY,
        spaceComplexity: req.body.spaceComplexity || UNSPECIFIED_COMPLEXITY,
      };
      const question = await authorInstructorQuestion({ draft, instructorId: req.user.id });
      return res.status(201).json({ question: await publicQuestion(question) });
    } catch (err) {
      return next(err);
    }
  },
);

/** GET /api/questions/authored — problems this instructor has written, and which classes each is attached to. */
questionsRouter.get('/authored', requireAuth, requireInstructor, async (req, res, next) => {
  try {
    res.json({ problems: await problemsByInstructor(req.user.id) });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/questions/:id/visibility — make an authored problem reachable
 * without class membership (or take that back). Author-only: this is a
 * deliberate decision about something the instructor wrote, not something a
 * class membership or ownership check elsewhere should imply.
 */
questionsRouter.patch(
  '/:id/visibility',
  requireAuth,
  requireInstructor,
  validate(z.object({ isPublic: z.boolean() })),
  async (req, res, next) => {
    try {
      const q = await db.get("SELECT id FROM questions WHERE public_id = ? AND source = 'instructor'", req.params.id);
      if (!q || !(await setQuestionPublic({ questionId: q.id, instructorId: req.user.id, isPublic: req.body.isPublic }))) {
        return res.status(404).json({ error: 'No problem with that id was authored by you.' });
      }
      res.json({ id: req.params.id, isPublic: req.body.isPublic });
    } catch (err) {
      next(err);
    }
  },
);

/** GET /api/questions/:id — full statement plus visible tests only. */
questionsRouter.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.params.id);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    if (!(await canAccessQuestion(question, req.user.id))) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    // Hints already revealed come back with the question so a reload does not
    // hide them again.
    const revealed = await revealedCount(req.user.id, question.id);
    const hints = hintsFor(question);
    const liveTimed = await timedAssignmentFor(req.user.id, question.id);
    const hintsLocked = Boolean(liveTimed?.startedAt) && !liveTimed.expired;
    return res.json({
      question: await publicQuestion(question),
      hints: { total: hints.length, revealed, texts: hintsLocked ? [] : hints.slice(0, revealed), lockedForTest: hintsLocked },
      // Real solve-rate figures, shown to everyone — aggregate, not sensitive.
      // No "mislabeled" judgement here; that only makes sense where someone can
      // act on it, which is the problem's own author, not a student solving it.
      stats: await questionStats(question.id),
      // null unless this question is a timed assignment in a class this user
      // belongs to -- see timedAssignmentFor() for how that is resolved.
      timedAssignment: liveTimed,
      // How the proctored sitting stands: 'in_progress', or ended/terminated
      // with the reason. Sent on the question itself so a reload mid-exam
      // restores the right screen instead of offering a fresh start.
      examAttempt: await attemptStatusFor(req.user.id, question.id),
      // null unless a Live Classroom session is currently running this exact
      // question in a class this user belongs to.
      liveSession: await liveSessionFor(req.user.id, question.id),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/questions/:id/start-timer — begin the clock on a timed
 * assignment. This is the only thing that sets `started_at`; attaching the
 * assignment, or a student merely opening the problem, never does.
 */
questionsRouter.post('/:id/start-timer', requireAuth, async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.params.id);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    const gate = await proctorRequirementForAssignment({ questionId: question.id, userId: req.user.id });
    if (gate) return res.status(gate.status).json({ error: gate.message, code: gate.code });

    const timed = await startTimedAttempt(req.user.id, question.id);
    if (!timed) {
      return res.status(400).json({ error: 'This is not a timed assignment for you.' });
    }
    res.json({ timedAssignment: timed });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/questions/:id/exam-session — the watermark, QR code and candidate
 * identity for a proctored sitting.
 *
 * Every problem a student solves is proctored: full screen, no clipboard, and
 * the candidate watermark. A timed assignment additionally carries the clock
 * its faculty member set; ordinary practice has no deadline and nothing is
 * graded against one, but the lockdown and the watermark are the same, so a
 * photograph taken while practising is just as traceable.
 */
questionsRouter.post('/:id/exam-session', requireAuth, requirePermission('practice'), async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.params.id);
    if (!question || !(await canAccessQuestion(question, req.user.id))) {
      return res.status(404).json({ error: 'Question not found.' });
    }
    const gate = await proctorRequirementForAssignment({ questionId: question.id, userId: req.user.id });
    if (gate) return res.status(gate.status).json({ error: gate.message, code: gate.code });
    const timed = await timedAssignmentFor(req.user.id, question.id);
    // Only a timed assignment has an attempt that can be "over"; practice has
    // no clock to run out and no terminal state to report.
    const state = timed ? await attemptStatusFor(req.user.id, question.id) : null;
    if (state?.over) {
      return res.status(409).json({ error: 'This sitting has already ended.', attempt: state });
    }
    const session = await examSessionFor({ user: req.user, question, timed });
    if (!session) return res.status(409).json({ error: 'Start the clock on this timed assignment first.' });
    return res.json({ ...session, attempt: state });
  } catch (err) {
    return next(err);
  }
});

/** DELETE /api/questions/:id/exam-session — "End session": close a practice sitting. */
questionsRouter.delete('/:id/exam-session', requireAuth, requirePermission('practice'), async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.params.id);
    if (!question) return res.status(404).json({ error: 'Question not found.' });
    await endPracticeSession(req.user.id, question.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const violationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
});

/**
 * POST /api/questions/:id/exam-violation — the browser lockdown reports when
 * it notices the candidate leaving the proctored screen (tab hidden, window
 * lost focus, or fell out of full screen). This is DETECTION, not prevention
 * -- nothing server or client side can stop a tab switch, only notice it. The
 * session is resolved from (user, question) server-side, never trusted from
 * the client, so a report can only ever be attributed to the caller's own
 * live sitting.
 */
questionsRouter.post(
  '/:id/exam-violation',
  requireAuth,
  requirePermission('practice'),
  violationLimiter,
  validate(z.object({ type: z.enum(['tab_hidden', 'window_blur', 'fullscreen_lost']) })),
  async (req, res, next) => {
    try {
      const question = await findQuestionByPublicId(req.params.id);
      if (!question) return res.status(404).json({ error: 'Question not found.' });

      const outcome = await recordViolation({ userId: req.user.id, questionId: question.id, type: req.body.type });
      // No live sitting to attach it to isn't an error worth surfacing -- the
      // client fires this best-effort and does not need to react either way.
      if (!outcome) return res.json({ recorded: false, count: 0, max: MAX_VIOLATIONS, warningsLeft: MAX_VIOLATIONS, terminated: false });

      // The third one ends the sitting. Grade what was on screen at that
      // moment, so the student is marked on the work they actually did.
      // Only the request that actually closed the sitting grades it, so two
      // violation reports racing past the limit cannot create two submissions.
      const { endedNow, ...publicOutcome } = outcome;
      let result = null;
      if (endedNow) result = await gradeSnapshot({ user: req.user, question });

      return res.json({
        recorded: true,
        ...publicOutcome,
        ...(outcome.terminated
          ? { finalScore: result?.score ?? null, finalVerdict: result?.verdict ?? null, submissionId: result?.submissionId ?? null }
          : {}),
      });
    } catch (err) {
      return next(err);
    }
  },
);

/**
 * POST /api/questions/:id/exam-snapshot — the editor's current contents.
 *
 * Pushed periodically while a sitting runs so that an attempt proctoring ends
 * can still be graded on the candidate's work rather than on nothing.
 */
questionsRouter.post(
  '/:id/exam-snapshot',
  requireAuth,
  requirePermission('practice'),
  validate(z.object({ language: z.string().max(40), code: z.string().max(200_000) })),
  async (req, res, next) => {
    try {
      const question = await findQuestionByPublicId(req.params.id);
      if (!question) return res.status(404).json({ error: 'Question not found.' });
      const saved = await saveSnapshot({
        userId: req.user.id, questionId: question.id, language: req.body.language, code: req.body.code,
      });
      res.json({ saved });
    } catch (err) {
      next(err);
    }
  },
);

/** POST /api/questions/:id/exam-end — the candidate chose to end the sitting. */
questionsRouter.post('/:id/exam-end', requireAuth, requirePermission('practice'), async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.params.id);
    if (!question) return res.status(404).json({ error: 'Question not found.' });
    await endAttempt({ userId: req.user.id, questionId: question.id, reason: 'student_ended' });
    res.json({ attempt: await attemptStatusFor(req.user.id, question.id) });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/questions/:id/solution-diversity — how other solvers approached
 * this problem, structurally. Only available once the requester has solved
 * it themselves: this is meant to be compared against after solving, not
 * browsed as a hint beforehand.
 */
questionsRouter.get('/:id/solution-diversity', requireAuth, async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.params.id);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    const solvedByMe = await db.get(
      "SELECT 1 FROM submissions WHERE user_id = ? AND question_id = ? AND verdict = 'Accepted'",
      req.user.id,
      question.id,
    );
    if (!solvedByMe) {
      return res.status(403).json({ error: 'Solve this problem first to see how others approached it.' });
    }

    res.json(await solutionDiversityFor(question.id));
  } catch (err) {
    next(err);
  }
});

const revealedCount = async (userId, questionId) =>
  (await db.get('SELECT revealed FROM hint_reveals WHERE user_id = ? AND question_id = ?', userId, questionId))
    ?.revealed ?? 0;

/**
 * POST /api/questions/:id/hint — reveal the next hint.
 *
 * Hints are deliberately served one at a time and in order. They are written
 * to escalate: a nudge toward the right idea, then the specific trap that
 * catches most people, then the shape of the solution. Handing over all three
 * at once would skip the part where the student thinks.
 */
questionsRouter.post('/:id/hint', requireAuth, async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.params.id);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    if (!(await canAccessQuestion(question, req.user.id))) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    // Hints are a practice aid. During a live timed assignment they would be an
    // answer key, so they are withheld until the window closes.
    const timed = await timedAssignmentFor(req.user.id, question.id);
    if (timed?.startedAt && !timed.expired) {
      return res.status(403).json({
        error: 'Hints are not available during a timed assignment.',
        code: 'hints_locked_during_test',
      });
    }

    const hints = hintsFor(question);
    if (hints.length === 0) {
      return res.status(404).json({
        error: 'This problem has no authored hints.',
        code: 'no_hints',
      });
    }

    const already = await revealedCount(req.user.id, question.id);
    if (already >= hints.length) {
      return res.json({ total: hints.length, revealed: already, texts: hints, exhausted: true });
    }

    const next = already + 1;
    await db.run(
      `INSERT INTO hint_reveals (user_id, question_id, revealed, updated_at)
       VALUES (?, ?, ?, NOW())
       ON CONFLICT(user_id, question_id) DO UPDATE SET revealed = EXCLUDED.revealed, updated_at = EXCLUDED.updated_at`,
      req.user.id,
      question.id,
      next,
    );

    return res.json({
      total: hints.length,
      revealed: next,
      texts: hints.slice(0, next),
      exhausted: next >= hints.length,
    });
  } catch (err) {
    return next(err);
  }
});
