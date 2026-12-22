import { db } from '../db/index.js';
import { config } from '../config.js';
import { runProgram } from '../execution/runner.js';
import { parseGeneratedCases } from '../questions/generator.js';
import { outputsMatch, normaliseOutput } from './compare.js';

/**
 * Counterexample finder.
 *
 * After a failed submission a student is told "3 edge cases failed" and left
 * to guess which input breaks their code. This finds one and shows it.
 *
 * The hard rule here is that it must never hand over a stored hidden test.
 * Doing so would let a student harvest the suite one submission at a time and
 * hard-code answers, which is exactly what hiding them prevents. So the
 * inputs used here are generated fresh:
 *
 *   1. The problem's own test generator is re-run with its RNG reseeded, by
 *      prepending a prelude that overrides random.seed(). The generator's
 *      source is never edited, so this works for any generator that seeds
 *      itself, which all of them do.
 *   2. Any candidate that matches a stored test input, visible or hidden, is
 *      discarded. That leaves only genuinely new data, so what is shown can
 *      be hard-coded against without helping the student pass the real suite.
 *   3. Only small inputs are kept, because a counterexample nobody can trace
 *      by hand teaches nothing.
 *
 * The reference solution decides what the right answer is, exactly as it does
 * when grading. This never consults a model.
 */

/** Inputs longer than this are useless as a teaching example. */
const SMALL_BYTES = 400;
const ROOMY_BYTES = 2000;
/** How many candidates to actually execute. Two program runs cover them all. */
const MAX_CANDIDATES = 12;
/** Reseeds to try, in order, until enough fresh small candidates are found. */
const SEEDS = [8675309, 20260115, 424242];

/**
 * Prelude that forces the generator's RNG onto a different seed.
 *
 * Overriding random.seed rather than rewriting the source means a generator
 * that calls seed() anywhere, with any argument, still ends up on ours.
 */
const reseed = (seed) => `import random as _aca_random
_aca_real_seed = _aca_random.seed
_aca_random.seed = lambda *a, **k: _aca_real_seed(${seed})
_aca_random.seed(${seed})
`;

/** Every input already stored for this question, so fresh ones can be told apart. */
async function storedInputs(questionId) {
  return new Set(
    (await db.all('SELECT input FROM test_cases WHERE question_id = ?', questionId)).map((r) =>
      normaliseOutput(r.input),
    ),
  );
}

async function freshCandidates(question) {
  const stored = await storedInputs(question.id);
  const seen = new Set();
  const found = [];

  for (const seed of SEEDS) {
    const run = await runProgram({
      language: 'python',
      code: reseed(seed) + question.generator_code,
      cases: [{ input: '' }],
      timeoutMs: config.exec.trustedTimeoutMs * 2,
      memoryMb: Math.max(config.exec.memoryMb, 512),
      maxStdoutBytes: config.exec.trustedMaxStdoutBytes,
    });
    if (!run.compile.ok) return [];
    const out = run.results[0];
    if (!out || out.status !== 'ok') return [];

    for (const c of parseGeneratedCases(out.stdout)) {
      const key = normaliseOutput(c.input);
      // Never reuse a stored test, and never offer the same input twice.
      if (stored.has(key) || seen.has(key)) continue;
      seen.add(key);
      found.push({ input: c.input, category: c.category, size: c.input.length });
    }

    // Enough small ones to be worth running? Stop reseeding.
    if (found.filter((c) => c.size <= SMALL_BYTES).length >= MAX_CANDIDATES) break;
  }

  const small = found.filter((c) => c.size <= SMALL_BYTES);
  const pool = small.length ? small : found.filter((c) => c.size <= ROOMY_BYTES);
  // Smallest first: the shortest disagreement is the one a student can trace.
  return pool.sort((a, b) => a.size - b.size).slice(0, MAX_CANDIDATES);
}


