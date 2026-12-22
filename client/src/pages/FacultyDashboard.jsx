import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Pill, Stat, Empty, ErrorBox, Loading, verdictTone, fmtScore, fmtDate } from '../ui.jsx';

/**
 * The faculty home: how MY classes are doing and who needs a nudge.
 * Nothing here is about the faculty member's own practice -- they don't have any.
 */
export default function FacultyDashboard() {
  const { user } = useAuth();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    setError(null);
    api('/faculty/dashboard').then(setD).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (error && !d) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!d) return <div className="page wide"><Loading rows={5} /></div>;

  const t = d.totals;

  return (
    <div className="page wide">
      <div className="page-head row between">
        <div>
          <h1>Welcome, {user.displayName}</h1>
          <p>How your classes are doing, and who could use a hand.</p>
        </div>
        <div className="row">
          <Link to="/author">Write a problem</Link>
          <Link to="/classes">Manage classes</Link>
        </div>
      </div>

      {t.classes === 0 ? (
        <div className="card" style={{ marginBottom: 14 }}>
          <h3>Start here</h3>
          <ol style={{ lineHeight: 1.8, paddingLeft: 18, margin: 0 }}>
            <li><Link to="/classes">Create a class</Link> and share its join code with your students.</li>
            <li><Link to="/author">Write a problem</Link> or attach one from the built-in bank, and set a due date or time limit.</li>
            <li>Come back here to see who is on track and who needs help.</li>
          </ol>
        </div>
      ) : null}

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Classes" value={t.classes} />
        <Stat label="Students" value={t.students} />
        <Stat label="Active this week" value={t.activeThisWeek} hint={t.students ? `${Math.round((t.activeThisWeek / t.students) * 100)}% of your students` : undefined} />
        <Stat label="Need attention" value={t.needAttention} hint="not started, low scores or gone quiet" />
        <Stat label="Avg student score" value={t.averageScore ?? '—'} hint={`${t.problemsAuthored} problem${t.problemsAuthored === 1 ? '' : 's'} authored`} />
      </div>

      <div style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Your classes</h3>
          {d.classes.length === 0 ? (
            <Empty>No classes yet.</Empty>
          ) : (
            <div className="table-scroll">
              <table>
                <thead><tr><th scope="col">Class</th><th scope="col">Students</th><th scope="col">Active</th><th scope="col">Avg</th><th scope="col">Needs help</th></tr></thead>
                <tbody>
                  {d.classes.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link to={`/classes/${c.id}`}>{c.name}</Link>
                        <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>code {c.joinCode} · {c.problems} problem{c.problems === 1 ? '' : 's'}</div>
                      </td>
                      <td className="mono">{c.members}</td>
                      <td className="mono">{c.activeThisWeek}</td>
                      <td className="mono">{c.averageScore ?? '—'}</td>
                      <td>{c.needAttention > 0 ? <Pill tone="warn">{c.needAttention}</Pill> : <Pill tone="ok">0</Pill>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Needs attention</h3>
          <div className="card-sub">Students who haven't started, are scoring low, or have gone quiet.</div>
          {d.attention.length === 0 ? (
            <Empty>Everyone is on track.</Empty>
          ) : (
            <table>
              <thead><tr><th scope="col">Student</th><th scope="col">Class</th><th scope="col">Why</th></tr></thead>
              <tbody>
                {d.attention.map((a, i) => (
                  <tr key={`${a.userId}-${i}`}>
                    <td><Link to={`/classes/${a.classId}/students/${a.userId}`}>{a.name}</Link></td>
                    <td style={{ color: 'var(--text-dim)' }}>{a.className}</td>
                    <td><Pill tone="warn">{a.reason}</Pill></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {t.needAttention > d.attention.length ? <div style={{ marginTop: 8 }}><Link to="/faculty/students">See all my students →</Link></div> : null}
        </div>

        <div className="card">
          <h3>Recent submissions</h3>
          {d.recent.length === 0 ? (
            <Empty>No submissions from your students yet.</Empty>
          ) : (
            <table>
              <thead><tr><th scope="col">Student</th><th scope="col">Problem</th><th scope="col">Result</th></tr></thead>
              <tbody>
                {d.recent.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}<div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{fmtDate(r.at)}</div></td>
                    <td>{r.title}</td>
                    <td><Pill tone={verdictTone(r.verdict)}>{r.verdict}</Pill> <span className="mono">{fmtScore(r.score)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
