import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { config } from '../config.js';
import { getLanguage, localToolchainAvailable } from './languages.js';
import { startMemoryMonitor } from './memory.js';
import { runProgramRemote } from './remoteRunner.js';

/**
 * Host-process sandbox.
 *
 * Containment applied to every child process:
 *   - throwaway working directory, deleted after the run; TEMP/TMP point there
 *   - minimal environment (no inherited secrets, no ANTHROPIC_API_KEY)
 *   - wall-clock timeout, enforced by killing the whole process tree
 *   - memory ceiling: runtime flags where the runtime has them (-Xmx,
 *     --max-old-space-size) plus a sampled RSS monitor that kills on breach.
 *     The sampler is coarse (see memory.js) — the runtime flags are the hard
 *     limit for Java and Node; for Python the sampler is the only guard, so a
 *     very brief allocation spike can slip past it.
 *   - stdout/stderr byte caps, so a print-loop cannot exhaust server memory
 *   - argument arrays only — no shell interpolation anywhere
 *   - a global concurrency semaphore bounding total load
 *
 * Documented limitation: this is process-level isolation on the host OS, not a
 * container or VM. It does not create a separate filesystem/network namespace,
 * and it does not drop OS privileges. See README "Sandbox threat model".
 */

const IS_WINDOWS = process.platform === 'win32';

/** Consecutive timeouts/MLEs after which the remaining cases are not run. */
const HARD_FAILURE_ABORT_THRESHOLD = 3;

// --- concurrency -----------------------------------------------------------

let active = 0;
const waiters = [];

// A bounded queue: past this many waiting jobs a new one is refused with a
// clear "busy" error instead of silently piling up behind the slots.
export const MAX_QUEUE = 50;

function acquire() {
  if (active < config.exec.concurrency) {
    active += 1;
    return Promise.resolve();
  }
  if (waiters.length >= MAX_QUEUE) {
    return Promise.reject(Object.assign(new Error('The server is busy. Try again in a moment.'), { status: 503 }));
  }
  return new Promise((resolve) => waiters.push(resolve));
}

// Remote runs get their own, smaller limit: the provider refuses requests
// past its plan's concurrency (HTTP 429) instead of queueing them, so we
// queue here. Same bounded-queue rule as the local slots.
let remoteActive = 0;
const remoteWaiters = [];

function acquireRemote() {
  if (remoteActive < config.exec.remote.concurrency) {
    remoteActive += 1;
    return Promise.resolve();
  }
  if (remoteWaiters.length >= MAX_QUEUE) {
    return Promise.reject(Object.assign(new Error('The server is busy. Try again in a moment.'), { status: 503 }));
  }
  return new Promise((resolve) => remoteWaiters.push(resolve));
}

function releaseRemote() {
  const next = remoteWaiters.shift();
  if (next) next();
  else remoteActive = Math.max(0, remoteActive - 1);
}

async function runRemoteQueued(opts) {
  await acquireRemote();
  try {
    return await runProgramRemote(opts);
  } finally {
    releaseRemote();
  }
}

function release() {
  const next = waiters.shift();
  if (next) next();
  else active = Math.max(0, active - 1);
}

// --- process teardown ------------------------------------------------------

function killTree(pid) {
  if (!pid) return;
  if (IS_WINDOWS) {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    }
  }
}

// --- environment -----------------------------------------------------------

function sandboxEnv(workDir) {
  const env = {
    PATH: process.env.PATH ?? '',
    TEMP: workDir,
    TMP: workDir,
    TMPDIR: workDir,
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONHASHSEED: '0',
    LANG: 'C.UTF-8',
    NODE_OPTIONS: '',
    HOME: workDir,
    USERPROFILE: workDir,
  };
  if (IS_WINDOWS) {
    env.SystemRoot = process.env.SystemRoot ?? 'C:\\Windows';
    env.windir = process.env.windir ?? 'C:\\Windows';
    env.PATHEXT = process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD';
    env.NUMBER_OF_PROCESSORS = '1';
  }
  return env;
}

// --- core spawn ------------------------------------------------------------

/**
 * Run one command to completion under all limits.
 *
 * @returns {Promise<{status:'ok'|'timeout'|'memory'|'output_limit'|'error',
 *   exitCode:number|null, stdout:string, stderr:string, timeMs:number,
 *   memoryKb:number, truncated:boolean}>}
 */
