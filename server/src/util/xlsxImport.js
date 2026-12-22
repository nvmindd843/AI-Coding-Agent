import * as XLSX from 'xlsx';

/**
 * Convert the first sheet of an uploaded .xlsx workbook to the same row
 * format parseCsv() returns (an array of arrays of strings), so one import
 * pipeline handles a pasted CSV and an uploaded spreadsheet alike.
 *
 * SheetJS is used read-only here: no macros, no external references, no
 * formula evaluation beyond what the sheet already cached -- we only read
 * cell values.
 */
export function xlsxToRows(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return [];
  const sheet = wb.Sheets[sheetName];
  // raw:false formats numbers/dates as the display string, so a roll number
  // typed as "007" or a phone number does not come out as a stripped number.
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  return rows
    .map((row) => row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim())))
    // SheetJS pads every row out to the sheet's widest row, so a stray blank
    // column elsewhere makes every row carry a trailing '' cell.
    .map((row) => {
      let end = row.length;
      while (end > 0 && row[end - 1] === '') end -= 1;
      return row.slice(0, end);
    })
    .filter((row) => row.length > 0);
}
