import { snapshotFor } from './watermark.js';
import { db } from '../db/index.js';
import { submitSolution, screen } from '../evaluation/evaluate.js';
import { toolchainAvailability } from '../execution/languages.js';

/**
 * Grade the work a candidate had on screen when their sitting was closed.
 *
 * "Ends the test with the score so far" has to mean something, so the editor
 * snapshot taken during the sitting is run against the full suite exactly as a
 * normal submission would be. The result is a real submission row: it appears
 * in the student's history, counts towards their score and is visible to the
 * faculty member, which is the whole point of grading it at all.
 *
 * Returns null rather than throwing when there is nothing gradeable (no
 * snapshot, an empty editor, a toolchain this host does not have). A sitting
 * must still end cleanly in that case -- the student simply scores whatever
 * their earlier submissions already earned.
 */
export async function gradeSnapshot({ user, question }) {
  const snap = await snapshotFor(user.id, question.id);
  if (!snap?.code?.trim() || !snap.language) return null;

  const toolchain = toolchainAvailability()[snap.language];
  if (!toolchain?.available) return null;

  try {
    const screened = screen(snap.language, snap.code);
    if (!screened.ok) return null;
    const result = await submitSolution({ user, question, language: snap.language, code: snap.code });
    await db.run(
      'UPDATE assignment_attempts SET final_score = ?, final_verdict = ? WHERE user_id = ? AND question_id = ?',
      result.score,
      result.verdict,
      user.id,
      question.id,
    );
    return result;
  } catch {
    // Grading is best-effort at this point: the attempt is over either way and
    // a failure here must not stop it being recorded as over.
    return null;
  }
}