function runCommand({ cmd, args, cwd, stdin = '', timeoutMs, memoryMb, maxStdoutBytes }) {
  const outCap = maxStdoutBytes ?? config.exec.maxStdoutBytes;
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        env: sandboxEnv(cwd),
        windowsHide: true,
        detached: !IS_WINDOWS, // own process group so we can kill the tree
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({
        status: 'error',
        exitCode: null,
        stdout: '',
        stderr: `Failed to start ${cmd}: ${err.message}`,
        timeMs: 0,
        memoryKb: 0,
        memorySampled: false,
        truncated: false,
      });
      return;
    }

    const outChunks = [];
    const errChunks = [];
    let outBytes = 0;
    let errBytes = 0;
    let truncated = false;
    let status = 'ok';
    let settled = false;

    const memoryCeilingKb = (memoryMb ?? config.exec.memoryMb) * 1024;
    const monitor = startMemoryMonitor({
      pid: child.pid,
      ceilingKb: memoryCeilingKb,
      onBreach: () => {
        if (settled) return;
        status = 'memory';
        killTree(child.pid);
      },
    });

    const finish = (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const { peakKb, sampled } = monitor.stop();
      const timeMs = Number(process.hrtime.bigint() - started) / 1e6;
      resolve({
        status,
        exitCode,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8'),
        timeMs: Math.round(timeMs),
        memoryKb: Math.round(peakKb),
        // False when the process finished before the sampler could read it —
        // the figure is then "not measured", not "zero".
        memorySampled: sampled,
        truncated,
      });
    };

    const timer = setTimeout(() => {
      status = 'timeout';
      killTree(child.pid);
      // Guarantee resolution even if 'close' never fires.
      setTimeout(() => finish(null), 1500);
    }, timeoutMs);

    child.stdout.on('data', (buf) => {
      if (outBytes >= outCap) {
        truncated = true;
        if (status === 'ok') {
          status = 'output_limit';
          killTree(child.pid);
        }
        return;
      }
      const room = outCap - outBytes;
      const slice = buf.length > room ? buf.subarray(0, room) : buf;
      outChunks.push(slice);
      outBytes += slice.length;
      if (slice.length < buf.length) truncated = true;
    });

    child.stderr.on('data', (buf) => {
      if (errBytes >= config.exec.maxStderrBytes) return;
      const room = config.exec.maxStderrBytes - errBytes;
      const slice = buf.length > room ? buf.subarray(0, room) : buf;
      errChunks.push(slice);
      errBytes += slice.length;
    });

    child.on('error', (err) => {
      if (status === 'ok') status = 'error';
      errChunks.push(Buffer.from(`\n${err.message}`));
      finish(null);
    });

    child.on('close', (code) => finish(code));

    // A closed stdin (EPIPE) is normal when a program exits without reading.
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

// --- workspace -------------------------------------------------------------

async function makeWorkDir() {
  await fs.mkdir(config.exec.workRoot, { recursive: true });
  const dir = path.join(config.exec.workRoot, `run-${crypto.randomUUID()}`);
  await fs.mkdir(dir, { recursive: true });

  // Pin the module system for JavaScript submissions. Without this, Node walks
  // up the directory tree looking for a package.json and can inherit
  // "type": "module" from an unrelated ancestor, which breaks require() in
  // submitted code with a confusing ESM error.
  await fs.writeFile(path.join(dir, 'package.json'), '{"type":"commonjs"}\n', 'utf8');
  return dir;
}

async function cleanup(dir) {
  try {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* a still-dying child can hold a handle briefly; the dir is disposable */
  }
}

// --- public API ------------------------------------------------------------

/**
 * Compile (or syntax-check) a submission and then run it against a list of
 * test inputs. One prepared workspace is reused across the cases so Java is
 * only compiled once.
 *
 * @param {object} p
 * @param {string} p.language
 * @param {string} p.code
 * @param {Array<{input:string}>} p.cases
 * @param {number} [p.timeoutMs]
 * @param {(index:number, result:object) => void} [p.onCase]
 * @returns {Promise<{compile:{ok:boolean, output:string},
 *   results:Array<{status:string, stdout:string, stderr:string,
 *   timeMs:number, memoryKb:number, truncated:boolean}>}>}
 */
export async function runProgram({ trusted = false, ...opts }) {
  if (config.exec.driver !== 'remote') return runProgramLocal(opts);
  // Trusted platform code (reference solutions, test generators) may run on
  // this machine's toolchains; student code never does in remote mode.
  if (trusted && config.exec.trustedDriver === 'local' && localToolchainAvailable(opts.language)) {
    return runProgramLocal(opts);
  }
  return runRemoteQueued(opts);
}

