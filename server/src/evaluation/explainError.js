/**
 * "Explain this error" — a deterministic lookup from common compiler/
 * runtime error signatures to a plain-language explanation.
 *
 * This is pattern matching against the raw stderr/compiler text the sandbox
 * already captured, never a model's guess at what went wrong. Shown
 * alongside the raw output, not instead of it — when nothing matches,
 * explainError() returns null and only the raw text is shown, which is the
 * honest answer rather than a generic "something went wrong" filler.
 *
 * Patterns span the three toolchains this platform actually runs code in
 * (Python, Java, Node/JavaScript); a couple of C-family patterns (segfault)
 * are included too since the error TEXT a student pastes or sees can come
 * from outside this platform just as easily as from it.
 */
const PATTERNS = [
  {
    id: 'index_out_of_range',
    title: 'Index out of range',
    pattern: /IndexError|ArrayIndexOutOfBounds(?:Exception)?|StringIndexOutOfBounds(?:Exception)?|index out of range|out of bounds/i,
    explanation:
      'An index went outside the valid range of a list, array, or string. Re-check your loop bounds and any i±1 access — a common cause is using a length as if it were a valid last index.',
  },
  {
    id: 'division_by_zero',
    title: 'Division by zero',
    pattern: /ZeroDivisionError|ArithmeticException: \/ by zero|division by zero|division or modulo by zero/i,
    explanation: 'The code divided by zero. Guard the divisor with a check before dividing, or handle the zero case explicitly.',
  },
  {
    id: 'recursion_too_deep',
    title: 'Recursion went too deep',
    pattern: /RecursionError|StackOverflowError|maximum recursion depth|Maximum call stack size exceeded/i,
    explanation:
      'Either the recursion never reaches its base case, or the input is large enough that even correct recursion runs out of stack space. Check the base case first; for large inputs, consider memoising or converting to an iterative solution.',
  },
  {
    id: 'null_or_none_reference',
    title: 'Null/None used as if it held a value',
    pattern: /NullPointerException|NoneType|of (?:undefined|null)\b|Cannot read propert(?:y|ies) of (?:null|undefined)/i,
    explanation:
      'A None/null/undefined value was used as though it held an object — calling a method on it, or reading one of its fields. Look for a variable that was never assigned, or a lookup (search, find, get) that can fail and was not checked.',
  },
  {
    id: 'input_parse_failure',
    title: 'Could not parse the input',
    pattern: /ValueError|NumberFormatException|invalid literal for int/i,
    explanation:
      'Converting the input text to a number (or similar) failed. Confirm you are reading exactly the format described in the Input Format section — extra whitespace, a missing split, or the wrong token order are common causes.',
  },
  {
    id: 'missing_key_or_element',
    title: 'Missing key or element',
    pattern: /KeyError|NoSuchElementException/i,
    explanation:
      'A lookup was made for a dictionary/map key or an element that is not present. Check whether the key exists before accessing it, or use a safe lookup with a default value.',
  },
  {
    id: 'out_of_memory',
    title: 'Ran out of memory',
    pattern: /MemoryError|OutOfMemoryError|heap space/i,
    explanation:
      'The program used more memory than the sandbox allows. Avoid holding every intermediate result at once; look for a streaming, in-place, or lower-memory approach.',
  },
  {
    id: 'read_past_input',
    title: 'Read past the end of the input',
    pattern: /EOFError|NoSuchElementException: No line found/i,
    explanation:
      'The program tried to read more input than was actually provided. Read until end-of-file rather than a fixed number of lines, or double-check how many values the input actually contains.',
  },
  {
    id: 'syntax_error',
    title: 'The code did not parse',
    pattern: /SyntaxError|IndentationError/i,
    explanation: 'The source has a syntax error and never ran. Fix the specific line and column reported in the raw output above.',
  },
  {
    id: 'wrong_type',
    title: 'Operation used on the wrong type',
    pattern: /TypeError/i,
    explanation:
      'An operation was applied to a value of a type it does not support — e.g. adding a string to a number, or calling something that is not a function. Check the type of the value at that point.',
  },
  {
    id: 'undefined_name',
    title: 'Undefined name',
    pattern: /NameError|ReferenceError/i,
    explanation: 'The code referenced a variable or function name that was never defined — often a typo, or a use before it was assigned.',
  },
  {
    id: 'segmentation_fault',
    title: 'Segmentation fault',
    pattern: /Segmentation fault|SIGSEGV/i,
    explanation:
      'The program crashed with a low-level memory access violation. This almost always means an out-of-bounds array access or an invalid pointer/reference.',
  },
  {
    id: 'timed_out',
    title: 'Took too long to finish',
    pattern: /Time Limit Exceeded|\btimed out\b/i,
    explanation: 'The program did not finish within the time limit. Look for an algorithm with a better time complexity, or an accidental infinite loop.',
  },
];

/**
 * @param {string} text raw compiler output or stderr excerpt
 * @returns {{id:string,title:string,explanation:string}|null}
 */
export function explainError(text) {
  const t = String(text ?? '');
  if (!t.trim()) return null;
  const match = PATTERNS.find((p) => p.pattern.test(t));
  if (!match) return null;
  return { id: match.id, title: match.title, explanation: match.explanation };
}

/** Exposed for tests and for anything that wants the raw catalogue. */
export const ERROR_PATTERNS = PATTERNS;
