/**
 * Deterministic output comparison.
 *
 * The AI model plays no part in deciding whether an answer is correct. A test
 * passes iff the normalised program output equals the normalised expected
 * output produced by executing the reference solution on the same input.
 *
 * Normalisation is limited to formatting noise that no reasonable problem
 * statement would consider meaningful:
 *   - CRLF / CR are folded to LF
 *   - trailing whitespace is removed from each line
 *   - trailing blank lines are removed from the whole output
 * Everything else — token order, casing, internal spacing, numeric formatting
 * — is compared exactly.
 */

export function normaliseOutput(text) {
  if (text == null) return '';
  return String(text)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

export function outputsMatch(actual, expected) {
  return normaliseOutput(actual) === normaliseOutput(expected);
}

/**
 * First differing line, for feedback on VISIBLE tests only. Never call this
 * with hidden-test data.
 */
export function firstDifference(actual, expected) {
  const a = normaliseOutput(actual).split('\n');
  const e = normaliseOutput(expected).split('\n');
  const len = Math.max(a.length, e.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i] !== e[i]) {
      return { line: i + 1, actual: a[i] ?? '<no output>', expected: e[i] ?? '<no more output>' };
    }
  }
  return null;
}
