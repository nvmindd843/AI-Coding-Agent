import { db } from '../db/index.js';
import { VERDICT } from '../evaluation/scoring.js';

/**
 * Confidence calibration.
 *
 * At submit time a student can optionally rate how sure they are the
 * solution passes (1-5). This compares that stated confidence against what
 * actually happened, per topic, and reports whether the student runs
 * over- or under-confident there — a metacognitive signal ("you think you
 * know DP better than you do") distinct from raw solve rate, and one no
 * judge platform in this space surfaces.
 *
 * Deterministic, banded thresholds, same honesty discipline as
 * calibration.js (difficulty mislabeling) and skill.js: a minimum sample
 * gate before saying anything, and a plain description rather than a
 * manufactured score.
 */

const MIN_SAMPLES = 3;
const round1 = (n) => Math.round(Number(n) * 10) / 10;

/**
 * @returns {Array<{topic:string, samples:number, avgConfidence:number, acceptRate:number, band:string, note:string}>}
 *   Topics with at least MIN_SAMPLES confidence-rated submissions, worst
 *   calibration gap first.
 */
export async function confidenceCalibrationFor(userId) {
  const rows = await db.all(
    `SELECT topic_slug,
            COUNT(*) AS samples,
            AVG(confidence) AS avg_confidence,
            AVG(CASE WHEN verdict = ? THEN 1.0 ELSE 0 END) AS accept_rate
     FROM submissions
     WHERE user_id = ? AND confidence IS NOT NULL
     GROUP BY topic_slug
     HAVING COUNT(*) >= ?`,
    VERDICT.ACCEPTED,
    userId,
    MIN_SAMPLES,
  );

  return rows
    .map((r) => {
      // Confidence (1-5) and accept rate (0-1) are put on the same 0-1 scale
      // so "gap" is a single comparable number: positive means stated
      // confidence ran ahead of the actual outcome.
      const confidenceFrac = (r.avg_confidence - 1) / 4;
      const gap = confidenceFrac - r.accept_rate;

      let band;
      let note;
      if (gap >= 0.25) {
        band = 'overconfident';
        note = 'Stated confidence has run well ahead of the actual accept rate here — worth double-checking edge cases before submitting.';
      } else if (gap <= -0.25) {
        band = 'underconfident';
        note = 'This is solved more often than the stated confidence suggests — trust the work a bit more here.';
      } else {
        band = 'well-calibrated';
        note = 'Stated confidence tracks the actual outcome reasonably closely here.';
      }

      return {
        topic: r.topic_slug,
        samples: r.samples,
        avgConfidence: round1(r.avg_confidence),
        acceptRate: round1(r.accept_rate * 100),
        band,
        note,
        gapMagnitude: Math.abs(gap),
      };
    })
    .sort((a, b) => b.gapMagnitude - a.gapMagnitude)
    .map(({ gapMagnitude, ...rest }) => rest);
}
