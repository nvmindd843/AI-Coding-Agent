import { db } from '../db/index.js';
import { ERROR_PATTERNS } from '../evaluation/explainError.js';

/**
 * Root-cause diffing against a student's own past failures.
 *
 * `mistake_log` tags every non-Accepted submission with a short, deterministic
 * label: the matched error pattern's id when explainError() recognised one
 * (see explainError.js), otherwise a label derived from the verdict itself
 * (wrong answer, time limit, etc). Nothing here is inferred by a model — it
 * is the same pattern match already used to build "explain this error",
 * reused as a history instead of a one-off.
 *
 * The point is not the log entry itself but closing the loop: the NEXT time
 * the same tag shows up, in the same topic, the student is told so, instead
 * of the pattern sitting silently in a table nobody reads.
 */

const VERDICT_TAG_LABEL = {
  wrong_answer: 'Wrong answer',
  compile_error: 'Compilation error',
  runtime_error: 'Runtime error (unrecognised)',
  time_limit_exceeded: 'Time limit exceeded',
  memory_limit_exceeded: 'Memory limit exceeded',
};

const PATTERN_TITLE = Object.fromEntries(ERROR_PATTERNS.map((p) => [p.id, p.title]));

export function tagLabel(tag) {
  return PATTERN_TITLE[tag] ?? VERDICT_TAG_LABEL[tag] ?? tag;
}

/** Fallback tag when no specific error pattern matched, derived from the verdict. */
export function fallbackTagFor(verdict) {
  const map = {
    'Wrong Answer': 'wrong_answer',
    'Compilation Error': 'compile_error',
    'Runtime Error': 'runtime_error',
    'Time Limit Exceeded': 'time_limit_exceeded',
    'Memory Limit Exceeded': 'memory_limit_exceeded',
  };
  return map[verdict] ?? 'other';
}

/** Record one non-Accepted submission's mistake tag. Called once, at submit time. */
export async function logMistake({ userId, submissionId, topicSlug, tag }) {
  await db.run(
    'INSERT INTO mistake_log (user_id, submission_id, topic_slug, tag) VALUES (?, ?, ?, ?)',
    userId,
    submissionId,
    topicSlug,
    tag,
  );
}

const DEFAULT_SINCE_DAYS = 14;
const DEFAULT_LIMIT = 5;

/**
 * Past occurrences of the SAME tag, in the SAME topic, for this user,
 * excluding the submission that just triggered the lookup — i.e. "have you
 * made exactly this mistake before, recently, in this area."
 */
export async function recentSimilarMistakes(
  { userId, tag, topicSlug, excludeSubmissionId },
  { sinceDays = DEFAULT_SINCE_DAYS, limit = DEFAULT_LIMIT } = {},
) {
  const rows = await db.all(
    `SELECT ml.created_at, s.public_id AS submission_public_id, s.question_title
     FROM mistake_log ml JOIN submissions s ON s.id = ml.submission_id
     WHERE ml.user_id = ? AND ml.tag = ? AND ml.topic_slug = ? AND ml.submission_id != ?
       AND EXTRACT(EPOCH FROM (NOW() - ml.created_at)) / 86400.0 <= ?
     ORDER BY ml.created_at DESC
     LIMIT ?`,
    userId,
    tag,
    topicSlug,
    excludeSubmissionId,
    sinceDays,
    limit,
  );

  if (rows.length === 0) return null;

  return {
    tag,
    label: tagLabel(tag),
    count: rows.length,
    sinceDays,
    recent: rows.map((r) => ({
      submissionId: r.submission_public_id,
      questionTitle: r.question_title,
      at: r.created_at,
    })),
  };
}
