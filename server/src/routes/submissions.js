import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { hasAnthropicKey } from '../config.js';
import { requireAuth } from '../auth/index.js';
import { validate, validateQuery } from './validate.js';
import { reviewSubmission } from '../questions/anthropic.js';
import { buildApproachReview, buildWorkedSolution, analyzeCode } from '../evaluation/tutor.js';
import { findCounterexample } from '../evaluation/counterexample.js';
import { buildComprehensionCheck, referenceOutputFor } from '../evaluation/comprehensionCheck.js';
import { normaliseOutput } from '../evaluation/compare.js';
import rateLimit from 'express-rate-limit';
import { timedAssignmentFor } from '../questions/instructorAuthor.js';
import { config } from '../config.js';

export const submissionsRouter = Router();

const listRow = (s) => ({
  id: s.public_id,
  questionId: s.question_public_id,
  questionTitle: s.question_title,
  topic: s.topic_slug,
  difficulty: s.difficulty,
  language: s.language,
  submittedAt: s.submitted_at,
  verdict: s.verdict,
  score: s.score,
  passed: s.passed_count,
  failed: s.failed_count,
  total: s.total_count,
  maxTimeMs: s.max_time_ms,
  maxMemoryKb: s.max_memory_kb,
  // Shown but not counted: identical to an earlier submission.
  isRepeat: Boolean(s.is_repeat),
});

