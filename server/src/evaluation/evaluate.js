import crypto from 'node:crypto';
import { db, transaction, logActivity } from '../db/index.js';
import { runProgram } from '../execution/runner.js';
import { screenSource } from '../execution/guard.js';
import { JS_STDIN_IDIOM } from '../execution/languages.js';
import { outputsMatch, firstDifference, normaliseOutput } from './compare.js';
import { computeScore, computeVerdict, statusFromRun, weightFor, STATUS, VERDICT } from './scoring.js';
import { buildFeedback } from './feedback.js';
import { updateSkillProfile } from '../analytics/skill.js';
import { logMistake, fallbackTagFor, recentSimilarMistakes } from '../analytics/mistakePatterns.js';

/**
 * The evaluation pipeline:
 *
 *   submitted code → static screen → compile → sandbox run per test
 *   → deterministic output comparison → per-test status → weighted score
 *   → verdict → feedback → persistence → skill-profile update
 */

/** Pre-flight screening shared by run and submit. */
export function screen(language, code) {
  if (typeof code !== 'string' || code.trim().length === 0) {
    return { ok: false, reason: 'Your code is empty.' };
  }
  if (code.length > 200_000) {
    return { ok: false, reason: 'Source file is too large (200 KB limit).' };
  }
  // The provided JS starter reads stdin via require('fs'); allow that exact
  // idiom through the screen without opening up require() in general.
  const forScreen = language === 'javascript' ? code.replace(JS_STDIN_IDIOM, 'STDIN()') : code;
  return screenSource(language, forScreen);
}

const excerpt = (text, n = 600) => {
  const t = (text ?? '').trim();
  return t.length > n ? `${t.slice(0, n)}\n… (truncated)` : t;
};

// ---------------------------------------------------------------------------
// Scratchpad run: the user's own input, no expected output, no grading.
// ---------------------------------------------------------------------------

/** Largest stdin a scratchpad run accepts. Generous for hand-typed input. */
export const MAX_CUSTOM_INPUT_BYTES = 64 * 1024;

/**
 * Execute a program once against input the user typed themselves.
 *
 * This is a debugging tool, not an evaluation: there is no expected output to
 * compare against, so nothing here produces a status of passed or wrong
 * answer, nothing is scored, and nothing is written to the database. What it
 * does report is how the process ended — a crash, a timeout, a memory breach
 * — because for a beginner that is usually the information they are missing.
 *
 * The sandbox limits are exactly the ones a submission gets. A scratchpad that
 * let code run longer or wider than the grader does would teach the wrong
 * thing about why a submission failed.
 */
export async function runCustomInput({ language, code, input }) {
  const stdin = typeof input === 'string' ? input : '';

  const { compile, results } = await runProgram({
    language,
    code,
    // A trailing newline is what a real judge feeds, and its absence is a
    // common source of confusing input-parsing failures.
    cases: [{ input: stdin.endsWith('\n') || stdin === '' ? stdin : `${stdin}\n` }],
  });

  if (!compile.ok) {
    return {
      compiled: false,
      compileOutput: compile.output,
      outcome: 'compile_error',
      stdout: '',
      stderr: '',
      timeMs: 0,
      memoryKb: 0,
    };
  }

  const r = results[0];

  // Map the runner's status onto something a student can act on. Note that
  // 'ok' here means "the program ran and exited cleanly" — it says nothing
  // about whether the output is correct, because nothing knows that.
  const outcome =
    r.status === 'timeout'
      ? 'timeout'
      : r.status === 'memory'
        ? 'memory'
        : r.status === 'output_limit'
          ? 'output_limit'
          : r.exitCode !== 0
            ? 'runtime_error'
            : 'ok';

  return {
    compiled: true,
    compileOutput: '',
    outcome,
    exitCode: r.exitCode,
    stdout: normaliseOutput(r.stdout),
    stderr: excerpt(r.stderr, 2000),
    timeMs: r.timeMs ?? 0,
    memoryKb: r.memoryKb ?? 0,
    truncated: Boolean(r.truncated),
  };
}

// ---------------------------------------------------------------------------
// Run: visible tests only. Nothing is persisted and nothing is scored.
// ---------------------------------------------------------------------------

