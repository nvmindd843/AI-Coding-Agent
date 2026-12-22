import { config } from '../config.js';
import { runTrusted, runProgram } from '../execution/runner.js';
import { parseGeneratedCases } from '../questions/generator.js';

/**
 * Empirical complexity CURVE, as a chart — not a one-line verdict.
 *
 * The scoring pipeline already estimates a complexity class from hidden-test
 * timings (see complexity.js), but it only ever reports a label. This runs the
 * student's OWN code, live, on a ladder of input sizes drawn from the
 * problem's own generator, and hands back the raw (size, time) points so the
 * client can plot them next to reference O(n), O(n log n) and O(n²) curves.
 * Seeing your own line visibly bend upward relative to those references is a
 * different kind of understanding than reading "your code looks like O(n²)".
 *
 * This checks nothing about correctness. It is purely about how running time
 * grows, and says so.
 */

/** A rough proxy for "n": the leading integer of a "count, then that many
 *  values" input, falling back to byte length when the shape doesn't match. */
function estimateSize(input) {
  const firstLine = String(input).split('\n', 1)[0].trim();
  const n = Number(firstLine);
  if (Number.isInteger(n) && n > 0 && String(n) === firstLine) return { n, label: 'n' };
  return { n: input.length, label: 'input size (bytes)' };
}

const MAX_POINTS = 6;
/** Cap the per-point timeout well below the real grading limit, so a single
 *  slow point cannot make exploring the curve itself expensive. */
const PROBE_TIMEOUT_MS = Math.min(config.exec.timeoutMs, 4000);

export async function probeComplexity({ question, language, code }) {
  if (!question.generator_code) {
    return { ok: false, reason: 'no_generator', detail: 'This problem has no test generator, so input sizes cannot be produced for it.' };
  }

  const genRun = await runTrusted({ language: 'python', code: question.generator_code });
  if (!genRun.ok) {
    return { ok: false, reason: 'generator_failed' };
  }

  const cases = parseGeneratedCases(genRun.stdout).map((c) => ({ ...c, ...estimateSize(c.input) }));
  if (cases.length === 0) {
    return { ok: false, reason: 'no_cases' };
  }

  // One case per distinct size, smallest to largest, then spread picks
  // evenly across that range rather than clustering on whatever categories
  // happen to be numerous.
  const bySize = new Map();
  for (const c of cases) if (!bySize.has(c.n)) bySize.set(c.n, c);
  const sorted = [...bySize.values()].sort((a, b) => a.n - b.n);

  const label = sorted[0].label;
  const picked = [];
  if (sorted.length <= MAX_POINTS) {
    picked.push(...sorted);
  } else {
    for (let i = 0; i < MAX_POINTS; i += 1) {
      const idx = Math.round((i * (sorted.length - 1)) / (MAX_POINTS - 1));
      picked.push(sorted[idx]);
    }
  }
  // De-dup after the index spread (small lists can repeat an index).
  const uniquePicked = [...new Map(picked.map((p) => [p.n, p])).values()];

  const points = [];
  for (const c of uniquePicked) {
    const run = await runProgram({
      language,
      code,
      cases: [{ input: c.input }],
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (!run.compile.ok) {
      return { ok: false, reason: 'compile_error', detail: run.compile.output };
    }
    const r = run.results[0];
    points.push({
      n: c.n,
      timeMs: r.status === 'timeout' ? PROBE_TIMEOUT_MS : (r.timeMs ?? 0),
      hitLimit: r.status === 'timeout',
      crashed: r.status === 'ok' && r.exitCode !== 0,
    });
  }

  return { ok: true, label, points };
}