/* ------------------------------------------------------------------ *
 * Making an example a student can actually trace
 *
 * Generator cases are built to be adversarial: 49 elements of nine-digit
 * numbers. That is right for grading and useless for teaching, and the random
 * data rarely hits the shape that exposes a classic bug (an all-negative
 * array against a maximum initialised to zero).
 *
 * So two things happen below. Inputs of the common "count, then that many
 * integers" shape get extra derived candidates, and any disagreement found is
 * then shrunk. Both only ever REDUCE a case the generator already produced,
 * keeping its structure and staying inside the value range the generator
 * itself used, so every derived input is still legal for the problem. Nothing
 * is invented from scratch, because an input that broke the stated
 * constraints would be an unfair counterexample.
 * ------------------------------------------------------------------ */

/** Recognise "n
 v1 v2 ... vn". Returns null for any other shape. */
function asCountedInts(input) {
  const tokens = String(input).trim().split(/\s+/);
  if (tokens.length < 2) return null;
  if (!tokens.every((t) => /^-?\d+$/.test(t))) return null;
  const n = Number(tokens[0]);
  if (!Number.isInteger(n) || n < 1 || tokens.length !== n + 1) return null;
  return { n, values: tokens.slice(1).map(Number) };
}

const renderCountedInts = (values) => `${values.length}
${values.join(' ')}
`;

/** Value range the generator actually used, so reductions stay legal. */
function observedRange(candidates) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of candidates) {
    const shape = asCountedInts(c.input);
    if (!shape) continue;
    for (const v of shape.values) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return Number.isFinite(lo) ? { lo, hi } : null;
}

const legal = (values, range) =>
  values.length >= 1 && values.every((v) => v >= range.lo && v <= range.hi);

/**
 * Derived candidates that probe the shapes random data seldom produces:
 * only the negative values, a single element, and all-equal values.
 */
function derivedProbes(candidates, range) {
  const out = [];
  const seen = new Set();
  const add = (values) => {
    if (!legal(values, range)) return;
    const input = renderCountedInts(values);
    if (seen.has(input)) return;
    seen.add(input);
    out.push({ input, category: 'derived', size: input.length, derived: true });
  };

  for (const c of candidates.slice(0, 4)) {
    const shape = asCountedInts(c.input);
    if (!shape) continue;
    const vals = shape.values;
    add(vals.filter((v) => v < 0).slice(0, 3));
    add(vals.filter((v) => v > 0).slice(0, 3));
    add(vals.slice(0, 1));
    add([vals[0], vals[0]]);
    add(vals.slice(0, 3));
  }
  return out;
}

/** Run both programs over the same inputs and report which ones disagree. */
async function disagreements(question, language, code, inputs) {
  const cases = inputs.map((input) => ({ input }));
  const ref = await runProgram({
    trusted: true,
    language: question.reference_language ?? 'python',
    code: question.reference_code,
    cases,
    timeoutMs: config.exec.trustedTimeoutMs,
    memoryMb: Math.max(config.exec.memoryMb, 512),
    maxStdoutBytes: config.exec.trustedMaxStdoutBytes,
  });
  if (!ref.compile.ok) return null;

  const mine = await runProgram({ language, code, cases });
  if (!mine.compile.ok) return null;

  return inputs.map((input, i) => {
    const e = ref.results[i];
    const a = mine.results[i];
    // A case the reference cannot answer says nothing about the student.
    if (!e || e.status !== 'ok' || e.exitCode !== 0 || !a) return null;
    const expected = normaliseOutput(e.stdout);
    if (a.status === 'timeout') return { input, expected, actual: '', kind: 'timeout' };
    if (a.status === 'memory') return { input, expected, actual: '', kind: 'memory' };
    if (a.exitCode !== 0) {
      return { input, expected, actual: (a.stderr ?? '').trim().slice(0, 600), kind: 'crash' };
    }
    if (!outputsMatch(a.stdout, e.stdout)) {
      return { input, expected, actual: normaliseOutput(a.stdout), kind: 'wrong_answer' };
    }
    return null;
  });
}

