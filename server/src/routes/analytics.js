import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db, TOPICS, DIFFICULTIES, topicName, logActivity } from '../db/index.js';
import {
  requireAuth, publicUser, hashPasswordAsync, verifyPasswordAsync, revokeTokens, signToken,
} from '../auth/index.js';
import { validate } from './validate.js';
import { fullSkillProfile } from '../analytics/skill.js';
import { languageIds } from '../execution/languages.js';
import { VERDICT } from '../evaluation/scoring.js';
import { config } from '../config.js';
import { debuggingSkillFor } from '../analytics/debuggingSkill.js';
import { confidenceCalibrationFor } from '../analytics/confidenceCalibration.js';

export const analyticsRouter = Router();

/**
 * Every figure below is computed from the submissions table. Nothing here is
 * estimated, seeded, or filled in with a placeholder — a user with no
 * submissions sees zeros and empty series, which is the honest answer.
 */

const round1 = (n) => (n == null ? null : Math.round(Number(n) * 10) / 10);

export async function summaryFor(userId) {
  const totals = await db.get(
    `SELECT COUNT(*)                            AS submissions,
            COUNT(DISTINCT question_id)         AS attempted,
            AVG(score)                          AS avg_score,
            MAX(score)                          AS best_score,
            AVG(max_time_ms)                    AS avg_time_ms,
            SUM(CASE WHEN verdict = ? THEN 1 ELSE 0 END) AS accepted_submissions
     FROM submissions WHERE user_id = ? AND is_repeat = 0`,
    VERDICT.ACCEPTED,
    userId,
  );

  const solved = (
    await db.get(
      'SELECT COUNT(DISTINCT question_id) AS n FROM submissions WHERE user_id = ? AND verdict = ?',
      userId,
      VERDICT.ACCEPTED,
    )
  ).n;

  const testTotals = await db.get(
    'SELECT SUM(passed_count) AS passed, SUM(total_count) AS total FROM submissions WHERE user_id = ?',
    userId,
  );

  const submissions = totals.submissions ?? 0;

  return {
    submissions,
    problemsAttempted: totals.attempted ?? 0,
    problemsSolved: solved,
    averageScore: round1(totals.avg_score) ?? 0,
    bestScore: round1(totals.best_score) ?? 0,
    // Share of submissions that were fully accepted.
    successRate: submissions ? round1((totals.accepted_submissions / submissions) * 100) : 0,
    // Share of individual test cases passed across every submission.
    accuracy: testTotals.total ? round1((testTotals.passed / testTotals.total) * 100) : 0,
    averageExecutionMs: Math.round(totals.avg_time_ms ?? 0),
    currentStreak: await currentStreak(userId),
  };
}

/** Consecutive days (ending today or yesterday) with at least one submission. */
async function currentStreak(userId) {
  const days = (
    await db.all(
      "SELECT DISTINCT to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS d FROM submissions WHERE user_id = ? ORDER BY d DESC LIMIT 400",
      userId,
    )
  ).map((r) => r.d);

  if (days.length === 0) return 0;

  const DAY = 86_400_000;
  const today = new Date(new Date().toISOString().slice(0, 10)).getTime();
  const newest = new Date(days[0]).getTime();
  // A gap of more than one day means the streak is already broken.
  if (today - newest > DAY) return 0;

  let streak = 1;
  for (let i = 1; i < days.length; i += 1) {
    const prev = new Date(days[i - 1]).getTime();
    const cur = new Date(days[i]).getTime();
    if (prev - cur === DAY) streak += 1;
    else break;
  }
  return streak;
}

export async function byTopic(userId) {
  const rows = await db.all(
    `SELECT topic_slug,
            COUNT(*) AS attempts,
            SUM(CASE WHEN is_repeat = 0 THEN 1 ELSE 0 END) AS attempts_counted,
            AVG(score) AS avg_score,
            MAX(score) AS best_score,
            COUNT(DISTINCT CASE WHEN verdict = ? THEN question_id END) AS solved
     FROM submissions WHERE user_id = ? GROUP BY topic_slug`,
    VERDICT.ACCEPTED,
    userId,
  );

  const profiles = new Map(
    (await db.all('SELECT topic_slug, proficiency FROM skill_profiles WHERE user_id = ?', userId)).map((p) => [
      p.topic_slug,
      p.proficiency,
    ]),
  );

  return rows.map((r) => ({
    topic: r.topic_slug,
    name: topicName(r.topic_slug),
    attempts: r.attempts,
    // Repeats are spaced-repetition practice, deliberately left out of the
    // headline totals; this is the figure that adds up to summary.submissions.
    attemptsCounted: r.attempts_counted ?? r.attempts,
    solved: r.solved,
    averageScore: round1(r.avg_score),
    bestScore: round1(r.best_score),
    proficiency: round1(profiles.get(r.topic_slug)),
  }));
}

