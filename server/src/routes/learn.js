import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { requireAuth } from '../auth/index.js';
import { validate } from './validate.js';
import { MODULES } from '../learn/curriculum.js';
import {
  ensureQuizReady, quizForStudent, quizProgress, gradeQuizAnswer,
} from '../learn/quizLoader.js';

export const learnRouter = Router();

/**
 * GET /api/learn — the learning path with this user's real progress.
 *
 * Progress is derived from the submissions table, exactly like every other
 * figure in the product. A module reports what is solved, what has been
 * attempted without success, and what has not been started; nothing is
 * estimated and a new user sees honest zeros.
 */
learnRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    // One query for every problem the path mentions, with this user's standing
    // on each. Titles are unique within the bank.
    const rows = await db.all(
      `SELECT q.public_id, q.title, q.topic_slug, q.difficulty, q.tier,
              (SELECT COUNT(*)    FROM submissions s WHERE s.question_id = q.id AND s.user_id = ?) AS attempts,
              (SELECT MAX(s.score) FROM submissions s WHERE s.question_id = q.id AND s.user_id = ?) AS best_score
       FROM questions q
       WHERE q.source = 'bank'`,
      req.user.id,
      req.user.id,
    );

    const byTitle = new Map(rows.map((r) => [r.title, r]));
    const quiz = await quizProgress(req.user.id);

  const modules = MODULES.map((m) => {
    // A title with no row yet (bank still seeding) is omitted rather than
    // rendered as a dead link.
    const problems = m.problems
      .map((title) => byTitle.get(title))
      .filter(Boolean)
      .map((r) => ({
        id: r.public_id,
        title: r.title,
        topic: r.topic_slug,
        difficulty: r.difficulty,
        attempts: r.attempts,
        bestScore: r.best_score,
        solved: r.best_score != null && r.best_score >= 100,
        status:
          r.best_score != null && r.best_score >= 100
            ? 'solved'
            : r.attempts > 0
              ? 'attempted'
              : 'not_started',
      }));

    const solved = problems.filter((p) => p.solved).length;
    return {
      id: m.id,
      title: m.title,
      goal: m.goal,
      concept: m.concept,
      problems,
      solved,
      total: problems.length,
      percent: problems.length ? Math.round((solved / problems.length) * 100) : 0,
      complete: problems.length > 0 && solved === problems.length,
      quiz: quiz[m.id] ?? { total: 0, correct: 0 },
    };
  });

  // The recommendation is the first unsolved problem in path order. That keeps
  // "what should I do next" a single click rather than a judgement call, while
  // leaving every module open to anyone who wants to jump ahead.
  let next = null;
  for (const m of modules) {
    const candidate = m.problems.find((p) => !p.solved);
    if (candidate) {
      next = { moduleId: m.id, moduleTitle: m.title, ...candidate };
      break;
    }
  }

  const totalProblems = modules.reduce((n, m) => n + m.total, 0);
  const totalSolved = modules.reduce((n, m) => n + m.solved, 0);

  res.json({
    modules,
    next,
    summary: {
      totalProblems,
      totalSolved,
      percent: totalProblems ? Math.round((totalSolved / totalProblems) * 100) : 0,
      modulesComplete: modules.filter((m) => m.complete).length,
      moduleCount: modules.length,
      quizTotal: modules.reduce((n, m) => n + m.quiz.total, 0),
      quizCorrect: modules.reduce((n, m) => n + m.quiz.correct, 0),
      // Everything this student has solved, on the path or not. Without it the
      // path counters look frozen to anyone practising off-path problems --
      // they solve seven things and the card still reads 1/40, which is
      // correct but indistinguishable from a broken counter.
      overallSolved: (
        await db.get(
          "SELECT COUNT(DISTINCT question_id) AS n FROM submissions WHERE user_id = ? AND verdict = 'Accepted'",
          req.user.id,
        )
      ).n,
    },
  });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/learn/:moduleId/quiz — understanding checks for one module.
 *
 * Answers are not included for items the student has not answered yet, so the
 * correct answer is never sitting in the page waiting to be read out of the
 * DOM. Same discipline as hidden tests.
 */
learnRouter.get('/:moduleId/quiz', requireAuth, async (req, res, next) => {
  try {
    if (!MODULES.some((m) => m.id === req.params.moduleId)) {
      return res.status(404).json({ error: 'Unknown module.' });
    }
    await ensureQuizReady();
    return res.json({ items: await quizForStudent(req.user.id, req.params.moduleId) });
  } catch (err) {
    return next(err);
  }
});

/** POST /api/learn/quiz/:itemId — commit an answer and get it graded. */
learnRouter.post(
  '/quiz/:itemId',
  requireAuth,
  validate(z.object({ answer: z.string().max(4000) })),
  async (req, res, next) => {
    try {
      const graded = await gradeQuizAnswer({
        userId: req.user.id,
        publicId: req.params.itemId,
        given: req.body.answer,
      });
      if (!graded) return res.status(404).json({ error: 'Question not found.' });
      return res.json(graded);
    } catch (err) {
      return next(err);
    }
  },
);