/** GET /api/submissions */
submissionsRouter.get(
  '/',
  requireAuth,
  validateQuery(
    z.object({
      limit: z.coerce.number().int().min(1).max(200).default(50),
      offset: z.coerce.number().int().min(0).default(0),
      topic: z.string().optional(),
      verdict: z.string().optional(),
      questionId: z.string().optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const { limit, offset, topic, verdict, questionId } = req.validatedQuery;
      const where = ['s.user_id = ?'];
      const params = [req.user.id];
      if (topic) {
        where.push('s.topic_slug = ?');
        params.push(topic);
      }
      if (verdict) {
        where.push('s.verdict = ?');
        params.push(verdict);
      }
      if (questionId) {
        where.push('q.public_id = ?');
        params.push(questionId);
      }

      const rows = await db.all(
        `SELECT s.*, q.public_id AS question_public_id
         FROM submissions s
         JOIN questions q ON q.id = s.question_id
         WHERE ${where.join(' AND ')}
         ORDER BY s.submitted_at DESC, s.id DESC
         LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      );

      const total = (await db.get('SELECT COUNT(*) AS n FROM submissions WHERE user_id = ?', req.user.id)).n;

      res.json({ submissions: rows.map(listRow), total, limit, offset });
    } catch (err) {
      next(err);
    }
  },
);

/** GET /api/submissions/:id — full detail, including the code that was sent. */
submissionsRouter.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const s = await db.get(
      `SELECT s.*, q.public_id AS question_public_id, q.time_complexity, q.space_complexity
       FROM submissions s JOIN questions q ON q.id = s.question_id
       WHERE s.public_id = ? AND s.user_id = ?`,
      req.params.id,
      req.user.id,
    );

    if (!s) return res.status(404).json({ error: 'Submission not found.' });

    // Per-test outcomes. Hidden tests report their status and cost only — never
    // their input or expected output.
    const results = (
      await db.all(
        'SELECT ordinal, category, is_hidden, status, weight, time_ms, memory_kb, error_excerpt FROM evaluation_results WHERE submission_id = ? ORDER BY is_hidden, ordinal',
        s.id,
      )
    ).map((r) => ({
      ordinal: r.ordinal,
      category: r.category,
      hidden: Boolean(r.is_hidden),
      status: r.status,
      weight: r.weight,
      timeMs: r.time_ms,
      memoryKb: r.memory_kb,
      errorExcerpt: r.error_excerpt,
    }));

    return res.json({
      submission: {
        ...listRow(s),
        code: s.code,
        totalTimeMs: s.total_time_ms,
        compileOutput: s.compile_output,
        expectedComplexity: { time: s.time_complexity, space: s.space_complexity },
        feedback: s.feedback_json ? JSON.parse(s.feedback_json) : null,
        results,
      },
      // Coaching is always available. With credentials it is model-written; without
      // them it is computed locally from the code structure and the test results.
      reviewAvailable: true,
      reviewSource: hasAnthropicKey() ? 'model' : 'offline',
      aiReviewAvailable: hasAnthropicKey(),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/submissions/:id/review — optional conceptual coaching.
 *
 * A worked solution is only produced when the user explicitly asks for one.
 */
submissionsRouter.post(
  '/:id/review',
  requireAuth,
  validate(z.object({ revealSolution: z.boolean().default(false), comprehensionAnswer: z.string().max(5000).optional() })),
  async (req, res, next) => {
    try {
      const s = await db.get(
        `SELECT s.*, q.title, q.statement, q.input_format, q.output_format, q.topic_slug,
                q.difficulty, q.time_complexity, q.space_complexity,
                q.reference_code, q.reference_language
         FROM submissions s JOIN questions q ON q.id = s.question_id
         WHERE s.public_id = ? AND s.user_id = ?`,
        req.params.id,
        req.user.id,
      );

      if (!s) return res.status(404).json({ error: 'Submission not found.' });

      const feedback = s.feedback_json ? JSON.parse(s.feedback_json) : null;
      if (!feedback) return res.status(409).json({ error: 'This submission has no stored evaluation.' });

      const { revealSolution, comprehensionAnswer } = req.body;

      if (revealSolution) {
        const timed = await timedAssignmentFor(req.user.id, s.question_id);
        if (timed && !timed.expired && s.verdict !== 'Accepted') {
          return res.status(403).json({
            error: 'The worked solution is hidden until this timed assignment ends or you solve it.',
          });
        }
      }

      if (revealSolution) {
        const example = await db.get(
          'SELECT input FROM test_cases WHERE question_id = ? AND is_hidden = 0 ORDER BY ordinal LIMIT 1',
          s.question_id,
        );
        if (example) {
          // Must use the exact same availability test as GET
          // .../comprehension-check (a distinguishing wrong output has to
          // actually exist), not just "does the reference run" -- otherwise
          // a problem GET reports as ungated could still be blocked here
          // with no way for the client to ever answer it.
          const check = await buildComprehensionCheck(
            { reference_code: s.reference_code, reference_language: s.reference_language },
            example.input,
          );
          if (check.available) {
            const correct = await referenceOutputFor(
              { reference_code: s.reference_code, reference_language: s.reference_language },
              example.input,
            );
            const given = comprehensionAnswer != null ? normaliseOutput(comprehensionAnswer) : null;
            if (given !== correct) {
              return res.status(403).json({
                error: 'Answer the comprehension check correctly before viewing the worked solution.',
                requiresComprehensionCheck: true,
              });
            }
          }
        }
      }

      let text = null;
      let source = 'offline';

      if (hasAnthropicKey()) {
        text = await reviewSubmission({
          question: s,
          language: s.language,
          code: s.code,
          feedback,
          revealSolution,
        });
        if (text) source = 'model';
      }

      // No credentials, or the model returned nothing: fall back to the local
      // tutor rather than failing. The reference solution is the authority for
      // a worked solution either way, so this path is not a degraded answer.
      if (!text) {
        const results = (
          await db.all(
            'SELECT category, status, weight, time_ms, memory_kb FROM evaluation_results WHERE submission_id = ?',
            s.id,
          )
        ).map((r) => ({ category: r.category, status: r.status, weight: r.weight, timeMs: r.time_ms, memoryKb: r.memory_kb }));

        text = revealSolution
          ? buildWorkedSolution({ question: s, userCode: s.code, language: s.language, feedback })
          : buildApproachReview({ question: s, language: s.language, code: s.code, feedback, results });
        source = 'offline';
      }

      // Cache it on the submission so re-opening the page does not recompute or re-bill.
      const merged = {
        ...feedback,
        conceptual: text,
        conceptualIncludesSolution: revealSolution,
        conceptualSource: source,
      };
      await db.run('UPDATE submissions SET feedback_json = ? WHERE id = ?', JSON.stringify(merged), s.id);

      return res.json({ conceptual: text, includesSolution: revealSolution, source });
    } catch (err) {
      return next(err);
    }
  },
);

/**
 * GET /api/submissions/:id/comprehension-check — the multiple-choice
 * question the "prove you understand it" gate (see POST .../review above)
 * is checked against. Separate from that POST so the client can show the
 * question before the student commits to an answer; verifying it is always
 * done by re-executing the reference solution, never by trusting anything
 * this GET handed out.
 */
submissionsRouter.get('/:id/comprehension-check', requireAuth, async (req, res, next) => {
  try {
    const s = await loadOwnedSubmissionWithQuestion(req.params.id, req.user.id);
    if (!s) return res.status(404).json({ error: 'Submission not found.' });

    const example = await db.get(
      'SELECT input FROM test_cases WHERE question_id = ? AND is_hidden = 0 ORDER BY ordinal LIMIT 1',
      s.qid,
    );
    if (!example) return res.json({ available: false });

    const check = await buildComprehensionCheck(
      { reference_code: s.reference_code, reference_language: s.reference_language },
      example.input,
    );
    res.json(check);
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/submissions/:id/counterexample
 *
 * Find a small input where this submission disagrees with the reference
 * solution. Running two programs over a dozen cases costs real CPU, so the
 * result is cached on the submission and the route is rate limited.
 */
const counterexampleLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many searches. Please wait a moment.' },
});

submissionsRouter.post('/:id/counterexample', requireAuth, counterexampleLimiter, async (req, res, next) => {
  try {
    const s = await db.get(
      `SELECT s.*, q.generator_code, q.reference_code, q.reference_language, q.id AS qid
       FROM submissions s JOIN questions q ON q.id = s.question_id
       WHERE s.public_id = ? AND s.user_id = ?`,
      req.params.id,
      req.user.id,
    );

    if (!s) return res.status(404).json({ error: 'Submission not found.' });

    const feedback = s.feedback_json ? JSON.parse(s.feedback_json) : null;
    if (feedback?.counterexample) return res.json(feedback.counterexample);

    // Nothing to find when every test already passed.
    if (s.verdict === 'Accepted') {
      return res.status(409).json({ error: 'This submission passed every test, so there is no failing input to find.' });
    }

    const result = await findCounterexample({
      question: { id: s.qid, generator_code: s.generator_code, reference_code: s.reference_code, reference_language: s.reference_language },
      language: s.language,
      code: s.code,
    });

    if (feedback) {
      await db.run('UPDATE submissions SET feedback_json = ? WHERE id = ?', JSON.stringify({ ...feedback, counterexample: result }), s.id);
    }
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

function loadOwnedSubmissionWithQuestion(publicId, userId) {
  return db.get(
    `SELECT s.*, q.id AS qid, q.reference_code, q.reference_language
     FROM submissions s JOIN questions q ON q.id = s.question_id
     WHERE s.public_id = ? AND s.user_id = ?`,
    publicId,
    userId,
  );
}



/**
 * POST /api/submissions/:id/compare-solution — your code next to the
 * reference, with a structural comparison alongside the raw text.
 *
 * Same sensitivity as "show a worked solution": the reference source is
 * only ever sent after an explicit request on a submission the caller owns,
 * never bundled into a passive page load. The structural figures reuse the
 * exact same analysis the offline tutor already computes for its worked
 * solutions -- nothing new is measured, this just gives it a dedicated,
 * visual place to live instead of being folded into a paragraph of prose.
 */
submissionsRouter.post('/:id/compare-solution', requireAuth, async (req, res, next) => {
  try {
    const s = await loadOwnedSubmissionWithQuestion(req.params.id, req.user.id);
    if (!s) return res.status(404).json({ error: 'Submission not found.' });

    // The reference solution must not leak while a timed assignment is live.
    const timed = await timedAssignmentFor(req.user.id, s.question_id);
    if (timed && !timed.expired && s.verdict !== 'Accepted') {
      return res.status(403).json({ error: 'The reference solution is hidden until this timed assignment ends or you solve it.' });
    }

    const yourAnalysis = analyzeCode({ code: s.code, language: s.language });
    const referenceAnalysis = analyzeCode({ code: s.reference_code, language: s.reference_language });

    return res.json({
      yourCode: s.code,
      yourLanguage: s.language,
      referenceCode: s.reference_code,
      referenceLanguage: s.reference_language,
      sameLanguage: s.language === s.reference_language,
      yourAnalysis,
      referenceAnalysis,
    });
  } catch (err) {
    return next(err);
  }
});
