import { db } from '../db/index.js';
import { analyzeCode, classifyApproach } from '../evaluation/tutor.js';

/**
 * Solution-space diversity map.
 *
 * Every Accepted submission already gets run through the same structural
 * analysis used for the solution-comparison feature (loop depth, recursion,
 * containers, sorting). This aggregates that across EVERY student who has
 * solved a problem — one submission per solver, their best-scoring one —
 * and reports what share of solves used which approach, so a student who
 * passed can see there was a fundamentally different way to do it, not just
 * a tidier version of their own.
 *
 * Gated behind a minimum solver count, same honesty discipline as
 * calibration.js and the rest of this platform: too few solvers and the
 * breakdown would just be reporting noise.
 */
const MIN_SOLVERS = 5;
const round1 = (n) => Math.round(Number(n) * 10) / 10;

export async function solutionDiversityFor(questionId) {
  // One row per solver: their single best-scoring Accepted submission,
  // mirroring the window-function pattern plagiarismReport() already uses.
  const best = await db.all(
    `SELECT code, language FROM (
       SELECT s.code, s.language,
              ROW_NUMBER() OVER (PARTITION BY s.user_id ORDER BY s.score DESC, s.submitted_at DESC) AS rn
       FROM submissions s
       WHERE s.question_id = ? AND s.verdict = 'Accepted'
     ) sub WHERE rn = 1`,
    questionId,
  );

  if (best.length < MIN_SOLVERS) {
    return { available: false, solvers: best.length, minSolvers: MIN_SOLVERS };
  }

  const counts = new Map();
  for (const s of best) {
    const approach = classifyApproach(analyzeCode({ code: s.code, language: s.language }));
    counts.set(approach, (counts.get(approach) ?? 0) + 1);
  }

  const approaches = [...counts.entries()]
    .map(([approach, count]) => ({ approach, count, share: round1((count / best.length) * 100) }))
    .sort((a, b) => b.count - a.count);

  return { available: true, solvers: best.length, approaches };
}