async function byDifficulty(userId) {
  const rows = await db.all(
    `SELECT difficulty,
            COUNT(*) AS attempts,
            SUM(CASE WHEN is_repeat = 0 THEN 1 ELSE 0 END) AS attempts_counted,
            AVG(score) AS avg_score,
            COUNT(DISTINCT CASE WHEN verdict = ? THEN question_id END) AS solved
     FROM submissions WHERE user_id = ? GROUP BY difficulty`,
    VERDICT.ACCEPTED,
    userId,
  );

  const map = new Map(rows.map((r) => [r.difficulty, r]));
  return DIFFICULTIES.map((d) => {
    const r = map.get(d);
    return {
      difficulty: d,
      attempts: r?.attempts ?? 0,
      attemptsCounted: r?.attempts_counted ?? r?.attempts ?? 0,
      solved: r?.solved ?? 0,
      averageScore: round1(r?.avg_score) ?? 0,
    };
  });
}

async function scoreProgression(userId, limit = 40) {
  return (
    await db.all(
      `SELECT public_id, question_title, topic_slug, difficulty, score, verdict, submitted_at, is_repeat
       FROM submissions WHERE user_id = ? ORDER BY submitted_at DESC, id DESC LIMIT ?`,
      userId,
      limit,
    )
  )
    .reverse()
    .map((s, i) => ({
      index: i + 1,
      id: s.public_id,
      title: s.question_title,
      topic: s.topic_slug,
      difficulty: s.difficulty,
      score: s.score,
      verdict: s.verdict,
      at: s.submitted_at,
      isRepeat: Boolean(s.is_repeat),
    }));
}

async function activityByDay(userId, days = 30) {
  const rows = await db.all(
    `SELECT to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
            COUNT(*) AS submissions,
            COUNT(DISTINCT CASE WHEN verdict = ? THEN question_id END) AS solved,
            AVG(score) AS avg_score,
            AVG(max_time_ms) AS avg_time_ms
     FROM submissions
     WHERE user_id = ? AND submitted_at >= CURRENT_DATE - (?::int * INTERVAL '1 day')
     GROUP BY day ORDER BY day`,
    VERDICT.ACCEPTED,
    userId,
    days,
  );

  return rows.map((r) => ({
    day: r.day,
    submissions: r.submissions,
    solved: r.solved,
    averageScore: round1(r.avg_score),
    averageTimeMs: Math.round(r.avg_time_ms ?? 0),
  }));
}

/**
 * Histogram of submission scores, in fixed 20-point buckets.
 *
 * Scores are fractional (a weighted suite gives 13.33 or 20.5), so the
 * buckets are half-open: (20, 40] rather than 21-40. Integer ranges silently
 * dropped every score between 20 and 21, 40 and 41, and so on — those
 * submissions appeared in no bucket at all.
 */
export async function scoreDistribution(userId) {
  const buckets = [
    { label: '0-20', min: -Infinity, max: 20 },
    { label: '21-40', min: 20, max: 40 },
    { label: '41-60', min: 40, max: 60 },
    { label: '61-80', min: 60, max: 80 },
    { label: '81-100', min: 80, max: Infinity },
  ];
  // Repeats of identical code are excluded: resubmitting the same solution
  // would otherwise pile up in one bucket and skew the shape.
  const rows = await db.all('SELECT score FROM submissions WHERE user_id = ? AND is_repeat = 0', userId);
  return buckets.map((b) => ({
    bucket: b.label,
    count: rows.filter((r) => r.score > b.min && r.score <= b.max).length,
  }));
}

/** One point per submission: execution time vs peak memory, for spotting inefficient solutions. */
async function efficiencyPoints(userId, limit = 200) {
  return (
    await db.all(
      `SELECT question_title, verdict, score, max_time_ms, max_memory_kb
       FROM submissions WHERE user_id = ? ORDER BY submitted_at DESC, id DESC LIMIT ?`,
      userId,
      limit,
    )
  ).map((r) => ({
    title: r.question_title,
    verdict: r.verdict,
    score: r.score,
    timeMs: r.max_time_ms ?? 0,
    memoryKb: r.max_memory_kb ?? 0,
    // 0 means the host could not sample peak memory, not that the program
    // used none. The submission page already says "not measured"; the graph
    // has to agree with it rather than plotting a misleading zero.
    memorySampled: (r.max_memory_kb ?? 0) > 0,
  }));
}

