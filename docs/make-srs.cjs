const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, PageBreak,
  Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle, TableOfContents,
  Header, Footer, PageNumber, LevelFormat, PageOrientation,
} = require('docx');
const fs = require('fs');
const path = require('path');

const H = require('./build-srs.cjs');
const { table, caption, p, W, NAVY, BLUE } = H;

const body = [];
const add = (...x) => body.push(...x);

/* ---------------- Title page ---------------- */
const spacer = (h) => new Paragraph({ spacing: { after: h }, children: [new TextRun({ text: '' })] });

add(spacer(1400));
add(new Paragraph({
  alignment: AlignmentType.CENTER, spacing: { after: 120 },
  children: [new TextRun({ text: 'SOFTWARE REQUIREMENTS SPECIFICATION', bold: true, size: 40, color: NAVY, font: 'Calibri' })],
}));
add(new Paragraph({
  alignment: AlignmentType.CENTER, spacing: { after: 60 },
  border: { top: { style: BorderStyle.SINGLE, size: 12, color: BLUE, space: 10 } },
  children: [new TextRun({ text: '' })],
}));
add(new Paragraph({
  alignment: AlignmentType.CENTER, spacing: { before: 240, after: 100 },
  children: [new TextRun({ text: 'AI Coding Agent', bold: true, size: 56, color: '131A26', font: 'Calibri' })],
}));
add(new Paragraph({
  alignment: AlignmentType.CENTER, spacing: { after: 900 },
  children: [new TextRun({ text: 'An Automated Programming Assessment Platform', size: 26, color: '556071', italics: true, font: 'Calibri' })],
}));

add(table([260, 470],
  ['Document attribute', 'Value'],
  [
    ['Document title', 'Software Requirements Specification'],
    ['Product', 'AI Coding Agent'],
    ['Version', '1.0'],
    ['Status', 'Baselined for the locally deployed release'],
    ['Prepared for', 'Project stakeholders and the engineering team'],
    ['Standard followed', 'IEEE Std 830-1998'],
    ['Classification', 'Internal'],
  ]));

add(new Paragraph({ children: [new PageBreak()] }));

/* ---------------- Revision history + TOC ---------------- */
add(H.h1('Revision History'));
add(table([120, 160, 200, 330],
  ['Version', 'Date', 'Author', 'Description of change'],
  [
    ['0.1', 'Draft', 'Engineering', 'Initial outline covering scope and functional groups.'],
    ['0.2', 'Draft', 'Engineering', 'Added design and architecture sections; threat model introduced.'],
    ['0.9', 'Draft', 'Engineering', 'Requirements traced to the automated verification suite.'],
    ['1.0', 'Current', 'Engineering', 'Baselined. Limitations and deferred deployment items recorded.'],
  ]));
add(caption('Table 0.1 - Revision history'));

add(H.h1('Table of Contents'));
add(new Paragraph({
  spacing: { after: 160 },
  children: [new TextRun({
    text: 'The contents below are generated from the document headings. In Microsoft Word, select the table and press F9 to refresh page numbers after any edit.',
    size: 19, italics: true, color: '556071', font: 'Calibri',
  })],
}));
add(new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-3' }));
add(new Paragraph({ children: [new PageBreak()] }));

/* ---------------- Body sections ---------------- */
require('./content-a.cjs')(add);
require('./content-b.cjs')(add);
require('./content-c.cjs')(add);
require('./content-d.cjs')(add);
require('./content-e.cjs')(add);

/* ---------------- Document ---------------- */
const doc = new Document({
  creator: 'AI Coding Agent Project',
  title: 'Software Requirements Specification - AI Coding Agent',
  description: 'SRS covering introduction, functional and non-functional requirements, design and architecture',
  styles: {
    default: {
      document: { run: { font: 'Calibri', size: 20, color: '131A26' } },
    },
  },
  numbering: {
    config: [{
      reference: 'dot',
      levels: [{
        level: 0, format: LevelFormat.BULLET, text: '•',
        alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: 400, hanging: 200 } } },
      }],
    }],
  },
  sections: [{
    properties: {
      page: {
        size: { width: 12240, height: 15840 },       // US Letter
        margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
      },
    },
    headers: {
      default: new Header({
        children: [new Paragraph({
          alignment: AlignmentType.RIGHT,
          border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'C7D2E0', space: 6 } },
          children: [new TextRun({
            text: 'Software Requirements Specification  |  AI Coding Agent  |  v1.0',
            size: 17, color: '6B7686', font: 'Calibri',
          })],
        })],
      }),
    },
    footers: {
      default: new Footer({
        children: [new Paragraph({
          alignment: AlignmentType.CENTER,
          border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'C7D2E0', space: 6 } },
          children: [
            new TextRun({ text: 'Page ', size: 17, color: '6B7686', font: 'Calibri' }),
            new TextRun({ children: [PageNumber.CURRENT], size: 17, color: '6B7686', font: 'Calibri' }),
            new TextRun({ text: ' of ', size: 17, color: '6B7686', font: 'Calibri' }),
            new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 17, color: '6B7686', font: 'Calibri' }),
          ],
        })],
      }),
    },
    children: body,
  }],
});

const out = path.join(__dirname, 'SRS_AI_Coding_Agent.docx');
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(out, buf);
  console.log('written:', out, (buf.length / 1024).toFixed(1) + ' KB', '| blocks:', body.length);
});
