/**
 * Text-level mutation of source code.
 *
 * This produces small, syntactically-plausible variants of a correct program
 * by flipping one operator at a time — exactly the kind of bug a real person
 * writes: `<` where `<=` was meant, `and` where `or` was meant, an off-by-one
 * on a loop bound. It is not an AST transform; it is careful regex surgery
 * that skips anything inside a string literal or a comment, so a mutation
 * never touches text a human wouldn't read as code.
 *
 * Mutating is cheap and unreliable on its own — many candidates will be
 * "equivalent mutants" that never actually change behaviour, or will fail to
 * compile. The caller (mutationChallenge.js) is responsible for running each
 * candidate and keeping only the ones that demonstrably differ from the
 * original on real input.
 */

/** Spans of `code` that must never be mutated: string/char literals and comments. */
function maskedSpans(code, language) {
  const spans = [];
  const push = (m) => spans.push([m.index, m.index + m[0].length]);

  // Triple-quoted strings (Python) first, so a later single-quote pass does
  // not slice one in half.
  if (language === 'python') {
    for (const m of code.matchAll(/'''[\s\S]*?'''|"""[\s\S]*?"""/g)) push(m);
  }
  // Line comments.
  const lineComment = language === 'python' ? /#.*/g : /\/\/.*/g;
  for (const m of code.matchAll(lineComment)) push(m);
  // Block comments (Java/JS).
  if (language !== 'python') {
    for (const m of code.matchAll(/\/\*[\s\S]*?\*\//g)) push(m);
  }
  // Single- and double-quoted string/char literals, backslash-escape aware.
  for (const m of code.matchAll(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g)) push(m);

  spans.sort((a, b) => a[0] - b[0]);
  return spans;
}

const isMasked = (index, spans) => spans.some(([a, b]) => index >= a && index < b);

/**
 * One operator = a regex to find candidate sites, plus how to flip a match.
 * `to` returns the replacement text, or null to skip a specific match (used
 * to avoid flipping `!=` that is actually part of `<!--`-like noise, etc. —
 * in practice unnecessary here, kept for symmetry/extensibility).
 */
const RELATIONAL = [
  { re: /<=/g, to: () => '<', kind: 'comparison' },
  { re: /(?<![<>=!])<(?!=)/g, to: () => '<=', kind: 'comparison' },
  { re: />=/g, to: () => '>', kind: 'comparison' },
  { re: /(?<![<>=!])>(?!=)/g, to: () => '>=', kind: 'comparison' },
  { re: /==/g, to: () => '!=', kind: 'comparison' },
  { re: /!=/g, to: () => '==', kind: 'comparison' },
];

const LOGICAL_PY = [
  { re: /\band\b/g, to: () => 'or', kind: 'logical' },
  { re: /\bor\b/g, to: () => 'and', kind: 'logical' },
];
const LOGICAL_C = [
  { re: /&&/g, to: () => '||', kind: 'logical' },
  { re: /\|\|/g, to: () => '&&', kind: 'logical' },
];

const OFF_BY_ONE = [
  { re: /\+ 1\b/g, to: () => '- 1', kind: 'off-by-one' },
  { re: /- 1\b/g, to: () => '+ 1', kind: 'off-by-one' },
];

function operatorsFor(language) {
  return [...RELATIONAL, ...(language === 'python' ? LOGICAL_PY : LOGICAL_C), ...OFF_BY_ONE];
}

/**
 * Every single-site mutation of `code`, each a complete, independent source
 * string differing from the original by exactly one flipped operator.
 *
 * @returns {Array<{code: string, kind: string}>}
 */
export function generateMutants(code, language, { limit = 60 } = {}) {
  const spans = maskedSpans(code, language);
  const out = [];

  for (const op of operatorsFor(language)) {
    // Fresh regex per operator so `lastIndex` state from matchAll doesn't leak.
    const re = new RegExp(op.re.source, op.re.flags);
    for (const m of code.matchAll(re)) {
      if (isMasked(m.index, spans)) continue;
      const replacement = op.to(m[0]);
      if (replacement == null) continue;
      const mutated = code.slice(0, m.index) + replacement + code.slice(m.index + m[0].length);
      out.push({ code: mutated, kind: op.kind });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
