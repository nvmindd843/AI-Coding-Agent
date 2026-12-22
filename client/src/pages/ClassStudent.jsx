import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import CodeEditor from '../CodeEditor.jsx';
import { api } from '../api.js';
import {
  Stat, Pill, Meter, Empty, ErrorBox, Loading, TOPIC_LABEL, STATUS_LABEL,
  verdictTone, fmtScore, fmtMs, fmtDate,
} from '../ui.jsx';

const MONACO = { python: 'python', javascript: 'javascript', java: 'java', c: 'c' };

export default function ClassStudent() {
  const { id, userId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [openSub, setOpenSub] = useState(null);

  const load = () => {
    setError(null);
    api(`/classes/${id}/students/${userId}`).then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, [id, userId]);

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={5} /></div>;

  const { student, summary, skill, path, recentSubmissions } = data;
  const attempted = skill.topics.filter((t) => t.attempted);

  return (
    <div className="page">
      <div className="page-head">
        <div style={{ fontSize: 12.5, marginBottom: 4 }}>
          <Link to={`/classes/${id}`}>← {data.class.name}</Link>
        </div>
        <h1>{student.displayName}</h1>
        <p>
          {student.email} · skill level <Pill tone="info">{student.skillLevel}</Pill> · member since {fmtDate(student.createdAt)}
        </p>
      </div>

      <InstructorNote classId={id} userId={userId} initialNote={data.note} initialSkillLevel={student.skillLevel} onSaved={load} />

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Solved" value={summary.problemsSolved} hint={`of ${summary.problemsAttempted} attempted`} />
        <Stat label="Submissions" value={summary.submissions} />
        <Stat label="Average score" value={summary.submissions ? fmtScore(summary.averageScore) : '—'} />
        <Stat label="Checks right" value={data.quizCorrect} hint="understanding checks" />
        <Stat label="Hints used" value={data.hintsRevealed} />
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Learning path</h3>
          {path.map((m) => (
            <div key={m.id} style={{ marginBottom: 10 }}>
              <div className="row between" style={{ fontSize: 12.5, marginBottom: 3 }}>
                <span>{m.title}</span>
                <span style={{ color: 'var(--text-faint)' }}>
                  {m.solved}/{m.total} solved{m.attempted > m.solved ? ` · ${m.attempted - m.solved} in progress` : ''}
                </span>
              </div>
              <Meter value={m.total ? (m.solved / m.total) * 100 : 0} />
            </div>
          ))}
        </div>

        <div className="card">
          <h3>Topic proficiency</h3>
          <div className="card-sub">Weakest first — this is what adaptive practice will target for them next.</div>
          {attempted.length === 0 ? (
            <Empty>No topics attempted yet.</Empty>
          ) : (
            [...attempted].sort((a, b) => a.proficiency - b.proficiency).map((t) => (
              <div key={t.slug} style={{ marginBottom: 10 }}>
                <div className="row between" style={{ fontSize: 12.5, marginBottom: 3 }}>
                  <span>
                    {t.name}{' '}
                    {t.proficiency < 50 ? <Pill tone="bad">struggling</Pill> : null}
                  </span>
                  <span style={{ color: 'var(--text-faint)' }}>
                    {fmtScore(t.proficiency)}% · {t.solved}/{t.attempts} solved
                  </span>
                </div>
                <Meter value={t.proficiency} />
              </div>
            ))
          )}
        </div>
      </div>

      <div className="card">
        <h3>Recent submissions</h3>
        <div className="card-sub">Open one to read the code they submitted. Hidden-test data is withheld from you as it is from them.</div>
        {recentSubmissions.length === 0 ? (
          <Empty>No submissions yet.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>Problem</th><th>Topic</th><th>Language</th><th>Verdict</th><th>Score</th><th>When</th><th /></tr>
              </thead>
              <tbody>
                {recentSubmissions.map((s) => (
                  <SubmissionLine
                    key={s.id}
                    s={s}
                    classId={id}
                    userId={userId}
                    open={openSub === s.id}
                    onToggle={() => setOpenSub(openSub === s.id ? null : s.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

const SKILL_LEVELS = ['beginner', 'intermediate', 'advanced'];

/**
 * The "update some information" capability a Faculty/Mentor needs: a
 * private note about this student, visible only to instructors who share a
 * class with them, and the skill level Practice uses to pick a starting
 * difficulty -- an instructor is well placed to correct it after actually
 * seeing the student's work.
 */
function InstructorNote({ classId, userId, initialNote, initialSkillLevel, onSaved }) {
  const [note, setNote] = useState(initialNote ?? '');
  const [skillLevel, setSkillLevel] = useState(initialSkillLevel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await api(`/classes/${classId}/students/${userId}`, { method: 'PATCH', body: { note, skillLevel } });
      setSaved(true);
      onSaved();
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>Instructor note</h3>
      <div className="card-sub">Visible only to instructors of this class — never to the student.</div>
      <ErrorBox error={error} />
      <div className="row" style={{ alignItems: 'flex-start', marginBottom: 10 }}>
        <textarea
          rows={3}
          placeholder="e.g. Struggles with recursion, responds well to worked examples."
          value={note}
          onChange={(e) => setNote(e.target.value)}
          style={{ flex: 1, minWidth: 260 }}
        />
        <div style={{ minWidth: 180 }}>
          <label htmlFor="student-skill">Skill level</label>
          <select id="student-skill" value={skillLevel} onChange={(e) => setSkillLevel(e.target.value)}>
            {SKILL_LEVELS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>
      <div className="row">
        <button className="primary" onClick={save} disabled={busy}>
          {busy ? <span className="spin" /> : null} Save
        </button>
        {saved ? <span style={{ color: 'var(--ok)', fontSize: 12.5 }}>Saved.</span> : null}
      </div>
    </div>
  );
}

function SubmissionLine({ s, classId, userId, open, onToggle }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open || detail) return;
    api(`/classes/${classId}/students/${userId}/submissions/${s.id}`)
      .then((r) => setDetail(r.submission))
      .catch((e) => setError(e.message));
  }, [open, detail, classId, userId, s.id]);

  return (
    <>
      <tr>
        <td>{s.title}</td>
        <td><Pill>{TOPIC_LABEL(s.topic)}</Pill></td>
        <td className="mono">{s.language}</td>
        <td><Pill tone={verdictTone(s.verdict)}>{s.verdict}</Pill></td>
        <td>{fmtScore(s.score)} <span style={{ color: 'var(--text-faint)' }}>({s.passed}/{s.total})</span></td>
        <td>{fmtDate(s.at)}</td>
        <td style={{ textAlign: 'right' }}>
          <button className="sm ghost" onClick={onToggle}>{open ? 'Hide code' : 'View code'}</button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={7} style={{ background: 'var(--bg)' }}>
            <ErrorBox error={error} />
            {!detail ? (
              <div className="skeleton" style={{ height: 120 }} />
            ) : (
              <div className="grid cols-2" style={{ gap: 12 }}>
                <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
                  <CodeEditor
                    height="300px"
                    language={MONACO[detail.language] ?? 'plaintext'}
                    value={detail.code}
                    options={{ readOnly: true, fontSize: 12.5, minimap: { enabled: false } }}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12.5, marginBottom: 6 }}>
                    Expected <span className="mono">{detail.expectedComplexity.time}</span> time ·{' '}
                    {detail.passed}/{detail.total} tests passed
                  </div>
                  {detail.compileOutput ? <pre>{detail.compileOutput}</pre> : null}
                  <div className="test-dots">
                    {detail.results.map((r, i) => (
                      <span
                        key={i}
                        className={`test-dot ${r.status === 'passed' ? 'passed' : ''}`}
                        title={`${r.hidden ? 'hidden' : 'sample'} ${r.category}: ${STATUS_LABEL[r.status] ?? r.status} · ${fmtMs(r.timeMs)}`}
                      >
                        {r.status === 'passed' ? '✓' : '✕'}
                      </span>
                    ))}
                  </div>
                  <div style={{ color: 'var(--text-faint)', fontSize: 11.5, marginTop: 6 }}>
                    Hover a mark for its category and result.
                  </div>
                </div>
              </div>
            )}
          </td>
        </tr>
      ) : null}
    </>
  );
}
