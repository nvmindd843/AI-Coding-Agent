import crypto from 'node:crypto';
import { config } from '../config.js';
import { getLanguage } from './languages.js';

/**
 * Remote execution driver: OnlineCompiler.io (https://onlinecompiler.io/docs).
 *
 * Student code never runs on this server. Each call compiles the submission
 * once on the provider's isolated workers and runs it against a batch of
 * inputs via POST /api/run-tests/. We only use the provider for execution:
 * every test is sent as "visible" so its raw stdout comes back, and our own
 * compare.js still decides pass/fail. Hidden-test data is stripped before it
 * reaches a student exactly as before (evaluate.js), so nothing changes there.
 *
 * Returns the same shape as the local runner's runProgram().
 */

const COMPILER_IDS = {
  python: 'python-3.14',
  javascript: 'nodejs-24',
  java: 'openjdk-25',
  c: 'gcc-15',
};

const API_BASE = () => config.exec.remote.baseUrl.replace(/\/+$/, '');

/** Provider caps (see docs/limits). Checked here so the error is clear. */
const MAX_CODE_BYTES = 100 * 1024;
const MAX_INPUT_BYTES = 5 * 1024 * 1024;

export function remoteConfigured() {
  return Boolean(config.exec.remote.apiKey);
}

function busyError() {
  return Object.assign(new Error('The code runner is busy. Try again in a moment.'), { status: 503 });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * POST with retries on 429 / 5xx / network errors. Provider error text is
 * never passed to the user: it can echo request details.
 */
async function post(path, body) {
  // With the shared run queue (gradingQueue.js) a 429 should be rare; when
  // one still comes (another app on the same key, a provider hiccup), back
  // off with jitter and honour Retry-After rather than failing at once.
  const attempts = 5;
  const idempotencyKey = crypto.randomUUID();
  for (let i = 0; i < attempts; i += 1) {
    let res;
    try {
      res = await fetch(`${API_BASE()}${path}`, {
        method: 'POST',
        headers: {
          authorization: config.exec.remote.apiKey,
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.exec.remote.requestTimeoutMs),
      });
    } catch (err) {
      console.error(`[exec] remote request failed (attempt ${i + 1}/${attempts}): ${err.name}`);
      if (i < attempts - 1) {
        await sleep(500 * 2 ** i + Math.floor(Math.random() * 500));
        continue;
      }
      throw busyError();
    }

    if (res.ok) return res.json();

    const text = await res.text().catch(() => '');
    if (res.status === 429 || res.status >= 500) {
      console.error(`[exec] remote runner HTTP ${res.status} (attempt ${i + 1}/${attempts})`);
      if (i < attempts - 1) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(
          (Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : Math.min(8000, 1000 * 2 ** i))
            + Math.floor(Math.random() * 1000),
        );
        continue;
      }
      throw busyError();
    }
    // 4xx other than 429: our request or our key is wrong. Log it for the
    // operator (without the key), show the user a generic message.
    // The provider caps one request at 60 s of worst-case run time. The
    // caller splits the batch and retries, so this is not an operator error.
    if (res.status === 400 && /second limit for one request/i.test(text)) {
      throw Object.assign(new Error('Batch too large for one request.'), { status: 502, batchTooLarge: true });
    }
    console.error(`[exec] remote runner rejected the request: HTTP ${res.status} ${text.slice(0, 500)}`);
    throw Object.assign(new Error('The code runner rejected this run. Please tell your instructor.'), {
      status: 502,
    });
  }
  throw busyError();
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Map one provider test result onto the local runner's result shape. */
function mapResult(t, timeoutMs) {
  const verdict = String(t.verdict ?? '').toLowerCase();
  const exitCode = t.exit_code ?? null;
  let status = 'ok';
  // Match "time limit" only: "runtime error" also contains "time".
  if (/time[_ ]?limit/.test(verdict) || exitCode === 124) status = 'timeout';
  else if (verdict.includes('memory')) status = 'memory';
  else if (verdict.includes('output') || exitCode === 153) status = 'output_limit';
  else if (verdict.includes('internal') || verdict.includes('system')) status = 'error';
  const timeMs = Math.round(num(t.time) * 1000);
  return {
    status,
    exitCode: status === 'timeout' ? null : exitCode,
    stdout: t.output ?? '',
    stderr: t.error ?? '',
    timeMs: status === 'timeout' ? Math.max(timeMs, timeoutMs) : timeMs,
    memoryKb: Math.round(num(t.memory)),
    memorySampled: t.memory != null,
    truncated: Boolean(t.truncated),
  };
}

function syntheticSkip(status, timeoutMs) {
  return {
    status,
    exitCode: null,
    stdout: '',
    stderr: '',
    timeMs: timeoutMs,
    memoryKb: 0,
    memorySampled: false,
    truncated: false,
    skipped: true,
  };
}

/** Same contract as the local runProgram(). */
export async function runProgramRemote({ language, code, cases, timeoutMs, memoryMb, onCase }) {
  const lang = getLanguage(language);
  const compiler = COMPILER_IDS[language];
  if (!lang || !compiler) throw new Error(`Unsupported language: ${language}`);
  if (!remoteConfigured()) {
    throw Object.assign(new Error('Code execution is not configured on this server (CODE_RUNNER_API_KEY is missing).'), {
      status: 503,
    });
  }
  if (Buffer.byteLength(code, 'utf8') > MAX_CODE_BYTES) {
    return { compile: { ok: false, output: 'Your code is larger than the 100 KB limit.' }, results: [] };
  }

  const perCaseTimeout = timeoutMs ?? config.exec.timeoutMs;
  const timeLimitSec = Math.min(30, Math.max(1, perCaseTimeout / 1000));
  const memoryLimit = Math.min(2048, Math.max(16, Math.round(memoryMb ?? config.exec.memoryMb)));
  // One request may need at most 60 s of worst-case run time on the
  // provider. Size batches well under that; if it still refuses, halve.
  let batchSize = Math.max(1, Math.min(config.exec.remote.maxTestsPerRequest, Math.floor(50 / (timeLimitSec + 1))));

  const results = [];

  let aborted = null;
  let consecutiveHard = 0;
  const startedAt = Date.now();

  for (let start = 0; start < cases.length; ) {
    const batch = cases.slice(start, start + batchSize);

    if (aborted) {
      batch.forEach((_, j) => {
        const r = syntheticSkip(aborted, perCaseTimeout);
        results.push(r);
        onCase?.(start + j, r);
      });
      start += batch.length;
      continue;
    }

    const oversized = batch.findIndex((c) => Buffer.byteLength(c.input ?? '', 'utf8') > MAX_INPUT_BYTES);
    if (oversized !== -1) throw new Error('A test input is larger than the 5 MB the code runner accepts.');

    let data;
    try {
      data = await post('/api/run-tests/', {
        compiler,
        code,
        time_limit: timeLimitSec,
        memory_limit: memoryLimit,
        checker: 'exact',
        scoring: 'percent',
        stop_on_failure: false,
        // The provider requires an expected output; we do our own comparison,
        // so its verdict on correctness is ignored. Nothing identifying a
        // student is sent.
        tests: batch.map((c) => ({ input: c.input ?? '', expected_output: '', hidden: false })),
      });
    } catch (err) {
      if (err.batchTooLarge && batchSize > 1) {
        batchSize = Math.max(1, Math.floor(batch.length / 2));
        continue;
      }
      if (err.batchTooLarge) {
        console.error('[exec] remote runner refused even a single test: time limit too high for one request');
        throw Object.assign(new Error('The code runner rejected this run. Please tell your instructor.'), { status: 502 });
      }
      throw err;
    }

    if (data.compile_error) {
      return { compile: { ok: false, output: String(data.compile_error).trim() || 'Compilation failed.' }, results: [] };
    }

    const tests = Array.isArray(data.tests) ? data.tests : [];
    // Python and Node report a syntax error as a runtime error on every test,
    // so show it as a Compilation Error, as the local py_compile / node
    // --check step did. A crash on valid code stays a runtime error.
    const isSyntaxFailure = (t) =>
      /compil/i.test(String(t.verdict ?? ''))
      || (/^(python|javascript)$/.test(language) && /\bSyntaxError\b/.test(String(t.error ?? '')));
    if (start === 0 && tests.length > 0 && tests.every(isSyntaxFailure)) {
      return { compile: { ok: false, output: String(tests[0].error ?? '').trim() || 'Compilation failed.' }, results: [] };
    }

    batch.forEach((_, j) => {
      const t = tests[j];
      const r = t ? mapResult(t, perCaseTimeout) : syntheticSkip('error', perCaseTimeout);
      results.push(r);
      onCase?.(start + j, r);
      if (r.status === 'timeout' || r.status === 'memory') consecutiveHard += 1;
      else consecutiveHard = 0;
    });
    start += batch.length;
    if (consecutiveHard >= 3) aborted = results[results.length - 1].status;
    if (!aborted && Date.now() - startedAt > config.exec.suiteBudgetMs) aborted = 'timeout';
  }

  return { compile: { ok: true, output: '' }, results };
}

/** Provider runtime shown on /api/health in place of a local version probe. */
export const remoteCompilerId = (language) => COMPILER_IDS[language] ?? null;
