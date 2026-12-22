import { execFile } from 'node:child_process';
import fs from 'node:fs';

/**
 * Resident-memory sampling for a child process.
 *
 * Windows has no cheap in-process API for another process's memory, and the
 * usual npm option (pidusage) depends on `wmic`, which has been removed from
 * current Windows builds. So we shell out to `tasklist`, which is still
 * present and costs roughly 80-100 ms per sample.
 *
 * Consequence, stated plainly: reported memory is a SAMPLED working-set peak,
 * not a true high-water mark. A program that finishes in under ~150 ms may
 * never be sampled at all, in which case `sampled` is false and the figure is
 * reported as unmeasured rather than as zero.
 */

const IS_WINDOWS = process.platform === 'win32';

/** @returns {Promise<number|null>} resident size in KB, or null if unavailable */
export function sampleMemoryKb(pid) {
  if (!pid) return Promise.resolve(null);

  if (!IS_WINDOWS) {
    // Linux/macOS: /proc is free when present, otherwise fall back to ps.
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const match = status.match(/^VmRSS:\s+(\d+)\s+kB/m);
      if (match) return Promise.resolve(Number(match[1]));
    } catch {
      /* not Linux, or the process is gone */
    }
    return new Promise((resolve) => {
      execFile('ps', ['-o', 'rss=', '-p', String(pid)], (err, out) => {
        const n = Number(String(out ?? '').trim());
        resolve(err || !Number.isFinite(n) ? null : n);
      });
    });
  }

  return new Promise((resolve) => {
    execFile(
      'tasklist',
      ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err) return resolve(null);
        // "node.exe","6808","Console","8","110,112 K"
        const match = String(stdout).match(/"([\d,]+) K"\s*$/m);
        if (!match) return resolve(null);
        return resolve(Number(match[1].replace(/,/g, '')));
      },
    );
  });
}

/**
 * Poll a pid until stopped. Calls `onBreach` if a sample exceeds `ceilingKb`.
 * Samples are serialised — a new one only starts once the previous returns, so
 * a slow `tasklist` cannot pile up.
 */
export function startMemoryMonitor({ pid, ceilingKb, intervalMs = 200, onBreach }) {
  let stopped = false;
  let peakKb = 0;
  let sampled = false;

  (async () => {
    while (!stopped) {
      const kb = await sampleMemoryKb(pid);
      if (stopped) break;
      if (kb != null) {
        sampled = true;
        if (kb > peakKb) peakKb = kb;
        if (ceilingKb && kb > ceilingKb) {
          onBreach?.(kb);
          break;
        }
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  })();

  return {
    stop() {
      stopped = true;
      return { peakKb, sampled };
    },
  };
}
