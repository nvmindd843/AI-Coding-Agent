import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, downloadFile } from '../api.js';
import { Pill, Stat, Empty, ErrorBox, Loading, TOPIC_LABEL, verdictTone, fmtScore, fmtDate, ROLE_LABEL } from '../ui.jsx';
import { STATUS_TONE, STATUS_LABEL } from './AdminDashboard.jsx';

const PAGE = 50;
const COLUMNS = [
  { key: 'name', label: 'Student' },
  { key: 'solved', label: 'Solved' },
  { key: 'submissions', label: 'Submissions' },
  { key: 'averageScore', label: 'Avg score' },
  { key: 'lastActive', label: 'Last active' },
];

/** Every student with progress figures; searchable, filterable, sortable, exportable. */
export function AdminStudents({ scope = 'admin' }) {
  const faculty = scope === 'faculty';
  const apiBase = faculty ? '/faculty/students' : '/admin/students';
  const detailBase = faculty ? '/faculty/students' : '/admin/users';
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('lastActive');
  const [dir, setDir] = useState('desc');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const query = () => {
    const p = new URLSearchParams({ sort, dir, limit: String(PAGE), offset: String(offset) });
    if (q.trim()) p.set('q', q.trim());
    if (status) p.set('status', status);
    return p;
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setError(null);
      api(`${apiBase}?${query()}`).then(setData).catch((e) => setError(e.message));
    }, q ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, status, sort, dir, offset]);

  const sortBy = (key) => {
    setOffset(0);
    if (sort === key) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSort(key); setDir(key === 'name' ? 'asc' : 'desc'); }
  };
  const setStatus = (v) => { setOffset(0); setParams(v ? { status: v } : {}); };
  const exportCsv = () => {
    const p = query(); p.delete('limit'); p.delete('offset');
    downloadFile(`${apiBase}/export.csv?${p}`, faculty ? 'my-students.csv' : 'student-progress.csv').catch((e) => setError(e.message));
  };

  const arrow = (key) => (sort === key ? (dir === 'asc' ? ' ▲' : ' ▼') : '');

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>{faculty ? 'My students' : 'Students'}</h1>
        <p>
          {faculty
            ? 'Students in your classes and how each is doing. Open one for their full picture.'
            : 'Progress of every student. Open one to see their full picture and manage their account.'}
        </p>
      </div>

      <div className="card">
        <div className="row" style={{ marginBottom: 14, alignItems: 'flex-end' }}>
          <div style={{ minWidth: 240 }}>
            <label htmlFor="stu-q">Search</label>
            <input id="stu-q" placeholder="Name or email" value={q} onChange={(e) => { setQ(e.target.value); setOffset(0); }} />
          </div>
          <div style={{ minWidth: 200 }}>
            <label htmlFor="stu-status">Engagement</label>
            <select id="stu-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">All students</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <span className="spacer" />
          <button onClick={exportCsv}>Export CSV</button>
        </div>

        <ErrorBox error={error} />
        {!data ? (
          <Loading rows={6} />
        ) : data.students.length === 0 ? (
          <Empty>{faculty && !q && !status ? 'No students yet — share a class join code so they can enrol.' : 'No students match.'}</Empty>
        ) : (
          <>
            <div className="table-scroll">
              <table>
                <caption className="sr-only">Students and their progress</caption>
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th key={c.key} scope="col" aria-sort={sort === c.key ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                        <button className="ghost sm" style={{ fontWeight: 650, padding: 0 }} onClick={() => sortBy(c.key)}>{c.label}{arrow(c.key)}</button>
                      </th>
                    ))}
                    <th scope="col">Level</th><th scope="col">Classes</th><th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Link to={`${detailBase}/${s.id}`}>{s.name}</Link>
                        {s.suspended ? <> <Pill tone="bad">suspended</Pill></> : null}
                        <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{s.email}</div>
                      </td>
                      <td className="mono">{s.solved}</td>
                      <td className="mono">{s.submissions}</td>
                      <td className="mono">{s.submissions ? s.averageScore : '—'}</td>
                      <td style={{ color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{s.lastSubmission ? fmtDate(s.lastSubmission) : '—'}</td>
                      <td>{s.skillLevel}</td>
                      <td className="mono">{s.classes}</td>
                      <td><Pill tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row between" style={{ marginTop: 12 }} role="navigation" aria-label="Pagination">
              <span style={{ color: 'var(--text-dim)', fontSize: 13 }}>
                {offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total}
              </span>
              <span className="row">
                <button className="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</button>
                <button className="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>Next</button>
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const STUDENT_PROFILE_FIELDS = [
  ['srn', 'SRN'], ['rollNo', 'Roll No'], ['mobile', 'Mobile'],
  ['division', 'Division'], ['semester', 'Semester'], ['course', 'Course'],
];
const FACULTY_PROFILE_FIELDS = [
  ['department', 'Department'], ['mobile', 'Mobile'], ['userId', 'User Id'],
  ['designation', 'Designation'], ['course', 'Course'], ['academicYear', 'Academic year'],
  ['courseCode', 'Course code'], ['semester', 'Semester'], ['division', 'Division'],
];

/** Institutional record (roster fields) -- plain descriptive data, shown if any was entered. */
function ProfileCard({ profile, role }) {
  const fields = role === 'instructor' ? FACULTY_PROFILE_FIELDS : STUDENT_PROFILE_FIELDS;
  const set = fields.filter(([key]) => profile?.[key]);
  if (set.length === 0) return null;
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>{role === 'instructor' ? 'Faculty record' : 'Student record'}</h3>
      <div className="grid cols-4">
        {set.map(([key, label]) => (
          <div key={key}>
            <div style={{ fontSize: 11.5, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</div>
            <div>{profile[key]}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** One account's full progress picture (student or faculty), with the management actions beside it. */
export function AdminUserDetail({ scope = 'admin' }) {
  const faculty = scope === 'faculty';
  const { id } = useParams();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    setError(null);
    api(faculty ? `/faculty/students/${id}/progress` : `/admin/users/${id}/progress`).then(setD).catch((e) => setError(e.message));
  };
  useEffect(load, [id]);

  if (error && !d) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!d) return <div className="page wide"><Loading rows={4} /></div>;

  const u = d.user;
  const sm = d.summary;

  return (
    <div className="page wide">
      <div className="page-head">
        <div style={{ marginBottom: 6 }}><Link to={faculty ? '/faculty/students' : u.role === 'student' ? '/admin/students' : '/admin'}>← Back</Link></div>
        <h1>{u.displayName}</h1>
        <p className="row" style={{ gap: 8 }}>
          <span className="mono">{u.email}</span>
          <Pill>{ROLE_LABEL[u.role] ?? u.role}</Pill>
          <Pill tone={u.suspended ? 'bad' : 'ok'}>{u.suspended ? 'suspended' : 'active'}</Pill>
          {u.twoFactorEnabled ? <Pill tone="ok">2FA on</Pill> : null}
          <span style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>joined {fmtDate(u.createdAt)}{d.lastSeenAt ? ` · last sign-in ${fmtDate(d.lastSeenAt)}` : ''}</span>
        </p>
      </div>

      {faculty ? null : (
        <div className="alert" style={{ marginBottom: 14 }}>
          Edit this account's name, email, role, password, sessions and suspension from <Link to={`/admin?q=${encodeURIComponent(u.email)}`}>Accounts</Link>.
        </div>
      )}

      <ProfileCard profile={u.profile} role={u.role} />

      <div className="grid cols-4" style={{ marginBottom: 14 }}>
        <Stat label="Submissions" value={sm.submissions} hint={`${sm.problemsAttempted} problems attempted`} />
        <Stat label="Problems solved" value={sm.problemsSolved} hint={`${sm.successRate}% of runs fully accepted`} />
        <Stat label="Average score" value={sm.averageScore} hint={`best ${sm.bestScore}`} />
        <Stat label="Skill level" value={u.skillLevel} hint={`${sm.currentStreak}-day streak`} />
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>{u.role === 'student' ? 'Classes' : 'Teaches'}</h3>
          {u.role === 'student' ? (
            d.classes.length === 0 ? <Empty>Not in any class.</Empty> : (
              <table><tbody>{d.classes.map((c) => (
                <tr key={c.id}><td><Link to={`/classes/${c.id}`}>{c.name}</Link></td><td style={{ color: 'var(--text-dim)' }}>{c.instructor}</td></tr>
              ))}</tbody></table>
            )
          ) : d.teaches.length === 0 ? <Empty>No classes yet.</Empty> : (
            <table><tbody>{d.teaches.map((c) => (
              <tr key={c.id}><td><Link to={`/classes/${c.id}`}>{c.name}</Link></td></tr>
            ))}</tbody></table>
          )}
        </div>

        <div className="card">
          <h3>Topics</h3>
          {d.topics.length === 0 ? <Empty>No topic data yet.</Empty> : (
            <table>
              <thead><tr><th scope="col">Topic</th><th scope="col">Attempts</th><th scope="col">Solved</th><th scope="col">Avg score</th><th scope="col">Proficiency</th></tr></thead>
              <tbody>{d.topics.map((x) => (
                <tr key={x.topic}><td>{x.name}</td><td className="mono">{x.attempts}</td><td className="mono">{x.solved}</td><td className="mono">{x.averageScore}</td><td className="mono">{x.proficiency ?? '—'}</td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <h3>Recent submissions</h3>
        {d.recent.length === 0 ? <Empty>Nothing submitted yet.</Empty> : (
          <div className="table-scroll">
            <table>
              <thead><tr><th scope="col">Problem</th><th scope="col">Topic</th><th scope="col">Level</th><th scope="col">Language</th><th scope="col">Verdict</th><th scope="col">Score</th><th scope="col">When</th></tr></thead>
              <tbody>
                {d.recent.map((r) => (
                  <tr key={r.id}>
                    <td>{r.title}</td>
                    <td><Pill>{TOPIC_LABEL(r.topic)}</Pill></td>
                    <td><Pill tone={r.difficulty}>{r.difficulty}</Pill></td>
                    <td className="mono">{r.language}</td>
                    <td><Pill tone={verdictTone(r.verdict)}>{r.verdict}</Pill></td>
                    <td><strong>{fmtScore(r.score)}</strong> <span style={{ color: 'var(--text-faint)' }}>({r.passed}/{r.total})</span></td>
                    <td style={{ color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{fmtDate(r.at)}</td>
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