export async function runVisibleTests({ question, language, code }) {
  const tests = await db.all(
    'SELECT id, ordinal, category, input, expected_output FROM test_cases WHERE question_id = ? AND is_hidden = 0 ORDER BY ordinal',
    question.id,
  );

  if (tests.length === 0) {
    return { compile: { ok: true, output: '' }, tests: [], allPassed: false };
  }

  const { compile, results } = await runProgram({
    language,
    code,
    cases: tests.map((t) => ({ input: t.input })),
  });

  if (!compile.ok) {
    return {
      compile,
      tests: tests.map((t) => ({
        ordinal: t.ordinal,
        category: t.category,
        status: STATUS.COMPILE_ERROR,
        input: t.input,
        expected: t.expected_output,
        actual: '',
        timeMs: 0,
        memoryKb: 0,
      })),
      allPassed: false,
    };
  }

  const out = tests.map((t, i) => {
    const r = results[i];
    const matched = outputsMatch(r.stdout, t.expected_output);
    const status = statusFromRun(r, matched);
    return {
      ordinal: t.ordinal,
      category: t.category,
      status,
      // Safe to echo: these are the sample tests the user can already see.
      input: t.input,
      expected: normaliseOutput(t.expected_output),
      actual: normaliseOutput(r.stdout),
      diff: status === STATUS.WRONG_ANSWER ? firstDifference(r.stdout, t.expected_output) : null,
      stderr: excerpt(r.stderr, 800),
      timeMs: r.timeMs,
      memoryKb: r.memoryKb,
      truncated: r.truncated,
    };
  });

  return {
    compile,
    tests: out,
    allPassed: out.every((t) => t.status === STATUS.PASSED),
  };
}

// ---------------------------------------------------------------------------
// Submit: full suite, scored, persisted.
// ---------------------------------------------------------------------------

/**
 * Whether this exact code was already submitted to this problem.
 *
 * A repeat is still evaluated and still recorded -- the error-history and
 * confidence-calibration features read the submission stream, and submitting
 * the same wrong answer twice is real behaviour worth keeping. What it does not
 * do is count: repeats are excluded from the submission total and the score
 * distribution, so practising a solution again cannot inflate either.
 */
async function earlierIdenticalSubmission({ userId, questionId, language, code }) {
  return db.get(
    `SELECT public_id, submitted_at FROM submissions
     WHERE user_id = ? AND question_id = ? AND language = ? AND code = ?
     ORDER BY id DESC LIMIT 1`,
    userId,
    questionId,
    language,
    code,
  );
}

