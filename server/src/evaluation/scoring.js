/**
 * Scoring and verdicts.
 *
 * Base formula:      score = passed / total * 100
 * Weighted formula:  score = Σ(weight of passed) / Σ(weight of all) * 100
 *
 * The weighted form is what the platform actually uses; every test carries a
 * weight, and with all weights equal to 1 it reduces exactly to the base form.
 */

export const CATEGORY_WEIGHTS = {
  basic: 1,
  normal: 1,
  random: 1,
  boundary: 2,
  edge: 2,
  large: 3,
  stress: 3,
};

export const weightFor = (category) => CATEGORY_WEIGHTS[category] ?? 1;

/**
 * Sentinel for a problem whose author did not state a target complexity —
 * currently only instructor-authored problems, which do not require one.
 * Treated as "no target" everywhere a comparison against it would otherwise
 * be made, rather than as a real complexity class (which would make every
 * measured growth rate look "slower than expected").
 */
export const UNSPECIFIED_COMPLEXITY = 'Not specified';

export const hasStatedComplexity = (label) =>
  Boolean(label) && label !== UNSPECIFIED_COMPLEXITY;

export const STATUS = {
  PASSED: 'passed',
  WRONG_ANSWER: 'wrong_answer',
  COMPILE_ERROR: 'compile_error',
  RUNTIME_ERROR: 'runtime_error',
  TLE: 'tle',
  MLE: 'mle',
};

export const STATUS_LABEL = {
  passed: 'Passed',
  wrong_answer: 'Wrong Answer',
  compile_error: 'Compilation Error',
  runtime_error: 'Runtime Error',
  tle: 'Time Limit Exceeded',
  mle: 'Memory Limit Exceeded',
};

export const VERDICT = {
  ACCEPTED: 'Accepted',
  PARTIAL: 'Partially Accepted',
  WRONG_ANSWER: 'Wrong Answer',
  COMPILE_ERROR: 'Compilation Error',
  RUNTIME_ERROR: 'Runtime Error',
  TLE: 'Time Limit Exceeded',
  MLE: 'Memory Limit Exceeded',
};

/**
 * @param {Array<{status:string, weight:number}>} results
 * @returns {{score:number, passed:number, failed:number, total:number,
 *   earnedWeight:number, totalWeight:number, unweightedScore:number}}
 */
export function computeScore(results) {
  const total = results.length;
  const passed = results.filter((r) => r.status === STATUS.PASSED).length;
  const totalWeight = results.reduce((sum, r) => sum + (r.weight ?? 1), 0);
  const earnedWeight = results
    .filter((r) => r.status === STATUS.PASSED)
    .reduce((sum, r) => sum + (r.weight ?? 1), 0);

  return {
    total,
    passed,
    failed: total - passed,
    totalWeight,
    earnedWeight,
    score: totalWeight > 0 ? round2((earnedWeight / totalWeight) * 100) : 0,
    unweightedScore: total > 0 ? round2((passed / total) * 100) : 0,
  };
}

/**
 * A single verdict for the whole submission. Failure modes outrank each other
 * so the headline reflects the most fundamental problem, not just the first
 * test that happened to fail.
 */
export function computeVerdict(results, compileFailed) {
  if (compileFailed) return VERDICT.COMPILE_ERROR;
  if (results.length === 0) return VERDICT.RUNTIME_ERROR;

  const passed = results.filter((r) => r.status === STATUS.PASSED).length;
  if (passed === results.length) return VERDICT.ACCEPTED;

  const has = (s) => results.some((r) => r.status === s);
  if (passed === 0) {
    if (has(STATUS.RUNTIME_ERROR)) return VERDICT.RUNTIME_ERROR;
    if (has(STATUS.TLE)) return VERDICT.TLE;
    if (has(STATUS.MLE)) return VERDICT.MLE;
    return VERDICT.WRONG_ANSWER;
  }
  return VERDICT.PARTIAL;
}

/** Map a raw runner status onto a test-case verdict. */
export function statusFromRun(run, matched) {
  switch (run.status) {
    case 'timeout':
      return STATUS.TLE;
    case 'memory':
      return STATUS.MLE;
    case 'output_limit':
      return STATUS.RUNTIME_ERROR;
    case 'error':
      return STATUS.RUNTIME_ERROR;
    default:
      if (run.exitCode !== 0) return STATUS.RUNTIME_ERROR;
      return matched ? STATUS.PASSED : STATUS.WRONG_ANSWER;
  }
}

const round2 = (n) => Math.round(n * 100) / 100;
