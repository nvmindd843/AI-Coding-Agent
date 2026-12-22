import crypto from 'node:crypto';
import { db, transaction, logActivity, TOPICS, DIFFICULTIES } from '../db/index.js';
import { config } from '../config.js';
import { runProgram, runTrusted } from '../execution/runner.js';
import { normaliseOutput } from '../evaluation/compare.js';
import { weightFor } from '../evaluation/scoring.js';
import { generateDraft } from './anthropic.js';
import { CATEGORIES } from './schema.js';

/**
 * Turns a model-authored draft into a stored, internally-consistent question.
 *
 * The validation pass is the load-bearing part. A draft is only accepted if:
 *   - the reference solution compiles and runs on every test input
 *   - it is deterministic (same input twice → same output)
 *   - every worked example in the statement matches what the reference actually
 *     prints for that example's input
 *   - the generator produced enough tests, across enough categories
 *
 * Expected outputs are never taken from the model. They are whatever the
 * reference solution printed. That is what keeps grading deterministic.
 */

const LIMITS = {
  maxHiddenTests: 30,
  minHiddenTests: 8,
  minCategories: 4,
  // Stress cases are a required part of the suite, and a 150k-element array is
  // legitimately over a megabyte of text.
  maxCaseBytes: 2 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
};

/**
 * @returns {Promise<{question: object, validation: object}>}
 */
export async function generateQuestion({ userId, topicSlug, difficulty, language, skillLevel, performance, recentTitles }) {
  if (!TOPICS.some((t) => t.slug === topicSlug)) throw badRequest(`Unknown topic: ${topicSlug}`);
  if (!DIFFICULTIES.includes(difficulty)) throw badRequest(`Unknown difficulty: ${difficulty}`);

  const attempts = [];
  for (let attempt = 1; attempt <= config.anthropic.maxAttempts; attempt += 1) {
    const draft = await generateDraft({
      topicSlug,
      difficulty,
      language,
      skillLevel,
      performance,
      recentTitles,
    });

    const check = await validateDraft(draft, topicSlug, difficulty);
    if (check.ok) {
      const question = await persist({ draft, topicSlug, difficulty, userId, validation: check, attempt });
      await logActivity(userId, 'question.generated', {
        publicId: question.public_id,
        topicSlug,
        difficulty,
        attempt,
      });
      return { question, validation: check };
    }

    attempts.push({ attempt, reason: check.reason, detail: check.detail });
  }

  const err = new Error(
    `Could not produce a question that passed internal validation after ${config.anthropic.maxAttempts} attempt(s).`,
  );
  err.status = 502;
  err.code = 'validation_failed';
  err.attempts = attempts;
  throw err;
}

/**
 * Validate and store a draft that did not come from the live model call —
 * used by the fixture seeder so the execution/evaluation pipeline can be
 * exercised without an API key. It runs the identical validation path, so a
 * fixture that would be rejected from the model is rejected here too.
 */
