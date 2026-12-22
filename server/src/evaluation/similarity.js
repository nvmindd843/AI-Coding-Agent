/**
 * Submission similarity.
 *
 * A deterministic, non-LLM comparison — the same house rule as everywhere
 * else on this platform: nothing here is a model's guess, it is a measured
 * number from the actual text of two submissions. The technique is the
 * standard one real plagiarism detectors use (MOSS and its descendants):
 * normalise away cosmetic differences, canonicalise identifier names so a
 * renamed-variable copy still matches, then compare overlapping k-token
 * shingles rather than raw text so a reordered block or an inserted blank
 * line does not collapse the score to zero.
 *
 * This is a SIGNAL, not a verdict. A high score means "these two programs
 * are structurally very close" and nothing more — two correct solutions to
 * a two-line problem can legitimately converge on near-identical code with
 * no copying involved. The minimum-length guard below exists specifically
 * to keep that case from being reported at all, and every score this module
 * produces should be read by a person, not acted on automatically.
 */

const SHINGLE_SIZE = 5;
/** Below this many normalised tokens a match is noise, not signal — most of
 *  it is boilerplate every solution to a trivial problem shares. */
const MIN_TOKENS = 25;

const KEYWORDS = new Set([
  // Python
  'def', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue',
  'import', 'from', 'as', 'class', 'pass', 'in', 'is', 'not', 'and', 'or',
  'True', 'False', 'None', 'try', 'except', 'finally', 'raise', 'with',
  'lambda', 'yield', 'global', 'nonlocal', 'assert', 'del',
  // Java / JavaScript, overlapping with the above where spelling matches
  'public', 'private', 'protected', 'static', 'final', 'void', 'int', 'long',
  'double', 'float', 'boolean', 'char', 'String', 'new', 'this', 'super',
  'extends', 'implements', 'interface', 'abstract', 'throws', 'throw',
  'package', 'const', 'let', 'var', 'function', 'null', 'undefined', 'true',
  'false', 'switch', 'case', 'default', 'do', 'instanceof', 'typeof',
]);

/** Strip comments and string/char literals, so neither can smuggle tokens into the comparison. */
function stripNoise(code, language) {
  let out = String(code ?? '');
  out = out.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, ' '); // python docstrings
  out = out.replace(/\/\*[\s\S]*?\*\//g, ' '); // block comments
  out = out.replace(/\/\/.*$/gm, ' '); // line comments
  if (language === 'python') out = out.replace(/#.*$/gm, ' ');
  out = out.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '" "'); // string/char literals
  return out;
}

const TOKEN_RE = /[A-Za-z_]\w*|\d+\.?\d*|[^\s\w]/g;

/**
 * Canonicalised token stream for one submission: keywords and punctuation
 * kept verbatim, every distinct identifier replaced by `ID<n>` numbered in
 * the order it first appears. Two submissions that differ only by variable
 * names produce the identical stream.
 */
function canonicalTokens(code, language) {
  const clean = stripNoise(code, language);
  const raw = clean.match(TOKEN_RE) ?? [];
  const idNumber = new Map();
  const out = [];
  for (const t of raw) {
    if (/^[A-Za-z_]\w*$/.test(t) && !KEYWORDS.has(t)) {
      if (!idNumber.has(t)) idNumber.set(t, idNumber.size + 1);
      out.push(`ID${idNumber.get(t)}`);
    } else {
      out.push(t);
    }
  }
  return out;
}

function shingles(tokens) {
  const set = new Set();
  for (let i = 0; i + SHINGLE_SIZE <= tokens.length; i += 1) {
    set.add(tokens.slice(i, i + SHINGLE_SIZE).join('\u241f')); // unit-separator join, won't collide with real tokens
  }
  return set;
}

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const s of smaller) if (larger.has(s)) intersection += 1;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Pre-compute once per submission; reused across every pair it appears in
 * rather than re-tokenising on every comparison.
 */
export function fingerprint(code, language) {
  const tokens = canonicalTokens(code, language);
  if (tokens.length < MIN_TOKENS) return null; // too short to say anything meaningful
  return { tokenCount: tokens.length, shingles: shingles(tokens) };
}

/** @returns {number|null} Jaccard similarity in [0, 1], or null if either side was too short to compare. */
export function similarity(fpA, fpB) {
  if (!fpA || !fpB) return null;
  return Math.round(jaccard(fpA.shingles, fpB.shingles) * 1000) / 1000;
}

/** Qualitative band for display — the exact cutoffs matter far less than keeping them explainable. */
export function similarityBand(score) {
  if (score >= 0.85) return 'very high';
  if (score >= 0.7) return 'high';
  if (score >= 0.5) return 'moderate';
  return 'low';
}
