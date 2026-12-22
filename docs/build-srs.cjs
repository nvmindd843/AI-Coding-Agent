const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, PageBreak,
  Table, TableRow, TableCell, WidthType, ShadingType, BorderStyle, TableOfContents,
  Header, Footer, PageNumber, LevelFormat, convertInchesToTwip,
} = require('docx');
const fs = require('fs');

const W = 9360;                      // content width for Letter with 1in margins
const NAVY = '1F3864', BLUE = '2563EB', GREY = '444444', LIGHT = 'F2F5FA', BAND = 'E8EEF7';

/* ------------------------------------------------------------------ */
/* Block helpers                                                       */
/* ------------------------------------------------------------------ */

const h1 = (t) => new Paragraph({
  heading: HeadingLevel.HEADING_1, spacing: { before: 260, after: 110 },
  children: [new TextRun({ text: t, bold: true, size: 28, color: NAVY, font: 'Calibri' })],
});
const h2 = (t) => new Paragraph({
  heading: HeadingLevel.HEADING_2, spacing: { before: 190, after: 80 },
  children: [new TextRun({ text: t, bold: true, size: 23, color: BLUE, font: 'Calibri' })],
});
const h3 = (t) => new Paragraph({
  heading: HeadingLevel.HEADING_3, spacing: { before: 150, after: 70 },
  children: [new TextRun({ text: t, bold: true, size: 20, color: GREY, font: 'Calibri' })],
});
const p = (t) => new Paragraph({
  spacing: { after: 90, line: 252 }, alignment: AlignmentType.JUSTIFIED,
  children: [new TextRun({ text: t, size: 20, font: 'Calibri' })],
});
const b = (t) => new Paragraph({
  numbering: { reference: 'dot', level: 0 }, spacing: { after: 50, line: 252 },
  children: [new TextRun({ text: t, size: 20, font: 'Calibri' })],
});
const note = (t) => new Paragraph({
  spacing: { before: 70, after: 100 }, shading: { type: ShadingType.CLEAR, fill: LIGHT },
  border: { left: { style: BorderStyle.SINGLE, size: 18, color: BLUE, space: 8 } },
  indent: { left: 120, right: 120 },
  children: [new TextRun({ text: t, size: 19, font: 'Calibri', italics: true })],
});
const code = (lines) => new Paragraph({
  spacing: { before: 70, after: 100 }, shading: { type: ShadingType.CLEAR, fill: 'F7F9FC' },
  border: {
    top: { style: BorderStyle.SINGLE, size: 4, color: 'D6DEEA', space: 6 },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D6DEEA', space: 6 },
    left: { style: BorderStyle.SINGLE, size: 4, color: 'D6DEEA', space: 6 },
    right: { style: BorderStyle.SINGLE, size: 4, color: 'D6DEEA', space: 6 },
  },
  indent: { left: 60, right: 60 },
  children: lines.flatMap((ln, i) => [
    ...(i ? [new TextRun({ break: 1 })] : []),
    new TextRun({ text: ln, size: 16, font: 'Consolas' }),
  ]),
});
const pb = () => new Paragraph({ children: [new PageBreak()] });

function cell(text, { bold = false, fill, width, align } = {}) {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    shading: fill ? { type: ShadingType.CLEAR, fill } : undefined,
    margins: { top: 40, bottom: 40, left: 90, right: 90 },
    children: [new Paragraph({
      alignment: align || AlignmentType.LEFT,
      children: [new TextRun({ text: String(text), bold, size: 18, font: 'Calibri' })],
    })],
  });
}

function table(cols, head, rows) {
  const total = cols.reduce((a, c) => a + c, 0);
  const scaled = cols.map((c) => Math.round((c / total) * W));
  scaled[scaled.length - 1] = W - scaled.slice(0, -1).reduce((a, c) => a + c, 0);
  return new Table({
    columnWidths: scaled,
    width: { size: W, type: WidthType.DXA },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: 'C7D2E0' },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: 'C7D2E0' },
      left: { style: BorderStyle.SINGLE, size: 4, color: 'C7D2E0' },
      right: { style: BorderStyle.SINGLE, size: 4, color: 'C7D2E0' },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: 'DDE3EC' },
      insideVertical: { style: BorderStyle.SINGLE, size: 2, color: 'DDE3EC' },
    },
    rows: [
      new TableRow({
        tableHeader: true,
        children: head.map((t, i) => cell(t, { bold: true, fill: BAND, width: scaled[i] })),
      }),
      ...rows.map((r) => new TableRow({
        children: r.map((t, i) => cell(t, { width: scaled[i] })),
      })),
    ],
  });
}

const caption = (t) => new Paragraph({
  spacing: { before: 40, after: 140 }, alignment: AlignmentType.CENTER,
  children: [new TextRun({ text: t, size: 16, italics: true, color: '5A6472', font: 'Calibri' })],
});

module.exports = { h1, h2, h3, p, b, note, code, pb, table, caption, W, NAVY, BLUE, LIGHT, BAND };
