const pptxgen = require('pptxgenjs');
const path = require('path');

/* ------------------------------------------------------------------ *
 * Palette - light surfaces, dark ink (as requested)
 * ------------------------------------------------------------------ */
const C = {
  ink: '15243A',      // primary dark text
  deep: '065A82',     // headline accent
  teal: '1C7293',     // secondary
  amber: 'B45309',    // defects / RCA
  green: '15803D',    // verified / pass
  muted: '55606F',    // secondary text
  faint: '6B7686',    // captions
  surface: 'F4F7FA',  // card fill
  surface2: 'EAF0F6', // stronger card fill
  border: 'DCE4EC',
  white: 'FFFFFF',
};

const HEAD = 'Cambria';   // safe-list serif for titles
const BODY = 'Calibri';   // safe-list sans for everything else

const W = 13.333, H = 7.5, M = 0.55;

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE';           // must be set before any slide is added
pres.author = 'AI Coding Agent Project';
pres.title = 'AI Coding Agent - Project Review';

/* ------------------------------------------------------------------ *
 * Crude text-fit estimator. No renderer is available in this
 * environment, so instead of eyeballing a screenshot we approximate
 * how much text each box can hold and report anything that looks
 * likely to overflow.
 * ------------------------------------------------------------------ */
const warnings = [];
const CHAR_W = 0.50;   // average glyph width as a fraction of point size
const LINE_H = 1.22;   // line height multiplier

function fitCheck(label, text, wIn, hIn, pt) {
  const charW = (pt * CHAR_W) / 72;
  const perLine = Math.max(1, Math.floor(wIn / charW));
  const words = String(text).split(/\s+/);
  let lines = 1, cur = 0;
  for (const word of words) {
    const need = word.length + (cur ? 1 : 0);
    if (cur + need > perLine) { lines += 1; cur = word.length; } else { cur += need; }
  }
  const needed = (lines * pt * LINE_H) / 72;
  if (needed > hIn) {
    warnings.push(`${label}: needs ~${needed.toFixed(2)}in, box is ${hIn.toFixed(2)}in (${lines} lines @ ${pt}pt)`);
  }
}

/* ------------------------------------------------------------------ *
 * Reusable pieces
 * ------------------------------------------------------------------ */
function slideBase(title, kicker) {
  const s = pres.addSlide();
  s.background = { color: C.white };
  if (kicker) {
    s.addText(kicker.toUpperCase(), {
      x: M, y: 0.34, w: 8, h: 0.26, margin: 0,
      fontFace: BODY, fontSize: 11, bold: true, color: C.teal, charSpacing: 1.6,
    });
  }
  s.addText(title, {
    x: M, y: kicker ? 0.62 : 0.45, w: W - 2 * M, h: 0.62, margin: 0,
    fontFace: HEAD, fontSize: 30, bold: true, color: C.ink,
  });
  return s;
}

/** Rounded card with optional tint. No edge stripes. */
function card(s, x, y, w, h, fill) {
  s.addShape(pres.ShapeType.roundRect, {
    x, y, w, h, rectRadius: 0.06,
    fill: { color: fill || C.surface },
    line: { color: C.border, width: 1 },
    shadow: { type: 'outer', angle: 90, blur: 6, offset: 1, color: 'B9C4D2', opacity: 0.28 },
  });
}

/** Small numbered chip - the repeating visual motif across the deck. */
function chip(s, x, y, label, color) {
  s.addShape(pres.ShapeType.roundRect, {
    x, y, w: 0.34, h: 0.34, rectRadius: 0.5,
    fill: { color: color || C.deep }, line: { color: color || C.deep, width: 1 },
  });
  s.addText(String(label), {
    x, y, w: 0.34, h: 0.34, margin: 0,
    align: 'center', valign: 'middle',
    fontFace: BODY, fontSize: 12, bold: true, color: C.white,
  });
}

function statBlock(s, x, y, w, value, label, color) {
  s.addText(String(value), {
    x, y, w, h: 0.62, margin: 0, align: 'center',
    fontFace: HEAD, fontSize: 34, bold: true, color: color || C.deep,
  });
  s.addText(label, {
    x, y: y + 0.60, w, h: 0.34, margin: 0, align: 'center',
    fontFace: BODY, fontSize: 11, color: C.muted,
  });
}

