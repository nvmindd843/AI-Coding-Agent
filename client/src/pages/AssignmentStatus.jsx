import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import Diff from '../Diff.jsx';
import { Pill, Stat, Empty, ErrorBox, Loading, fmtScore, fmtDate } from '../ui.jsx';

const STATUS = {
  on_time: { tone: 'ok', label: 'on time' },
  late: { tone: 'warn', label: 'late' },
  missing: { tone: 'bad', label: 'missing' },
};

/**
 * Per-student completion for one assignment: who has solved it, and whether
 * their first Accepted submission landed before or after the due date.
 * "Late" is measured from the FIRST pass, not the last — a student who
 * nailed it on time and kept polishing afterwards is still on time.
 */
const BAND_TONE = { 'very high': 'bad', high: 'warn', moderate: 'info', low: 'ok' };

export default function AssignmentStatus() {
  const { id, questionId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [similarity, setSimilarity] = useState(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState(null);
  const [cmp, setCmp] = useState(null); // { loading, error, data }

  const compare = (a, b) => {
    setCmp({ loading: true });
    api(`/classes/${id}/problems/${questionId}/compare?a=${a}&b=${b}`)
      .then((data) => setCmp({ data }))
      .catch((e) => setCmp({ error: e.message }));
  };

  const load = () => {
    setError(null);
    api(`/classes/${id}/problems/${questionId}/status`).then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, [id, questionId]);

  const loadSimilarity = () => {
    setSimBusy(true);
    setSimError(null);
    api(`/classes/${id}/problems/${questionId}/similarity`)
      .then(setSimilarity)
      .catch((e) => setSimError(e.message))
      .finally(() => setSimBusy(false));
  };

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={4} /></div>;

  const sorted = [...data.roster].sort((a, b) => {
    const order = { missing: 0, late: 1, on_time: 2 };
    return order[a.status] - order[b.status] || a.name.localeCompare(b.name);
  });

  return (
    <div className="page">
      <div className="page-head">
        <div style={{ fontSize: 12.5, marginBottom: 4 }}>
          <Link to={`/classes/${id}`}>← Class dashboard</Link>
        </div>
        <h1>{data.questionTitle}</h1>
        {data.timedMinutes ? (
          <div style={{ fontSize: 12.5, marginBottom: 6 }}><Link to={`/classes/${id}/assignments/${questionId}/proctor`}>● Live proctoring and recordings</Link></div>
        ) : null}
        <p>
          {data.dueAt ? <>Due {fmtDate(data.dueAt)}.</> : 'No due date set.'} {data.total} student{data.total === 1 ? '' : 's'} in this class.
        </p>
      </div>

      <div className="grid cols-3" style={{ marginBottom: 14 }}>
        <Stat label="On time" value={data.onTime} />
        <Stat label="Late" value={data.late} />
        <Stat label="Missing" value={data.missing} />
      </div>

      <div className="card">
        <h3>Students</h3>
        {sorted.length === 0 ? (
          <Empty>No students in this class yet.</Empty>
        ) : (
          <table>
            <thead>
              <tr><th>Student</th><th>Status</th><th>Submitted</th><th>Best score</th></tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.userId}>
                  <td>
                    {r.name}
                    <div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{r.email}</div>
                  </td>
                  <td><Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill></td>
                  <td>{r.submittedAt ? fmtDate(r.submittedAt) : '—'}</td>
                  <td>{r.bestScore == null ? '—' : fmtScore(r.bestScore)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <h3>Similarity</h3>
        <div className="card-sub">
          Pairwise code similarity across each student's best submission to this problem — a signal to
          read, not a verdict. Two students can converge on near-identical code with no copying involved,
          especially on a short problem; submissions too short to compare meaningfully are excluded.
        </div>

        <ErrorBox error={simError} />

        {!similarity ? (
          <button onClick={loadSimilarity} disabled={simBusy}>
            {simBusy ? <span className="spin" /> : null}
            {simBusy ? 'Checking…' : 'Check similarity'}
          </button>
        ) : (
          <>
            <div className="row" style={{ marginBottom: 10, fontSize: 12.5, color: 'var(--text-dim)' }}>
              <span>{similarity.comparable} of {similarity.total} students compared</span>
              {similarity.noSubmission > 0 ? <span>· {similarity.noSubmission} never submitted</span> : null}
              {similarity.tooShortToCompare > 0 ? (
                <span>· {similarity.tooShortToCompare} too short to compare</span>
              ) : null}
            </div>

            {similarity.pairs.length === 0 ? (
              <Empty>No comparable pairs yet.</Empty>
            ) : (
              <table>
                <thead>
                  <tr><th>Student</th><th>Student</th><th>Similarity</th><th>Band</th><th><span className="sr-only">Compare</span></th></tr>
                </thead>
                <tbody>
                  {similarity.pairs.map((p, i) => (
                    <tr key={i}>
                      <td>{p.a.name}<div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{p.a.email}</div></td>
                      <td>{p.b.name}<div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{p.b.email}</div></td>
                      <td className="mono">{(p.score * 100).toFixed(0)}%</td>
                      <td><Pill tone={BAND_TONE[p.band] ?? 'info'}>{p.band}</Pill></td>
                      <td><button className="sm" onClick={() => compare(p.a.userId, p.b.userId)} aria-label={`Compare ${p.a.name} and ${p.b.name} side by side`}>Compare</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {similarity.crossCohort?.available ? (
              <div style={{ marginTop: 20 }}>
                <h4 style={{ margin: '0 0 6px' }}>Cross-cohort matches</h4>
                <div className="card-sub" style={{ margin: '0 0 10px' }}>
                  Compared against {similarity.crossCohort.comparablePastStudents} student
                  {similarity.crossCohort.comparablePastStudents === 1 ? '' : 's'} from{' '}
                  {similarity.crossCohort.pastClasses.map((c) => c.name).join(', ')} — other classes you've
                  taught that were also assigned this problem. This is where recycled solutions from a
                  previous offering actually show up, not in this semester's roster alone.
                </div>
                {similarity.crossCohort.pairs.length === 0 ? (
                  <Empty>No comparable cross-cohort pairs.</Empty>
                ) : (
                  <table>
                    <thead>
                      <tr><th>This class</th><th>Past class</th><th>Similarity</th><th>Band</th><th><span className="sr-only">Compare</span></th></tr>
                    </thead>
                    <tbody>
                      {similarity.crossCohort.pairs.map((p, i) => (
                        <tr key={i}>
                          <td>{p.current.name}<div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{p.current.email}</div></td>
                          <td>
                            {p.past.name}
                            <div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{p.past.email} · {p.past.className}</div>
                          </td>
                          <td className="mono">{(p.score * 100).toFixed(0)}%</td>
                          <td><Pill tone={BAND_TONE[p.band] ?? 'info'}>{p.band}</Pill></td>
                          <td><button className="sm" onClick={() => compare(p.current.userId, p.past.userId)} aria-label={`Compare ${p.current.name} and ${p.past.name} side by side`}>Compare</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ) : null}

            {cmp ? (
              <div style={{ marginTop: 20 }} aria-live="polite">
                <div className="row between" style={{ marginBottom: 8 }}>
                  <h4 style={{ margin: 0 }}>Side-by-side</h4>
                  <button className="sm ghost" onClick={() => setCmp(null)}>Close</button>
                </div>
                {cmp.loading ? <Loading rows={3} /> : null}
                <ErrorBox error={cmp.error} />
                {cmp.data ? (
                  <Diff
                    leftTitle={`${cmp.data.a.name} (${cmp.data.a.language}, ${Math.round(cmp.data.a.score)}%)`}
                    rightTitle={`${cmp.data.b.name} (${cmp.data.b.language}, ${Math.round(cmp.data.b.score)}%)`}
                    left={cmp.data.a.code}
                    right={cmp.data.b.code}
                  />
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
