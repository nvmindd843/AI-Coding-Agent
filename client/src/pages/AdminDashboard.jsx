import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip, Legend, Cell,
} from 'recharts';
import { api } from '../api.js';
import { Pill, Stat, Meter, Empty, ErrorBox, Loading, CHART, fmtDate } from '../ui.jsx';

export const STATUS_TONE = { active: 'ok', idle: 'warn', inactive: 'bad', never: 'info' };
export const STATUS_LABEL = { active: 'active (7 d)', idle: 'idle (8–30 d)', inactive: 'inactive (30 d+)', never: 'not started' };

/**
 * The administrator's home: how the whole student body is doing, who needs
 * attention, and how each faculty member's students are progressing.
 */
export default function AdminDashboard() {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    setError(null);
    api('/admin/dashboard').then(setD).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (error && !d) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!d) return <div className="page wide"><Loading rows={5} /></div>;

  const s = d.students;
  const engaged = s.total ? Math.round((s.active7d / s.total) * 100) : 0;
  const attempted = d.topics.filter((t) => t.averageProficiency !== null);

  return (
    <div className="page wide">
      <div className="page-head row between">
        <div>
          <h1>Platform overview</h1>
          <p>How students are progressing across every class, and who needs a hand.</p>
        </div>
        <div className="row">
          <Link to="/admin/students">All students →</Link>
          <button className="ghost sm" onClick={load}>Refresh</button>
        </div>
      </div>

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Students" value={s.total} hint={`${d.counts.faculty} faculty · ${d.counts.classes} classes`} />
        <Stat label="Active this week" value={s.active7d} hint={`${engaged}% of students`} />
        <Stat label="Not started" value={s.neverSubmitted} hint="registered, no submissions" />
        <Stat label="Problems solved" value={d.progress.problemsSolved} hint="distinct, across students" />
        <Stat label="Avg score" value={`${d.progress.averageScore}`} hint={`${d.progress.acceptRate}% of runs fully accepted`} />
      </div>

      {d.counts.pending > 0 ? (
        <div className="alert warn" role="status">
          {d.counts.pending} sign-up{d.counts.pending === 1 ? '' : 's'} waiting for approval. <Link to="/admin">Review in Accounts</Link>
        </div>
      ) : null}

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Activity, last 30 days</h3>
          <div className="card-sub">Submissions, accepted solutions, and distinct students working each day.</div>
          {d.trend.length === 0 ? (
            <Empty>No student submissions in the last 30 days.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={250}>
              <AreaChart data={d.trend} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid {...CHART.gridProps} />
                <XAxis dataKey="day" {...CHART.axisProps} tickFormatter={(x) => x?.slice(5)} />
                <YAxis allowDecimals={false} {...CHART.axisProps} />
                <Tooltip {...CHART.tooltip} />
                <Legend wrapperStyle={CHART.legendStyle} />
                <Area type="monotone" dataKey="submissions" name="Submissions" stroke={CHART.series[0]} strokeWidth={2} fill={CHART.series[0]} fillOpacity={0.16} />
                <Area type="monotone" dataKey="accepted" name="Accepted" stroke={CHART.series[3]} strokeWidth={2} fill={CHART.series[3]} fillOpacity={0.16} />
                <Area type="monotone" dataKey="students" name="Students active" stroke={CHART.series[1]} strokeWidth={2} fill={CHART.series[1]} fillOpacity={0.1} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="card">
          <h3>Engagement</h3>
          <div className="card-sub">Where every student sits, by how recently they last submitted.</div>
          <table>
            <tbody>
              {['active', 'idle', 'inactive', 'never'].map((k) => {
                const n = k === 'never' ? s.neverSubmitted : s[k === 'active' ? 'active7d' : k];
                return (
                  <tr key={k}>
                    <td style={{ width: 150 }}><Pill tone={STATUS_TONE[k]}>{STATUS_LABEL[k]}</Pill></td>
                    <td className="mono" style={{ width: 54 }}>{n}</td>
                    <td><Meter value={s.total ? (n / s.total) * 100 : 0} /></td>
                    <td style={{ width: 80, textAlign: 'right' }}><Link to={`/admin/students?status=${k}`}>View</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <h4 style={{ margin: '16px 0 6px' }}>Skill levels</h4>
          <div className="row">
            {Object.entries(d.skillDistribution).map(([lvl, n]) => <Pill key={lvl}>{lvl}: {n}</Pill>)}
          </div>
        </div>
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Topic proficiency</h3>
          <div className="card-sub">Average proficiency per topic, across students who have attempted it.</div>
          {attempted.length === 0 ? (
            <Empty>No topic data yet.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(220, attempted.length * 30)}>
              <BarChart data={attempted} layout="vertical" margin={{ top: 4, right: 16, left: 30, bottom: 0 }} barCategoryGap={2}>
                <CartesianGrid {...CHART.gridProps} horizontal={false} vertical />
                <XAxis type="number" domain={[0, 100]} {...CHART.axisProps} />
                <YAxis type="category" dataKey="name" width={130} {...CHART.axisProps} />
                <Tooltip {...CHART.tooltip} cursor={CHART.barCursor}
                  formatter={(v, _n, p) => [`${v} (${p.payload.studentsAttempted} students, ${p.payload.struggling} struggling)`, 'Proficiency']} />
                <Bar dataKey="averageProficiency" name="Proficiency" radius={[0, 4, 4, 0]}>
                  {attempted.map((t) => <Cell key={t.topic} fill={t.averageProficiency < 50 ? '#b45309' : CHART.series[0]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
          <div className="card-sub" style={{ marginTop: 6, marginBottom: 0 }}>Amber bars are below 50 — a topic the cohort is struggling with.</div>
        </div>

        <div className="card">
          <h3>By difficulty</h3>
          <div className="card-sub">How often runs are fully accepted at each level.</div>
          {d.difficulty.length === 0 ? (
            <Empty>No submissions yet.</Empty>
          ) : (
            <table>
              <thead><tr><th scope="col">Level</th><th scope="col">Submissions</th><th scope="col">Accepted</th><th scope="col">Avg score</th></tr></thead>
              <tbody>
                {['easy', 'medium', 'hard'].map((lvl) => d.difficulty.find((x) => x.difficulty === lvl)).filter(Boolean).map((x) => (
                  <tr key={x.difficulty}>
                    <td style={{ textTransform: 'capitalize' }}>{x.difficulty}</td>
                    <td className="mono">{x.submissions}</td>
                    <td className="mono">{x.acceptRate}%</td>
                    <td className="mono">{x.averageScore}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Needs attention</h3>
          <div className="card-sub">Students with several attempts who are scoring low or have gone quiet ({d.needsAttention.total} in total).</div>
          {d.needsAttention.students.length === 0 ? (
            <Empty>No one is flagged right now.</Empty>
          ) : (
            <table>
              <thead><tr><th scope="col">Student</th><th scope="col">Avg</th><th scope="col">Last active</th><th scope="col">Why</th></tr></thead>
              <tbody>
                {d.needsAttention.students.map((x) => (
                  <tr key={x.id}>
                    <td><Link to={`/admin/users/${x.id}`}>{x.name}</Link></td>
                    <td className="mono">{x.averageScore}</td>
                    <td style={{ color: 'var(--text-dim)' }}>{x.lastSubmission ? fmtDate(x.lastSubmission) : '—'}</td>
                    <td><Pill tone="warn">{x.reason}</Pill></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3>Top performers</h3>
          <div className="card-sub">Most distinct problems solved.</div>
          {d.topPerformers.length === 0 ? (
            <Empty>No submissions yet.</Empty>
          ) : (
            <table>
              <thead><tr><th scope="col">Student</th><th scope="col">Solved</th><th scope="col">Avg score</th><th scope="col">Level</th></tr></thead>
              <tbody>
                {d.topPerformers.map((x) => (
                  <tr key={x.id}>
                    <td><Link to={`/admin/users/${x.id}`}>{x.name}</Link></td>
                    <td className="mono">{x.solved}</td>
                    <td className="mono">{x.averageScore}</td>
                    <td>{x.skillLevel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <h3>Faculty</h3>
        <div className="card-sub">
          Each faculty member's classes and how their students are scoring
          {d.facultyTotal > d.faculty.length ? ` (top ${d.faculty.length} of ${d.facultyTotal} by student count — find the rest under Accounts)` : ''}.
        </div>
        {d.faculty.length === 0 ? (
          <Empty>No faculty accounts yet.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th scope="col">Faculty</th><th scope="col">Classes</th><th scope="col">Students</th><th scope="col">Avg student score</th><th scope="col">Last student activity</th></tr></thead>
              <tbody>
                {d.faculty.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <Link to={`/admin/users/${f.id}`}>{f.name}</Link>
                      <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{f.email}</div>
                    </td>
                    <td className="mono">{f.classes}</td>
                    <td className="mono">{f.students}</td>
                    <td className="mono">{f.averageScore ?? '—'}</td>
                    <td style={{ color: 'var(--text-dim)' }}>{f.lastActivity ? fmtDate(f.lastActivity) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