function footer(s, text) {
  s.addText(text, {
    x: M, y: H - 0.46, w: W - 2 * M, h: 0.26, margin: 0,
    fontFace: BODY, fontSize: 9.5, color: C.faint,
  });
}

/* ================================================================== *
 * 1 - TITLE
 * ================================================================== */
{
  const s = pres.addSlide();
  s.background = { color: C.white };

  s.addShape(pres.ShapeType.roundRect, {
    x: 0, y: 0, w: W, h: 2.9, rectRadius: 0,
    fill: { color: C.surface2 }, line: { color: C.surface2, width: 0 },
  });

  s.addText('SOFTWARE ENGINEERING PROJECT REVIEW', {
    x: M, y: 0.72, w: 9, h: 0.3, margin: 0,
    fontFace: BODY, fontSize: 12, bold: true, color: C.teal, charSpacing: 2,
  });
  s.addText('AI Coding Agent', {
    x: M, y: 1.10, w: 11, h: 0.95, margin: 0,
    fontFace: HEAD, fontSize: 46, bold: true, color: C.ink,
  });
  s.addText('An Automated Programming Assessment Platform', {
    x: M, y: 2.02, w: 11, h: 0.45, margin: 0,
    fontFace: BODY, fontSize: 19, color: C.muted,
  });

  s.addText('Problems may be authored by AI. Grades are decided by execution.', {
    x: M, y: 3.30, w: 11.5, h: 0.42, margin: 0,
    fontFace: HEAD, fontSize: 17, italic: true, color: C.deep,
  });
  s.addText(
    'Generated content is separated from graded outcome: a model may write the problem, its reference solution and its test generator, but every expected output is obtained by executing that reference solution.',
    { x: M, y: 3.76, w: 11.6, h: 0.62, margin: 0, fontFace: BODY, fontSize: 12.5, color: C.muted },
  );

  const cw = 2.72, gap = 0.28;
  const stats = [
    ['76', 'functional requirements', C.deep],
    ['34', 'non-functional requirements', C.teal],
    ['32', 'automated tests, all passing', C.green],
    ['14', 'validated problems, 12 topics', C.deep],
  ];
  stats.forEach(([v, l, col], i) => {
    const x = M + i * (cw + gap);
    card(s, x, 4.62, cw, 1.28);
    statBlock(s, x, 4.78, cw, v, l, col);
  });

  footer(s, 'Baselined against SRS v1.0 (IEEE Std 830-1998)   |   Local release, verified end to end');
  s.addNotes('Opening frame. The one-line thesis is the design principle the whole system is built around: the model authors content, execution decides correctness. Every number on this slide is measured, not estimated.');
}

