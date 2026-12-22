/**
 * Static pre-execution screening.
 *
 * This is a defence-in-depth layer, NOT the sandbox itself. Pattern matching on
 * source text is inherently bypassable (string concatenation, encoding tricks,
 * reflection). It exists to reject the obvious cases cheaply and to make the
 * intent of the platform explicit. The runtime limits in runner.js — timeout,
 * memory ceiling, process-tree kill, throwaway working directory — are what
 * actually contain a running program.
 */

/**
 * Python is screened with an ALLOWLIST rather than a denylist, because a
 * denylist has to be exhaustive to be useful and the standard library is large.
 * Everything here is either needed to read stdin or is ordinary algorithmic
 * tooling; anything not listed is refused.
 */
const PYTHON_ALLOWED_MODULES = new Set([
  'sys', 'math', 'cmath', 'collections', 'heapq', 'bisect', 'itertools',
  'functools', 'operator', 'string', 're', 'array', 'decimal', 'fractions',
  'random', 'statistics', 'numbers', 'typing', 'copy', 'enum', 'dataclasses',
  'abc', 'queue', 'textwrap', 'unicodedata', 'json', 'datetime', 'time',
  'struct', 'binascii', 'hashlib', 'zlib', 'graphlib', 'contextlib',
]);

const PYTHON_RULES = [
  [/__import__\s*\(/, 'uses __import__'],
  [/\b(eval|exec|compile)\s*\(/, 'uses dynamic code evaluation'],
  [/\bopen\s*\(/, 'opens files — read your input from standard input instead'],
  [/__subclasses__|__globals__|__builtins__|__loader__/, 'uses introspection escape hatches'],
  [/\bimportlib\b/, 'imports modules dynamically'],
];

const JS_RULES = [
  [/\brequire\s*\(/, 'uses require()'],
  [/\bimport\s*\(/, 'uses dynamic import()'],
  [/\bimport\s+.*\bfrom\b/, 'uses ES module imports'],
  [/\b(child_process|worker_threads|cluster|dgram|inspector)\b/, 'references a restricted module'],
  [/\bprocess\s*\.\s*(binding|dlopen|env|exit|kill|abort)\b/, 'accesses restricted process APIs'],
  [/\beval\s*\(|new\s+Function\s*\(/, 'uses dynamic code evaluation'],
];

const JAVA_RULES = [
  [/Runtime\s*\.\s*getRuntime/, 'uses Runtime.getRuntime()'],
  [/\bProcessBuilder\b/, 'uses ProcessBuilder'],
  [/\bjava\s*\.\s*net\s*\./, 'uses java.net'],
  [/\bjava\.io\.(File|RandomAccessFile)\b/, 'accesses the file system'],
  [/\bnew\s+File(Writer|Reader|OutputStream|InputStream)?\s*\(/, 'accesses the file system'],
  [/\bjava\s*\.\s*lang\s*\.\s*reflect|\.getDeclaredMethod\s*\(|\.setAccessible\s*\(/, 'uses reflection'],
  [/\bSystem\s*\.\s*exit\b/, 'calls System.exit()'],
  [/\bsun\.misc\.Unsafe\b/, 'uses Unsafe'],
  [/\bFiles\s*\.\s*(write|delete|copy|move|newOutputStream)\b/, 'writes to the file system'],
];

/**
 * C is screened the same way Python is: an ALLOWLIST of standard headers
 * (closing off unistd.h, sys/socket.h, fcntl.h, dlfcn.h, pthread.h, signal.h,
 * windows.h and any local/quoted header in one move, since a C submission
 * compiled and run as a native binary has no interpreter sandbox underneath
 * it at all), plus a denylist for the handful of dangerous calls still
 * reachable through an allowed header (system() and popen() both live in
 * otherwise-ordinary stdio.h/stdlib.h).
 */
const C_ALLOWED_HEADERS = new Set([
  'stdio.h', 'stdlib.h', 'string.h', 'math.h', 'limits.h', 'float.h',
  'stdbool.h', 'stdint.h', 'ctype.h', 'assert.h', 'time.h', 'stddef.h',
]);

const C_RULES = [
  [/\bsystem\s*\(/, 'calls system()'],
  [/\bpopen\s*\(/, 'uses popen()'],
  [/\b(fopen|freopen|remove|rename)\s*\(/, 'accesses the file system — read your input from standard input instead'],
  [/\b(fork|vfork|exec[lv]p?e?)\s*\(/, 'spawns or replaces a process'],
  [/\b(dlopen|dlsym)\s*\(/, 'loads code dynamically'],
  [/\bsyscall\s*\(/, 'issues a raw syscall'],
  [/__asm__|\basm\s*\(/, 'uses inline assembly'],
];

/**
 * @param {string} language
 * @param {string} code
 * @returns {{ok: true} | {ok: false, reason: string}}
 */
export function screenSource(language, code) {
  const stripped = stripInert(language, code);

  if (language === 'python') {
    const disallowed = pythonDisallowedImports(stripped);
    if (disallowed.length) {
      return {
        ok: false,
        reason: `Submission rejected: it imports ${disallowed.join(', ')}, which ${
          disallowed.length === 1 ? 'is' : 'are'
        } not available here. Solutions may use the standard algorithmic modules (sys, math, collections, heapq, bisect, itertools, functools, re, random and similar).`,
      };
    }
    return applyRules(PYTHON_RULES, stripped);
  }

  if (language === 'javascript') return applyRules(JS_RULES, stripped);
  if (language === 'java') return applyRules(JAVA_RULES, stripped);
  if (language === 'c') {
    // Checked against the RAW source, not `stripped`: string-literal
    // stripping below would turn #include "foo.h" into #include "" first.
    const disallowed = cDisallowedHeaders(code);
    if (disallowed.length) {
      return {
        ok: false,
        reason: `Submission rejected: it includes ${disallowed.join(', ')}, which ${
          disallowed.length === 1 ? 'is' : 'are'
        } not available here. Solutions may use stdio.h, stdlib.h, string.h, math.h, limits.h, float.h, stdbool.h, stdint.h, ctype.h, assert.h, time.h and stddef.h.`,
      };
    }
    return applyRules(C_RULES, stripped);
  }
  return { ok: true };
}

function applyRules(rules, stripped) {
  for (const [pattern, reason] of rules) {
    if (pattern.test(stripped)) return { ok: false, reason: `Submission rejected: code ${reason}.` };
  }
  return { ok: true };
}

/** Every #include not on the C allowlist -- angle-bracket or quoted (local headers are refused outright). */
function cDisallowedHeaders(code) {
  const bad = new Set();
  for (const m of code.matchAll(/^[ \t]*#[ \t]*include[ \t]+"([^"]+)"/gm)) bad.add(m[1]);
  for (const m of code.matchAll(/^[ \t]*#[ \t]*include[ \t]+<([^>]+)>/gm)) {
    if (!C_ALLOWED_HEADERS.has(m[1])) bad.add(m[1]);
  }
  return [...bad];
}

/** Collect the root module of every import statement that is not allowlisted. */
function pythonDisallowedImports(code) {
  const bad = new Set();

  // from <module> import ...
  for (const m of code.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import\b/gm)) {
    const root = m[1].split('.')[0];
    if (!root || !PYTHON_ALLOWED_MODULES.has(root)) bad.add(m[1]);
  }

  // import a.b, c as d
  for (const m of code.matchAll(/^[ \t]*import[ \t]+([^\n#]+)/gm)) {
    for (const piece of m[1].split(',')) {
      const name = piece.trim().split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      const root = name.split('.')[0];
      if (!PYTHON_ALLOWED_MODULES.has(root)) bad.add(name);
    }
  }

  return [...bad];
}

/** Remove comments and string literals so rule names quoted in text don't trip. */
function stripInert(language, code) {
  let out = code;
  if (language === 'python') {
    out = out.replace(/'''[\s\S]*?'''|"""[\s\S]*?"""/g, ' ').replace(/#[^\n]*/g, ' ');
  } else {
    out = out.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  }
  return out.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''");
}
