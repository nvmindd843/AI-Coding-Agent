import crypto from 'node:crypto';
import { db, transaction } from '../db/index.js';
import { config } from '../config.js';
import { findQuestionByPublicId } from '../questions/generator.js';
import { awardBadges } from '../engagement/index.js';
import { explainError } from './explainError.js';
import { submitSolution, runVisibleTests } from './evaluate.js';

/**
 * One first-come, first-served line for Run and Submit.
 *
 * The code-runner provider allows only a few runs at once for the whole
 * account, and on Vercel every request may be on a different instance. So
 * a click only adds a job to `grading_jobs` and answers at once (202). At
 * most `limit` jobs are 'running' at any moment, across all instances; the
 * rest wait as 'queued', oldest first.
 *
 * There is no worker process. Jobs are taken off the line by drain(), which
 * runs (a) in the background of the request that added a job (Vercel's
 * waitUntil) and (b) inside every status poll from a waiting student. A
 * drain takes the OLDEST queued job, not necessarily its own, so the line
 * stays in order. When the line is full a drain does nothing and returns at
 * once: nobody sits in a loop asking the database for a free slot.
 *
 * A job whose instance died mid-run keeps 'running' until its lease runs
 * out, then goes back to the front of the line.
 */

const LEASE_SECONDS = 150;
const MAX_ATTEMPTS = 3;
// Start no new job after this long inside one request, so a request never
// runs into the 120 s function limit.
const BACKGROUND_BUDGET_MS = 50_000;
const POLL_BUDGET_MS = 25_000;
const CLAIM_LOCK = 727_001; // pg advisory lock id for "taking a job off the line"

export const queueLimit = () => Math.max(1, config.exec.remote.globalConcurrency || config.exec.remote.concurrency);

/** Run a promise past the response where the host allows it (Vercel), else let it run. */
function inBackground(promise) {
  const guarded = promise.catch((err) => console.error('[queue] background drain failed:', err));
  const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(guarded);
}

export async function enqueueJob({ kind, userId, questionPublicId, language, code, confidence }) {
  const publicId = `G-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  await db.run(
    `INSERT INTO grading_jobs (public_id, kind, user_id, question_public_id, language, code, confidence)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    publicId,
    kind,
    userId,
    questionPublicId,
    language,
    code,
    confidence ?? null,
  );
  inBackground(drain(BACKGROUND_BUDGET_MS));
  // Housekeeping now and then instead of a scheduled task.
  if (Math.random() < 0.02) {
    db.run("DELETE FROM grading_jobs WHERE finished_at < NOW() - INTERVAL '2 days'").catch(() => {});
  }
  return publicId;
}

/**
 * Take the oldest queued job if fewer than `limit` are running. One short
 * transaction under an advisory lock, so two instances can never both take
 * the last free place. Returns the job row, or undefined.
 */
async function claimNext() {
  return transaction(async () => {
    await db.get('SELECT pg_advisory_xact_lock(?) AS ok', CLAIM_LOCK);
    // A job whose grader died: back in line (it keeps its place, by id).
    await db.run(
      "UPDATE grading_jobs SET status = 'queued', lease_until = NULL WHERE status = 'running' AND lease_until < NOW()",
    );
    const running = await db.get("SELECT COUNT(*) AS n FROM grading_jobs WHERE status = 'running'");
    if (running.n >= queueLimit()) return undefined;
    return db.get(
      `UPDATE grading_jobs
          SET status = 'running', attempts = attempts + 1,
              lease_until = NOW() + (? || ' seconds')::interval,
              started_at = COALESCE(started_at, NOW())
        WHERE id = (SELECT id FROM grading_jobs WHERE status = 'queued' ORDER BY id LIMIT 1)
        RETURNING *`,
      String(LEASE_SECONDS),
    );
  });
}

/** Process jobs from the front of the line until it is empty, full, or time is up. */
export async function drain(budgetMs) {
  const started = Date.now();
  while (Date.now() - started < budgetMs) {
    let job;
    try {
      job = await claimNext();
    } catch (err) {
      console.error('[queue] could not take a job:', err.message);
      return;
    }
    if (!job) return;
    await processJob(job);
  }
}