/* ================================================================== *
 * 2 - FOUNDATIONAL COURSE LINKAGE
 * ================================================================== */
{
  const s = slideBase('Linkage with Foundational Courses', 'Stage 1 - Knowledge base');
  s.addText('Each foundational subject maps to a concrete, load-bearing part of the delivered system.', {
    x: M, y: 1.30, w: 11.8, h: 0.3, margin: 0, fontFace: BODY, fontSize: 13, color: C.muted,
  });

  const items = [
    ['Data Structures & Algorithms', 'Kadane, two-pointer, DSU, DP, sieve, binary search',
      'The 14 reference solutions that define correctness'],
    ['Operating Systems', 'Processes, scheduling, memory limits, pipes, signals',
      'Sandbox: process-tree kill, RSS sampling, stream caps'],
    ['Database Management Systems', 'Relational modelling, keys, transactions, indexing',
      '8-table schema, atomic submission writes, WAL mode'],
    ['Software Engineering', 'SRS, traceability, verification and validation',
      'IEEE 830 SRS; 76 requirements traced to 32 tests'],
    ['Web Technologies', 'Client-server, REST, SPA state, code splitting',
      'React SPA over an 18-endpoint REST API'],
    ['Computer Networks & Security', 'Authentication, hashing, tokens, threat modelling',
      'scrypt + JWT, 12-threat model, per-user rate limits'],
  ];

  const cw = 3.94, ch = 1.62, gx = 0.22, gy = 0.22;
  items.forEach((it, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    const x = M + col * (cw + gx), y = 1.78 + row * (ch + gy);
    card(s, x, y, cw, ch);
    chip(s, x + 0.20, y + 0.20, i + 1, i % 2 ? C.teal : C.deep);
    s.addText(it[0], {
      x: x + 0.64, y: y + 0.19, w: cw - 0.84, h: 0.36, margin: 0,
      fontFace: BODY, fontSize: 12.5, bold: true, color: C.ink,
    });
    fitCheck(`S2 title ${i}`, it[0], cw - 0.84, 0.36, 12.5);
    s.addText(it[1], {
      x: x + 0.20, y: y + 0.62, w: cw - 0.40, h: 0.42, margin: 0,
      fontFace: BODY, fontSize: 10.5, color: C.muted,
    });
    fitCheck(`S2 concept ${i}`, it[1], cw - 0.40, 0.42, 10.5);
    s.addText(it[2], {
      x: x + 0.20, y: y + 1.06, w: cw - 0.40, h: 0.42, margin: 0,
      fontFace: BODY, fontSize: 10.5, bold: true, color: C.deep,
    });
    fitCheck(`S2 applied ${i}`, it[2], cw - 0.40, 0.42, 10.5);
  });

  footer(s, 'Course titles follow a typical CS foundation sequence - adjust to your syllabus if the naming differs.');
  s.addNotes('Each card reads course, concept, then where that concept actually appears in the build. The OS row is the strongest link: the sandbox is essentially an applied process-management exercise.');
}

/* ================================================================== *
 * 3 - PROBLEM DEFINITION AND REQUIREMENTS
 * ================================================================== */
{
  const s = slideBase('Problem Definition and Requirements', 'Stage 2 - Specification');

  card(s, M, 1.42, 6.55, 2.35);
  s.addText('Problem statement', {
    x: M + 0.25, y: 1.60, w: 6.0, h: 0.3, margin: 0,
    fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
  });
  s.addText(
    'Manual programming assessment does not scale and is not reproducible: an instructor writes a problem, collects source files, runs them by hand and records marks. Grades depend on who marked them and when.',
    { x: M + 0.25, y: 1.92, w: 6.05, h: 0.86, margin: 0, fontFace: BODY, fontSize: 12, color: C.ink },
  );
  s.addText(
    'Using a language model to grade would be worse still - the same submission could receive different marks on different runs.',
    { x: M + 0.25, y: 2.82, w: 6.05, h: 0.72, margin: 0, fontFace: BODY, fontSize: 12, color: C.amber },
  );

  card(s, M, 3.94, 6.55, 1.62, C.surface2);
  s.addText('Governing constraint', {
    x: M + 0.25, y: 4.12, w: 6.0, h: 0.3, margin: 0,
    fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
  });
  s.addText(
    'CON-1  The correctness decision shall be produced by executing code. No language-model output may influence a verdict or a score.',
    { x: M + 0.25, y: 4.44, w: 6.05, h: 0.92, margin: 0, fontFace: BODY, fontSize: 13, bold: true, color: C.ink },
  );

  const rx = 7.55, rw = W - rx - M;
  card(s, rx, 1.42, rw, 4.14);
  s.addText('Requirements captured', {
    x: rx + 0.25, y: 1.62, w: rw - 0.5, h: 0.3, margin: 0,
    fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
  });

  const rows = [
    ['Account management', 'FR-AUTH', '7'],
    ['Problem provisioning', 'FR-PROV', '7'],
    ['Problem validation', 'FR-VAL', '8'],
    ['Coding workspace', 'FR-WS', '8'],
    ['Code execution', 'FR-EXE', '10'],
    ['Evaluation and scoring', 'FR-EVAL', '10'],
    ['Feedback generation', 'FR-FB', '8'],
    ['Adaptive difficulty', 'FR-ADAPT', '7'],
    ['History and analytics', 'FR-HIST / FR-ANLY', '11'],
  ];
  rows.forEach((r, i) => {
    const y = 2.02 + i * 0.335;
    s.addText(r[0], { x: rx + 0.25, y, w: 2.35, h: 0.3, margin: 0, fontFace: BODY, fontSize: 11, color: C.ink });
    s.addText(r[1], { x: rx + 2.62, y, w: 1.75, h: 0.3, margin: 0, fontFace: BODY, fontSize: 10, color: C.faint });
    s.addText(r[2], { x: rx + 4.42, y, w: 0.5, h: 0.3, margin: 0, align: 'right', fontFace: BODY, fontSize: 11, bold: true, color: C.deep });
  });
  s.addText('34 non-functional requirements across performance, security, reliability, usability and maintainability - each with a measurable acceptance criterion.', {
    x: rx + 0.25, y: 5.05, w: rw - 0.5, h: 0.42, margin: 0, fontFace: BODY, fontSize: 10.5, color: C.muted,
  });

  footer(s, 'SRS sections 1-5   |   76 functional + 34 non-functional requirements, 7 design constraints');
  s.addNotes('The constraint in the lower-left box is the one that shaped every later decision. Requirements are grouped so that each group maps onto one module in the next slide.');
}

