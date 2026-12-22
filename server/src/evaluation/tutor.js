/**
 * Offline tutor.
 *
 * The conceptual-review and worked-solution features used to require Anthropic
 * credentials and returned 503 without them, which left two dead buttons on
 * every submission page. Everything in this file is computed locally and
 * deterministically instead, so both work on a server with no API key.
 *
 * Two honesty rules govern this module:
 *
 *   1. It never claims to have understood the candidate's intent. It reports
 *      measurable structure (loop nesting, recursion, containers, I/O style)
 *      and compares it against the problem's declared complexity and the real
 *      test outcomes. Where a judgement cannot be made from those facts, it
 *      says so rather than guessing.
 *   2. The worked solution is the stored reference implementation — the exact
 *      program whose execution defined the expected outputs. It is not a
 *      paraphrase, so it cannot drift from what the grader actually accepts.
 */

import { STATUS, VERDICT, hasStatedComplexity } from './scoring.js';

/* ------------------------------------------------------------------ *
 * Static structure of the submitted source.
 *
 * This is deliberately shallow: a real parse per language is not worth the
 * dependency, and every figure below is reported as an observation rather
 * than as a verdict, so an imperfect count cannot produce a wrong grade.
 * ------------------------------------------------------------------ */

const LOOP_KEYWORD = /^\s*(for|while|do)\b/;

