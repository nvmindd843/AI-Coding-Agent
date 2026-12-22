const pptxgen = require('pptxgenjs');
const path = require('path');

/* ------------------------------------------------------------------ *
 * Palette - same family as the review deck: light surfaces, dark ink.
 * ------------------------------------------------------------------ */
const C = {
  ink: '15243A',
  deep: '065A82',
  teal: '1C7293',
  muted: '55606F',
  faint: '6B7686',
  surface: 'F4F7FA',
  surface2: 'EAF0F6',
  border: 'DCE4EC',
  white: 'FFFFFF',
};

const HEAD = 'Cambria';
const BODY = 'Calibri';
const W = 13.333, H = 7.5, M = 0.55;

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE';
pres.author = 'AI Coding Agent Project';
pres.title = 'Course Contribution - AI Coding Agent';

/* ------------------------------------------------------------------ *
 * Contribution weights.
 *
 * These are a reasoned estimate, not a measured metric - there is no
 * objective unit for "how much a course contributed." The weighting
 * follows how much of the delivered system's design and code traces
 * back to each area, using the same course list as the earlier deck:
 *
 *   Web Technologies and Networks (28%) - the whole client/API surface:
 *     the REST API, the SPA, HTTP auth, JWT.
 *   Software Engineering and SDLC (20%) - requirements, architecture,
 *     verification: the SRS itself and the 32-test suite.
 *   Operating Systems (18%) - the sandbox: process limits, signals,
 *     memory sampling, process-tree termination.
 *   Database Management Systems (15%) - the 8-table schema, keys,
 *     transactions, indexing behind every submission.
 *   Data Structures & Algorithms (14%) - the 14 reference solutions
 *     and the scoring/classification logic.
 *   Discrete Mathematics (5%) - the weighting formula, the EWMA
 *     proficiency update, and complexity-class reasoning.
 * ------------------------------------------------------------------ */
const DATA = [
  { name: 'Web Technologies and Networks', value: 28, color: '065A82',
    detail: 'REST API, single-page client, HTTP session auth' },
  { name: 'Software Engineering and SDLC', value: 20, color: '1C7293',
    detail: 'Requirements, architecture, verification suite' },
  { name: 'Operating Systems', value: 18, color: 'B45309',
    detail: 'Sandbox limits, signals, process-tree control' },
  { name: 'Database Management Systems', value: 15, color: '15803D',
    detail: '8-table schema, keys, transactions, indexing' },
  { name: 'Data Structures & Algorithms', value: 14, color: '6D28D9',
    detail: '14 reference solutions, scoring logic' },
  { name: 'Discrete Mathematics', value: 5, color: '9A3412',
    detail: 'Weighting formula, EWMA proficiency, complexity classes' },
];

const s = pres.addSlide();
s.background = { color: C.white };

s.addText('COURSE CONTRIBUTION', {
  x: M, y: 0.34, w: 8, h: 0.26, margin: 0,
  fontFace: BODY, fontSize: 11, bold: true, color: C.teal, charSpacing: 1.6,
});
s.addText('Foundational Courses Behind the Build', {
  x: M, y: 0.62, w: W - 2 * M, h: 0.60, margin: 0,
  fontFace: HEAD, fontSize: 28, bold: true, color: C.ink,
});
s.addText('Estimated share of each course area in the design and implementation of the AI Coding Agent.', {
  x: M, y: 1.24, w: W - 2 * M, h: 0.32, margin: 0,
  fontFace: BODY, fontSize: 12.5, color: C.muted,
});

/* ---- pie chart, left ---- */
s.addChart(pres.ChartType.pie, [{
  name: 'Contribution',
  labels: DATA.map((d) => d.name),
  values: DATA.map((d) => d.value),
}], {
  x: 0.35, y: 1.72, w: 6.6, h: 5.15,
  chartColors: DATA.map((d) => d.color),
  showTitle: false,
  showLegend: false,
  showValue: true,
  showPercent: false,
  dataLabelColor: 'FFFFFF',
  dataLabelFontSize: 12,
  dataLabelFontBold: true,
  dataLabelFormatCode: '0"%"',
  dataLabelPosition: 'ctr',
  showLabel: false,
});

/* ---- legend + rationale, right ---- */
const rx = 7.15, rw = W - rx - M;
s.addText('Basis for the weighting', {
  x: rx, y: 1.72, w: rw, h: 0.28, margin: 0,
  fontFace: BODY, fontSize: 12, bold: true, color: C.teal,
});

const rowH = 0.80;
DATA.forEach((d, i) => {
  const y = 2.06 + i * rowH;
  s.addShape(pres.ShapeType.roundRect, {
    x: rx, y, w: rw, h: rowH - 0.10, rectRadius: 0.05,
    fill: { color: i % 2 ? C.surface : C.white },
    line: { color: C.border, width: 1 },
  });
  s.addShape(pres.ShapeType.roundRect, {
    x: rx + 0.16, y: y + 0.12, w: 0.30, h: 0.30, rectRadius: 0.5,
    fill: { color: d.color }, line: { color: d.color, width: 1 },
  });
  s.addText(`${d.value}%`, {
    x: rx + 0.16, y: y + 0.12, w: 0.30, h: 0.30, margin: 0,
    align: 'center', valign: 'middle',
    fontFace: BODY, fontSize: 8.5, bold: true, color: C.white,
  });
  s.addText(d.name, {
    x: rx + 0.58, y: y + 0.05, w: rw - 0.74, h: 0.28, margin: 0,
    fontFace: BODY, fontSize: 11.5, bold: true, color: C.ink,
  });
  s.addText(d.detail, {
    x: rx + 0.58, y: y + 0.33, w: rw - 0.74, h: 0.32, margin: 0,
    fontFace: BODY, fontSize: 9.5, color: C.muted,
  });
});

s.addText(
  'Weighting is a reasoned estimate of design and code footprint, not a measured metric - there is no objective unit for a course’s contribution to a build.',
  { x: M, y: H - 0.50, w: W - 2 * M, h: 0.28, margin: 0, fontFace: BODY, fontSize: 9.5, italic: true, color: C.faint },
);

s.addNotes('Read the percentages as a reasoned estimate of design and code footprint per course area, not a measured quantity. Web/Networks leads because the whole client-server surface sits there; OS is disproportionately important relative to its share because the sandbox is the security boundary of the product.');

/* ------------------------------------------------------------------ */
const out = path.join(__dirname, 'Course_Contribution_Pie.pptx');
pres.writeFile({ fileName: out }).then(() => {
  console.log('written:', out);
});