/** Pass vs fail counts per test category, across every submission — the positive complement to failureCategories. */
async function categoryBreakdown(userId) {
  const rows = await db.all(
    `SELECT e.category,
            SUM(CASE WHEN e.status = 'passed' THEN 1 ELSE 0 END) AS passed,
            SUM(CASE WHEN e.status != 'passed' THEN 1 ELSE 0 END) AS failed
     FROM evaluation_results e JOIN submissions s ON s.id = e.submission_id
     WHERE s.user_id = ? GROUP BY e.category`,
    userId,
  );
  return rows.map((r) => ({
    category: r.category,
    passed: r.passed,
    failed: r.failed,
    total: r.passed + r.failed,
    passRate: r.passed + r.failed ? round1((r.passed / (r.passed + r.failed)) * 100) : 0,
  }));
}

/** Difficulty of each submission across the timeline, to see whether harder problems are being attempted over time. */
async function difficultyTrend(userId, limit = 100) {
  const rank = { easy: 1, medium: 2, hard: 3 };
  return (
    await db.all(
      `SELECT public_id, difficulty, score, verdict, submitted_at
       FROM submissions WHERE user_id = ? ORDER BY submitted_at ASC, id ASC LIMIT ?`,
      userId,
      limit,
    )
  ).map((r, i) => ({
    index: i + 1,
    id: r.public_id,
    difficulty: r.difficulty,
    difficultyRank: rank[r.difficulty] ?? 1,
    score: r.score,
    verdict: r.verdict,
    at: r.submitted_at,
  }));
}

export async function recentSubmissions(userId, limit = 10) {
  return (
    await db.all(
      `SELECT s.public_id, s.question_title, s.topic_slug, s.difficulty, s.language,
              s.verdict, s.score, s.passed_count, s.total_count, s.submitted_at, s.is_repeat, q.public_id AS question_public_id
       FROM submissions s JOIN questions q ON q.id = s.question_id
       WHERE s.user_id = ? ORDER BY s.submitted_at DESC, s.id DESC LIMIT ?`,
      userId,
      limit,
    )
  ).map((s) => ({
    id: s.public_id,
    questionId: s.question_public_id,
    title: s.question_title,
    topic: s.topic_slug,
    difficulty: s.difficulty,
    language: s.language,
    verdict: s.verdict,
    score: s.score,
    passed: s.passed_count,
    total: s.total_count,
    at: s.submitted_at,
  }));
}

/**
 * Spaced-revision reminders.
 *
 * Not a spaced-repetition ALGORITHM in the SM-2 sense — just a deterministic
 * rule: a solved problem is "due for review" once a week has passed since
 * the last time it was Accepted and it hasn't been solved again since. That
 * is explicit and easy to explain, consistent with this platform's house
 * rule of never dressing up a simple heuristic as more than it is.
 */
const REVIEW_AFTER_DAYS = 7;

export async function dueForReview(userId, limit = 8) {
  return (
    await db.all(
      `SELECT s.question_id, q.public_id, q.title AS question_title, q.topic_slug, q.difficulty,
              MAX(s.submitted_at) AS last_solved_at,
              CAST(FLOOR(EXTRACT(EPOCH FROM (NOW() - MAX(s.submitted_at))) / 86400.0) AS INTEGER) AS days_since
       FROM submissions s JOIN questions q ON q.id = s.question_id
       WHERE s.user_id = ? AND s.verdict = 'Accepted'
       GROUP BY s.question_id, q.id
       HAVING EXTRACT(EPOCH FROM (NOW() - MAX(s.submitted_at))) / 86400.0 >= ?
       ORDER BY last_solved_at ASC
       LIMIT ?`,
      userId,
      REVIEW_AFTER_DAYS,
      limit,
    )
  ).map((r) => ({
    questionId: r.public_id,
    title: r.question_title,
    topic: r.topic_slug,
    difficulty: r.difficulty,
    lastSolvedAt: r.last_solved_at,
    daysSinceSolved: r.days_since,
  }));
}