/* ================================================================== *
 * 4 - ARCHITECTURE AND ENGINE DECOMPOSITION
 * ================================================================== */
{
  const s = slideBase('Architecture and Engine Decomposition', 'Stage 3 - Design');

  const lx = M, lw = 6.3;
  s.addText('Layered architecture', {
    x: lx, y: 1.34, w: lw, h: 0.28, margin: 0, fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
  });

  const layers = [
    ['Presentation', 'React SPA  |  Monaco editor  |  charts', C.surface],
    ['API', 'routing  |  validation  |  authz  |  rate limits', C.surface],
    ['Services', 'question  |  evaluation  |  analytics', C.surface2],
    ['Execution sandbox', 'limits  |  process-tree kill  |  screening', C.surface2],
    ['Persistence', 'SQLite  -  users, questions, tests, submissions', C.surface],
  ];
  layers.forEach((L, i) => {
    const y = 1.70 + i * 0.78;
    card(s, lx, y, lw, 0.64, L[2]);
    s.addText(L[0], {
      x: lx + 0.22, y: y + 0.06, w: 2.1, h: 0.26, margin: 0,
      fontFace: BODY, fontSize: 12, bold: true, color: C.ink,
    });
    s.addText(L[1], {
      x: lx + 0.22, y: y + 0.32, w: lw - 0.44, h: 0.26, margin: 0,
      fontFace: BODY, fontSize: 10, color: C.muted,
    });
    if (i < layers.length - 1) {
      s.addShape(pres.ShapeType.line, {
        x: lx + lw / 2, y: y + 0.64, w: 0, h: 0.14,
        line: { color: C.teal, width: 1.5, endArrowType: 'triangle' },
      });
    }
  });

  const rx = 7.30, rw = W - rx - M;
  s.addText('Engine decomposition - seven modules, acyclic dependencies', {
    x: rx, y: 1.34, w: rw, h: 0.28, margin: 0, fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
  });

  const mods = [
    ['routes', 'HTTP surface, validation, authorisation'],
    ['auth', 'scrypt derivation, JWT issue and verification'],
    ['questions', 'provisioning, validation, bank loading'],
    ['execution', 'sandbox runner, adapters, screening, memory'],
    ['evaluation', 'comparison, scoring, complexity, feedback'],
    ['analytics', 'skill profile, adaptive difficulty, reporting'],
    ['db', 'schema, connection, transactions'],
  ];
  mods.forEach((m, i) => {
    const y = 1.70 + i * 0.50;
    s.addText(m[0], {
      x: rx, y, w: 1.28, h: 0.32, margin: 0,
      fontFace: BODY, fontSize: 11.5, bold: true, color: C.deep,
    });
    s.addText(m[1], {
      x: rx + 1.30, y, w: rw - 1.30, h: 0.32, margin: 0,
      fontFace: BODY, fontSize: 10.5, color: C.ink,
    });
    fitCheck(`S4 mod ${i}`, m[1], rw - 1.30, 0.32, 10.5);
  });

  card(s, rx, 5.28, rw, 0.90, C.surface2);
  s.addText('The sandbox is the only component permitted to create a process, so no execution can escape the limits.', {
    x: rx + 0.22, y: 5.42, w: rw - 0.44, h: 0.62, margin: 0,
    fontFace: BODY, fontSize: 11, bold: true, color: C.ink,
  });

  footer(s, 'SRS sections 6-7   |   Figures 7.1 component architecture, 7.2 evaluation pipeline');
  s.addNotes('Two structural decisions distinguish this from a normal web app: execution is isolated behind one runner, and generated content meets graded outcome only at a validation boundary.');
}

