import { awardBadges } from '../engagement/index.js';
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import { requireAuth } from '../auth/index.js';
import { validate } from './validate.js';
import { findQuestionByPublicId } from '../questions/generator.js';
import { canAccessQuestion, timedAssignmentFor } from '../questions/instructorAuthor.js';
import { attemptIsOver } from '../exam/watermark.js';
import { explainError } from '../evaluation/explainError.js';
import { probeComplexity } from '../evaluation/sizeProbe.js';
import { traceExecution } from '../evaluation/trace.js';
import {
  runVisibleTests, submitSolution, screen, runCustomInput, MAX_CUSTOM_INPUT_BYTES,
} from '../evaluation/evaluate.js';
import { enqueueJob, pollJob, buildRunResponse } from '../evaluation/gradingQueue.js';
import { languageIds, toolchainAvailability, getLanguage } from '../execution/languages.js';

export const codeRouter = Router();

const executionLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxRuns,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many executions. Please wait a moment before trying again.' },
});

const payload = z.object({
  questionId: z.string().min(1).max(64),
  language: z.enum(languageIds()),
  code: z.string().min(1).max(100_000),
  // true: answer 202 with a job id at once and run in the shared queue (the
  // web client does this). Absent/false: run inside the request, as before.
  async: z.boolean().optional(),
});

// Submitting optionally carries a self-rated confidence (1-5): "how sure are
// you this passes?" Asked only at submit time, never at run, since it is
// meant to be compared against a real verdict, not a sample-test peek.
const submitPayload = payload.extend({ confidence: z.number().int().min(1).max(5).optional() });

/** Reject languages with no toolchain on this host before we spawn anything. */
function assertRunnable(language) {
  const availability = toolchainAvailability();
  if (!availability[language]?.available) {
    const err = new Error(
      `${getLanguage(language)?.label ?? language} is not available on this server — its toolchain is not installed.`,
    );
    err.status = 409;
    throw err;
  }
}

/** POST /api/code/run — visible tests only, nothing persisted, nothing scored. */
codeRouter.post('/run', requireAuth, executionLimiter, validate(payload), async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.body.questionId);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    if (!(await canAccessQuestion(question, req.user.id))) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    assertRunnable(req.body.language);

    const screened = screen(req.body.language, req.body.code);
    if (!screened.ok) return res.status(400).json({ error: screened.reason });

    if (req.body.async) {
      const jobId = await enqueueJob({
        kind: 'run',
        userId: req.user.id,
        questionPublicId: req.body.questionId,
        language: req.body.language,
        code: req.body.code,
      });
      return res.status(202).json({ jobId, status: 'queued' });
    }

    const result = await runVisibleTests({
      question,
      language: req.body.language,
      code: req.body.code,
    });
    return res.json(buildRunResponse(result));
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/code/run-custom — run once against input the user typed.
 *
 * Deliberately not tied to a question: the point is to try the program on
 * whatever input you are puzzled by, including input no test uses. Nothing is
 * compared, scored or persisted, but the sandbox limits are identical to a
 * submission's so the behaviour matches what grading would see.
 */
const customPayload = z.object({
  language: z.enum(languageIds()),
  code: z.string().min(1).max(100_000),
  input: z.string().max(MAX_CUSTOM_INPUT_BYTES).default(''),
});

