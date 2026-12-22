import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceDot } from 'recharts';
import { api } from '../api.js';
import { Pill, CHART, verdictTone, fmtScore, fmtMs, fmtMemory, fmtDate } from '../ui.jsx';

/**
 * "Your attempts at this problem": every submission the student made to one
 * problem, oldest first, with this one highlighted and what changed since the
 * attempt before it (score, tests passed, slowest test, peak memory).
 */
export default function AttemptHistory({ questionId, currentId }) {
  const [rows, setRows] = useState(null);

  useEffect(() => {
    api(`/submissions?questionId=${encodeURIComponent(questionId)}&limit=200`)
      .then((r) => setRows([...r.submissions].reverse()))
      .catch(() => setRows([]));
  }, [questionId]);

  if (!rows || rows.length === 0) return null;

  const idx = rows.findIndex((r) => r.id === currentId);
  const cur = rows[idx];
  const prev = idx > 0 ? rows[idx - 1] : null;
  const best = rows.reduce((b, r) => (r.score > b.score ? r : b), rows[0]);
  const firstAccepted = rows.findIndex((r) => r.verdict === 'Accepted');
  const chart = rows.map((r, i) => ({ n: i + 1, score: Math.round(r.score * 10) / 10, id: r.id, verdict: r.verdict }));

  const delta = (a, b, { lowerIsBetter = false, fmt = (x) => x } = {}) => {
    if (a == null || b == null) return null;
    const d = a - b;
    if (Math.abs(d) < 1e-9) return <span style={{ color: 'var(--text-faint)' }}>no change</span>;
    const good = lowerIsBetter ? d < 0 : d > 0;
    return <span style={{ color: good ? 'var(--ok)' : 'var(--bad)', fontWeight: 600 }}>{d > 0 ? '+' : '−'}{fmt(Math.abs(d))}</span>;
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>Your attempts at this problem</h3>
      <div className="card-sub">
        Attempt {idx + 1} of {rows.length}. Best score {fmtScore(best.score)}
        {firstAccepted >= 0 ? `, first accepted on attempt ${firstAccepted + 1}` : ', not accepted yet'}.
      </div>

      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div>
          {rows.length > 1 ? (
            <ResponsiveContainer width="100%" height={180}>
              <LineChart data={chart} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid {...CHART.gridProps} />
                <XAxis dataKey="n" {...CHART.axisProps} tickFormatter={(n) => `#${n}`} />
                <YAxis domain={[0, 100]} {...CHART.axisProps} />
                <Tooltip {...CHART.tooltip} labelFormatter={(n) => `Attempt ${n}`} formatter={(v, _n, p) => [`${v} · ${p.payload.verdict}`, 'Score']} />
                <Line type="monotone" dataKey="score" stroke={CHART.series[0]} strokeWidth={2} dot={{ r: 3 }} />
                {cur ? <ReferenceDot x={idx + 1} y={chart[idx].score} r={6} fill={CHART.series[1] ?? CHART.series[0]} stroke="none" /> : null}
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <div style={{ color: 'var(--text-faint)', fontSize: 13 }}>This is your only attempt so far. Submit again to see your progress here.</div>
          )}
        </div>

        <div>
          {prev && cur ? (
            <table>
              <caption style={{ textAlign: 'left', fontSize: 12.5, color: 'var(--text-faint)', marginBottom: 4 }}>Compared with attempt {idx}</caption>
              <thead><tr><th /><th>Before</th><th>This one</th><th>Change</th></tr></thead>
              <tbody>
                <tr><td>Score</td><td>{fmtScore(prev.score)}</td><td>{fmtScore(cur.score)}</td><td>{delta(cur.score, prev.score, { fmt: (x) => fmtScore(x) })}</td></tr>
                <tr><td>Tests passed</td><td>{prev.passed}/{prev.total}</td><td>{cur.passed}/{cur.total}</td><td>{delta(cur.passed, prev.passed)}</td></tr>
                <tr><td>Slowest test</td><td>{fmtMs(prev.maxTimeMs)}</td><td>{fmtMs(cur.maxTimeMs)}</td><td>{delta(cur.maxTimeMs, prev.maxTimeMs, { lowerIsBetter: true, fmt: fmtMs })}</td></tr>
                <tr><td>Peak memory</td><td>{fmtMemory(prev.maxMemoryKb)}</td><td>{fmtMemory(cur.maxMemoryKb)}</td><td>{delta(cur.maxMemoryKb, prev.maxMemoryKb, { lowerIsBetter: true, fmt: fmtMemory })}</td></tr>
              </tbody>
            </table>
          ) : (
            <div style={{ color: 'var(--text-faint)', fontSize: 13 }}>{idx === 0 && rows.length > 1 ? 'This was your first attempt.' : null}</div>
          )}
        </div>
      </div>

      {rows.length > 1 ? (
        <div className="table-scroll" style={{ marginTop: 10 }}>
          <table>
            <thead><tr><th>#</th><th>When</th><th>Verdict</th><th>Score</th><th>Passed</th><th>Language</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id} style={r.id === currentId ? { background: 'var(--bg-elev-2)' } : undefined}>
                  <td>{i + 1}</td>
                  <td>{r.id === currentId ? <strong>{fmtDate(r.submittedAt)} (this one)</strong> : <Link to={`/submissions/${r.id}`}>{fmtDate(r.submittedAt)}</Link>}</td>
                  <td><Pill tone={verdictTone(r.verdict)}>{r.verdict}</Pill></td>
                  <td>{fmtScore(r.score)}</td>
                  <td>{r.passed}/{r.total}</td>
                  <td>{r.language}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