/* ================================================================== *
 * 5 - IMPLEMENTATION AND DEMONSTRATION
 * ================================================================== */
{
  const s = slideBase('Implementation and Demonstration', 'Stage 4 - Build');

  const pipeline = ['Screen', 'Compile', 'Execute', 'Compare', 'Classify', 'Score', 'Verdict', 'Persist'];
  const pw = 1.44, pgap = 0.11;
  s.addText('Evaluation pipeline - fixed order, no stage can be bypassed', {
    x: M, y: 1.30, w: 11.8, h: 0.28, margin: 0, fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
  });
  pipeline.forEach((p, i) => {
    const x = M + i * (pw + pgap);
    card(s, x, 1.66, pw, 0.60, i < 3 ? C.surface2 : C.surface);
    s.addText(`${i + 1}. ${p}`, {
      x, y: 1.66, w: pw, h: 0.60, margin: 0, align: 'center', valign: 'middle',
      fontFace: BODY, fontSize: 11, bold: true, color: C.ink,
    });
  });

  const cw2 = 3.94, gx = 0.22;
  const built = [
    ['Client', 'React 18 + Vite. Self-hosted Monaco so the workspace runs with no Internet. Editor code-split: 620 KB initial payload, 3.9 MB editor chunk on demand.'],
    ['Server', 'Express over embedded SQLite. scrypt passwords, JWT sessions, schema-validated requests, per-user rate limits.'],
    ['Execution', 'Python, JavaScript and Java. 4 s wall clock, 256 MB memory, output caps, concurrency 2, 90 s suite budget.'],
  ];
  built.forEach((bcard, i) => {
    const x = M + i * (cw2 + gx);
    card(s, x, 2.52, cw2, 1.66);
    s.addText(bcard[0], {
      x: x + 0.22, y: 2.68, w: cw2 - 0.44, h: 0.3, margin: 0,
      fontFace: BODY, fontSize: 12.5, bold: true, color: C.deep,
    });
    s.addText(bcard[1], {
      x: x + 0.22, y: 3.00, w: cw2 - 0.44, h: 1.06, margin: 0,
      fontFace: BODY, fontSize: 10.5, color: C.ink,
    });
    fitCheck(`S5 built ${i}`, bcard[1], cw2 - 0.44, 1.06, 10.5);
  });

  card(s, M, 4.42, W - 2 * M, 1.44, C.surface2);
  s.addText('Demonstration - live run, captured from the running system', {
    x: M + 0.25, y: 4.56, w: 7, h: 0.3, margin: 0,
    fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
  });
  const demo = [
    ['Accepted', 'verdict returned'],
    ['100 / 100', 'weighted score'],
    ['20 / 20', 'tests passed'],
    ['151 ms', 'slowest test case'],
    ['16', 'problems available'],
  ];
  demo.forEach((d, i) => {
    const x = M + 0.25 + i * 2.42;
    s.addText(d[0], {
      x, y: 4.92, w: 2.3, h: 0.42, margin: 0,
      fontFace: HEAD, fontSize: 21, bold: true, color: i === 0 ? C.green : C.ink,
    });
    s.addText(d[1], {
      x, y: 5.34, w: 2.3, h: 0.3, margin: 0,
      fontFace: BODY, fontSize: 10, color: C.muted,
    });
  });

  footer(s, 'Verified through the browser UI and again over the REST API on the running instance.');
  s.addNotes('The pipeline strip across the top is the order of stages. The demonstration figures at the bottom were captured from an actual submission, not reconstructed.');
}