codeRouter.post('/run-custom', requireAuth, executionLimiter, validate(customPayload), async (req, res, next) => {
  try {
    assertRunnable(req.body.language);

    const screened = screen(req.body.language, req.body.code);
    if (!screened.ok) return res.status(400).json({ error: screened.reason });

    const result = await runCustomInput({
      language: req.body.language,
      code: req.body.code,
      input: req.body.input,
    });

    return res.json({
      ...result,
      errorExplanation: explainError(result.compiled ? result.stderr : result.compileOutput),
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * POST /api/code/trace — step-through execution trace, Python only.
 *
 * Shows every line executed and the local variables at that point, including
 * recursion depth. A debugging aid on the student's own code and input, like
 * run-custom: nothing is compared, scored or persisted. Rate limited and
 * screened the same way, since it still executes submitted code.
 */
const tracePayload = z.object({
  language: z.literal('python'),
  code: z.string().min(1).max(100_000),
  input: z.string().max(MAX_CUSTOM_INPUT_BYTES).default(''),
});

codeRouter.post('/trace', requireAuth, executionLimiter, validate(tracePayload), async (req, res, next) => {
  try {
    assertRunnable('python');

    const screened = screen('python', req.body.code);
    if (!screened.ok) return res.status(400).json({ error: screened.reason });

    const result = await traceExecution({ code: req.body.code, input: req.body.input });
    if (!result.ok) {
      return res.status(409).json({ error: result.detail ?? 'This code could not be traced.', reason: result.reason });
    }
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});


/**
 * POST /api/code/complexity — time the student's own code at a ladder of
 * input sizes drawn from the problem's generator.
 *
 * Purely a timing exploration: it says nothing about correctness, and is
 * never persisted or scored. Rate limited the same as run/submit, since it
 * executes the student's code several times in a row.
 */
const complexityPayload = z.object({
  questionId: z.string().min(1).max(64),
  language: z.enum(languageIds()),
  code: z.string().min(1).max(100_000),
});

codeRouter.post('/complexity', requireAuth, executionLimiter, validate(complexityPayload), async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.body.questionId);
    if (!question) return res.status(404).json({ error: 'Question not found.' });
    if (!(await canAccessQuestion(question, req.user.id))) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    assertRunnable(req.body.language);
    const screened = screen(req.body.language, req.body.code);
    if (!screened.ok) return res.status(400).json({ error: screened.reason });

    const result = await probeComplexity({ question, language: req.body.language, code: req.body.code });
    if (!result.ok) {
      return res.status(409).json({ error: result.detail ?? 'A complexity curve could not be produced for this problem.', reason: result.reason });
    }
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

/** POST /api/code/submit — full suite, scored, persisted. */
codeRouter.post('/submit', requireAuth, executionLimiter, validate(submitPayload), async (req, res, next) => {
  try {
    const question = await findQuestionByPublicId(req.body.questionId);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    if (!(await canAccessQuestion(question, req.user.id))) {
      return res.status(404).json({ error: 'Question not found.' });
    }

    // A timed assignment's window is enforced here, at the one place a
    // submission actually gets graded -- not at /run, where trying things
    // out against the sample tests should stay free even once time is up.
    const timed = await timedAssignmentFor(req.user.id, question.id);
    // A sitting proctoring has ended, or the candidate closed themselves, is
    // final: the score already recorded stands and nothing further is taken.
    if (timed && (await attemptIsOver(req.user.id, question.id))) {
      return res.status(403).json({
        error: 'This sitting has ended. No further submissions are accepted for it.',
      });
    }
    if (timed && !timed.startedAt) {
      return res.status(403).json({
        error: 'This is a timed assignment. Start the timer before submitting.',
      });
    }
    if (timed?.hardExpired) {
      return res.status(403).json({
        error: 'Time is up for this timed assignment. This submission was not accepted.',
      });
    }

    assertRunnable(req.body.language);

    const screened = screen(req.body.language, req.body.code);
    if (!screened.ok) return res.status(400).json({ error: screened.reason });

    if (req.body.async) {
      const jobId = await enqueueJob({
        kind: 'submit',
        userId: req.user.id,
        questionPublicId: req.body.questionId,
        language: req.body.language,
        code: req.body.code,
        confidence: req.body.confidence,
      });
      return res.status(202).json({ jobId, status: 'queued' });
    }

    const result = await submitSolution({
      user: req.user,
      question,
      language: req.body.language,
      code: req.body.code,
      confidence: req.body.confidence,
    });

    // Badge awards must never fail a submission that was already graded and saved.
    let newBadges = [];
    try { newBadges = await awardBadges(req.user.id); } catch { /* non-critical */ }

    return res.status(201).json({ ...result, newBadges });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/code/jobs/:jobId -- state of a queued Run or Submit.
 *
 * Polled by the client. While the job waits, the poll also helps move the
 * line (gradingQueue.js), so the queue drains with no worker process.
 * GET /api/code/submit/:jobId is the same, kept for clients already loaded.
 */
const jobStatus = async (req, res, next) => {
  try {
    const job = await pollJob(String(req.params.jobId).slice(0, 40), req.user.id);
    if (!job) return res.status(404).json({ error: 'Not found.' });
    return res.json(job);
  } catch (err) {
    return next(err);
  }
};
codeRouter.get('/jobs/:jobId', requireAuth, jobStatus);
codeRouter.get('/submit/:jobId', requireAuth, jobStatus);

/** GET /api/code/languages — which toolchains this host actually has. */
codeRouter.get('/languages', requireAuth, (req, res) => {
  const availability = toolchainAvailability();
  res.json({
    languages: Object.values(availability).map((l) => ({
      ...l,
      template: getLanguage(l.id)?.template ?? '',
    })),
    limits: {
      timeoutMs: config.exec.timeoutMs,
      memoryMb: config.exec.memoryMb,
      compileTimeoutMs: config.exec.compileTimeoutMs,
    },
  });
});
