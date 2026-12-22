/**
 * Empirical complexity estimation.
 *
 * We time the submission on tests of differing input size and fit an exponent
 * k such that t ∝ n^k, then snap k to the nearest common complexity class.
 *
 * The hard part is not the fit, it is knowing when NOT to report one. Process
 * start-up costs 45-90 ms depending on the runtime, which swamps the actual
 * work on small inputs — fitting through those points produces confident
 * nonsense (an O(n) solution reading as O(√n), say). So a sample only counts
 * if its runtime clears start-up by a real margin, and if too few samples
 * qualify we say so instead of guessing.
 */

const CLASSES = [
  { max: 0.35, time: 'O(1)', space: 'O(1)' },
  { max: 0.7, time: 'O(√n)', space: 'O(√n)' },
  { max: 1.3, time: 'O(n)', space: 'O(n)' },
  { max: 1.7, time: 'O(n log n)', space: 'O(n log n)' },
  { max: 2.4, time: 'O(n²)', space: 'O(n²)' },
  { max: 3.4, time: 'O(n³)', space: 'O(n³)' },
  { max: Infinity, time: 'O(n³) or worse', space: 'O(n³) or worse' },
];

/** Per-process baseline that has nothing to do with the algorithm. */
const BASELINE_MS = { python: 45, javascript: 45, java: 90 };

/** A sample must clear the baseline by this much to carry any signal. */
const MIN_SIGNAL_MS = 30;

/** Largest input must be at least this many times the smallest to fit a curve. */
const MIN_SIZE_RATIO = 4;

/**
 * @param {Array<{size:number, timeMs:number, memoryKb:number, passed:boolean}>} samples
 * @param {string} language
 */
export function estimateComplexity(samples, language) {
  const passed = samples.filter((s) => s.passed && s.size > 0).sort((a, b) => a.size - b.size);
  const space = estimateSpace(passed);

  if (passed.length < 3) {
    return {
      time: 'Not determined',
      space,
      confidence: 'none',
      note: 'Not enough passing test cases to estimate complexity.',
    };
  }

  const baseline = BASELINE_MS[language] ?? 50;

  // Keep only samples whose runtime is meaningfully above process start-up.
  const signal = passed.filter((s) => s.timeMs - baseline >= MIN_SIGNAL_MS);

  if (signal.length < 2) {
    return {
      time: 'O(n) or better',
      space,
      confidence: 'low',
      note: `Every test finished within ${MIN_SIGNAL_MS} ms of interpreter start-up, so growth could not be measured. The solution is comfortably inside the time limit.`,
    };
  }

  const small = signal[0];
  const large = signal[signal.length - 1];

  if (large.size < small.size * MIN_SIZE_RATIO) {
    return {
      time: 'Not determined',
      space,
      confidence: 'none',
      note: `The tests that ran long enough to measure covered too narrow a range of input sizes (${small.size}–${large.size} bytes) to fit a growth curve.`,
    };
  }

  const tSmall = Math.max(small.timeMs - baseline, 1);
  const tLarge = Math.max(large.timeMs - baseline, 1);
  const k = Math.log(tLarge / tSmall) / Math.log(large.size / small.size);
  const cls = CLASSES.find((c) => k <= c.max);

  return {
    time: cls.time,
    space,
    // Two points is a line through noise; call that low no matter how clean it looks.
    confidence: signal.length >= 4 ? 'medium' : 'low',
    exponent: Math.round(k * 100) / 100,
    note: `Fitted from ${signal.length} test${signal.length === 1 ? '' : 's'} long enough to measure, spanning input sizes ${small.size}–${large.size} bytes. Timing estimates are approximate.`,
  };
}

function estimateSpace(passed) {
  // Memory is sampled by polling, so short runs have no reading at all. Only
  // measured samples can support an estimate.
  const measured = passed.filter((s) => s.memoryKb > 0);
  if (measured.length < 2) return 'Not determined';

  const small = measured[0];
  const large = measured[measured.length - 1];
  const sizeRatio = large.size / Math.max(small.size, 1);
  if (sizeRatio < MIN_SIZE_RATIO) return 'Not determined';

  // The smallest run's footprint is essentially the interpreter/VM baseline;
  // what matters is how much the program adds above it.
  const growth = (large.memoryKb - small.memoryKb) / Math.max(small.memoryKb, 1);
  if (growth < 0.1) return 'O(1) auxiliary';

  const k = Math.log(Math.max(large.memoryKb / small.memoryKb, 1.0001)) / Math.log(sizeRatio);
  return CLASSES.find((c) => k <= c.max).space;
}
