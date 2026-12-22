import { execFileSync } from 'node:child_process';
import { config } from '../config.js';
import { remoteCompilerId } from './remoteRunner.js';

const IS_WINDOWS = process.platform === 'win32';

/**
 * Language adapters.
 *
 * Each adapter describes how to lay a submission on disk, how to syntax-check
 * it (so we can report a real Compilation Error verdict rather than a runtime
 * failure on test #1), and how to run it. Every command is invoked with an
 * argument array — never a shell string — so nothing in user-controlled data
 * can be interpreted as a shell metacharacter.
 */

const MB = () => config.exec.memoryMb;

export const LANGUAGES = {
  python: {
    id: 'python',
    label: 'Python 3',
    monaco: 'python',
    extension: 'py',
    entryFile: 'main.py',
    probe: { cmd: 'python', args: ['--version'] },
    compile: () => ({ cmd: 'python', args: ['-I', '-m', 'py_compile', 'main.py'] }),
    run: () => ({ cmd: 'python', args: ['-I', '-B', 'main.py'] }),
    template: `# Read the input with input(), print the answer with print().
#
#   n = int(input())                        one number on its own line
#   a, b = map(int, input().split())        two numbers on one line
#   nums = list(map(int, input().split()))  a whole line of numbers
#   s = input().strip()                     a line of text
#
# Print exactly what the Output Format section asks for - nothing else.
# Replace the line below with your solution.

`,
  },

  javascript: {
    id: 'javascript',
    label: 'JavaScript (Node)',
    monaco: 'javascript',
    extension: 'js',
    entryFile: 'main.js',
    probe: { cmd: 'node', args: ['--version'] },
    compile: () => ({ cmd: 'node', args: ['--check', 'main.js'] }),
    run: () => ({
      cmd: 'node',
      args: [
        `--max-old-space-size=${MB()}`,
        '--disallow-code-generation-from-strings',
        'main.js',
      ],
    }),
    template: `// All the input, split into an array of lines:
const lines = require('fs').readFileSync(0, 'utf8').split('\\n');
//
//   const n = Number(lines[0]);                              one number
//   const nums = lines[1].trim().split(/\\s+/).map(Number);    a line of numbers
//   const s = lines[0].trim();                               a line of text
//
// Print the answer with console.log(). Print exactly what the Output Format
// section asks for - nothing else. Write your solution below.

`,
  },

  /**
   * C has no interpreter or VM underneath it -- a submission here is a native
   * binary, so the static allowlist in guard.js (standard headers only, no
   * system()/popen()/exec()/fopen()) carries more of the weight than it does
   * for the other three languages. The runtime limits below are the same
   * timeout/memory/process-tree containment every language gets either way.
   */
  c: {
    id: 'c',
    label: 'C (GCC)',
    monaco: 'c',
    extension: 'c',
    entryFile: 'main.c',
    probe: { cmd: 'gcc', args: ['--version'] },
    compile: () => ({
      cmd: 'gcc',
      args: ['-O2', '-std=c11', '-Wall', '-o', IS_WINDOWS ? 'main.exe' : 'main', 'main.c'],
      timeoutMs: config.exec.compileTimeoutMs,
    }),
    run: () => ({ cmd: IS_WINDOWS ? '.\\main.exe' : './main', args: [] }),
    template: `#include <stdio.h>

// Read input with scanf()/fgets()/getchar(), print the answer with printf().
//
//   int n;             scanf("%d", &n);                 one number
//   int a, b;          scanf("%d %d", &a, &b);           two numbers on one line
//   char s[1000];       scanf("%s", s);                   one word, no spaces
//   char line[1000];    fgets(line, sizeof line, stdin);  a whole line of text
//
// Print exactly what the Output Format section asks for - nothing else.
// Replace the line below with your solution.

int main(void) {

    return 0;
}
`,
  },

  java: {
    id: 'java',
    label: 'Java 17',
    monaco: 'java',
    extension: 'java',
    entryFile: 'Main.java',
    probe: { cmd: 'javac', args: ['-version'] },
    compile: () => ({
      cmd: 'javac',
      args: ['-encoding', 'UTF-8', '-nowarn', '-d', '.', 'Main.java'],
      timeoutMs: config.exec.compileTimeoutMs,
    }),
    run: () => ({
      cmd: 'java',
      args: [`-Xmx${MB()}m`, '-Xss64m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-cp', '.', 'Main'],
    }),
    template: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        Scanner sc = new Scanner(System.in);

        // int n = sc.nextInt();        one number
        // String s = sc.next();        one word
        // String line = sc.nextLine(); a whole line of text
        //
        // Print the answer with System.out.println(). Print exactly what the
        // Output Format section asks for - nothing else.
        //
        // Note: Scanner is the easiest way to read input, but it is slow for
        // very large inputs. If a "large" or "stress" test times out, switch to:
        //   BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
        // and build your output in a StringBuilder before printing it once.

    }
}
`,
  },
};

/**
 * The JavaScript template uses require('fs') to read stdin, which the static
 * screen would otherwise reject. Whitelist that exact idiom.
 */
export const JS_STDIN_IDIOM = /require\(\s*['"]fs['"]\s*\)\s*\.\s*readFileSync\(\s*(0|'\/dev\/stdin')\s*,\s*['"]utf-?8['"]\s*\)/g;

export const languageIds = () => Object.keys(LANGUAGES);

export const getLanguage = (id) => LANGUAGES[id] ?? null;

/** Probe the host once for each toolchain so the UI can disable what is absent. */
let availabilityCache = null;

export function toolchainAvailability({ refresh = false } = {}) {
  if (availabilityCache && !refresh) return availabilityCache;
  availabilityCache = {};
  if (config.exec.driver === 'remote') {
    // Code runs on OnlineCompiler.io; no local toolchain is needed.
    for (const [id, lang] of Object.entries(LANGUAGES)) {
      availabilityCache[id] = {
        id, label: lang.label, monaco: lang.monaco,
        available: Boolean(config.exec.remote.apiKey),
        version: remoteCompilerId(id),
      };
    }
    return availabilityCache;
  }
  Object.assign(availabilityCache, probeLocalToolchains());
  return availabilityCache;
}

/** Probe this machine's own toolchains, whatever the execution driver. */
let localCache = null;

export function localToolchainAvailable(language) {
  if (!localCache) localCache = probeLocalToolchains();
  return Boolean(localCache[language]?.available);
}

function probeLocalToolchains() {
  const found = {};
  for (const [id, lang] of Object.entries(LANGUAGES)) {
    let available = false;
    let version = null;
    try {
      const out = execFileSync(lang.probe.cmd, lang.probe.args, {
        encoding: 'utf8',
        timeout: 10_000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      version = String(out).trim().split('\n')[0] || 'unknown';
      available = true;
    } catch (err) {
      // javac and java -version write to stderr; execFileSync surfaces it on
      // the error object when the exit code is non-zero, but a present-and-
      // working javac exits 0, so a throw here genuinely means unavailable.
      const stderr = err?.stderr ? String(err.stderr).trim() : '';
      if (stderr && !/not recognized|ENOENT|not found/i.test(stderr + (err?.message || ''))) {
        version = stderr.split('\n')[0];
        available = true;
      }
    }
    found[id] = { id, label: lang.label, monaco: lang.monaco, available, version };
  }
  return found;
}