export async function submitSolution({ user, question, language, code, confidence }) {
  const repeatOf = await earlierIdenticalSubmission({ userId: user.id, questionId: question.id, language, code });

  // The full suite (visible + hidden) is evaluated. The hidden cases carry the
  // boundary/edge/large/stress coverage and dominate the weighting; including
  // the visible ones simply means a submission is never scored on less than it
  // was already shown.
  const tests = await db.all(
    'SELECT id, ordinal, category, is_hidden, weight, input, expected_output FROM test_cases WHERE question_id = ? ORDER BY is_hidden, ordinal',
    question.id,
  );

  if (tests.length === 0) throw new Error('This question has no test cases.');

  const { compile, results } = await runProgram({
    language,
    code,
    cases: tests.map((t) => ({ input: t.input })),
  });

  const rows = compile.ok
    ? tests.map((t, i) => {
        const r = results[i];
        const matched = outputsMatch(r.stdout, t.expected_output);
        return {
          testCaseId: t.id,
          ordinal: t.ordinal,
          category: t.category,
          isHidden: t.is_hidden,
          weight: t.weight ?? weightFor(t.category),
          status: statusFromRun(r, matched),
          timeMs: r.timeMs,
          memoryKb: r.memoryKb,
          inputSize: t.input.length,
          // The program's own stderr is shown for VISIBLE tests only. A
          // hidden test's stdin reaches the program, so its stderr can echo
          // that input back (print the input to stderr, then exit non-zero);
          // returning it would leak the hidden suite.
          errorExcerpt: t.is_hidden || (r.status === 'ok' && r.exitCode === 0) ? '' : excerpt(r.stderr, 400),
        };
      })
    : tests.map((t) => ({
        testCaseId: t.id,
        ordinal: t.ordinal,
        category: t.category,
        isHidden: t.is_hidden,
        weight: t.weight ?? weightFor(t.category),
        status: STATUS.COMPILE_ERROR,
        timeMs: 0,
        memoryKb: 0,
        inputSize: t.input.length,
        errorExcerpt: '',
      }));

  const scoreInfo = computeScore(rows);
  const verdict = computeVerdict(rows, !compile.ok);
  const feedback = buildFeedback({ question, results: rows, compile, scoreInfo, verdict, language });

  const maxTimeMs = rows.reduce((m, r) => Math.max(m, r.timeMs), 0);
  const totalTimeMs = rows.reduce((s, r) => s + r.timeMs, 0);
  const maxMemoryKb = rows.reduce((m, r) => Math.max(m, r.memoryKb), 0);
  const publicId = `S-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

  const submissionId = await transaction(async () => {
    const info = await db.run(
      `INSERT INTO submissions
       (public_id, user_id, question_id, question_title, topic_slug, difficulty, language, code,
        verdict, score, passed_count, failed_count, total_count,
        max_time_ms, total_time_ms, max_memory_kb, compile_output, feedback_json, confidence, is_repeat)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       RETURNING id`,
      publicId,
      user.id,
      question.id,
      question.title,
      question.topic_slug,
      question.difficulty,
      language,
      code,
      verdict,
      scoreInfo.score,
      scoreInfo.passed,
      scoreInfo.failed,
      scoreInfo.total,
      maxTimeMs,
      totalTimeMs,
      maxMemoryKb,
      compile.ok ? null : compile.output,
      JSON.stringify(feedback),
      confidence ?? null,
      repeatOf ? 1 : 0,
    );

    const id = Number(info.lastInsertRowid);
    for (const r of rows) {
      await db.run(
        `INSERT INTO evaluation_results
         (submission_id, test_case_id, ordinal, category, is_hidden, status, weight, time_ms, memory_kb, error_excerpt)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        id,
        r.testCaseId,
        r.ordinal,
        r.category,
        r.isHidden,
        r.status,
        r.weight,
        r.timeMs,
        r.memoryKb,
        r.errorExcerpt || null,
      );
    }
    return id;
  });

  const skill = await updateSkillProfile({
    userId: user.id,
    topicSlug: question.topic_slug,
    difficulty: question.difficulty,
    score: scoreInfo.score,
    accepted: verdict === VERDICT.ACCEPTED,
  });

  // Root-cause diffing against this student's own past failures: tag this
  // mistake, then check whether the SAME tag has shown up in the SAME topic
  // recently. If so, say so now, in the feedback, rather than leaving the
  // pattern sitting silently in mistake_log for no one to ever read.
  let errorHistory = null;
  if (verdict !== VERDICT.ACCEPTED) {
    const tag = feedback.errorExplanation?.id ?? fallbackTagFor(verdict);
    await logMistake({ userId: user.id, submissionId, topicSlug: question.topic_slug, tag });
    errorHistory = await recentSimilarMistakes({
      userId: user.id, tag, topicSlug: question.topic_slug, excludeSubmissionId: submissionId,
    });
    if (errorHistory) {
      feedback.errorHistory = errorHistory;
      await db.run('UPDATE submissions SET feedback_json = ? WHERE id = ?', JSON.stringify(feedback), submissionId);
    }
  }

  await logActivity(user.id, 'submit', { publicId, verdict, score: scoreInfo.score });

  return {
    submissionId,
    publicId,
    // A repeat is accepted and shown, but not added to the student's totals.
    countedAsNewSubmission: !repeatOf,
    duplicateOf: repeatOf?.public_id ?? null,
    duplicateSubmittedAt: repeatOf?.submitted_at ?? null,
    verdict,
    score: scoreInfo.score,
    unweightedScore: scoreInfo.unweightedScore,
    passed: scoreInfo.passed,
    failed: scoreInfo.failed,
    total: scoreInfo.total,
    earnedWeight: scoreInfo.earnedWeight,
    totalWeight: scoreInfo.totalWeight,
    maxTimeMs,
    totalTimeMs,
    maxMemoryKb,
    compile,
    feedback,
    skill,
    // Per-test rows, stripped of anything that could reconstruct a hidden test.
    tests: rows.map((r) => ({
      ordinal: r.ordinal,
      category: r.category,
      hidden: Boolean(r.isHidden),
      status: r.status,
      weight: r.weight,
      timeMs: r.timeMs,
      memoryKb: r.memoryKb,
    })),
  };
}
