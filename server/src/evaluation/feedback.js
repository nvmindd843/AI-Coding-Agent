import { STATUS, STATUS_LABEL, VERDICT, hasStatedComplexity } from './scoring.js';
import { estimateComplexity } from './complexity.js';
import { explainError } from './explainError.js';

/**
 * Deterministic feedback builder.
 *
 * Hard rules enforced here:
 *   - never emit a hidden test's input or expected output
 *   - never emit a solution; that is a separate, explicitly-requested endpoint
 * Failed hidden tests are described only by CATEGORY ("2 of 3 boundary cases
 * failed"), which tells the user where to look without handing them the data.
 */

const CATEGORY_HINTS = {
  basic: 'the simplest well-formed inputs — check your core logic and output format',
  normal: 'ordinary mid-sized inputs — a general logic error is likely',
  boundary: 'values at the extremes of the stated constraints (minimums, maximums, single elements)',
  edge: 'unusual but legal inputs — empty collections, all-equal values, negatives, duplicates',
  large: 'large inputs — usually an efficiency problem or slow I/O',
  stress: 'the heaviest inputs allowed by the constraints — your algorithm is probably too slow',
  random: 'randomised inputs — an intermittent logic error rather than a systematic one',
};

/**
 * @param {object} p
 * @param {object} p.question
 * @param {Array} p.results   evaluation rows (with category, status, weight, timeMs, memoryKb, inputSize)
 * @param {{ok:boolean, output:string}} p.compile
 * @param {object} p.scoreInfo
 * @param {string} p.verdict
 * @param {string} p.language
 */
export function buildFeedback({ question, results, compile, scoreInfo, verdict, language }) {
  const complexity = estimateComplexity(
    results.map((r) => ({
      size: r.inputSize ?? 0,
      timeMs: r.timeMs ?? 0,
      memoryKb: r.memoryKb ?? 0,
      passed: r.status === STATUS.PASSED,
    })),
    language,
  );

  const failed = results.filter((r) => r.status !== STATUS.PASSED);

  // Group failures by category — counts only, never the underlying data.
  const byCategory = {};
  for (const r of failed) {
    byCategory[r.category] ??= { category: r.category, failed: 0, total: 0, statuses: {} };
    byCategory[r.category].failed += 1;
    byCategory[r.category].statuses[r.status] = (byCategory[r.category].statuses[r.status] ?? 0) + 1;
  }
  for (const r of results) {
    if (byCategory[r.category]) byCategory[r.category].total += 1;
  }

  const failedCategories = Object.values(byCategory).map((c) => ({
    ...c,
    hint: CATEGORY_HINTS[c.category] ?? '',
    summary: `${c.failed} of ${c.total} ${c.category} case${c.total === 1 ? '' : 's'} failed`,
  }));

  const statusCounts = {};
  for (const r of results) statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;

  const errorExcerpt = failed.find((r) => r.errorExcerpt)?.errorExcerpt ?? '';
  const errorExplanation = explainError(errorExcerpt || compile.output || '');

  return {
    verdict,
    headline: headlineFor(verdict, scoreInfo),
    score: scoreInfo.score,
    passed: scoreInfo.passed,
    failed: scoreInfo.failed,
    total: scoreInfo.total,
    statusCounts,
    statusLabels: STATUS_LABEL,
    failedCategories,
    compileOutput: compile.ok ? '' : compile.output,
    errorExcerpt,
    // Deterministic pattern match on the raw error text above — see
    // explainError.js. null when nothing in the catalogue matches, which is
    // the honest answer rather than a generic guess.
    errorExplanation,
    complexity,
    expectedComplexity: {
      time: question.time_complexity,
      space: question.space_complexity,
    },
    suggestions: buildSuggestions({ verdict, failedCategories, statusCounts, complexity, question, errorHint: errorExplanation?.explanation ?? null }),
    conceptual: null, // filled in asynchronously by the optional AI reviewer
  };
}

function headlineFor(verdict, scoreInfo) {
  switch (verdict) {
    case VERDICT.ACCEPTED:
      return `All ${scoreInfo.total} tests passed. Solution accepted.`;
    case VERDICT.COMPILE_ERROR:
      return 'Your code did not compile, so no tests were run.';
    case VERDICT.PARTIAL:
      return `${scoreInfo.passed} of ${scoreInfo.total} tests passed — the approach is close but not fully correct.`;
    case VERDICT.TLE:
      return 'Your solution was too slow for the given constraints.';
    case VERDICT.MLE:
      return 'Your solution exceeded the memory budget.';
    case VERDICT.RUNTIME_ERROR:
      return 'Your program crashed while running the tests.';
    default:
      return 'Your solution produced incorrect output.';
  }
}

function buildSuggestions({ verdict, failedCategories, statusCounts, complexity, question, errorHint }) {
  const out = [];

  if (verdict === VERDICT.ACCEPTED) {
    if (
      complexity.time !== 'Not determined' &&
      hasStatedComplexity(question.time_complexity) &&
      rank(complexity.time) > rank(question.time_complexity)
    ) {
      out.push(
        `All tests passed. Measured growth looks closer to ${complexity.time} than the expected ${question.time_complexity} — the solution works but a faster approach may exist.`,
      );
    }
    return out;
  }

  if (errorHint) out.push(errorHint);

  if (verdict === VERDICT.COMPILE_ERROR) {
    out.push('Read the compiler message above — it names the line and the token it could not parse.');
    return out;
  }

  if (statusCounts[STATUS.TLE]) {
    out.push(
      hasStatedComplexity(question.time_complexity)
        ? `The intended complexity for this problem is ${question.time_complexity}. If your solution uses nested loops over the whole input, look for a hash map, sort, prefix sum, or two-pointer formulation that removes one level of nesting.`
        : 'Your solution ran out of time. Look for nested loops over the whole input — a hash map, sort, prefix sum, or two-pointer formulation often removes one level of nesting.',
    );
  }
  if (statusCounts[STATUS.MLE]) {
    out.push(
      hasStatedComplexity(question.space_complexity)
        ? `The intended space usage is ${question.space_complexity}. Consider streaming the input, reusing buffers, or storing counts instead of full copies.`
        : 'Your solution used too much memory. Consider streaming the input, reusing buffers, or storing counts instead of full copies.',
    );
  }

  for (const c of failedCategories) {
    if (c.hint) out.push(`Failures in the ${c.category} category point at ${c.hint}.`);
  }

  if (
    complexity.time !== 'Not determined' &&
    hasStatedComplexity(question.time_complexity) &&
    rank(complexity.time) > rank(question.time_complexity)
  ) {
    out.push(
      `Measured growth looks closer to ${complexity.time} than the expected ${question.time_complexity}; there is likely a faster approach.`,
    );
  }

  if (out.length === 0) {
    out.push('Compare your output formatting against the Output Format section — trailing tokens, casing and separators all matter.');
  }
  return out;
}

/** Crude ordering of complexity classes for "is this worse than expected". */
function rank(label) {
  const s = String(label).toLowerCase().replace(/\s/g, '');
  if (s.includes('n³') || s.includes('n^3')) return 5;
  if (s.includes('n²') || s.includes('n^2')) return 4;
  if (s.includes('nlogn')) return 3;
  if (s.includes('(n)')) return 2;
  if (s.includes('logn') || s.includes('√n')) return 1;
  return 0;
}