/** Strip comments and string literals so keywords inside them are not counted. */
function stripNoise(code, language) {
  let out = code;
  out = out.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '""'); // python docstrings
  out = out.replace(/\/\*[\s\S]*?\*\//g, ''); // block comments
  out = out.replace(/\/\/.*$/gm, ''); // line comments
  if (language === 'python') out = out.replace(/#.*$/gm, '');
  out = out.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""'); // string literals
  return out;
}

/** Function/method declarations, with the offset where the declaration starts. */
function findDeclarations(clean) {
  const found = [];
  for (const m of clean.matchAll(/\b(?:def|function)\s+([A-Za-z_]\w*)/g)) {
    found.push({ name: m[1], index: m.index, braces: false });
  }
  for (const m of clean.matchAll(
    /\b(?:public|private|protected|static|final|synchronized)[\w<>\[\],\s]*?\s(\w+)\s*\([^)]*\)\s*\{/g,
  )) {
    found.push({ name: m[1], index: m.index, braces: true });
  }
  return found;
}

/**
 * The source span belonging to one declaration: brace-matched for Java and
 * JavaScript, indentation-delimited for Python.
 */
function declarationBody(clean, decl) {
  const open = clean.indexOf('{', decl.index);
  const lineEnd = clean.indexOf('\n', decl.index);

  // Brace-delimited when a `{` opens on the declaration line.
  if (open !== -1 && (lineEnd === -1 || open < lineEnd)) {
    let depth = 0;
    for (let i = open; i < clean.length; i += 1) {
      if (clean[i] === '{') depth += 1;
      else if (clean[i] === '}') {
        depth -= 1;
        if (depth === 0) return clean.slice(open + 1, i);
      }
    }
    return clean.slice(open + 1);
  }

  // Otherwise indentation-delimited (Python): the body runs until a non-blank
  // line indented no further than the declaration itself.
  if (lineEnd === -1) return '';
  const declLineStart = clean.lastIndexOf('\n', decl.index) + 1;
  const declIndent = clean.slice(declLineStart, decl.index).match(/^\s*/)[0].replace(/\t/g, '    ').length;

  const lines = clean.slice(lineEnd + 1).split('\n');
  const body = [];
  for (const line of lines) {
    if (line.trim()) {
      const indent = line.match(/^\s*/)[0].replace(/\t/g, '    ').length;
      if (indent <= declIndent) break;
    }
    body.push(line);
  }
  return body.join('\n');
}

export function analyzeCode({ code, language }) {
  const clean = stripNoise(String(code ?? ''), language);
  const lines = clean.split('\n');

  const codeLines = lines.filter((l) => l.trim().length > 0);

  // Nesting depth of loops. Indentation is the signal for Python and a strong
  // convention in the other two, so it is used for all three; the figure is
  // presented as approximate wherever it is shown.
  let maxLoopDepth = 0;
  const loopStack = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = line.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    while (loopStack.length && indent <= loopStack[loopStack.length - 1]) loopStack.pop();
    if (LOOP_KEYWORD.test(line)) {
      loopStack.push(indent);
      if (loopStack.length > maxLoopDepth) maxLoopDepth = loopStack.length;
    }
  }

  const loopCount = lines.filter((l) => LOOP_KEYWORD.test(l)).length;

  // Recursion: a function whose own body contains a call to itself.
  //
  // Counting every `name(` occurrence in the file is not enough — a function
  // declared once and called once from the bottom of the file matches twice,
  // which reported every `def main(): ...` / `main()` program as recursive.
  // So the body of each declaration is isolated first, and only calls inside
  // that body count.
  const recursive = [];
  for (const decl of findDeclarations(clean)) {
    const body = declarationBody(clean, decl);
    if (new RegExp(`\\b${decl.name}\\s*\\(`).test(body)) recursive.push(decl.name);
  }

  const uses = (re) => re.test(clean);

  const containers = [];
  if (uses(/\b(dict|Map|HashMap|defaultdict|Counter|\{\s*\})\b/) || uses(/\bnew\s+HashMap\b/)) containers.push('hash map');
  if (uses(/\b(set|Set|HashSet)\s*\(/) || uses(/\bnew\s+HashSet\b/)) containers.push('set');
  if (uses(/\b(deque|Deque|ArrayDeque|Queue|LinkedList)\b/)) containers.push('queue or deque');
  if (uses(/\b(heapq|PriorityQueue|heappush)\b/)) containers.push('heap');
  if (uses(/\b(stack|Stack)\b/) || uses(/\.push\(|\.pop\(/)) containers.push('stack');

  return {
    codeLineCount: codeLines.length,
    maxLoopDepth,
    loopCount,
    recursion: recursive.length > 0,
    recursiveNames: recursive,
    containers: [...new Set(containers)],
    sorts: uses(/\b(sort|sorted|Arrays\.sort|Collections\.sort)\b/),
    readsAllInput: uses(/\b(stdin\.read|readFileSync|BufferedReader|Scanner)\b/),
    usesInputPerLine: uses(/\binput\s*\(/) || uses(/\breadLine\s*\(/) || uses(/\bnextInt\s*\(/),
  };
}

/**
 * Buckets an analyzeCode() signature into one human-readable "approach" —
 * used for the solution-diversity map, so students can see that a passing
 * submission was not the only way to solve a problem, not just a prettier
 * version of their own.
 *
 * A single priority order, not a set of tags, because a submission can
 * match several signals at once (e.g. sort THEN a single pass) and the
 * diversity map needs one bucket per submission to produce percentages that
 * sum to 100. The order favours the more specific/unusual signal over the
 * generic one: recursion or an exotic container says more about the
 * approach than "it had a loop".
 */
export function classifyApproach(a) {
  if (a.recursion) return 'recursive';
  if (a.containers.includes('heap')) return 'heap-based';
  if (a.containers.includes('hash map') || a.containers.includes('set')) return 'hash map / set';
  if (a.containers.includes('queue or deque') || a.containers.includes('stack')) return 'stack / queue based';
  if (a.sorts) return 'sorting-based';
  if (a.maxLoopDepth >= 2) return 'nested loops';
  if (a.maxLoopDepth === 1) return 'single pass';
  return 'other';
}

/* ------------------------------------------------------------------ *
 * Complexity vocabulary
 * ------------------------------------------------------------------ */

/** Loose ordering of complexity classes, mirroring feedback.js. */
function rank(label) {
  const s = String(label ?? '').toLowerCase().replace(/\s/g, '');
  if (s.includes('n³') || s.includes('n^3')) return 5;
  if (s.includes('n²') || s.includes('n^2')) return 4;
  if (s.includes('nlogn')) return 3;
  if (s.includes('(n')) return 2;
  if (s.includes('logn') || s.includes('√n')) return 1;
  return 0;
}

/** What nesting depth typically implies, stated as an expectation not a fact. */
function depthExpectation(depth) {
  if (depth >= 3) return 'roughly O(n³) if all three loops scan the input';
  if (depth === 2) return 'roughly O(n²) if both loops scan the input';
  if (depth === 1) return 'roughly O(n) if the loop scans the input once';
  return null;
}

/* ------------------------------------------------------------------ *
 * Approach review
 * ------------------------------------------------------------------ */

const CATEGORY_MEANING = {
  basic: 'the simplest well-formed inputs',
  normal: 'ordinary mid-sized inputs',
  boundary: 'the extreme values allowed by the constraints',
  edge: 'unusual but legal inputs, such as all-equal values or a single element',
  large: 'large inputs, where efficiency starts to matter',
  stress: 'the heaviest inputs the constraints permit',
  random: 'randomised inputs, which catch intermittent rather than systematic errors',
};

/**
 * Build a structural review of one submission.
 *
 * @returns {string} plain text, sectioned with blank lines
 */
export function buildApproachReview({ question, language, code, feedback, results = [] }) {
  const a = analyzeCode({ code, language });
  const out = [];

  /* ---- what the code does structurally ---- */
  const structure = [];
  structure.push(
    a.codeLineCount === 0
      ? 'The submission has no executable lines.'
      : `Your solution is ${a.codeLineCount} lines of ${language}.`,
  );
  if (a.loopCount === 0 && !a.recursion) {
    structure.push('It contains no loops and no recursion, so it does a fixed amount of work regardless of input size.');
  } else {
    if (a.maxLoopDepth > 0) {
      const expectation = depthExpectation(a.maxLoopDepth);
      structure.push(
        `It uses ${a.loopCount} loop${a.loopCount === 1 ? '' : 's'}, nested ${a.maxLoopDepth} deep at the deepest point` +
          (expectation ? ` — ${expectation}.` : '.'),
      );
    }
    if (a.recursion) {
      structure.push(`It is recursive (${a.recursiveNames.join(', ')} calls itself).`);
    }
  }
  if (a.containers.length) structure.push(`It builds on a ${a.containers.join(' and a ')}.`);
  if (a.sorts) structure.push('It sorts the data, which costs O(n log n) on its own.');
  out.push('WHAT YOUR CODE DOES\n' + structure.join(' '));

  /* ---- how it did ---- */
  const failed = results.filter((r) => r.status !== STATUS.PASSED);
  const graded = [];
  if (feedback?.verdict === VERDICT.ACCEPTED) {
    graded.push(`Every one of the ${feedback.total} tests passed, so the logic is correct across all the categories the problem covers.`);
  } else if (failed.length) {
    const byCategory = {};
    for (const r of failed) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
    const parts = Object.entries(byCategory).map(([c, n]) => `${n} ${c}`);
    graded.push(`${failed.length} of ${results.length} tests failed (${parts.join(', ')}).`);
    const worst = Object.keys(byCategory)[0];
    if (CATEGORY_MEANING[worst]) {
      graded.push(`The ${worst} category covers ${CATEGORY_MEANING[worst]}, so start by reasoning about an input of that shape.`);
    }
    if (failed.some((r) => r.status === STATUS.TLE)) {
      graded.push('At least one test hit the time limit, which means the approach is too slow rather than wrong.');
    }
    if (failed.some((r) => r.status === STATUS.MLE)) {
      graded.push('At least one test exceeded the memory budget, so something is being stored in full that could be streamed or counted instead.');
    }
    if (failed.every((r) => r.status === STATUS.WRONG_ANSWER) && failed.length === results.length) {
      graded.push('Every test produced the wrong output rather than crashing, which often points at the output format or an off-by-one in the reading of the input.');
    }
  }
  if (graded.length) out.push('HOW IT WAS GRADED\n' + graded.join(' '));

  /* ---- efficiency vs the target ---- */
  const eff = [];
  const expected = question.time_complexity;
  if (hasStatedComplexity(expected)) {
    eff.push(`The intended time complexity for this problem is ${expected}.`);
    const depthRank = a.maxLoopDepth >= 3 ? 5 : a.maxLoopDepth === 2 ? 4 : a.maxLoopDepth === 1 ? 2 : 0;
    if (depthRank && depthRank > rank(expected)) {
      eff.push(
        `Your deepest nesting is ${a.maxLoopDepth} loops, which is more work than that target implies. The usual way to remove a level of nesting is a hash map for lookups, a sort followed by a single scan, a prefix sum, or two pointers moving in one direction.`,
      );
    } else if (depthRank && depthRank <= rank(expected)) {
      eff.push('The nesting in your code is consistent with that target.');
    }
  }
  const measured = feedback?.complexity;
  if (measured?.time && measured.time !== 'Not determined') {
    eff.push(`Measured against the real timings, growth looked like ${measured.time} (${measured.confidence} confidence).`);
  } else if (measured) {
    eff.push('Growth could not be measured from the timings, because every test finished close to interpreter start-up time.');
  }
  if (eff.length) out.push('EFFICIENCY\n' + eff.join(' '));

  /* ---- what to do next ---- */
  const next = [];
  if (feedback?.verdict === VERDICT.ACCEPTED) {
    next.push('This one is solved. Two things worth doing before moving on: re-read your solution and check whether any part of it is doing work twice, and try the same problem in another language to see how much of your approach was language-specific.');
    if (a.maxLoopDepth >= 2 && hasStatedComplexity(expected) && rank(expected) < 4) {
      next.push('Your nesting is deeper than the intended complexity suggests, so there is a cleaner formulation to find even though the tests passed.');
    }
  } else if (feedback?.verdict === VERDICT.COMPILE_ERROR) {
    next.push('Nothing ran, so the first job is purely mechanical: read the compiler message, fix the line it names, and re-run the sample tests before submitting again.');
  } else {
    next.push('Work on the sample tests first — they are free to run and are the same shape as the hidden ones. Trace your code by hand on the smallest failing input; hand-tracing finds off-by-one errors far faster than re-reading the code does.');
    next.push('If the samples all pass but hidden tests fail, the gap is almost always an input shape you have not considered: the smallest legal input, the largest, all-identical values, or already-sorted data.');
  }
  out.push('WHAT TO DO NEXT\n' + next.join(' '));

  out.push(
    'This review is generated locally from the structure of your code and the recorded test results. It is deterministic, so the same submission always produces the same review.',
  );

  return out.join('\n\n');
}

/* ------------------------------------------------------------------ *
 * Worked solution
 * ------------------------------------------------------------------ */

/**
 * Build a walkthrough ending in the reference implementation.
 *
 * `question` must carry reference_code / reference_language, which only the
 * server-side question record has — this is never served to a route that
 * serialises questions to the client by default.
 */
export function buildWorkedSolution({ question, userCode, language, feedback }) {
  const out = [];

  out.push(`WORKED SOLUTION — ${question.title}`);

  out.push(
    'RESTATING THE PROBLEM\n' +
      `${question.statement}\n\n` +
      `Input: ${question.input_format}\n` +
      `Output: ${question.output_format}`,
  );

  if (hasStatedComplexity(question.time_complexity)) {
    out.push(
      'THE TARGET\n' +
        `A solution that fits the constraints needs to run in about ${question.time_complexity} time and ${question.space_complexity} space. ` +
        'That figure is the most useful thing in the problem statement: it tells you which approaches are ruled out before you write any code. ' +
        `If the input can be as large as the constraints allow, an approach a full factor of n slower than ${question.time_complexity} will exceed the time limit no matter how well it is written.`,
    );
  }

  if (userCode && feedback) {
    const a = analyzeCode({ code: userCode, language });
    const diff = [];
    const refA = analyzeCode({ code: question.reference_code, language: question.reference_language });
    if (a.maxLoopDepth > refA.maxLoopDepth) {
      diff.push(
        `Your submission nests loops ${a.maxLoopDepth} deep; the reference nests ${refA.maxLoopDepth} deep. That difference is where the extra work is.`,
      );
    }
    if (refA.containers.length && !a.containers.length) {
      diff.push(`The reference uses a ${refA.containers.join(' and a ')}; your submission uses neither, which is usually what forces the extra loop.`);
    }
    if (refA.recursion && !a.recursion) diff.push('The reference expresses the solution recursively.');
    if (!refA.recursion && a.recursion) diff.push('The reference solves this iteratively, without recursion.');
    if (diff.length) out.push('COMPARED WITH WHAT YOU WROTE\n' + diff.join(' '));
  }

  out.push(
    `REFERENCE IMPLEMENTATION (${question.reference_language})\n` +
      'This is the exact program whose execution produced the expected output of every test you were graded against, so it is correct by construction rather than by claim.',
  );
  // Fenced so the client can render it as a code block rather than as prose.
  out.push('```' + question.reference_language + '\n' + question.reference_code.trim() + '\n```');

  out.push(
    'HOW TO USE THIS\n' +
      'Reading a solution is the least effective way to learn from it. Close it, wait, and re-solve the problem from an empty editor — if you can reproduce it without looking, you have actually learned the technique; if you cannot, the gap you hit is the thing worth studying.',
  );

  return out.join('\n\n');
}
