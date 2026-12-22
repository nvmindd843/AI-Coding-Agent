import crypto from 'node:crypto';
import { db, logActivity } from '../db/index.js';
import { runTrusted } from '../execution/runner.js';
import { normaliseOutput } from '../evaluation/compare.js';
import { QUIZ } from './quiz.js';

/**
 * Loads understanding-check items, deriving the answer to every
 * predict_output item by running its snippet.
 *
 * The authored `expect` field is treated as a claim to be checked, not as the
 * answer key. If execution disagrees with it the item is rejected and reported
 * rather than loaded, because a quiz that marks a correct answer wrong is
 * worse than no quiz: it teaches the student to distrust the tool.
 *
 * Determinism is confirmed by a second run. A snippet whose output varies
 * cannot be a fair question, so it is refused.
 */

const existing = (moduleId, ordinal) =>
  db.get('SELECT id FROM quiz_items WHERE module_id = ? AND ordinal = ?', moduleId, ordinal);

export const quizCount = async () => (await db.get('SELECT COUNT(*) AS n FROM quiz_items')).n;
export const quizSize = () => QUIZ.length;
export const quizIsComplete = async () => (await quizCount()) >= QUIZ.length;

let seeding = null;

async function resolveAnswer(item) {
  if (item.kind === 'mcq') {
    // Nothing to execute. The one thing worth enforcing is that the authored
    // answer is actually one of the offered options — a typo there would make
    // the item unanswerable.
    if (!Array.isArray(item.options) || item.options.length < 2) {
      throw new Error('an mcq item needs at least two options');
    }
    if (!item.options.includes(item.answer)) {
      throw new Error(`authored answer "${item.answer}" is not one of the options`);
    }
    return item.answer;
  }

  const first = await runTrusted({ language: item.language, code: item.snippet });
  if (!first.ok) {
    throw new Error(`snippet did not run cleanly (${first.reason}): ${(first.output ?? '').slice(0, 200)}`);
  }

  const produced = normaliseOutput(first.stdout);
  if (produced === '') throw new Error('snippet printed nothing, so there is nothing to predict');

  const second = await runTrusted({ language: item.language, code: item.snippet });
  if (!second.ok || normaliseOutput(second.stdout) !== produced) {
    throw new Error('snippet is not deterministic — two runs disagreed');
  }

  // The author's prediction is a claim about the snippet, and the snippet is
  // the authority. Disagreement means one of them is wrong and a human has to
  // decide which, so refuse to guess.
  if (item.expect != null && normaliseOutput(item.expect) !== produced) {
    throw new Error(
      `authored expectation disagrees with what the snippet prints — expected ${JSON.stringify(
        normaliseOutput(item.expect),
      )}, ran as ${JSON.stringify(produced)}`,
    );
  }

  return produced;
}

async function seed({ onProgress } = {}) {
  let added = 0;
  let failed = 0;

  // Ordinal is the item's position within its own module, which is what the
  // client orders by and what makes seeding idempotent.
  const seen = {};
  for (const item of QUIZ) {
    seen[item.moduleId] = (seen[item.moduleId] ?? 0) + 1;
    const ordinal = seen[item.moduleId];
    if (await existing(item.moduleId, ordinal)) continue;

    try {
      const answer = await resolveAnswer(item);
      await db.run(
        `INSERT INTO quiz_items
         (public_id, module_id, ordinal, kind, prompt, language, snippet, options_json, answer, explanation)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        `X-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        item.moduleId,
        ordinal,
        item.kind,
        item.prompt,
        item.language ?? null,
        item.snippet ?? null,
        item.options ? JSON.stringify(item.options) : null,
        answer,
        item.explanation,
      );
      added += 1;
    } catch (err) {
      failed += 1;
      onProgress?.(`  ! QUIZ ${item.moduleId}#${ordinal} rejected: ${err.message}`);
    }
  }

  const total = await quizCount();
  if (added || failed) {
    onProgress?.(`  Understanding checks: ${total}/${QUIZ.length} loaded (${added} added, ${failed} rejected)`);
    await logActivity(null, 'quiz.seeded', { added, failed, total });
  }
  return { added, failed, total };
}

/** Idempotent; repeated calls share one in-flight run. */
export async function ensureQuizReady(options) {
  if (await quizIsComplete()) return { added: 0, failed: 0, total: await quizCount() };
  seeding ??= seed(options).finally(() => {
    seeding = null;
  });
  return seeding;
}

/**
 * Items for one module, shaped for a student.
 *
 * The `answer` column is never selected here. An item the student has already
 * answered comes back with their attempt and the explanation attached; one
 * they have not is bare, so the page cannot leak the answer into the DOM.
 */
export async function quizForStudent(userId, moduleId) {
  const items = await db.all(
    `SELECT q.id, q.public_id, q.kind, q.prompt, q.language, q.snippet, q.options_json, q.explanation,
            (SELECT a.correct FROM quiz_attempts a
              WHERE a.item_id = q.id AND a.user_id = ?
              ORDER BY a.id DESC LIMIT 1) AS last_correct,
            (SELECT a.answer_given FROM quiz_attempts a
              WHERE a.item_id = q.id AND a.user_id = ?
              ORDER BY a.id DESC LIMIT 1) AS last_answer
     FROM quiz_items q
     WHERE q.module_id = ?
     ORDER BY q.ordinal`,
    userId,
    userId,
    moduleId,
  );

  return items.map((r) => {
    const answered = r.last_correct != null;
    return {
      id: r.public_id,
      kind: r.kind,
      prompt: r.prompt,
      language: r.language,
      snippet: r.snippet,
      options: r.options_json ? JSON.parse(r.options_json) : null,
      answered,
      correct: answered ? Boolean(r.last_correct) : null,
      yourAnswer: answered ? r.last_answer : null,
      // Withheld until they have committed to an answer.
      explanation: answered ? r.explanation : null,
    };
  });
}

/** Per-module counts for the learning-path summary. */
export async function quizProgress(userId) {
  const rows = await db.all(
    `SELECT q.module_id,
            COUNT(*) AS total,
            SUM(CASE WHEN c.correct = 1 THEN 1 ELSE 0 END) AS correct
     FROM quiz_items q
     LEFT JOIN (
       SELECT a.item_id, MAX(a.correct) AS correct
       FROM quiz_attempts a WHERE a.user_id = ?
       GROUP BY a.item_id
     ) c ON c.item_id = q.id
     GROUP BY q.module_id`,
    userId,
  );

  const byModule = {};
  for (const r of rows) {
    byModule[r.module_id] = { total: r.total, correct: r.correct ?? 0 };
  }
  return byModule;
}

/**
 * Grade one answer.
 *
 * predict_output is compared with the same normalisation the grader uses on a
 * submission, so trailing whitespace is forgiven exactly as it is there and a
 * student is never marked wrong for something that would have been accepted.
 */
export async function gradeQuizAnswer({ userId, publicId, given }) {
  const item = await db.get('SELECT * FROM quiz_items WHERE public_id = ?', publicId);
  if (!item) return null;

  const correct =
    item.kind === 'mcq'
      ? given.trim() === item.answer
      : normaliseOutput(given) === normaliseOutput(item.answer);

  await db.run(
    'INSERT INTO quiz_attempts (user_id, item_id, answer_given, correct) VALUES (?,?,?,?)',
    userId,
    item.id,
    given.slice(0, 4000),
    correct ? 1 : 0,
  );

  return {
    correct,
    // Only released once an answer has been committed.
    answer: item.answer,
    explanation: item.explanation,
  };
}
