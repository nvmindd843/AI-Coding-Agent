import { config } from '../config.js';
import { runProgram } from '../execution/runner.js';
import { generateMutants } from './mutate.js';
import { normaliseOutput } from './compare.js';

/**
 * "Prove you understand it" — a quick comprehension gate before a worked
 * solution is handed over, so viewing one can't become pure copy-paste
 * without at least forcing engagement with what the reference actually
 * does.
 *
 * The question is always the same shape: "what does the reference solution
 * print for this example input?" The wrong answers are not invented —
 * they are drawn from the SAME mutant-generation machinery the mutation-
 * challenge feature already uses, executed on the same input. Every option,
 * right or wrong, was actually run; nothing here is typed in by hand or
 * guessed by a model.
 *
 * Deliberately fails OPEN: if no example input exists, or mutation
 * generation can't produce a distinct wrong output for this particular
 * reference solution, `available` is false and the worked-solution route
 * skips the gate entirely rather than blocking a feature the architecture
 * cannot support for this problem.
 */

const MAX_OPTIONS = 4;
const MAX_MUTANTS_TO_TRY = 40;

const TIMEOUT = config.exec.trustedTimeoutMs;

async function runOne(language, code, input) {
  const run = await runProgram({ language, code, cases: [{ input }], timeoutMs: TIMEOUT });
  return { compiled: run.compile.ok, result: run.results[0] };
}

/** The correct output alone — used to verify an answer, without regenerating options. */
export async function referenceOutputFor(question, exampleInput) {
  const { compiled, result } = await runOne(question.reference_language, question.reference_code, exampleInput);
  if (!compiled || !result || result.status !== 'ok' || result.exitCode !== 0) return null;
  return normaliseOutput(result.stdout);
}

/** Full multiple-choice question: the correct output plus distinct wrong ones from mutants. */
export async function buildComprehensionCheck(question, exampleInput) {
  const correct = await referenceOutputFor(question, exampleInput);
  if (correct === null) return { available: false };

  const mutants = generateMutants(question.reference_code, question.reference_language, { limit: MAX_MUTANTS_TO_TRY });
  const wrong = new Set();
  for (const m of mutants) {
    if (wrong.size >= MAX_OPTIONS - 1) break;
    const { compiled, result } = await runOne(question.reference_language, m.code, exampleInput);
    if (!compiled || !result || result.status !== 'ok' || result.exitCode !== 0) continue;
    const out = normaliseOutput(result.stdout);
    if (out && out !== correct) wrong.add(out);
  }

  if (wrong.size === 0) return { available: false };

  const options = [correct, ...wrong];
  for (let i = options.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }

  return { available: true, exampleInput, options };
}