/* ================================================================== *
 * 6 - TESTING AND VALIDATION
 * ================================================================== */
{
  const s = slideBase('Testing and Validation', 'Stage 5 - Verification');
  s.addText('Thirty-two tests drive the running system over HTTP, so routing, authentication, validation and serialisation are all exercised on the path a real client takes.', {
    x: M, y: 1.28, w: 11.8, h: 0.32, margin: 0, fontFace: BODY, fontSize: 12.5, color: C.muted,
  });

  const areas = [
    ['Authentication and access', 'Registration, duplicate rejection, token issue, cross-user denial'],
    ['Disclosure control', 'No response body carries hidden tests, reference solutions or generators'],
    ['Verdict classification', 'Correct, wrong, partial, compile error, runtime error, TLE, MLE'],
    ['Containment', 'Infinite loop and runaway allocation stopped; service stays responsive'],
    ['Screening and languages', 'Filesystem and process APIs refused; all three languages graded'],
    ['Provisioning and validation', 'Bank serves and grades with no credentials; 14 of 14 load'],
    ['Analytics and determinism', 'Dashboard reflects real data; identical resubmission scores identically'],
  ];
  const cw = 5.78, ch = 0.60, gx = 0.24;
  areas.forEach((a, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = M + col * (cw + gx), y = 1.78 + row * (ch + 0.13);
    card(s, x, y, cw, ch);
    chip(s, x + 0.16, y + 0.13, i + 1, C.teal);
    s.addText(a[0], {
      x: x + 0.60, y: y + 0.05, w: cw - 0.76, h: 0.26, margin: 0,
      fontFace: BODY, fontSize: 11, bold: true, color: C.ink,
    });
    s.addText(a[1], {
      x: x + 0.60, y: y + 0.30, w: cw - 0.76, h: 0.26, margin: 0,
      fontFace: BODY, fontSize: 9.5, color: C.muted,
    });
    fitCheck(`S6 area ${i}`, a[1], cw - 0.76, 0.26, 9.5);
  });

  card(s, M + cw + gx, 1.78 + 3 * (ch + 0.13), cw, ch, C.surface2);
  s.addText('Result:  32 of 32 passing', {
    x: M + cw + gx + 0.16, y: 1.78 + 3 * (ch + 0.13), w: cw - 0.32, h: ch, margin: 0,
    valign: 'middle', fontFace: BODY, fontSize: 13, bold: true, color: C.green,
  });

  card(s, M, 4.86, W - 2 * M, 1.10, C.surface2);
  s.addText('Containment evidence', {
    x: M + 0.25, y: 4.98, w: 3, h: 0.28, margin: 0,
    fontFace: BODY, fontSize: 11.5, bold: true, color: C.teal,
  });
  s.addText('Infinite loop terminated at 4.19 s against a 4.00 s limit   -   runaway allocation classified as a memory breach, not left to consume host memory   -   health endpoint answered normally throughout.', {
    x: M + 0.25, y: 5.28, w: W - 2 * M - 0.5, h: 0.52, margin: 0,
    fontFace: BODY, fontSize: 11, color: C.ink,
  });

  footer(s, 'SRS section 8   |   A grading system tested only with correct submissions is not tested at all.');
  s.addNotes('Emphasise the containment row: the entire purpose of a grading engine is to distinguish failure modes, so the failure paths carry more test weight than the happy path.');
}

