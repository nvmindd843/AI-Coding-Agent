import { db } from '../db/index.js';
import { VERDICT } from '../evaluation/scoring.js';

/**
 * Debugging skill, tracked separately from solving skill.
 *
 * "Writes correct code" (skill_profiles / proficiency) and "finds bugs in
 * code that isn't yours" are genuinely different abilities that interview
 * prep never separates. One honestly-labelled signal, gated behind a minimum
 * sample size rather than an invented score:
 *
 *   - Self-debugging: average submissions needed to go from a problem's
 *     first attempt to its first Accepted. Lower is more efficient at
 *     diagnosing and fixing your own mistakes.
 *
 * No cross-student percentile is computed here: with no reliable, privacy-
 * safe population to compare against locally, a manufactured "40th
 * percentile" would be a confident-sounding guess, which is exactly what
 * this platform avoids everywhere else.
 */

const MIN_SOLVED = 3;
const round1 = (n) => Math.round(Number(n) * 10) / 10;

async function selfDebuggingSkill(userId) {
  const solvedQuestionIds = (
    await db.all(
      'SELECT DISTINCT question_id FROM submissions WHERE user_id = ? AND verdict = ?',
      userId,
      VERDICT.ACCEPTED,
    )
  ).map((r) => r.question_id);

  if (solvedQuestionIds.length < MIN_SOLVED) {
    return { available: false, solved: solvedQuestionIds.length, note: `Solve at least ${MIN_SOLVED} problems to see this.` };
  }

  let totalAttempts = 0;
  for (const qid of solvedQuestionIds) {
    const firstId = (
      await db.get(
        'SELECT MIN(id) AS id FROM submissions WHERE user_id = ? AND question_id = ? AND verdict = ?',
        userId,
        qid,
        VERDICT.ACCEPTED,
      )
    ).id;
    const row = await db.get(
      'SELECT COUNT(*) AS n FROM submissions WHERE user_id = ? AND question_id = ? AND id <= ?',
      userId,
      qid,
      firstId,
    );
    totalAttempts += row.n;
  }

  const avgAttemptsToSolve = round1(totalAttempts / solvedQuestionIds.length);
  const band = avgAttemptsToSolve <= 2 ? 'efficient' : avgAttemptsToSolve <= 4 ? 'typical' : 'many attempts';
  return { available: true, avgAttemptsToSolve, solved: solvedQuestionIds.length, band };
}

export async function debuggingSkillFor(userId) {
  return {
    selfDebugging: await selfDebuggingSkill(userId),
  };
}
