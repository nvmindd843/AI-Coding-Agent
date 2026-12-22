import { useMemo } from 'react';

/**
 * Line diff by longest common subsequence, returned as aligned rows for a
 * side-by-side view. Whitespace at the ends of lines is ignored so re-indented
 * copies of the same code still line up.
 */
export function diffLines(aText, bText) {
  const a = String(aText).replace(/\r\n/g, '\n').split('\n');
  const b = String(bText).replace(/\r\n/g, '\n').split('\n');
  const norm = (s) => s.trimEnd();
  const n = a.length;
  const m = b.length;

  // Cap the table so a pathological paste cannot freeze the page.
  if (n * m > 4_000_000) {
    return { rows: a.map((t, i) => ({ type: 'del', left: t, ln: i + 1, right: null, rn: null })), truncated: true, similar: 0 };
  }

  const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = norm(a[i]) === norm(b[j]) ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const rows = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && norm(a[i]) === norm(b[j])) {
      rows.push({ type: 'same', left: a[i], ln: i + 1, right: b[j], rn: j + 1 });
      i += 1; j += 1;
    } else if (j >= m || (i < n && lcs[i + 1][j] >= lcs[i][j + 1])) {
      rows.push({ type: 'del', left: a[i], ln: i + 1, right: null, rn: null });
      i += 1;
    } else {
      rows.push({ type: 'add', left: null, ln: null, right: b[j], rn: j + 1 });
      j += 1;
    }
  }
  const same = rows.filter((r) => r.type === 'same').length;
  return { rows, truncated: false, similar: same / Math.max(1, Math.max(n, m)) };
}

const MARK = { same: ' ', del: '−', add: '+' };
const WORD = { del: 'only on the left', add: 'only on the right' };

/** Side-by-side diff: removed lines on the left, added on the right, blank padding keeps rows aligned. */
export default function Diff({ leftTitle, rightTitle, left, right }) {
  const { rows, truncated, similar } = useMemo(() => diffLines(left, right), [left, right]);

  const cell = (r, side) => {
    const text = side === 'left' ? r.left : r.right;
    const ln = side === 'left' ? r.ln : r.rn;
    const show = text !== null;
    const cls = !show ? 'pad' : r.type === 'same' ? 'same' : side === 'left' ? 'del' : 'add';
    return (
      <div className={`diff-line ${cls}`} key={`${side}-${ln ?? 'x'}-${text ?? ''}`}>
        <span className="ln" aria-hidden="true">{ln ?? ''}</span>
        <span className="mark" aria-hidden="true">{show && r.type !== 'same' ? MARK[r.type] : ''}</span>
        {/* Colour alone must not carry the meaning: say it for assistive tech too. */}
        {show && r.type !== 'same' ? <span className="sr-only">{WORD[r.type]}: </span> : null}
        <span>{show ? text || ' ' : ' '}</span>
      </div>
    );
  };

  return (
    <div>
      <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginBottom: 6 }} role="status">
        {truncated
          ? 'Too large to align line by line.'
          : `${Math.round(similar * 100)}% of lines are identical (ignoring trailing spaces).`}
      </div>
      <div className="diff" role="group" aria-label={`Side-by-side comparison of ${leftTitle} and ${rightTitle}`}>
        <div className="diff-col">
          <div className="diff-head">{leftTitle}</div>
          {rows.map((r) => cell(r, 'left'))}
        </div>
        <div className="diff-col">
          <div className="diff-head">{rightTitle}</div>
          {rows.map((r) => cell(r, 'right'))}
        </div>
      </div>
    </div>
  );
}