/* ================================================================== *
 * 7 - RCA AND CORRECTIVE IMPROVEMENT
 * ================================================================== */
{
  const s = slideBase('Root Cause Analysis and Corrective Improvement', 'Stage 6 - Defect analysis');
  s.addText('Five defects found by execution rather than by review. Each was traced to a root cause and corrected at that cause.', {
    x: M, y: 1.28, w: 11.8, h: 0.3, margin: 0, fontFace: BODY, fontSize: 12.5, color: C.muted,
  });

  const head = ['Observed defect', 'Root cause', 'Corrective action', 'Verified by'];
  const rows = [
    ['Complexity estimator reported O(sqrt n) for a linear solution',
      'Curve fitted through timings dominated by 45-90 ms interpreter start-up',
      'Discard samples not clearing baseline by 30 ms; require 4x size span; else report undetermined',
      'Re-run now reports honestly'],
    ['All 14 bank problems rejected on first load',
      'Metadata stripped before validation; generator output exceeded the candidate 1 MB cap',
      'Keep metadata on the draft; separate 24 MB trusted output cap; raise case ceiling to 2 MB',
      '14 of 14 load, 0 failures'],
    ['JavaScript submissions returned empty output',
      'Run directory inside the project inherited type: module, so require() was undefined',
      'Move run root to OS temp and write a commonjs marker into every run directory',
      'JavaScript graded Accepted'],
    ['Memory always reported as zero',
      'Sampling library depends on wmic, removed from current Windows builds',
      'Replaced with a tasklist and ps sampler; report not measured rather than a false zero',
      'Peak reported; MLE detected'],
    ['JWT signing secret staged for publication',
      'Ignore rules covered the database file but not data/.dev-jwt-secret',
      'Exclude the whole data directory; scan the remote after pushing, not just the local index',
      'Remote scan clean'],
  ];

  s.addTable([
    head.map((h) => ({
      text: h,
      options: { bold: true, color: C.white, fill: { color: C.deep }, fontSize: 10.5, fontFace: BODY, valign: 'middle' },
    })),
    ...rows.map((r, i) => r.map((cellText, j) => ({
      text: cellText,
      options: {
        fontSize: 9.5, fontFace: BODY,
        color: j === 3 ? C.green : C.ink,
        bold: j === 3,
        fill: { color: i % 2 ? C.surface : C.white },
        valign: 'middle',
      },
    }))),
  ], {
    x: M, y: 1.72, w: W - 2 * M, colW: [2.85, 3.15, 4.10, 2.13],
    rowH: [0.34, 0.70, 0.70, 0.70, 0.70, 0.70],
    border: { type: 'solid', color: C.border, pt: 1 },
    margin: 0.06,
  });

  footer(s, 'SRS section 8.3   |   Each correction addressed the cause, not the symptom, and was re-verified.');
  s.addNotes('The last row is the most important operationally: the secret was caught before publication, and the lesson was to verify against the remote rather than trusting the local ignore rules.');
}

/* ================================================================== *
 * 8 - REVIEW-GATE EVIDENCE
 * ================================================================== */
{
  const s = slideBase('Review-Gate Evidence', 'Stage 7 - Controlled progression');
  s.addText('Each gate produced a durable artefact before the next stage began. No gate was passed on assertion alone.', {
    x: M, y: 1.28, w: 11.8, h: 0.3, margin: 0, fontFace: BODY, fontSize: 12.5, color: C.muted,
  });

  const gates = [
    ['G1', 'Requirements baseline', 'SRS v1.0 to IEEE 830: 76 FR, 34 NFR, 7 constraints, all with acceptance criteria', 'Passed'],
    ['G2', 'Design and architecture review', 'Layered decomposition, 8-table schema, 12-entry threat model with residual risk stated', 'Passed'],
    ['G3', 'Environment and build gate', 'Diagnostic confirms toolchains present and sandbox contains both loop and allocation attacks', 'Passed'],
    ['G4', 'Verification gate', '32 of 32 automated tests passing across 7 coverage areas', 'Passed'],
    ['G5', 'Local demonstration gate', 'End-to-end run demonstrated; deployment deliberately halted pending explicit approval', 'Held'],
    ['G6', 'Configuration management', 'Private repository, 67 files, remote scanned and confirmed free of secrets and data', 'Passed'],
  ];

  gates.forEach((g, i) => {
    const y = 1.76 + i * 0.72;
    card(s, M, y, W - 2 * M, 0.62, i % 2 ? C.white : C.surface);
    chip(s, M + 0.18, y + 0.14, g[0], g[3] === 'Held' ? C.amber : C.deep);
    s.addText(g[1], {
      x: M + 0.66, y: y + 0.16, w: 2.95, h: 0.3, margin: 0,
      fontFace: BODY, fontSize: 11.5, bold: true, color: C.ink,
    });
    s.addText(g[2], {
      x: M + 3.68, y: y + 0.16, w: 7.05, h: 0.32, margin: 0,
      fontFace: BODY, fontSize: 10, color: C.muted,
    });
    fitCheck(`S8 gate ${i}`, g[2], 7.05, 0.32, 10);
    s.addText(g[3], {
      x: W - M - 1.30, y: y + 0.16, w: 1.10, h: 0.3, margin: 0, align: 'right',
      fontFace: BODY, fontSize: 11, bold: true, color: g[3] === 'Held' ? C.amber : C.green,
    });
  });

  footer(s, 'G5 is deliberately Held: public deployment requires container isolation, which is a recorded prerequisite.');
  s.addNotes('G5 being held is the point to make aloud - the project stopped at the approval gate rather than deploying, because the sandbox is not yet safe for untrusted users.');
}

