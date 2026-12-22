import { db, transaction } from '../db/index.js';
import { aiSettings, aiConfigured } from './llm.js';
import { gradeAnswer } from './descriptive.js';

/**
 * Background marking of descriptive quiz answers by two models.
 *
 * Same shape as the code-grading queue (evaluation/gradingQueue.js): there is
 * no worker process. Submitting a quiz adds one 'queued' row per answer to
 * class_quiz_answers and starts a drain in the background of that request
 * (Vercel's waitUntil). Every poll from a student or faculty member waiting
 * on marks starts another short drain, so marking carries on as long as
 * someone is looking, and a row whose instance died mid-mark goes back in
 * the line when its lease runs out.
 *
 * For each answer both graders are asked in parallel. average = (a + b) / 2.
 * If |a - b| > the quiz's review_threshold, the answer is 'needs_review' and
 * has no final mark until a faculty member sets one; otherwise the final mark
 * is the average.
 */

const LEASE_SECONDS = 120;
const MAX_ATTEMPTS = 3;
const CLAIM_LOCK = 727_002;
export const BACKGROUND_BUDGET_MS = 50_000;
export const POLL_BUDGET_MS = 20_000;

/** Run past the response where the host allows it (Vercel); otherwise it simply keeps running. */
export function inBackground(promise) {
  const guarded = promise.catch((err) => console.error('[ai-queue] drain failed:', err));
  const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(guarded);
  return guarded;
}

const round1 = (n) => Math.round(n * 10) / 10;

async function claimNext() {
  return transaction(async () => {
    await db.get('SELECT pg_advisory_xact_lock(?) AS ok', CLAIM_LOCK);
    await db.run(
      "UPDATE class_quiz_answers SET status = 'queued', lease_until = NULL WHERE status = 'grading' AND lease_until < NOW()",
    );
    const busy = await db.get("SELECT COUNT(*) AS n FROM class_quiz_answers WHERE status = 'grading'");
    if (busy.n >= aiSettings().concurrency) return undefined;
    return db.get(
      `UPDATE class_quiz_answers
          SET status = 'grading', grade_attempts = grade_attempts + 1,
              lease_until = NOW() + (? || ' seconds')::interval
        WHERE id = (SELECT id FROM class_quiz_answers WHERE status = 'queued' ORDER BY id LIMIT 1)
        RETURNING *`,
      String(LEASE_SECONDS),
    );
  });
}

/** Mark answers from the front of the line until it is empty, full, or time is up. */
export async function drain(budgetMs = POLL_BUDGET_MS) {
  if (!aiConfigured()) return;
  const started = Date.now();
  while (Date.now() - started < budgetMs) {
    let row;
    try {
      row = await claimNext();
    } catch (err) {
      console.error('[ai-queue] could not claim an answer:', err.message);
      return;
    }
    if (!row) return;
    await markOne(row);
  }
}

async function markOne(row) {
  const q = await db.get(
    `SELECT qq.prompt, qq.model_answer, qq.key_points_json, qz.review_threshold
       FROM class_quiz_questions qq JOIN class_quizzes qz ON qz.id = qq.quiz_id
      WHERE qq.id = ?`,
    row.question_id,
  );
  if (!q) return; // quiz deleted meanwhile; the row went with it

  const { models } = aiSettings();
  const common = {
    question: q.prompt,
    modelAnswer: q.model_answer,
    keyPoints: JSON.parse(q.key_points_json || '[]'),
    maxMarks: row.max_marks,
    answer: row.answer,
  };
  try {
    const [a, b] = await Promise.all([
      gradeAnswer({ ...common, model: models.graderA }),
      gradeAnswer({ ...common, model: models.graderB }),
    ]);
    const average = round1((a.score + b.score) / 2);
    const disagree = Math.abs(a.score - b.score) > q.review_threshold;
    await db.run(
      `UPDATE class_quiz_answers
          SET grader_a_model = ?, grader_a_score = ?, grader_a_feedback = ?,
              grader_b_model = ?, grader_b_score = ?, grader_b_feedback = ?,
              average_score = ?, final_score = ?, status = ?,
              lease_until = NULL, last_error = NULL, graded_at = NOW()
        WHERE id = ?`,
      models.graderA, a.score, a.feedback,
      models.graderB, b.score, b.feedback,
      average, disagree ? null : average, disagree ? 'needs_review' : 'graded',
      row.id,
    );
  } catch (err) {
    console.error(`[ai-queue] answer ${row.id}: ${err.message}`);
    const giveUp = row.grade_attempts >= MAX_ATTEMPTS;
    await db.run(
      "UPDATE class_quiz_answers SET status = ?, lease_until = NULL, last_error = ? WHERE id = ?",
      giveUp ? 'error' : 'queued',
      String(err.message).slice(0, 300),
      row.id,
    );
  }
  await refreshAttempt(row.attempt_id);
}

/**
 * Recompute an attempt's total and status from its answers:
 * grading (some answer has no model marks yet), needs_review (some answer
 * waits on faculty, or marking failed), or graded (every answer has a final mark).
 */
export async function refreshAttempt(attemptId) {
  const rows = await db.all('SELECT status, final_score, max_marks FROM class_quiz_answers WHERE attempt_id = ?', attemptId);
  if (rows.length === 0) return;
  const pending = rows.some((r) => r.status === 'queued' || r.status === 'grading');
  const waiting = rows.some((r) => r.status === 'needs_review' || r.status === 'error');
  const status = pending ? 'grading' : waiting ? 'needs_review' : 'graded';
  const max = rows.reduce((s, r) => s + r.max_marks, 0);
  const total = status === 'graded' ? round1(rows.reduce((s, r) => s + r.final_score, 0)) : null;
  await db.run(
    'UPDATE class_quiz_attempts SET grading_status = ?, score = ?, max_score = ? WHERE id = ?',
    status, total, max, attemptId,
  );
}