/** GET /api/dashboard */
analyticsRouter.get('/dashboard', requireAuth, async (req, res, next) => {
  try {
    const [summary, topicPerformance, difficultyPerformance, prog, activity, recent, due] = await Promise.all([
      summaryFor(req.user.id),
      byTopic(req.user.id),
      byDifficulty(req.user.id),
      scoreProgression(req.user.id),
      activityByDay(req.user.id),
      recentSubmissions(req.user.id),
      dueForReview(req.user.id),
    ]);
    res.json({
      user: publicUser(req.user),
      summary,
      topicPerformance,
      difficultyPerformance,
      scoreProgression: prog,
      activity,
      recentSubmissions: recent,
      dueForReview: due,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/performance — deeper analytics plus the skill breakdown. */
analyticsRouter.get('/performance', requireAuth, async (req, res, next) => {
  try {
    const [
      skill,
      byLanguageRows,
      verdictRows,
      failureRows,
      summary,
      topicPerformance,
      difficultyPerformance,
      prog,
      activity,
      calendar,
      dist,
      efficiency,
      catBreakdown,
      diffTrend,
      debugging,
      confidenceCal,
    ] = await Promise.all([
      fullSkillProfile(req.user.id),
      db.all(
        `SELECT language, COUNT(*) AS attempts, AVG(score) AS avg_score, AVG(max_time_ms) AS avg_time_ms
         FROM submissions WHERE user_id = ? GROUP BY language`,
        req.user.id,
      ),
      db.all('SELECT verdict, COUNT(*) AS n FROM submissions WHERE user_id = ? GROUP BY verdict', req.user.id),
      db.all(
        `SELECT e.category, e.status, COUNT(*) AS n
         FROM evaluation_results e JOIN submissions s ON s.id = e.submission_id
         WHERE s.user_id = ? AND e.status != 'passed'
         GROUP BY e.category, e.status ORDER BY n DESC`,
        req.user.id,
      ),
      summaryFor(req.user.id),
      byTopic(req.user.id),
      byDifficulty(req.user.id),
      scoreProgression(req.user.id, 100),
      activityByDay(req.user.id, 90),
      activityByDay(req.user.id, 365),
      scoreDistribution(req.user.id),
      efficiencyPoints(req.user.id),
      categoryBreakdown(req.user.id),
      difficultyTrend(req.user.id),
      debuggingSkillFor(req.user.id),
      confidenceCalibrationFor(req.user.id),
    ]);

    res.json({
      summary,
      skill: {
        level: req.user.skill_level,
        strong: skill.strong,
        average: skill.average,
        weak: skill.weak,
        unattempted: skill.unattempted,
        topics: skill.topics,
      },
      topicPerformance,
      difficultyPerformance,
      scoreProgression: prog,
      activity,
      calendar,
      byLanguage: byLanguageRows.map((r) => ({
        language: r.language,
        attempts: r.attempts,
        averageScore: round1(r.avg_score),
        averageTimeMs: Math.round(r.avg_time_ms ?? 0),
      })),
      verdictBreakdown: verdictRows.map((r) => ({ verdict: r.verdict, count: r.n })),
      failureCategories: failureRows.map((r) => ({ category: r.category, status: r.status, count: r.n })),
      scoreDistribution: dist,
      efficiency,
      categoryBreakdown: catBreakdown,
      difficultyTrend: diffTrend,
      debugging,
      confidenceCalibration: confidenceCal,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/profile */
analyticsRouter.get('/profile', requireAuth, async (req, res, next) => {
  try {
    const [summary, skill] = await Promise.all([summaryFor(req.user.id), fullSkillProfile(req.user.id)]);
    res.json({
      user: publicUser(req.user),
      summary,
      skill,
    });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/profile */
analyticsRouter.patch(
  '/profile',
  requireAuth,
  validate(
    z.object({
      displayName: z.string().min(1).max(80).optional(),
      preferredLanguage: z.enum(languageIds()).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const { displayName, preferredLanguage } = req.body;
      if (displayName) {
        await db.run('UPDATE users SET display_name = ? WHERE id = ?', displayName, req.user.id);
      }
      if (preferredLanguage) {
        await db.run('UPDATE users SET preferred_language = ? WHERE id = ?', preferredLanguage, req.user.id);
      }
      const user = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
      res.json({ user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/profile/password — change your own password.
 *
 * Requires the current password even though the caller is already
 * authenticated: a bearer token can be left behind in a shared browser or
 * copied from an old session, and the current password is the one proof
 * that whoever is sitting at the keyboard right now actually knows it.
 */
const passwordChangeLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many password attempts in a short time. Please wait a moment.' },
});

analyticsRouter.post(
  '/profile/password',
  requireAuth,
  passwordChangeLimiter,
  validate(
    z.object({
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(200),
    }),
  ),
  async (req, res, next) => {
    try {
      if (!(await verifyPasswordAsync(req.body.currentPassword, req.user.password_hash))) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      await db.run(
        'UPDATE users SET password_hash = ? WHERE id = ?',
        await hashPasswordAsync(req.body.newPassword),
        req.user.id,
      );
      // Every OTHER session (an old tab, a shared browser) ends now; this one
      // gets a fresh token so the user who just changed it stays signed in.
      await revokeTokens(req.user.id);
      await logActivity(req.user.id, 'auth.password_changed', {});
      const fresh = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
      res.json({ ok: true, token: signToken(fresh) });
    } catch (err) {
      next(err);
    }
  },
);

/** GET /api/meta — static vocabulary the client needs to render filters. */
analyticsRouter.get('/meta', (req, res) => {
  res.json({ topics: TOPICS, difficulties: DIFFICULTIES });
});