/* ================================================================== *
 * 9 - FINAL SOLUTION AND TRACEABILITY
 * ================================================================== */
{
  const s = slideBase('Final Working Solution and Traceability', 'Stage 8 - Delivery');

  const head = ['Stage', 'Artefact', 'Identifier', 'Evidence of completion'];
  const rows = [
    ['Need', 'Problem statement and scope', 'SRS 1.2', 'Manual marking is unrepeatable'],
    ['Requirement', 'Weighted deterministic scoring', 'FR-EVAL-5', 'Correct solution scores 100 of 100'],
    ['Design', 'Scoring algorithm and weights', 'SRS 6.4.2', 'Weights 1 / 2 / 3 by test category'],
    ['Architecture', 'Evaluation pipeline, 10 stages', 'Figure 7.2', 'No model involvement in stages 4-7'],
    ['Implementation', 'Server, client, sandbox, bank', 'Commit 606177c', '67 files, single-command start'],
    ['Verification', 'Automated workflow suite', '32 test cases', 'All passing, every verdict covered'],
    ['Gate', 'Local demonstration approval', 'Gate G5', 'Deployment held pending approval'],
  ];

  s.addTable([
    head.map((h) => ({
      text: h,
      options: { bold: true, color: C.white, fill: { color: C.deep }, fontSize: 10, fontFace: BODY, valign: 'middle' },
    })),
    ...rows.map((r, i) => r.map((cellText, j) => ({
      text: cellText,
      options: {
        fontSize: 9.5, fontFace: BODY,
        bold: j === 0,
        color: j === 0 ? C.deep : C.ink,
        fill: { color: i % 2 ? C.surface : C.white },
        valign: 'middle',
      },
    }))),
  ], {
    x: M, y: 1.30, w: W - 2 * M, colW: [1.60, 3.35, 2.05, 5.23],
    rowH: [0.30, 0.36, 0.36, 0.36, 0.36, 0.36, 0.36, 0.36],
    border: { type: 'solid', color: C.border, pt: 1 },
    margin: 0.05,
  });

  card(s, M, 4.78, 5.95, 1.28, C.surface2);
  s.addText('Delivered state', {
    x: M + 0.24, y: 4.92, w: 5.4, h: 0.28, margin: 0,
    fontFace: BODY, fontSize: 11.5, bold: true, color: C.teal,
  });
  s.addText('Running locally as a single process on one port, serving client and API, with a private version-controlled repository and a baselined SRS.', {
    x: M + 0.24, y: 5.22, w: 5.48, h: 0.74, margin: 0,
    fontFace: BODY, fontSize: 10.5, color: C.ink,
  });

  card(s, M + 6.20, 4.78, 5.95, 1.28);
  s.addText('Declared limitation carried forward', {
    x: M + 6.44, y: 4.92, w: 5.4, h: 0.28, margin: 0,
    fontFace: BODY, fontSize: 11.5, bold: true, color: C.amber,
  });
  s.addText('The sandbox provides process-level isolation, not namespace isolation. Suitable for a trusted single-user host; container-per-execution is required before public deployment.', {
    x: M + 6.44, y: 5.22, w: 5.48, h: 0.74, margin: 0,
    fontFace: BODY, fontSize: 10.5, color: C.ink,
  });

  footer(s, 'Every row traces need through requirement, design, architecture, code and test to demonstrated evidence.');
  s.addNotes('Close on the limitation card. Stating what the system cannot yet do, and why, is part of the deliverable rather than an omission from it.');
}

/* ------------------------------------------------------------------ */
const out = path.join(__dirname, 'AI_Coding_Agent_Review.pptx');
pres.writeFile({ fileName: out }).then(() => {
  console.log('written:', out);
  if (warnings.length) {
    console.log('\nPOSSIBLE TEXT OVERFLOW (' + warnings.length + '):');
    warnings.forEach((w) => console.log('  - ' + w));
  } else {
    console.log('text-fit estimator: no overflow predicted');
  }
});