/**
 * Delta-debug a failing input down to something short.
 *
 * Every reduction is re-checked by running both programs, so a shrink that
 * accidentally stops exposing the bug is discarded rather than reported.
 */
async function shrink(question, language, code, failure, range) {
  const shape = asCountedInts(failure.input);
  if (!shape || !range) return failure;

  let best = failure;
  let values = shape.values;

  for (let round = 0; round < 6; round += 1) {
    const tries = [];
    const push = (vals) => {
      if (vals.length >= 1 && vals.length < values.length && legal(vals, range)) {
        tries.push(vals);
      }
    };

    // Halves first (fast progress), then drop each element (fine detail).
    const half = Math.ceil(values.length / 2);
    push(values.slice(0, half));
    push(values.slice(half));
    if (values.length <= 12) {
      for (let i = 0; i < values.length; i += 1) {
        push(values.filter((_, j) => j !== i));
      }
    }
    if (tries.length === 0) break;

    const inputs = tries.map(renderCountedInts);
    const found = await disagreements(question, language, code, inputs);
    if (!found) break;

    const hitIndex = found.findIndex((f) => f !== null);
    if (hitIndex === -1) break; // no smaller input still fails

    values = tries[hitIndex];
    best = { ...found[hitIndex], kind: best.kind };
    best.kind = found[hitIndex].kind;
  }

  // Finally, make the surviving numbers small enough to do in your head.
  const simplified = values.map((v) => {
    const small = v < 0 ? Math.max(-9, range.lo) : Math.min(9, range.hi);
    return v === 0 ? 0 : small;
  });
  if (legal(simplified, range) && simplified.join() !== values.join()) {
    const input = renderCountedInts(simplified);
    const found = await disagreements(question, language, code, [input]);
    if (found && found[0]) best = found[0];
  }

  return best;
}

/**
 * @returns {Promise<{found: boolean, reason?: string, input?: string,
 *   expected?: string, actual?: string, kind?: string, note?: string}>}
 */
export async function findCounterexample({ question, language, code }) {
  if (!question.generator_code) {
    return { found: false, reason: 'no_generator', note: 'This problem has no test generator, so no new inputs can be produced for it.' };
  }

  const generated = await freshCandidates(question);
  if (generated.length === 0) {
    return { found: false, reason: 'no_candidates', note: 'No small fresh input could be generated for this problem.' };
  }

  // Derived probes go first: they are tiny, and they cover the shapes random
  // data rarely produces, which is where the classic bugs live.
  const range = observedRange(generated);
  const probes = range ? derivedProbes(generated, range) : [];
  const inputs = [...probes, ...generated].map((c) => c.input).slice(0, MAX_CANDIDATES + probes.length);

  const found = await disagreements(question, language, code, inputs);
  if (found === null) {
    return { found: false, reason: 'compile_error', note: 'Your code did not compile, so there is nothing to compare.' };
  }

  // Prefer the shortest disagreement; it is the one a student can trace.
  const hits = found.filter(Boolean).sort((a, b) => a.input.length - b.input.length);
  if (hits.length === 0) {
    return {
      found: false,
      reason: 'agreed',
      note: `Your code agreed with the reference solution on ${inputs.length} freshly generated inputs. Whatever is failing is likely a larger or more extreme case — check the categories listed in your feedback.`,
    };
  }

  const best = await shrink(question, language, code, hits[0], range);

  const NOTES = {
    wrong_answer: 'Your program ran, but printed something different from the correct answer.',
    crash: 'Your program crashed on this input.',
    timeout: 'Your program was still running when the time limit was reached on this input.',
    memory: 'Your program exceeded the memory limit on this input.',
  };

  return {
    found: true,
    kind: best.kind,
    input: best.input,
    expected: best.expected,
    actual: best.actual,
    note: NOTES[best.kind],
    // Stated plainly so nobody mistakes this for one of the graded tests.
    provenance: 'This input was generated fresh for you. It is not one of the hidden tests, so making this one case pass is not a way to pass the suite.',
  };
}
