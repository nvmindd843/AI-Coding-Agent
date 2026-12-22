import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine,
} from 'recharts';
import { api } from '../api.js';
import { getToken } from '../api.js';
import { ClassQuizzesCard } from './ClassQuizzes.jsx';
import {
  Stat, Pill, Meter, Empty, ErrorBox, Loading, CHART, TOPIC_LABEL, fmtScore, fmtDate,
} from '../ui.jsx';

const STATUS = {
  active: { tone: 'ok', label: 'active' },
  inactive: { tone: 'warn', label: 'inactive' },
  not_started: { tone: '', label: 'not started' },
};

/**
 * Progress states. These are status colours, so each always appears with its
 * text label in the legend and tooltip, never as colour alone. Segments are
 * separated by a surface-coloured stroke so adjacent blocks stay distinct
 * without relying on hue.
 */
const PROGRESS_FILL = { complete: '#15803d', inProgress: '#d97706', notStarted: '#8a94a4' };

/**
 * Axis labels for the module chart. Full titles such as "Recursion and Dynamic
 * Programming" were being truncated and then wrapped by the chart, which cut
 * words in half across two lines. Short labels fit on one line; the full
 * title still appears in the tooltip, which reads the underlying data.
 */
const MODULE_SHORT = {
  io: 'Input & output',
  conditions: 'Conditions',
  loops: 'Loops',
  numbers: 'Number theory',
  strings: 'Strings',
  arrays: 'Arrays',
  'search-sort': 'Search & sort',
  'recursion-dp': 'Recursion & DP',
  beyond: 'Beyond basics',
};

const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  solved: (a, b) => b.solved - a.solved,
  path: (a, b) => b.pathPercent - a.pathPercent,
  score: (a, b) => b.averageScore - a.averageScore,
  // Least recently active first: that is who needs attention.
  lastActive: (a, b) => String(a.lastActive ?? '').localeCompare(String(b.lastActive ?? '')),
};