async function runProgramLocal({ language, code, cases, timeoutMs, memoryMb, maxStdoutBytes, onCase }) {
  const lang = getLanguage(language);
  if (!lang) throw new Error(`Unsupported language: ${language}`);

  await acquire();
  // makeWorkDir() can throw (disk full, bad permissions). It must run INSIDE
  // the try so release() always happens -- otherwise each failure leaks a slot
  // and after `concurrency` of them every run queues forever.
  let dir;
  try {
    dir = await makeWorkDir();
    await fs.writeFile(path.join(dir, lang.entryFile), code, 'utf8');

    const compileSpec = lang.compile();
    const compiled = await runCommand({
      cmd: compileSpec.cmd,
      args: compileSpec.args,
      cwd: dir,
      timeoutMs: compileSpec.timeoutMs ?? config.exec.compileTimeoutMs,
      memoryMb: 1024, // compilers legitimately need more than user programs
    });

    if (compiled.status !== 'ok' || compiled.exitCode !== 0) {
      const output =
        compiled.status === 'timeout'
          ? 'Compilation timed out.'
          : `${compiled.stderr}${compiled.stdout}`.trim() || 'Compilation failed.';
      return { compile: { ok: false, output: sanitisePaths(output, dir) }, results: [] };
    }

    const runSpec = lang.run();
    const perCaseTimeout = timeoutMs ?? config.exec.timeoutMs;
    const results = [];

    // A submission that hangs would otherwise cost (timeout x testCount) before
    // returning anything — around 80s on a 20-case suite. Once a program has
    // timed out or blown its memory budget repeatedly, running the remaining
    // cases tells us nothing new, so we stop and mark the rest with the same
    // status. The score is unaffected: those cases were going to fail anyway.
    let consecutiveHardFailures = 0;
    let aborted = null;
    const startedAt = Date.now();

    for (let i = 0; i < cases.length; i += 1) {
      if (aborted) {
        const synthetic = {
          status: aborted,
          exitCode: null,
          stdout: '',
          stderr: '',
          timeMs: perCaseTimeout,
          memoryKb: 0,
          memorySampled: false,
          truncated: false,
          skipped: true,
        };
        results.push(synthetic);
        onCase?.(i, synthetic);
        continue;
      }

      const res = await runCommand({
        cmd: runSpec.cmd,
        args: runSpec.args,
        cwd: dir,
        stdin: cases[i].input ?? '',
        timeoutMs: perCaseTimeout,
        memoryMb,
        maxStdoutBytes,
      });
      res.stderr = sanitisePaths(res.stderr, dir);
      results.push(res);
      onCase?.(i, res);

      if (res.status === 'timeout' || res.status === 'memory') {
        consecutiveHardFailures += 1;
        if (consecutiveHardFailures >= HARD_FAILURE_ABORT_THRESHOLD) aborted = res.status;
      } else {
        consecutiveHardFailures = 0;
      }

      if (!aborted && Date.now() - startedAt > config.exec.suiteBudgetMs) {
        aborted = 'timeout';
      }
    }

    return { compile: { ok: true, output: compiled.stderr.trim() }, results };
  } finally {
    if (dir) await cleanup(dir);
    release();
  }
}

/**
 * Execute trusted code (a reference solution or a test-input generator) with a
 * longer budget. Still fully sandboxed — "trusted" only means we authored the
 * prompt that produced it, not that it is safe to run unbounded.
 */
export async function runTrusted({ language, code, input = '', timeoutMs, maxStdoutBytes }) {
  const { compile, results } = await runProgram({
    trusted: true,
    language,
    code,
    cases: [{ input }],
    timeoutMs: timeoutMs ?? config.exec.trustedTimeoutMs,
    memoryMb: Math.max(config.exec.memoryMb, 512),
    // Test generators legitimately emit megabytes of test data — far more than
    // a user program is ever allowed to print.
    maxStdoutBytes: maxStdoutBytes ?? config.exec.trustedMaxStdoutBytes,
  });
  if (!compile.ok) {
    return { ok: false, reason: 'compile_error', output: compile.output, stdout: '', stderr: compile.output };
  }
  const r = results[0];
  if (r.status !== 'ok' || r.exitCode !== 0) {
    return {
      ok: false,
      reason: r.status === 'ok' ? 'runtime_error' : r.status,
      output: r.stderr,
      stdout: r.stdout,
      stderr: r.stderr,
      timeMs: r.timeMs,
    };
  }
  return { ok: true, stdout: r.stdout, stderr: r.stderr, timeMs: r.timeMs, memoryKb: r.memoryKb };
}

/** Strip absolute host paths out of anything that reaches a user. */
function sanitisePaths(text, dir) {
  if (!text) return '';
  const escaped = dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .replace(new RegExp(escaped, 'gi'), '.')
    .replace(new RegExp(config.exec.workRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '.')
    .replace(new RegExp(os.homedir().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '~');
}

export const executionStats = () =>
  config.exec.driver === 'remote'
    ? { driver: 'remote', active: remoteActive, queued: remoteWaiters.length, limit: config.exec.remote.concurrency }
    : { driver: config.exec.driver, active, queued: waiters.length, limit: config.exec.concurrency };
