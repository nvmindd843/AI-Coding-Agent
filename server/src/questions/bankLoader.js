import { db, logActivity } from '../db/index.js';
import { BANK } from './bank.js';
import { BEGINNER_BANK } from './beginnerBank.js';
import { ingestDraft } from './generator.js';

/**
 * The beginner set is listed first so that a fresh install seeds the easiest
 * problems before the harder ones — if seeding is still in progress when the
 * first student asks for a problem, what exists already is the right rung.
 */
const ALL_PROBLEMS = [...BEGINNER_BANK, ...BANK];

/**
 * Loads the built-in problem bank into the database.
 *
 * Each problem goes through the same validator as an AI-generated question, so
 * seeding is not instant — the reference solution is executed against every
 * generated test to derive expected outputs. It runs once; on later starts the
 * questions already exist and this is a no-op.
 *
 * Seeding is kicked off in the background at boot so it never blocks the server
 * from listening, and `ensureBankReady()` lets a request wait for it.
 */

let seeding = null;

const existing = (title) =>
  db.get("SELECT id, public_id FROM questions WHERE title = ? AND source = 'bank'", title);

export const bankCount = async () =>
  (await db.get("SELECT COUNT(*) AS n FROM questions WHERE source = 'bank'")).n;

export const bankIsComplete = async () => (await bankCount()) >= ALL_PROBLEMS.length;

async function seed({ onProgress } = {}) {
  const started = Date.now();
  let added = 0;
  let failed = 0;

  for (const problem of ALL_PROBLEMS) {
    if (await existing(problem.title)) continue;
    try {
      // The whole problem object is the draft — `topic` and `difficulty` must
      // stay on it, because the validator cross-checks them against what was
      // requested.
      const q = await ingestDraft({
        draft: problem,
        topicSlug: problem.topic,
        difficulty: problem.difficulty,
        userId: null,
        source: 'bank',
      });
      added += 1;
      onProgress?.(`  + ${q.public_id} ${problem.title} (${problem.topic}/${problem.difficulty})`);
    } catch (err) {
      failed += 1;
      // A bank problem that fails validation is a bug in the problem, not in
      // the platform. Report it loudly but keep loading the rest.
      onProgress?.(`  ! FAILED ${problem.title}: ${err.message}`);
    }
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const total = await bankCount();
  if (added || failed) {
    onProgress?.(`  Problem bank ready: ${total}/${ALL_PROBLEMS.length} available (${added} added, ${failed} failed) in ${seconds}s`);
    await logActivity(null, 'bank.seeded', { added, failed, total });
  }
  return { added, failed, total };
}

/**
 * Push authored hints onto problems that are already in the database.
 *
 * Seeding skips any problem whose title already exists, so editing or adding
 * hints in the bank definition would never reach an installed database —
 * which is exactly what happened when hints were first added for the
 * beginner set only. This reconciles the two on every start: it compares the
 * stored hints against the definition and writes only where they differ, so
 * it is a no-op once they agree and it costs nothing to run.
 *
 * Only the hints column is touched. Problem statements and tests stay
 * immutable once validated, because a historical submission has to remain
 * interpretable against the problem as it stood when it was graded.
 */
export async function syncHints() {
  const rows = await db.all("SELECT id, title, hints_json FROM questions WHERE source = 'bank'");
  const byTitle = new Map(rows.map((r) => [r.title, r]));

  let changed = 0;
  for (const problem of ALL_PROBLEMS) {
    const row = byTitle.get(problem.title);
    if (!row) continue; // not seeded yet; it will carry its hints on insert

    const wanted = Array.isArray(problem.hints) && problem.hints.length
      ? JSON.stringify(problem.hints)
      : null;

    if ((row.hints_json ?? null) === wanted) continue;
    await db.run('UPDATE questions SET hints_json = ? WHERE id = ?', wanted, row.id);
    changed += 1;
  }
  return changed;
}

/** Idempotent: repeated calls share one in-flight seeding run. */
export async function ensureBankReady(options) {
  // Cheap and idempotent, and it must run for callers that never go through
  // index.js — the test suite builds the app directly.
  await syncHints();
  if (await bankIsComplete()) return { added: 0, failed: 0, total: await bankCount() };
  seeding ??= seed(options).finally(async () => {
    await syncHints();
    seeding = null;
  });
  return seeding;
}

/**
 * Choose a bank problem for this user.
 *
 * Preference order: an unattempted problem at the requested topic and
 * difficulty, then the requested topic at any difficulty, then any unattempted
 * problem, and finally the problem they have attempted least recently — so
 * Practice always returns something rather than dead-ending.
 */
export async function pickFromBank({ userId, topicSlug, difficulty }) {
  const rows = await db.all(
    `SELECT q.*,
            (SELECT COUNT(*) FROM submissions s WHERE s.question_id = q.id AND s.user_id = ?) AS attempts,
            (SELECT MAX(s.submitted_at) FROM submissions s WHERE s.question_id = q.id AND s.user_id = ?) AS last_attempt
     FROM questions q
     WHERE q.source = 'bank'`,
    userId,
    userId,
  );

  if (rows.length === 0) return null;

  const unattempted = rows.filter((r) => r.attempts === 0);

  const pick = (list) => (list.length ? list[Math.floor(Math.random() * list.length)] : null);

  // A student who has solved almost nothing yet is served the fundamentals set
  // first, whatever the adaptive engine asked for. Dropping someone's very
  // first session onto Kadane's algorithm teaches them that they cannot do
  // this; starting on "read two numbers and add them" does not.
  const solved = (
    await db.get(
      "SELECT COUNT(DISTINCT question_id) AS n FROM submissions WHERE user_id = ? AND verdict = 'Accepted'",
      userId,
    )
  ).n;

  if (solved < BEGINNER_GRADUATION) {
    const beginner = unattempted.filter((r) => r.tier === 'beginner');
    const chosen =
      pick(beginner.filter((r) => r.topic_slug === topicSlug)) ?? pick(beginner);
    if (chosen) return chosen;
  }

  return (
    pick(unattempted.filter((r) => r.topic_slug === topicSlug && r.difficulty === difficulty)) ??
    pick(unattempted.filter((r) => r.topic_slug === topicSlug)) ??
    pick(unattempted.filter((r) => r.difficulty === difficulty)) ??
    pick(unattempted) ??
    // Everything has been attempted — revisit the least recently seen.
    rows.sort((a, b) => String(a.last_attempt ?? '').localeCompare(String(b.last_attempt ?? '')))[0]
  );
}

/** Distinct problems solved before Practice stops prioritising the beginner set. */
export const BEGINNER_GRADUATION = 6;

export const bankSize = () => ALL_PROBLEMS.length;

/** Distinct topics covered by the problems actually loaded. */
export const bankTopicCount = async () =>
  (await db.get("SELECT COUNT(DISTINCT topic_slug) AS n FROM questions WHERE source = 'bank'")).n;
