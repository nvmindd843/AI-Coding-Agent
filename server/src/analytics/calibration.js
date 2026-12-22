import { db } from '../db/index.js';
import { VERDICT } from '../evaluation/scoring.js';

/**
 * Difficulty calibration.
 *
 * A problem's difficulty label is whoever authored it saying how hard they
 * expect it to be. This instead reports how hard it has actually turned out
 * to be, from real submissions, and -- only once there is enough data to say
 * so honestly -- flags a label that disagrees with what students actually
 * experienced.
 *
 * The thresholds below are a reasoned judgement call, not a statistically
 * derived boundary, and are stated as such everywhere they are shown. They
 * exist to catch the clear cases ("tagged easy, a third of attempts pass"),
 * not to adjudicate borderline ones.
 */

/** Below this many distinct attempters, a solve rate is too noisy to judge. */
export const MIN_ATTEMPTERS = 5;

const round1 = (n) => Math.round(Number(n) * 10) / 10;

/** Real, measured figures for one question — no judgement attached. */
export async function questionStats(questionId) {
  const totals = await db.get(
    `SELECT COUNT(DISTINCT user_id) AS attempted,
            COUNT(DISTINCT CASE WHEN verdict = ? THEN user_id END) AS solved,
            COUNT(*) AS submissions
     FROM submissions WHERE question_id = ?`,
    VERDICT.ACCEPTED,
    questionId,
  );

  const attempted = totals.attempted ?? 0;
  const solved = totals.solved ?? 0;

  return {
    attempted,
    solved,
    solveRate: attempted ? round1((solved / attempted) * 100) : null,
    avgAttemptsPerStudent: attempted ? round1(totals.submissions / attempted) : null,
  };
}

/**
 * Expected solve-rate band per stated difficulty, and how far outside it
 * counts as worth flagging. Deliberately wide: this is meant to catch a
 * problem that is clearly mislabeled, not to second-guess every number that
 * is merely on the edge of a band.
 */
const EXPECTATIONS = {
  easy: { flagBelow: 35, note: 'solved by fewer than a third of the students who tried it' },
  medium: { flagBelow: 15, flagAbove: 90, noteBelow: 'solved by fewer than one in seven', noteAbove: 'solved by nearly everyone who tried it' },
  hard: { flagAbove: 65, note: 'solved by nearly two in three students who tried it' },
};

/**
 * @returns {{direction: 'harder'|'easier', message: string}|null} null when
 *   there is not enough data, or the solve rate is within the expected band.
 */
export function calibrationFlag(difficulty, stats) {
  if (!stats.attempted || stats.attempted < MIN_ATTEMPTERS) return null;
  const exp = EXPECTATIONS[difficulty];
  if (!exp) return null;

  if (difficulty === 'easy' && stats.solveRate < exp.flagBelow) {
    return { direction: 'harder', message: `Tagged easy, but ${exp.note} (${stats.solveRate}% over ${stats.attempted} students).` };
  }
  if (difficulty === 'hard' && stats.solveRate > exp.flagAbove) {
    return { direction: 'easier', message: `Tagged hard, but ${exp.note} (${stats.solveRate}% over ${stats.attempted} students).` };
  }
  if (difficulty === 'medium') {
    if (stats.solveRate < exp.flagBelow) {
      return { direction: 'harder', message: `Tagged medium, but ${exp.noteBelow} (${stats.solveRate}% over ${stats.attempted} students) -- closer to a hard problem in practice.` };
    }
    if (stats.solveRate > exp.flagAbove) {
      return { direction: 'easier', message: `Tagged medium, but ${exp.noteAbove} (${stats.solveRate}% over ${stats.attempted} students) -- closer to an easy problem in practice.` };
    }
  }
  return null;
}

/** Convenience: stats plus the flag (or null) in one call. */
export async function calibration(questionId, difficulty) {
  const stats = await questionStats(questionId);
  return { ...stats, flag: calibrationFlag(difficulty, stats) };
}