export async function ingestDraft({ draft, topicSlug, difficulty, userId, source = 'fixture' }) {
  const check = await validateDraft(draft, topicSlug, difficulty);
  if (!check.ok) {
    const err = new Error(`Draft failed validation: ${check.reason} — ${check.detail}`);
    err.status = 422;
    throw err;
  }
  return persist({ draft, topicSlug, difficulty, userId, validation: check, attempt: 1, source });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

async function validateDraft(draft, topicSlug, difficulty) {
  const reference = draft.referenceSolutionPython;

  // Array-size rules live here rather than in the JSON schema, because
  // structured outputs rejects minItems/maxItems (see questions/schema.js).
  const sizeChecks = [
    ['constraints', draft.constraints.length, 2, 8],
    ['examples', draft.examples.length, 1, 3],
    ['visibleTests', draft.visibleTests.length, 2, 4],
  ];
  for (const [field, n, min, max] of sizeChecks) {
    if (n < min || n > max) {
      return fail('bad_field_count', `${field} has ${n} entries; expected between ${min} and ${max}.`);
    }
  }

  // 1. Generate hidden inputs.
  const genRun = await runTrusted({
    language: 'python',
    code: draft.testGeneratorPython,
    timeoutMs: config.exec.trustedTimeoutMs * 2,
  });
  if (!genRun.ok) {
    return fail('generator_failed', `Test generator ${genRun.reason}: ${excerpt(genRun.output)}`);
  }

  const hiddenCases = parseGeneratedCases(genRun.stdout);
  if (hiddenCases.length < LIMITS.minHiddenTests) {
    return fail('too_few_tests', `Generator produced ${hiddenCases.length} usable cases (need ${LIMITS.minHiddenTests}).`);
  }

  const categories = new Set(hiddenCases.map((c) => c.category));
  if (categories.size < LIMITS.minCategories) {
    return fail('too_few_categories', `Only ${categories.size} categories present (need ${LIMITS.minCategories}).`);
  }

  const trimmed = hiddenCases.slice(0, LIMITS.maxHiddenTests);
  let totalBytes = 0;
  for (const c of trimmed) {
    if (c.input.length > LIMITS.maxCaseBytes) {
      return fail('case_too_large', `A generated case is ${c.input.length} bytes (limit ${LIMITS.maxCaseBytes}).`);
    }
    totalBytes += c.input.length;
  }
  if (totalBytes > LIMITS.maxTotalBytes) {
    return fail('suite_too_large', `Generated suite is ${totalBytes} bytes (limit ${LIMITS.maxTotalBytes}).`);
  }

  // 2. Assemble every input the reference must handle:
  //    the statement examples, the visible tests, then the hidden cases.
  const exampleCases = draft.examples.map((e, i) => ({
    kind: 'example',
    index: i,
    input: e.input,
    category: 'basic',
  }));
  const visibleCases = draft.visibleTests.map((t, i) => ({
    kind: 'visible',
    index: i,
    input: t.input,
    category: t.category,
    explanation: t.explanation,
  }));
  const hiddenPrepared = trimmed.map((c, i) => ({
    kind: 'hidden',
    index: i,
    input: c.input,
    category: c.category,
  }));

  const allCases = [...exampleCases, ...visibleCases, ...hiddenPrepared];

  // 3. Run the reference solution across the whole suite.
  const { compile, results } = await runProgram({
    trusted: true,
    language: 'python',
    code: reference,
    cases: allCases.map((c) => ({ input: c.input })),
    timeoutMs: config.exec.trustedTimeoutMs,
    memoryMb: Math.max(config.exec.memoryMb, 512),
  });

  if (!compile.ok) {
    return fail('reference_compile_error', excerpt(compile.output));
  }

  for (let i = 0; i < allCases.length; i += 1) {
    const r = results[i];
    const c = allCases[i];
    if (r.status !== 'ok' || r.exitCode !== 0) {
      return fail(
        'reference_runtime_error',
        `Reference solution failed on ${c.kind} case #${c.index + 1} (${r.status}): ${excerpt(r.stderr)}`,
      );
    }
    if (normaliseOutput(r.stdout).length === 0) {
      return fail('reference_empty_output', `Reference produced no output for ${c.kind} case #${c.index + 1}.`);
    }
    c.expected = normaliseOutput(r.stdout);
    c.timeMs = r.timeMs;
  }

  // 4. Internal consistency: the worked examples printed in the statement must
  //    be what the reference actually produces.
  for (const c of allCases.filter((x) => x.kind === 'example')) {
    const claimed = normaliseOutput(draft.examples[c.index].output);
    if (claimed !== c.expected) {
      return fail(
        'example_mismatch',
        `Example #${c.index + 1} claims output ${JSON.stringify(claimed.slice(0, 120))} but the reference solution prints ${JSON.stringify(c.expected.slice(0, 120))}.`,
      );
    }
  }

  // 5. Determinism: re-run the heaviest case and require an identical answer.
  const heaviest = [...allCases].sort((a, b) => b.input.length - a.input.length)[0];
  const repeat = await runTrusted({
    language: 'python',
    code: reference,
    input: heaviest.input,
    timeoutMs: config.exec.trustedTimeoutMs,
  });
  if (!repeat.ok || normaliseOutput(repeat.stdout) !== heaviest.expected) {
    return fail('reference_nondeterministic', 'The reference solution produced different output for the same input.');
  }

  // 6. The declared topic/difficulty must match what was requested.
  if (draft.topic !== topicSlug || draft.difficulty !== difficulty) {
    return fail(
      'metadata_mismatch',
      `Draft declared ${draft.topic}/${draft.difficulty}, requested ${topicSlug}/${difficulty}.`,
    );
  }

  const slowest = Math.max(...allCases.map((c) => c.timeMs));

  return {
    ok: true,
    visible: allCases.filter((c) => c.kind === 'visible'),
    hidden: allCases.filter((c) => c.kind === 'hidden'),
    examples: allCases.filter((c) => c.kind === 'example'),
    stats: {
      hiddenCount: hiddenPrepared.length,
      categories: [...categories].sort(),
      referenceSlowestMs: slowest,
      suiteBytes: totalBytes,
    },
  };
}

/**
 * Parse the generator's delimited output.
 *
 *   ###CASE <category>
 *   <input lines…>
 */
export function parseGeneratedCases(stdout) {
  const text = String(stdout).replace(/\r\n?/g, '\n');
  const parts = text.split(/^###CASE[ \t]+/m).slice(1);
  const out = [];

  for (const part of parts) {
    const newline = part.indexOf('\n');
    if (newline === -1) continue;
    const category = part.slice(0, newline).trim().toLowerCase();
    if (!CATEGORIES.includes(category)) continue;
    const input = part.slice(newline + 1).replace(/\n+$/, '\n');
    if (input.trim().length === 0) continue;
    out.push({ category, input });
  }
  return out;
}

const fail = (reason, detail) => ({ ok: false, reason, detail });
const excerpt = (s, n = 500) => (s ?? '').trim().slice(0, n);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

async function persist({ draft, topicSlug, difficulty, userId, validation, attempt, source = 'anthropic' }) {
  const publicId = `Q-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  return transaction(async () => {
    const info = await db.run(
      `INSERT INTO questions
       (public_id, title, statement, input_format, output_format, constraints_json, examples_json,
        difficulty, topic_slug, time_complexity, space_complexity,
        reference_language, reference_code, generator_code, source, model, created_by, validation_json,
        hints_json, tier)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       RETURNING *`,
      publicId,
      draft.title,
      draft.statement,
      draft.inputFormat,
      draft.outputFormat,
      JSON.stringify(draft.constraints),
      JSON.stringify(
        draft.examples.map((e, i) => ({
          input: e.input,
          // Store what the reference actually printed, not what the model claimed.
          output: validation.examples[i].expected,
          explanation: e.explanation,
        })),
      ),
      difficulty,
      topicSlug,
      draft.timeComplexity,
      draft.spaceComplexity,
      'python',
      draft.referenceSolutionPython,
      draft.testGeneratorPython,
      source,
      source === 'anthropic' ? config.anthropic.model : null,
      userId ?? null,
      JSON.stringify({ attempt, ...validation.stats }),
      // Hints are optional and only authored for the curated banks.
      Array.isArray(draft.hints) && draft.hints.length ? JSON.stringify(draft.hints) : null,
      draft.tier ?? null,
    );

    const question = info.rows[0];
    const questionId = question.id;

    for (let i = 0; i < validation.visible.length; i += 1) {
      const c = validation.visible[i];
      await db.run(
        `INSERT INTO test_cases (question_id, ordinal, category, is_hidden, weight, input, expected_output, explanation)
         VALUES (?,?,?,?,?,?,?,?)`,
        questionId,
        i + 1,
        c.category,
        0,
        weightFor(c.category),
        c.input,
        c.expected,
        c.explanation ?? null,
      );
    }
    for (let i = 0; i < validation.hidden.length; i += 1) {
      const c = validation.hidden[i];
      await db.run(
        `INSERT INTO test_cases (question_id, ordinal, category, is_hidden, weight, input, expected_output, explanation)
         VALUES (?,?,?,?,?,?,?,?)`,
        questionId,
        i + 1,
        c.category,
        1,
        weightFor(c.category),
        c.input,
        c.expected,
        null,
      );
    }

    return question;
  });
}

// ---------------------------------------------------------------------------
// Read helpers — the only sanctioned way to serialize a question to a client.
// ---------------------------------------------------------------------------

/**
 * Public shape of a question. Deliberately omits reference_code, generator_code
 * and every hidden test.
 */
export async function publicQuestion(question) {
  const visible = await db.all(
    'SELECT ordinal, category, input, expected_output AS "expectedOutput", explanation FROM test_cases WHERE question_id = ? AND is_hidden = 0 ORDER BY ordinal',
    question.id,
  );

  const hiddenCount = (
    await db.get('SELECT COUNT(*) AS n FROM test_cases WHERE question_id = ? AND is_hidden = 1', question.id)
  ).n;

  return {
    id: question.public_id,
    title: question.title,
    statement: question.statement,
    inputFormat: question.input_format,
    outputFormat: question.output_format,
    constraints: JSON.parse(question.constraints_json),
    examples: JSON.parse(question.examples_json),
    difficulty: question.difficulty,
    topic: question.topic_slug,
    timeComplexity: question.time_complexity,
    spaceComplexity: question.space_complexity,
    visibleTests: visible,
    hiddenTestCount: hiddenCount,
    tier: question.tier ?? null,
    // Only how MANY hints exist — the text is served one at a time by the hint
    // route, so opening a problem never hands over the whole ladder at once.
    hintCount: hintsFor(question).length,
    createdAt: question.created_at,
  };
}

/** Authored hints for a question, or an empty list when none were written. */
export function hintsFor(question) {
  if (!question?.hints_json) return [];
  try {
    const parsed = JSON.parse(question.hints_json);
    return Array.isArray(parsed) ? parsed.filter((h) => typeof h === 'string' && h.trim()) : [];
  } catch {
    return [];
  }
}

export const findQuestionByPublicId = async (publicId) =>
  (await db.get('SELECT * FROM questions WHERE public_id = ?', publicId)) ?? null;