async function runJob(job, user, question) {
  if (job.kind === 'run') {
    const result = await runVisibleTests({ question, language: job.language, code: job.code });
    return buildRunResponse(result);
  }
  const result = await submitSolution({
    user,
    question,
    language: job.language,
    code: job.code,
    confidence: job.confidence ?? undefined,
  });
  let newBadges = [];
  try { newBadges = await awardBadges(user.id); } catch { /* non-critical */ }
  return { ...result, newBadges };
}

/** Connection-level database trouble that is worth one more try. */
function isTransientDbError(err) {
  const code = String(err?.code ?? '');
  const msg = String(err?.message ?? '');
  return code === '53300' || code === '57P01' || code === 'ECONNRESET' || code === 'ETIMEDOUT'
    || /timeout exceeded when trying to connect|Connection terminated|max clients reached|remaining connection slots/i.test(msg);
}

/** Grade one claimed job and record the outcome on it. Never throws. */
async function processJob(job) {
  try {
    const [user, question] = await Promise.all([
      db.get('SELECT * FROM users WHERE id = ?', job.user_id),
      findQuestionByPublicId(job.question_public_id),
    ]);
    if (!user || !question) throw Object.assign(new Error('Question not found.'), { status: 404 });
    const result = await runJob(job, user, question);
    await db.run(
      "UPDATE grading_jobs SET status = 'done', result_json = ?, finished_at = NOW(), lease_until = NULL WHERE id = ?",
      JSON.stringify(result),
      job.id,
    );
  } catch (err) {
    // Provider still busy after its own retries, or the database briefly out
    // of connections: back in line, keeping its place, and try again.
    if ((err?.status === 503 || isTransientDbError(err)) && job.attempts < MAX_ATTEMPTS) {
      await db.run("UPDATE grading_jobs SET status = 'queued', lease_until = NULL WHERE id = ?", job.id).catch(() => {});
      return;
    }
    const status = err?.status && err.status < 500 ? err.status : 500;
    if (status >= 500) console.error('[queue] job failed:', err);
    await db
      .run(
        `UPDATE grading_jobs SET status = 'error', error = ?, error_status = ?, finished_at = NOW(), lease_until = NULL
          WHERE id = ?`,
        status < 500 ? err.message : 'Something went wrong while running your code. Please try again.',
        status,
        job.id,
      )
      .catch(() => {});
  }
}

/** The JSON a Run answers with (also used by the non-queued /run). */
export function buildRunResponse(result) {
  const firstError = result.compile.ok
    ? result.tests.find((t) => t.stderr)?.stderr ?? ''
    : result.compile.output;
  return {
    compiled: result.compile.ok,
    compileOutput: result.compile.ok ? '' : result.compile.output,
    allPassed: result.allPassed,
    tests: result.tests,
    // Deterministic pattern match against the raw error text above -- see
    // explainError.js. null when nothing in the catalogue matches.
    errorExplanation: explainError(firstError),
    note: 'These are the sample tests only. Submitting also runs the hidden test suite.',
  };
}

/** A job as its owner may see it. Undefined if it is not theirs. */
export async function getJobForUser(publicId, userId) {
  const job = await db.get(
    `SELECT id, public_id, kind, status, result_json, error, error_status
       FROM grading_jobs WHERE public_id = ? AND user_id = ?`,
    publicId,
    userId,
  );
  if (!job) return undefined;
  const out = { jobId: job.public_id, kind: job.kind, status: job.status };
  if (job.status === 'done') Object.assign(out, JSON.parse(job.result_json));
  if (job.status === 'error') Object.assign(out, { error: job.error, errorStatus: job.error_status });
  if (job.status === 'queued') {
    const ahead = await db.get("SELECT COUNT(*) AS n FROM grading_jobs WHERE status = 'queued' AND id < ?", job.id);
    out.ahead = ahead?.n ?? 0;
  }
  return out;
}

/**
 * Answer a status poll. While the job waits, the poll first helps move the
 * line (at most POLL_BUDGET_MS of work, nothing if the line is full).
 */
export async function pollJob(publicId, userId) {
  let job = await getJobForUser(publicId, userId);
  if (job && (job.status === 'queued' || job.status === 'running')) {
    await drain(POLL_BUDGET_MS);
    job = await getJobForUser(publicId, userId);
  }
  return job;
}