export default function ClassDashboard() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [sort, setSort] = useState('name');

  const [assignments, setAssignments] = useState(null);
  const [downloadError, setDownloadError] = useState(null);

  const load = () => {
    setError(null);
    api(`/classes/${id}`).then(setData).catch((e) => setError(e.message));
    api(`/classes/${id}/problems`).then((r) => setAssignments(r.problems)).catch(() => {});
  };
  useEffect(load, [id]);

  const downloadGradebook = async () => {
    setDownloadError(null);
    try {
      const res = await fetch(`/api/classes/${id}/gradebook.csv`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) throw new Error('The gradebook could not be downloaded.');
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = match?.[1] ?? 'gradebook.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError(e.message);
    }
  };

  const downloadTopicMatrix = async () => {
    setDownloadError(null);
    try {
      const res = await fetch(`/api/classes/${id}/topic-matrix.csv`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) throw new Error('The topic heatmap could not be downloaded.');
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = match?.[1] ?? 'topic-matrix.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError(e.message);
    }
  };

  const roster = useMemo(() => (data ? [...data.roster].sort(SORTS[sort]) : []), [data, sort]);

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={5} /></div>;

  const { summary, topics, modules, problems } = data;
  const attention = data.roster.filter((r) => r.status !== 'active');
  const attemptedTopics = topics.filter((t) => t.studentsAttempted > 0);

  const rotate = async () => {
    if (!window.confirm('Issue a new join code? The current code will stop working immediately.')) return;
    try {
      const r = await api(`/classes/${id}/rotate-code`, { method: 'POST' });
      setData({ ...data, class: { ...data.class, joinCode: r.joinCode } });
    } catch (e) {
      setError(e.message);
    }
  };

  const toggleListed = async (e) => {
    const open = e.target.checked;
    try {
      await api(`/classes/${id}/enrollment`, { method: 'PATCH', body: { open } });
      setData({ ...data, class: { ...data.class, openEnrollment: open } });
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (student) => {
    if (!window.confirm(`Remove ${student.name} from ${data.class.name}?`)) return;
    try {
      await api(`/classes/${id}/members/${student.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="page">
      <div className="page-head row between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontSize: 12.5, marginBottom: 4 }}><Link to="/classes">← All classes</Link></div>
          <h1>{data.class.name}</h1>
          <p>Created {fmtDate(data.class.createdAt)}. Every figure below comes from your students’ real submissions.</p>
        </div>
        <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
          <div className="card join-card">
            <div style={{ fontSize: 11.5, color: 'var(--text-faint)', fontWeight: 600, letterSpacing: '0.05em' }}>
              JOIN CODE
            </div>
            <div className="join-code big">{data.class.joinCode}</div>
            <button className="sm ghost" onClick={rotate}>Issue a new code</button>
            <label className="row" style={{ gap: 8, marginTop: 10, cursor: 'pointer', fontSize: 12.5 }}>
              <input
                type="checkbox"
                style={{ width: 'auto' }}
                checked={data.class.openEnrollment !== false}
                onChange={toggleListed}
              />
              <span>Listed for students to join</span>
            </label>
          </div>
          <button className="sm" onClick={downloadGradebook} title="Student x problem best-score grid, for every problem assigned to this class">
            Download gradebook (CSV)
          </button>
        </div>
      </div>
      <ErrorBox error={downloadError} />

      <ErrorBox error={error} />

      <ClassQuizzesCard classId={id} />

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Students" value={summary.members} />
        <Stat label="Active" value={summary.active} hint={`submitted in the last ${summary.inactiveAfterDays} days`} />
        <Stat label="Need attention" value={summary.inactive + summary.notStarted}
          hint={`${summary.inactive} inactive · ${summary.notStarted} not started`} />
        <Stat label="Avg path progress" value={`${summary.averagePathPercent}%`} hint={`of ${summary.pathTotal} path problems`} />
        <Stat label="Submissions this week" value={summary.submissionsThisWeek} />
      </div>

      {summary.members === 0 ? (
        <div className="card">
          <Empty>
            No students yet. Share the join code <span className="join-code">{data.class.joinCode}</span> —
            students enter it on their Classes page.
          </Empty>
        </div>
      ) : (
        <>
          {attention.length > 0 ? (
            <div className="alert warn" style={{ marginBottom: 14 }}>
              <strong>{attention.length} student{attention.length === 1 ? '' : 's'} may need a nudge: </strong>
              {attention.map((s, i) => (
                <span key={s.id}>
                  {i ? ', ' : ''}
                  <Link to={`/classes/${id}/students/${s.id}`}>{s.name}</Link>
                  {' '}({STATUS[s.status].label})
                </span>
              ))}
            </div>
          ) : null}

          <div className="card" style={{ marginBottom: 14 }}>
            <div className="row between" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Roster</h3>
              <div className="row" style={{ gap: 6 }}>
                <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>Sort by</span>
                <select value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: 'auto' }}>
                  <option value="name">name</option>
                  <option value="solved">problems solved</option>
                  <option value="path">path progress</option>
                  <option value="score">average score</option>
                  <option value="lastActive">least recently active</option>
                </select>
              </div>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Student</th><th>Status</th><th>Solved</th><th>Learning path</th>
                    <th>Avg score</th><th>Checks right</th><th>Hints used</th><th>Last active</th><th />
                  </tr>
                </thead>
                <tbody>
                  {roster.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Link to={`/classes/${id}/students/${s.id}`}>{s.name}</Link>
                        <div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{s.email}</div>
                      </td>
                      <td><Pill tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Pill></td>
                      <td>{s.solved}</td>
                      <td style={{ minWidth: 130 }}>
                        <div className="row between" style={{ fontSize: 11.5, marginBottom: 3 }}>
                          <span>{s.pathSolved}/{summary.pathTotal}</span><span>{s.pathPercent}%</span>
                        </div>
                        <Meter value={s.pathPercent} />
                      </td>
                      <td>{s.submissions ? fmtScore(s.averageScore) : '—'}</td>
                      <td>{s.quizCorrect}/{summary.quizTotal}</td>
                      <td>{s.hintsRevealed}</td>
                      <td>{s.lastActive ? fmtDate(s.lastActive) : 'never'}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="sm ghost" onClick={() => navigate(`/classes/${id}/students/${s.id}`)}>View</button>{' '}
                        <button className="sm ghost" onClick={() => remove(s)}>Remove</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <LiveClassroom classId={id} assignments={assignments ?? []} />

          {assignments && assignments.filter((a) => a.source === 'instructor').length > 0 ? (
            <div className="card" style={{ marginBottom: 14 }}>
              <h3>Assigned problems</h3>
              <div className="card-sub">Problems you have released to this class, with their due dates. Click a title for per-student completion.</div>
              <table>
                <thead>
                  <tr><th>Problem</th><th>Topic</th><th>Difficulty</th><th>Due</th><th /></tr>
                </thead>
                <tbody>
                  {assignments.filter((a) => a.source === 'instructor').map((a) => (
                    <tr key={a.id}>
                      <td><Link to={`/classes/${id}/assignments/${a.id}`}>{a.title}</Link></td>
                      <td><Pill>{TOPIC_LABEL(a.topic)}</Pill></td>
                      <td><Pill tone={a.difficulty}>{a.difficulty}</Pill></td>
                      <td>
                        {a.dueAt ? (
                          <Pill tone={a.overdue ? 'bad' : ''}>{fmtDate(a.dueAt)}</Pill>
                        ) : (
                          <span style={{ color: 'var(--text-faint)' }}>no due date</span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <Link className="btn sm ghost" to={`/classes/${id}/assignments/${a.id}`}>Completion</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="grid cols-2" style={{ marginBottom: 14 }}>
            <div className="card">
              <h3>Topic weak spots</h3>
              <div className="card-sub">
                Average proficiency of the students who have attempted each topic. Below the dashed line (50) is struggling.
              </div>
              {attemptedTopics.length === 0 ? (
                <Empty>No topics attempted yet.</Empty>
              ) : (
                <ResponsiveContainer width="100%" height={Math.max(200, attemptedTopics.length * 36)}>
                  <BarChart data={attemptedTopics} layout="vertical" margin={{ top: 4, right: 18, left: 46, bottom: 0 }} barCategoryGap={4}>
                    <CartesianGrid {...CHART.gridProps} horizontal={false} vertical />
                    <XAxis type="number" domain={[0, 100]} {...CHART.axisProps} />
                    <YAxis type="category" dataKey="topic" width={120} {...CHART.axisProps} tickFormatter={TOPIC_LABEL} />
                    <ReferenceLine x={50} stroke={CHART.axis} strokeDasharray="4 3" />
                    <Tooltip
                      {...CHART.tooltip}
                      cursor={CHART.barCursor}
                      labelFormatter={TOPIC_LABEL}
                      formatter={(v, _n, p) => [
                        `${fmtScore(v)}% · ${p.payload.studentsAttempted} attempted · ${p.payload.struggling} struggling`,
                        'Proficiency',
                      ]}
                    />
                    <Bar dataKey="averageProficiency" name="Average proficiency" radius={[0, 4, 4, 0]} fill={CHART.series[0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            <div className="card">
              <h3>Learning-path progress</h3>
              <div className="card-sub">How many students have completed, started, or not yet touched each module.</div>
              <ResponsiveContainer width="100%" height={Math.max(240, modules.length * 34)}>
                <BarChart data={modules} layout="vertical" margin={{ top: 4, right: 18, left: 46, bottom: 0 }} barCategoryGap={4}>
                  <CartesianGrid {...CHART.gridProps} horizontal={false} vertical />
                  <XAxis type="number" allowDecimals={false} domain={[0, summary.members]} {...CHART.axisProps} />
                  <YAxis type="category" dataKey="id" width={118} {...CHART.axisProps}
                    tickFormatter={(mid) => MODULE_SHORT[mid] ?? mid} />
                  <Tooltip
                    {...CHART.tooltip}
                    cursor={CHART.barCursor}
                    labelFormatter={(mid) => modules.find((m) => m.id === mid)?.title ?? mid}
                  />
                  <Legend wrapperStyle={CHART.legendStyle} />
                  <Bar dataKey="complete" name="Complete" stackId="p" fill={PROGRESS_FILL.complete} stroke={CHART.surface} strokeWidth={1} />
                  <Bar dataKey="inProgress" name="In progress" stackId="p" fill={PROGRESS_FILL.inProgress} stroke={CHART.surface} strokeWidth={1} />
                  <Bar dataKey="notStarted" name="Not started" stackId="p" fill={PROGRESS_FILL.notStarted} stroke={CHART.surface} strokeWidth={1} radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <TopicHeatmap classId={id} onExport={downloadTopicMatrix} />

          <div className="card">
            <h3>Problems this class finds hardest</h3>
            <div className="card-sub">
              Ordered by the share of students who attempted a problem and went on to solve it. A low solve rate
              with many attempts per student usually points at a concept worth revisiting in class.
            </div>
            {problems.length === 0 ? (
              <Empty>Nobody has submitted anything yet.</Empty>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr><th>Problem</th><th>Topic</th><th>Difficulty</th><th>Solved / attempted</th><th>Solve rate</th><th>Submissions per student</th><th>Avg score</th></tr>
                  </thead>
                  <tbody>
                    {problems.slice(0, 15).map((p) => (
                      <tr key={p.id}>
                        <td>{p.title}</td>
                        <td><Pill>{TOPIC_LABEL(p.topic)}</Pill></td>
                        <td><Pill tone={p.difficulty}>{p.difficulty}</Pill></td>
                        <td>{p.studentsSolved} / {p.studentsAttempted}</td>
                        <td style={{ minWidth: 120 }}>
                          <div style={{ fontSize: 11.5, marginBottom: 3 }}>{p.solveRate}%</div>
                          <Meter value={p.solveRate} />
                        </td>
                        <td>{p.submissionsPerStudent}</td>
                        <td>{fmtScore(p.averageScore)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** solveRate (0-100, or null for "no attempts") -> a cell background. */
function heatColor(solveRate) {
  if (solveRate == null) return 'var(--bg-elev-2)';
  if (solveRate >= 80) return 'var(--ok-bg)';
  if (solveRate >= 50) return 'var(--warn-bg)';
  return 'var(--bad-bg)';
}
function heatTextColor(solveRate) {
  if (solveRate == null) return 'var(--text-faint)';
  if (solveRate >= 80) return 'var(--ok)';
  if (solveRate >= 50) return 'var(--warn)';
  return 'var(--bad)';
}

/**
 * Per-student x per-topic solve rate, across everything each student has
 * ever submitted (same convention as their individual dashboard and skill
 * profile) -- this answers "where is this COHORT weak", which the class's
 * own assigned-problem list is too narrow to show on its own.
 */
function TopicHeatmap({ classId, onExport }) {
  const [matrix, setMatrix] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || matrix) return;
    api(`/classes/${classId}/topic-matrix`).then(setMatrix).catch((e) => setError(e.message));
  }, [open, matrix, classId]);

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row between">
        <div>
          <h3 style={{ margin: 0 }}>Topic heatmap</h3>
          <div className="card-sub" style={{ margin: '4px 0 0' }}>
            Every student's solve rate per topic, across their whole practice history.
          </div>
        </div>
        <div className="row">
          {open ? <button className="sm ghost" onClick={onExport}>Export CSV</button> : null}
          <button className="sm" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show heatmap'}</button>
        </div>
      </div>

      {!open ? null : (
        <div style={{ marginTop: 14 }}>
          <ErrorBox error={error} />
          {!matrix ? (
            <Loading rows={3} />
          ) : matrix.students.length === 0 ? (
            <Empty>No students in this class yet.</Empty>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    {matrix.topics.map((t) => (
                      <th key={t.slug} style={{ whiteSpace: 'nowrap' }}>{TOPIC_LABEL(t.slug)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {matrix.students.map((s) => (
                    <tr key={s.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{s.displayName}</td>
                      {matrix.topics.map((t) => {
                        const c = s.cells[t.slug];
                        return (
                          <td
                            key={t.slug}
                            title={c.attempted ? `${c.solved}/${c.attempted} solved` : 'not attempted'}
                            style={{
                              textAlign: 'center',
                              background: heatColor(c.solveRate),
                              color: heatTextColor(c.solveRate),
                              fontWeight: 600,
                              fontSize: 12,
                            }}
                          >
                            {c.solveRate == null ? '—' : `${c.solveRate}%`}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Live classroom mode: push one problem to the whole class with a single
 * shared deadline, for an in-class pop quiz. Unlike an async assignment,
 * everyone's clock starts the same instant this card starts it -- the
 * tally below polls while a session is running so the instructor can
 * watch it fill in live.
 */
function LiveClassroom({ classId, assignments }) {
  const [session, setSession] = useState(null);
  const [tally, setTally] = useState(null);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState('');
  const [minutes, setMinutes] = useState(10);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [bankProblems, setBankProblems] = useState([]);

  const load = () => {
    api(`/classes/${classId}/live`)
      .then((r) => { setSession(r.session); setTally(r.tally ?? null); })
      .catch((e) => setError(e.message));
  };

  useEffect(load, [classId]);
  // The bank is always solvable by every student with no attach step, so
  // it is pushable live without needing to be in this class's assigned-
  // problems list the way an instructor-authored one is.
  useEffect(() => {
    api('/questions?limit=200').then((r) => setBankProblems(r.questions)).catch(() => {});
  }, []);

  const options = [
    ...assignments.map((a) => ({ id: a.id, title: a.title, group: 'Attached to this class' })),
    ...bankProblems
      .filter((q) => !assignments.some((a) => a.id === q.id))
      .map((q) => ({ id: q.id, title: q.title, group: 'Problem bank' })),
  ];

  useEffect(() => {
    if (!session) return undefined;
    const poll = setInterval(load, 3000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);

  const start = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/classes/${classId}/live`, { method: 'POST', body: { questionId: picked, minutes: Number(minutes) } });
      setSession(r.session);
      setTally(r.tally);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/classes/${classId}/live/end`, { method: 'POST', body: {} });
      setSession(r.session);
      setTally(r.tally);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const endsAtMs = session ? new Date(`${session.endsAt.replace(' ', 'T')}Z`).getTime() : null;
  const secondsLeft = endsAtMs ? Math.max(0, Math.round((endsAtMs - now) / 1000)) : null;
  const active = session && !session.expired && session.status === 'active';

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>Live classroom</h3>
      <div className="card-sub">
        Push one problem to the whole class right now, with a single shared countdown — for an in-class
        pop quiz, not an assignment students solve on their own time.
      </div>

      <ErrorBox error={error} />

      {!active ? (
        options.length === 0 ? (
          <Empty>Nothing to choose from yet.</Empty>
        ) : (
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            <select value={picked} onChange={(e) => setPicked(e.target.value)} style={{ width: 'auto', minWidth: 220 }}>
              <option value="">Choose a problem…</option>
              {['Attached to this class', 'Problem bank'].map((group) => {
                const items = options.filter((o) => o.group === group);
                if (items.length === 0) return null;
                return (
                  <optgroup key={group} label={group}>
                    {items.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
                  </optgroup>
                );
              })}
            </select>
            <input
              type="number" min={1} max={180} value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              style={{ width: 70 }}
              title="Minutes"
            />
            <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>minutes</span>
            <button className="primary" onClick={start} disabled={busy || !picked}>
              {busy ? <span className="spin" /> : null} Start the quiz
            </button>
          </div>
        )
      ) : (
        <>
          <div className="row between" style={{ marginBottom: 10 }}>
            <div>
              <span className="mono" style={{ fontWeight: 700, fontSize: 16 }}>
                {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:{String(secondsLeft % 60).padStart(2, '0')}
              </span>
              <span style={{ color: 'var(--text-faint)', fontSize: 12, marginLeft: 8 }}>remaining</span>
            </div>
            <button className="sm ghost" onClick={end} disabled={busy}>
              {busy ? <span className="spin" /> : null} End now
            </button>
          </div>
          {tally ? (
            <>
              <div style={{ fontSize: 14, marginBottom: 6 }}>
                <strong>{tally.passing}</strong> / {tally.total} passing ({tally.passRate ?? 0}%)
              </div>
              <Meter value={tally.passRate ?? 0} />
              {tally.roster ? (
                <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                  {tally.roster.map((r) => (
                    <Pill key={r.id} tone={r.passed ? 'ok' : r.attempted ? 'warn' : ''}>
                      {r.displayName}{r.passed ? ' ✓' : r.attempted ? ' …' : ''}
                    </Pill>
                  ))}
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
