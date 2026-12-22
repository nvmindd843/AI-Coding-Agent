import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, downloadFile } from '../api.js';
import { Stat, Pill, Meter, Empty, ErrorBox, Loading } from '../ui.jsx';
import { useExamLockdown } from '../exam.jsx';
import { useProctoring } from '../proctor/useProctoring.jsx';
import AppealPanel from '../proctor/AppealPanel.jsx';

/**
 * Class quizzes: descriptive questions on a DSA topic, written by a model,
 * marked by two other models, with faculty review of disagreements.
 *
 * Faculty: ClassQuizList -> QuizEditor (generate, edit) -> QuizResults; ReviewQueue.
 * Students: MyQuizzes -> TakeQuiz.
 */

const STATUS_TONE = { draft: '', open: 'ok', closed: 'warn' };

const MARKING = {
  grading: { tone: 'info', label: 'being marked' },
  needs_review: { tone: 'warn', label: 'faculty review' },
  graded: { tone: 'ok', label: 'marked' },
};
const ANSWER_STATUS = {
  queued: { tone: 'info', label: 'waiting for the models' },
  grading: { tone: 'info', label: 'being marked' },
  graded: { tone: 'ok', label: 'marked' },
  needs_review: { tone: 'warn', label: 'models disagree: faculty review' },
  reviewed: { tone: 'ok', label: 'set by faculty' },
  error: { tone: 'bad', label: 'marking failed: faculty review' },
};

function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const shortModel = (m) => String(m ?? '').split('/').pop();
const fmtMarks = (n) => (n == null ? '—' : String(Math.round(n * 10) / 10));

function fmtClock(seconds) {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/* ==================================================================== *
 * Shared: one marked answer (both models, average, final)
 * ==================================================================== */

export function AnswerMarks({ r, threshold }) {
  if (!r) return null;
  const st = ANSWER_STATUS[r.status] ?? { tone: '', label: r.status };
  const grader = (label, g) => (
    <div className="card" style={{ padding: '10px 12px', margin: 0, flex: 1, minWidth: 200 }}>
      <div className="row between" style={{ fontSize: 12, color: 'var(--text-faint)' }}>
        <span>{label}</span>
        {g ? <span className="mono" title={g.model}>{shortModel(g.model)}</span> : null}
      </div>
      <div style={{ fontSize: 20, fontWeight: 700, margin: '2px 0' }}>{g ? `${fmtMarks(g.score)} / ${r.maxMarks}` : '…'}</div>
      {g?.feedback ? <div style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>{g.feedback}</div> : null}
    </div>
  );
  return (
    <div style={{ marginTop: 10 }}>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'stretch' }}>
        {grader('Model A', r.graderA)}
        {grader('Model B', r.graderB)}
        <div className="card" style={{ padding: '10px 12px', margin: 0, minWidth: 170 }}>
          <div style={{ fontSize: 12, color: 'var(--text-faint)' }}>Average · final</div>
          <div style={{ fontSize: 13, margin: '2px 0' }}>
            Average <strong>{fmtMarks(r.average)}</strong>
            {r.difference != null ? <span style={{ color: 'var(--text-faint)' }}> · gap {fmtMarks(r.difference)}{threshold != null ? ` (limit ${threshold})` : ''}</span> : null}
          </div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{r.finalScore == null ? 'pending' : `${fmtMarks(r.finalScore)} / ${r.maxMarks}`}</div>
          <Pill tone={st.tone}>{st.label}</Pill>
        </div>
      </div>
      {r.reviewComment ? <div className="quiz-why"><strong>Faculty:</strong> {r.reviewComment}</div> : null}
    </div>
  );
}

/* ==================================================================== *
 * Faculty: quizzes of one class, by topic
 * ==================================================================== */

export function ClassQuizList() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [cls, setCls] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    setError(null);
    api(`/classes/${id}/quizzes`).then(setData).catch((e) => setError(e.message));
    api(`/classes/${id}`).then((r) => setCls(r.class)).catch(() => {});
  };
  useEffect(load, [id]);

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={5} /></div>;

  const topics = data.topics.filter((t) => data.quizzes.some((q) => q.topic === t.slug));
  const reviewTotal = data.quizzes.reduce((s, q) => s + q.needsReview, 0);

  return (
    <div className="page" style={{ maxWidth: 1080 }}>
      <div className="page-head row between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontSize: 12.5, marginBottom: 4 }}><Link to={`/classes/${id}`}>← {cls?.name ?? 'Class dashboard'}</Link></div>
          <h1>Topic quizzes</h1>
          <p>
            Pick a DSA topic and an AI model writes 5 descriptive questions for you to check. Two other models mark every
            answer; the final mark is their average, and answers where they disagree come to you for review.
          </p>
        </div>
        <Link className="btn primary" to={`/classes/${id}/quizzes/new`}>New quiz</Link>
      </div>

      {!data.ai.configured ? (
        <div className="alert warn" style={{ marginBottom: 14 }}>
          AI models are not configured on this server yet, so questions can't be generated or marked.
        </div>
      ) : null}
      {reviewTotal ? (
        <div className="alert warn" style={{ marginBottom: 14 }}>
          <strong>{reviewTotal} answer{reviewTotal === 1 ? '' : 's'}</strong> need your decision. <Link to="/faculty/review">Open the review queue</Link>
        </div>
      ) : null}
      <ErrorBox error={error} />

      <div className="grid cols-4" style={{ marginBottom: 14 }}>
        <Stat label="Quizzes" value={data.quizzes.length} />
        <Stat label="Open now" value={data.quizzes.filter((q) => q.status === 'open').length} />
        <Stat label="Waiting for review" value={reviewTotal} />
        <Stat label="Students in class" value={data.members} />
      </div>

      {topics.length === 0 ? (
        <div className="card"><Empty>No quizzes yet. Use “New quiz” to generate the first one.</Empty></div>
      ) : (
        topics.map((t) => (
          <div className="card" key={t.slug} style={{ marginBottom: 12 }}>
            <div className="row between" style={{ marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>{t.name}</h3>
              <Link className="btn sm ghost" to={`/classes/${id}/quizzes/new?topic=${t.slug}`}>+ Quiz on {t.name}</Link>
            </div>
            <div className="table-scroll">
              <table>
                <thead><tr><th>Quiz</th><th>Status</th><th>Questions</th><th>Due</th><th>Submitted</th><th>To review</th><th>Average</th><th /></tr></thead>
                <tbody>
                  {data.quizzes.filter((q) => q.topic === t.slug).map((q) => (
                    <tr key={q.id}>
                      <td><Link to={`/classes/${id}/quizzes/${q.id}`}>{q.title}</Link></td>
                      <td><Pill tone={STATUS_TONE[q.status]}>{q.status}</Pill></td>
                      <td>{q.questionCount}{q.timeLimitMinutes ? <span style={{ color: 'var(--text-faint)' }}> · {q.timeLimitMinutes} min</span> : null}</td>
                      <td>{q.dueAt ? fmtDateTime(q.dueAt) : <span style={{ color: 'var(--text-faint)' }}>none</span>}</td>
                      <td>{q.submitted} / {data.members}</td>
                      <td>{q.needsReview ? <Pill tone="warn">{q.needsReview}</Pill> : '—'}</td>
                      <td>{q.averagePercent == null ? '—' : `${q.averagePercent}%`}</td>
                      <td style={{ textAlign: 'right' }}><Link className="btn sm ghost" to={`/classes/${id}/quizzes/${q.id}`}>Results</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export function ClassQuizzesCard({ classId }) {
  const [data, setData] = useState(null);
  useEffect(() => { api(`/classes/${classId}/quizzes`).then(setData).catch(() => {}); }, [classId]);
  const open = data?.quizzes.filter((q) => q.status === 'open').length ?? 0;
  const review = data?.quizzes.reduce((s, q) => s + q.needsReview, 0) ?? 0;
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row between">
        <div>
          <h3 style={{ margin: 0 }}>Topic quizzes (AI-written, AI-marked)</h3>
          <div className="card-sub" style={{ margin: '4px 0 0' }}>
            {data ? `${data.quizzes.length} quiz${data.quizzes.length === 1 ? '' : 'zes'} · ${open} open now${review ? ` · ${review} answer${review === 1 ? '' : 's'} to review` : ''}`
              : 'Descriptive questions on any DSA topic, written and marked by AI models.'}
          </div>
        </div>
        <div className="row">
          {review ? <Link className="btn sm" to="/faculty/review">Review ({review})</Link> : null}
          <Link className="btn sm" to={`/classes/${classId}/quizzes`}>Manage quizzes</Link>
          <Link className="btn sm primary" to={`/classes/${classId}/quizzes/new`}>New quiz</Link>
        </div>
      </div>
    </div>
  );
}

/* ==================================================================== *
 * Faculty: generate and edit a quiz
 * ==================================================================== */

/** Every quiz: 5 questions of 3 marks each (the server enforces the same). */
const QUESTION_COUNT = 5;
const QUESTION_MARKS = 3;

export function QuizEditor() {
  const { id, quizId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const editing = Boolean(quizId);

  const [meta, setMeta] = useState(null);
  const [form, setForm] = useState({
    topic: params.get('topic') ?? '', title: '', description: '', difficulty: 'mixed', notes: '',
    dueAt: '', timeLimitMinutes: '', reviewThreshold: 1.5, generatorModel: null, questions: [],
  });
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // 'generate' | 'save' | ordinal being regenerated
  const [loaded, setLoaded] = useState(!editing);

  useEffect(() => {
    api(`/classes/${id}/quizzes`).then(setMeta).catch((e) => setError(e.message));
    if (!editing) return;
    api(`/classes/${id}/quizzes/${quizId}`)
      .then((r) => {
        setLocked(r.results.summary.submitted + r.results.summary.inProgress > 0);
        setForm((f) => ({
          ...f,
          topic: r.quiz.topic, title: r.quiz.title, description: r.quiz.description ?? '',
          dueAt: toLocalInput(r.quiz.dueAt), timeLimitMinutes: r.quiz.timeLimitMinutes ?? '',
          reviewThreshold: r.quiz.reviewThreshold, generatorModel: r.quiz.generatorModel, storedStatus: r.quiz.storedStatus,
          questions: r.questions.map((q) => ({ prompt: q.prompt, modelAnswer: q.modelAnswer, keyPoints: q.keyPoints.join('\n') })),
        }));
        setLoaded(true);
      })
      .catch((e) => setError(e.message));
  }, [id, quizId, editing]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setQ = (i, patch) => setForm((f) => ({ ...f, questions: f.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) }));
  const toForm = (q) => ({ prompt: q.prompt, modelAnswer: q.modelAnswer, keyPoints: (q.keyPoints ?? []).join('\n') });
  const topicName = meta?.topics.find((t) => t.slug === form.topic)?.name ?? '';

  const generate = async () => {
    setBusy('generate');
    setError(null);
    try {
      const r = await api(`/classes/${id}/quizzes/generate`, {
        method: 'POST', body: { topic: form.topic, difficulty: form.difficulty, notes: form.notes, count: QUESTION_COUNT },
      });
      set({ questions: r.questions.map(toForm), generatorModel: r.model, title: form.title || `${topicName} — descriptive quiz` });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const regenerateOne = async (i) => {
    setBusy(i);
    setError(null);
    try {
      const r = await api(`/classes/${id}/quizzes/generate`, {
        method: 'POST',
        body: { topic: form.topic, difficulty: form.difficulty, notes: form.notes, count: 1, avoid: form.questions.map((q) => q.prompt) },
      });
      setQ(i, toForm(r.questions[0]));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const save = async (status) => {
    setBusy('save');
    setError(null);
    const body = {
      topic: form.topic, title: form.title.trim(), description: form.description, status,
      dueAt: fromLocalInput(form.dueAt),
      timeLimitMinutes: form.timeLimitMinutes === '' ? null : Number(form.timeLimitMinutes),
      reviewThreshold: Number(form.reviewThreshold),
      generatorModel: form.generatorModel,
      questions: form.questions.map((q) => ({
        prompt: q.prompt.trim(), modelAnswer: q.modelAnswer.trim(),
        keyPoints: q.keyPoints.split('\n').map((k) => k.trim()).filter(Boolean),
      })),
    };
    try {
      const r = editing
        ? await api(`/classes/${id}/quizzes/${quizId}`, { method: 'PUT', body })
        : await api(`/classes/${id}/quizzes`, { method: 'POST', body });
      navigate(`/classes/${id}/quizzes/${r.quiz.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(null);
    }
  };

  if (!loaded || !meta) return <div className="page">{error ? <ErrorBox error={error} /> : <Loading rows={5} />}</div>;
  if (locked) {
    return (
      <div className="page" style={{ maxWidth: 760 }}>
        <div className="card" role="alert">
          <h3>This quiz can no longer be edited</h3>
          <div className="card-sub">Students have already started it. You can still change its due date, review threshold or status from the results page.</div>
          <Link className="btn sm primary" to={`/classes/${id}/quizzes/${quizId}`}>Go to results</Link>
        </div>
      </div>
    );
  }

  const problems = [];
  if (!form.topic) problems.push('Choose a topic.');
  if (!form.title.trim()) problems.push('Give the quiz a title.');
  if (form.questions.length === 0) problems.push('Generate the questions first.');
  else if (form.questions.length !== QUESTION_COUNT) problems.push(`A quiz has exactly ${QUESTION_COUNT} questions.`);
  form.questions.forEach((q, i) => {
    if (q.prompt.trim().length < 5) problems.push(`Question ${i + 1} is empty.`);
    if (q.modelAnswer.trim().length < 5) problems.push(`Question ${i + 1} needs a model answer: the grading models mark against it.`);
  });
  const total = form.questions.length * QUESTION_MARKS;

  return (
    <div className="page" style={{ maxWidth: 920 }}>
      <div className="page-head">
        <div style={{ fontSize: 12.5, marginBottom: 4 }}><Link to={editing ? `/classes/${id}/quizzes/${quizId}` : `/classes/${id}/quizzes`}>← {editing ? 'Quiz results' : 'Topic quizzes'}</Link></div>
        <h1>{editing ? 'Edit quiz' : 'New quiz'}</h1>
        <p>
          The question model is <span className="mono">{shortModel(meta.ai.models.generator)}</span>; answers are marked by{' '}
          <span className="mono">{shortModel(meta.ai.models.graderA)}</span> and <span className="mono">{shortModel(meta.ai.models.graderB)}</span>.
          A quiz has 5 questions of 3 marks each, at easy to medium level; every student gets the same questions in their own shuffled order. Check every question and model answer before opening the quiz: the graders mark against the model answer and key points.
        </p>
      </div>

      {!meta.ai.configured ? <div className="alert warn" style={{ marginBottom: 14 }}>AI models are not configured on this server, so generation will fail.</div> : null}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="grid cols-2">
          <div className="field">
            <label htmlFor="qz-topic">DSA topic</label>
            <select id="qz-topic" value={form.topic} onChange={(e) => set({ topic: e.target.value })}>
              <option value="">Choose a topic…</option>
              {meta.topics.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="qz-diff">Level</label>
            <select id="qz-diff" value={form.difficulty} onChange={(e) => set({ difficulty: e.target.value })}>
              <option value="mixed">Easy and medium mix</option><option value="easy">Easy</option><option value="medium">Medium</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="qz-notes">Notes for the question model (optional), e.g. “focus on AVL rotations”</label>
          <input id="qz-notes" value={form.notes} maxLength={500} onChange={(e) => set({ notes: e.target.value })} />
        </div>
        <button className="primary" disabled={!form.topic || busy != null} onClick={generate}>
          {busy === 'generate' ? <span className="spin" /> : null} {form.questions.length ? `Regenerate all ${QUESTION_COUNT} questions` : `Generate ${QUESTION_COUNT} questions`}
        </button>
        {busy === 'generate' ? <span style={{ marginLeft: 10, color: 'var(--text-faint)', fontSize: 12.5 }}>The model is writing… this can take up to a minute.</span> : null}
      </div>

      <ErrorBox error={error} />

      {form.questions.map((q, i) => (
        <div className="card" key={i} style={{ marginBottom: 12 }}>
          <div className="row between" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Question {i + 1}</h3>
            <div className="row" style={{ gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>{QUESTION_MARKS} marks</span>
              <button className="sm ghost" disabled={busy != null} onClick={() => regenerateOne(i)}>
                {busy === i ? <span className="spin" /> : null} Regenerate
              </button>
            </div>
          </div>
          <div className="field">
            <label htmlFor={`qz-p-${i}`}>Question</label>
            <textarea id={`qz-p-${i}`} rows={2} value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor={`qz-a-${i}`}>Model answer (students see it after the quiz closes)</label>
            <textarea id={`qz-a-${i}`} rows={4} value={q.modelAnswer} onChange={(e) => setQ(i, { modelAnswer: e.target.value })} />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor={`qz-k-${i}`}>Key points the markers look for (one per line)</label>
            <textarea id={`qz-k-${i}`} rows={3} value={q.keyPoints} onChange={(e) => setQ(i, { keyPoints: e.target.value })} />
          </div>
        </div>
      ))}

      {form.questions.length ? (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="grid cols-2">
            <div className="field">
              <label htmlFor="qz-title">Title</label>
              <input id="qz-title" value={form.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="qz-th">Send to faculty review when the two models differ by more than (marks)</label>
              <input id="qz-th" type="number" min={0} max={QUESTION_MARKS} step={0.5} value={form.reviewThreshold} onChange={(e) => set({ reviewThreshold: e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="qz-desc">Instructions for students (optional)</label>
            <textarea id="qz-desc" rows={2} value={form.description} onChange={(e) => set({ description: e.target.value })} />
          </div>
          <div className="grid cols-2">
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="qz-due">Due (optional): closes automatically</label>
              <input id="qz-due" type="datetime-local" value={form.dueAt} onChange={(e) => set({ dueAt: e.target.value })} />
            </div>
            <div className="field" style={{ margin: 0 }}>
              <label htmlFor="qz-lim">Time limit in minutes (optional), from when each student starts</label>
              <input id="qz-lim" type="number" min={1} max={300} value={form.timeLimitMinutes} onChange={(e) => set({ timeLimitMinutes: e.target.value })} />
            </div>
          </div>
        </div>
      ) : null}

      {form.questions.length ? (
        <div className="card" style={{ position: 'sticky', bottom: 0 }}>
          {problems.length ? <ul style={{ margin: '0 0 10px', paddingLeft: 18, fontSize: 12.5, color: 'var(--warn)' }}>{problems.slice(0, 4).map((p) => <li key={p}>{p}</li>)}</ul> : null}
          <div className="row between">
            <span style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>{form.questions.length} questions · {total} marks</span>
            <div className="row">
              <button onClick={() => save('draft')} disabled={busy != null || problems.length > 0}>Save as draft</button>
              <button className="primary" onClick={() => save('open')} disabled={busy != null || problems.length > 0}>
                {busy === 'save' ? <span className="spin" /> : null} {editing && form.storedStatus === 'open' ? 'Save' : 'Save and open to class'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ==================================================================== *
 * Faculty: one quiz's results
 * ==================================================================== */

export function QuizResults() {
  const { id, quizId } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [due, setDue] = useState('');
  const [threshold, setThreshold] = useState('');
  const [tab, setTab] = useState('students');
  const [openStudent, setOpenStudent] = useState(null);

  const load = () => {
    api(`/classes/${id}/quizzes/${quizId}`)
      .then((r) => { setData(r); setDue(toLocalInput(r.quiz.dueAt)); setThreshold(String(r.quiz.reviewThreshold)); })
      .catch((e) => setError(e.message));
  };
  useEffect(load, [id, quizId]);
  useEffect(() => {
    if (!data || (data.quiz.status !== 'open' && !data.results.summary.beingMarked)) return undefined;
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.quiz.status, data?.results.summary.beingMarked]);

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={5} /></div>;

  const { quiz, questions, results } = data;
  const s = results.summary;
  const started = s.submitted + s.inProgress > 0;

  const patch = async (body, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setError(null);
    try { await api(`/classes/${id}/quizzes/${quizId}`, { method: 'PATCH', body }); load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete "${quiz.title}" and every answer to it? This cannot be undone.`)) return;
    try { await api(`/classes/${id}/quizzes/${quizId}`, { method: 'DELETE' }); navigate(`/classes/${id}/quizzes`); } catch (e) { setError(e.message); }
  };
  const exportCsv = () => downloadFile(`/classes/${id}/quizzes/${quizId}/results.csv`, `${quiz.title.replace(/[^a-z0-9]+/gi, '-')}.csv`).catch((e) => setError(e.message));
  const reopenBody = quiz.dueAt && new Date(quiz.dueAt) < new Date() ? { status: 'open', dueAt: null } : { status: 'open' };

  return (
    <div className="page" style={{ maxWidth: 1100 }}>
      <div className="page-head row between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div style={{ fontSize: 12.5, marginBottom: 4 }}><Link to={`/classes/${id}/quizzes`}>← Topic quizzes · {data.class.name}</Link></div>
          <h1>{quiz.title}</h1>
          <div style={{ fontSize: 12.5, marginBottom: 6 }}><Link to={`/classes/${id}/quizzes/${quizId}/proctor`}>● Live proctoring and recordings</Link></div>
          <p>
            <Pill>{quiz.topicName}</Pill> <Pill tone={STATUS_TONE[quiz.status]}>{quiz.status}</Pill>{' '}
            {questions.length} questions · {s.maxScore} marks · review when models differ by more than {quiz.reviewThreshold}
            {quiz.timeLimitMinutes ? ` · ${quiz.timeLimitMinutes} min limit` : ''}{quiz.dueAt ? ` · due ${fmtDateTime(quiz.dueAt)}` : ''}
          </p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {quiz.status === 'draft' ? <button className="primary" disabled={busy} onClick={() => patch({ status: 'open' })}>Open to class</button> : null}
          {quiz.status === 'open' ? <button disabled={busy} onClick={() => patch({ status: 'closed' }, 'Close the quiz now? Students who have not submitted no longer can, and those who have will see the model answers.')}>Close now</button> : null}
          {quiz.status === 'closed' ? <button disabled={busy} onClick={() => patch(reopenBody)}>Reopen</button> : null}
          {!started ? <Link className="btn" to={`/classes/${id}/quizzes/${quizId}/edit`}>Edit questions</Link> : null}
          {s.needsReview ? <Link className="btn" to="/faculty/review">Review ({s.needsReview})</Link> : null}
          <button onClick={exportCsv}>Export CSV</button>
          <button className="ghost" onClick={remove}>Delete</button>
        </div>
      </div>

      <ErrorBox error={error} />
      {quiz.status === 'draft' ? <div className="alert info" style={{ marginBottom: 14 }}>This quiz is a draft. Students can't see it until you open it.</div> : null}

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Submitted" value={`${s.submitted} / ${s.members}`} />
        <Stat label="Being marked" value={s.beingMarked} />
        <Stat label="Answers to review" value={s.needsReview} />
        <Stat label="Not started" value={s.notStarted} />
        <Stat label="Average (fully marked)" value={s.averagePercent == null ? '—' : `${s.averagePercent}%`} />
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="qr-due">Due date</label>
            <input id="qr-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <button className="sm" disabled={busy || due === toLocalInput(quiz.dueAt)} onClick={() => patch({ dueAt: fromLocalInput(due) })}>Save due date</button>
          <div className="field" style={{ margin: '0 0 0 18px' }}>
            <label htmlFor="qr-th">Review when models differ by more than</label>
            <input id="qr-th" type="number" min={0} max={QUESTION_MARKS} step={0.5} value={threshold} onChange={(e) => setThreshold(e.target.value)} style={{ width: 90 }} />
          </div>
          <button className="sm" disabled={busy || Number(threshold) === quiz.reviewThreshold} onClick={() => patch({ reviewThreshold: Number(threshold) })}>Apply threshold</button>
        </div>
      </div>

      <div className="row" style={{ gap: 6, marginBottom: 10 }} role="tablist">
        {[['students', 'Students'], ['questions', 'Questions']].map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`sm ${tab === k ? 'primary' : 'ghost'}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>

      {tab === 'students' ? (
        <div className="card">
          {results.students.length === 0 ? <Empty>No students in this class yet.</Empty> : (
            <div className="table-scroll">
              <table>
                <thead><tr><th>Student</th><th>Status</th><th>Marking</th><th>Score</th><th>Per question</th><th /></tr></thead>
                <tbody>
                  {results.students.map((st) => (
                    <StudentRow key={st.id} st={st} questions={questions} open={openStudent === st.id}
                      onToggle={() => setOpenStudent(openStudent === st.id ? null : st.id)}
                      classId={id} quizId={quizId} threshold={quiz.reviewThreshold} onChanged={load} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        questions.map((q, i) => {
          const pq = results.perQuestion[i];
          return (
            <div className="quiz-item" key={q.ordinal}>
              <div className="row" style={{ gap: 8, alignItems: 'flex-start', marginBottom: 8 }}>
                <span className="quiz-n">{q.ordinal}</span>
                <div style={{ flex: 1, fontWeight: 550, whiteSpace: 'pre-wrap' }}>{q.prompt}</div>
                <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>{q.marks} marks</span>
                {pq.averageMarks != null ? <Pill>avg {pq.averageMarks}</Pill> : null}
                {pq.needsReview ? <Pill tone="warn">{pq.needsReview} to review</Pill> : null}
              </div>
              <div className="quiz-why" style={{ whiteSpace: 'pre-wrap' }}><strong>Model answer:</strong> {q.modelAnswer}</div>
              {q.keyPoints.length ? <ul style={{ fontSize: 12.5, color: 'var(--text-dim)', margin: '6px 0 0' }}>{q.keyPoints.map((k) => <li key={k}>{k}</li>)}</ul> : null}
            </div>
          );
        })
      )}
    </div>
  );
}

function StudentRow({ st, questions, open, onToggle, classId, quizId, threshold, onChanged }) {
  const marking = st.gradingStatus ? MARKING[st.gradingStatus] : null;
  return (
    <>
      <tr>
        <td>
          <Link to={`/classes/${classId}/students/${st.id}`}>{st.name}</Link>
          <div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{st.srn ? `${st.srn} · ` : ''}{st.email}</div>
        </td>
        <td>
          <Pill tone={st.status === 'submitted' ? 'ok' : st.status === 'in_progress' ? 'warn' : ''}>{st.status.replace('_', ' ')}</Pill>
          {st.violations ? (
            <div style={{ marginTop: 4 }} title={(st.violationLog ?? []).map((v) => `${fmtDateTime(v.at)}: ${v.type.replace('_', ' ')}`).join('\n')}>
              <Pill tone={st.endedReason === 'proctor_violations' ? 'bad' : 'warn'}>
                {st.endedReason === 'proctor_violations' ? 'ended: left screen' : 'left screen'} {st.violations}×
              </Pill>
            </div>
          ) : null}
        </td>
        <td>{marking ? <Pill tone={marking.tone}>{marking.label}{st.needsReview ? ` (${st.needsReview})` : ''}</Pill> : '—'}</td>
        <td style={{ minWidth: 120 }}>
          {st.score != null ? (
            <><div style={{ fontSize: 12 }}>{fmtMarks(st.score)} / {st.maxScore} ({st.percent}%)</div><Meter value={st.percent} /></>
          ) : st.provisionalScore != null ? (
            <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>~{fmtMarks(st.provisionalScore)} / {st.maxScore} so far</span>
          ) : '—'}
        </td>
        <td>
          <div className="row" style={{ gap: 3, flexWrap: 'wrap' }}>
            {st.perQuestion.map((a) => (
              <span key={a.ordinal} className="mono" title={`Q${a.ordinal}: ${ANSWER_STATUS[a.status]?.label ?? a.status}`}
                style={{
                  fontSize: 11, padding: '1px 5px', borderRadius: 4,
                  background: a.status === 'needs_review' || a.status === 'error' ? 'var(--warn-bg)' : a.finalScore != null ? 'var(--ok-bg)' : 'var(--bg-elev-2)',
                  color: a.status === 'needs_review' || a.status === 'error' ? 'var(--warn)' : a.finalScore != null ? 'var(--ok)' : 'var(--text-faint)',
                }}>
                Q{a.ordinal}:{a.finalScore != null ? fmtMarks(a.finalScore) : a.status === 'needs_review' ? '?' : '…'}
              </span>
            ))}
          </div>
        </td>
        <td style={{ textAlign: 'right' }}>{st.status === 'submitted' ? <button className="sm ghost" onClick={onToggle}>{open ? 'Hide' : 'Answers'}</button> : null}</td>
      </tr>
      {open ? (
        <tr><td colSpan={6} style={{ background: 'var(--bg)' }}>
          <StudentAnswers classId={classId} quizId={quizId} userId={st.id} questions={questions} threshold={threshold} onChanged={onChanged} />
        </td></tr>
      ) : null}
    </>
  );
}

function StudentAnswers({ classId, quizId, userId, threshold, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = () => { api(`/classes/${classId}/quizzes/${quizId}/students/${userId}`).then(setData).catch((e) => setError(e.message)); };
  useEffect(() => { load(); }, [classId, quizId, userId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading rows={2} />;
  return (
    <div style={{ padding: '8px 4px' }}>
      {data.questions.map((q) => (
        <div className="quiz-item" key={q.ordinal}>
          <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <span className="quiz-n">{q.ordinal}</span>
            <div style={{ flex: 1, fontWeight: 550 }}>{q.prompt}</div>
          </div>
          <div style={{ whiteSpace: 'pre-wrap', margin: '8px 0', padding: 10, background: 'var(--bg-elev)', borderRadius: 8, fontSize: 13.5 }}>
            {q.result?.answer || <span style={{ color: 'var(--text-faint)' }}>(no answer)</span>}
          </div>
          <AnswerMarks r={q.result} threshold={threshold} />
          {q.result ? <ReviewControls answer={q.result} onDone={() => { load(); onChanged(); }} /> : null}
        </div>
      ))}
    </div>
  );
}

function ReviewControls({ answer, onDone }) {
  const [score, setScore] = useState(answer.finalScore ?? answer.average ?? '');
  const [comment, setComment] = useState(answer.reviewComment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pending = answer.status === 'queued' || answer.status === 'grading';
  const save = async () => {
    setBusy(true); setError(null);
    try { await api(`/class-quizzes/answers/${answer.id}/review`, { method: 'POST', body: { score: Number(score), comment } }); onDone(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const regrade = async () => {
    setBusy(true); setError(null);
    try { await api(`/class-quizzes/answers/${answer.id}/regrade`, { method: 'POST', body: {} }); onDone(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div style={{ marginTop: 10 }}>
      <ErrorBox error={error} />
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div className="field" style={{ margin: 0 }}>
          <label>Final mark (out of {answer.maxMarks})</label>
          <input type="number" min={0} max={answer.maxMarks} step={0.5} value={score} onChange={(e) => setScore(e.target.value)} style={{ width: 90 }} disabled={pending} />
        </div>
        <div className="field" style={{ margin: 0, flex: 1, minWidth: 220 }}>
          <label>Comment for the student (optional)</label>
          <input value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} disabled={pending} />
        </div>
        <button className="sm primary" disabled={busy || pending || score === ''} onClick={save}>
          {answer.status === 'needs_review' || answer.status === 'error' ? 'Set final mark' : 'Override mark'}
        </button>
        <button className="sm ghost" disabled={busy || pending} onClick={regrade}>Ask the models again</button>
      </div>
    </div>
  );
}

/* ==================================================================== *
 * Faculty: review queue across all their classes
 * ==================================================================== */

export function ReviewQueue() {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const load = () => { api('/class-quizzes/review').then((r) => setItems(r.items)).catch((e) => setError(e.message)); };
  useEffect(() => { load(); }, []);

  if (error && !items) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!items) return <div className="page"><Loading rows={4} /></div>;

  return (
    <div className="page" style={{ maxWidth: 1000 }}>
      <div className="page-head">
        <h1>AI marking review</h1>
        <p>Answers where the two grading models disagreed by more than the quiz's threshold, or where marking failed. Your mark becomes the final one.</p>
      </div>
      {items.length === 0 ? (
        <div className="card"><Empty>Nothing to review. The models agreed on every answer so far.</Empty></div>
      ) : items.map((it) => (
        <div className="card" key={it.id} style={{ marginBottom: 14 }}>
          <div className="row between" style={{ marginBottom: 6 }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>
              <Link to={`/classes/${it.class.id}/quizzes/${it.quiz.id}`}>{it.quiz.title}</Link> · {it.class.name} · <Pill>{it.quiz.topicName}</Pill>
            </div>
            <div style={{ fontSize: 13 }}><strong>{it.student.name}</strong>{it.student.srn ? <span className="mono" style={{ color: 'var(--text-faint)' }}> {it.student.srn}</span> : null}</div>
          </div>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>Q{it.ordinal}. {it.question.prompt}</div>
          <details style={{ marginBottom: 8 }}>
            <summary style={{ cursor: 'pointer', color: 'var(--text-dim)', fontSize: 12.5 }}>Model answer and key points</summary>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, margin: '6px 0' }}>{it.question.modelAnswer}</div>
            <ul style={{ fontSize: 12.5, margin: 0 }}>{it.question.keyPoints.map((k) => <li key={k}>{k}</li>)}</ul>
          </details>
          <div style={{ whiteSpace: 'pre-wrap', padding: 10, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 13.5 }}>{it.answer}</div>
          {it.lastError ? <div className="alert warn" style={{ marginTop: 8 }}>Marking failed: {it.lastError}</div> : null}
          <AnswerMarks r={it} threshold={it.quiz.reviewThreshold} />
          <ReviewControls answer={it} onDone={load} />
        </div>
      ))}
    </div>
  );
}

/* ==================================================================== *
 * Students
 * ==================================================================== */

function studentState(q) {
  const a = q.attempt;
  if (a?.submittedAt) {
    if (a.gradingStatus === 'graded') return { tone: 'ok', label: 'marked' };
    if (a.gradingStatus === 'needs_review') return { tone: 'warn', label: 'faculty review' };
    return { tone: 'info', label: 'being marked' };
  }
  if (q.status === 'closed') return { tone: 'bad', label: 'missed' };
  if (a) return { tone: 'warn', label: 'in progress' };
  return { tone: 'info', label: 'to do' };
}

export function MyQuizzes() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = () => { api('/class-quizzes/mine').then(setData).catch((e) => setError(e.message)); };
  useEffect(() => { load(); }, []);

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={4} /></div>;

  const todo = data.quizzes.filter((q) => q.status === 'open' && !q.attempt?.submittedAt);
  const topics = [...new Map(data.quizzes.map((q) => [q.topic, q.topicName])).entries()];

  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <h1>Class quizzes</h1>
        <p>Written-answer quizzes from your faculty, by topic. Two AI models mark each answer; you see both marks and their average. If they disagree a lot, your faculty decides the mark.</p>
      </div>
      {data.quizzes.length === 0 ? (
        <div className="card"><Empty action={<Link to="/classes">Go to My classes</Link>}>No quizzes yet.</Empty></div>
      ) : (
        <>
          {todo.length ? (
            <div className="alert info" style={{ marginBottom: 14 }}>
              <strong>{todo.length} quiz{todo.length === 1 ? '' : 'zes'} waiting for you: </strong>
              {todo.map((q, i) => <span key={q.id}>{i ? ', ' : ''}<Link to={`/quizzes/${q.classId}/${q.id}`}>{q.title}</Link>{q.dueAt ? ` (due ${fmtDateTime(q.dueAt)})` : ''}</span>)}
            </div>
          ) : null}
          {topics.map(([slug, name]) => (
            <div className="card" key={slug} style={{ marginBottom: 12 }}>
              <h3>{name}</h3>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Quiz</th><th>Questions</th><th>Due</th><th>Status</th><th>Score</th><th /></tr></thead>
                  <tbody>
                    {data.quizzes.filter((q) => q.topic === slug).map((q) => {
                      const st = studentState(q);
                      const canTake = q.status === 'open' && !q.attempt?.submittedAt;
                      return (
                        <tr key={q.id}>
                          <td>{q.title}<div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>{q.className}</div></td>
                          <td>{q.questionCount}{q.timeLimitMinutes ? <span style={{ color: 'var(--text-faint)' }}> · {q.timeLimitMinutes} min</span> : null}</td>
                          <td>{q.dueAt ? fmtDateTime(q.dueAt) : '—'}</td>
                          <td><Pill tone={st.tone}>{st.label}</Pill></td>
                          <td>{q.attempt?.score != null ? `${fmtMarks(q.attempt.score)} / ${q.attempt.maxScore}` : '—'}</td>
                          <td style={{ textAlign: 'right' }}>
                            <Link className={`btn sm ${canTake ? 'primary' : 'ghost'}`} to={`/quizzes/${q.classId}/${q.id}`}>{canTake ? (q.attempt ? 'Continue' : 'Take quiz') : 'View'}</Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

const words = (t) => String(t ?? '').trim().split(/\s+/).filter(Boolean).length;
function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const m = Math.floor(ms / 60000);
  const s = Math.round((ms % 60000) / 1000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : m ? `${m} min ${s} s` : `${s} s`;
}

/**
 * The student's evaluation once they have submitted: totals, how long they
 * took, how they compare with the class, and a matrix of both models' marks
 * for every question.
 */
function QuizEvaluation({ data }) {
  const { attempt, quiz } = data;
  const rows = (data.questions ?? []).filter((q) => q.result);
  if (!attempt?.submittedAt || rows.length === 0) return null;
  const max = attempt.maxScore ?? quiz.maxScore;
  const marked = rows.filter((q) => q.result.finalScore != null).length;
  const withFaculty = rows.filter((q) => ['needs_review', 'error'].includes(q.result.status)).length;
  const provisional = rows.reduce((t, q) => t + (q.result.finalScore ?? q.result.average ?? 0), 0);
  const score = attempt.score ?? null;
  const percent = score != null && max ? Math.round((score / max) * 1000) / 10 : null;
  const cs = data.classStats;
  const sum = (pick) => { const v = rows.map((q) => pick(q.result)); return v.some((x) => x == null) ? null : v.reduce((t, x) => t + x, 0); };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>Your evaluation</h3>
      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Score" value={score != null ? `${fmtMarks(score)} / ${max}` : `~${fmtMarks(provisional)} / ${max}`} hint={score != null ? 'final' : 'so far: not final yet'} />
        <Stat label="Percent" value={percent != null ? `${percent}%` : '—'} hint={percent == null ? 'once every answer is marked' : undefined} />
        <Stat label="Marked" value={`${marked} / ${rows.length}`} hint={withFaculty ? `${withFaculty} with your faculty` : 'questions with a final mark'} />
        <Stat label="Time taken" value={fmtDuration(new Date(attempt.submittedAt) - new Date(attempt.startedAt))} hint={attempt.endedReason === 'proctor_violations' ? 'ended by proctoring' : 'start to submit'} />
        <Stat label="Class average" value={cs?.averagePercent != null ? `${cs.averagePercent}%` : '—'}
          hint={cs?.averagePercent != null ? `best ${cs.bestPercent}% · ${cs.marked} marked` : `shown once ${cs?.minimum ?? 3} classmates are marked`} />
      </div>

      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Q</th><th scope="col">Words</th><th scope="col">Model A</th><th scope="col">Model B</th>
              <th scope="col">Gap</th><th scope="col">Average</th><th scope="col">Final</th><th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((q) => {
              const a = q.result;
              const st = ANSWER_STATUS[a.status] ?? { tone: '', label: a.status };
              const pct = a.finalScore != null && a.maxMarks ? Math.round((a.finalScore / a.maxMarks) * 100) : null;
              return (
                <tr key={q.ordinal}>
                  <td className="mono">Q{q.number ?? q.ordinal}</td>
                  <td className="mono">{words(a.answer)}</td>
                  <td className="mono">{a.graderA ? fmtMarks(a.graderA.score) : '…'}</td>
                  <td className="mono">{a.graderB ? fmtMarks(a.graderB.score) : '…'}</td>
                  <td className="mono">{a.difference != null ? fmtMarks(a.difference) : '—'}</td>
                  <td className="mono">{fmtMarks(a.average)}</td>
                  <td style={{ minWidth: 110 }}>
                    <span className="mono" style={{ fontWeight: 700 }}>{a.finalScore != null ? `${fmtMarks(a.finalScore)} / ${a.maxMarks}` : 'pending'}</span>
                    {pct != null ? <Meter value={pct} /> : null}
                  </td>
                  <td><Pill tone={st.tone}>{st.label}</Pill></td>
                </tr>
              );
            })}
            <tr style={{ fontWeight: 700 }}>
              <td>Total</td>
              <td className="mono">{rows.reduce((t, q) => t + words(q.result.answer), 0)}</td>
              <td className="mono">{fmtMarks(sum((a) => a.graderA?.score ?? null))}</td>
              <td className="mono">{fmtMarks(sum((a) => a.graderB?.score ?? null))}</td>
              <td />
              <td className="mono">{fmtMarks(sum((a) => a.average ?? null))}</td>
              <td className="mono">{score != null ? `${fmtMarks(score)} / ${max}` : 'pending'}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </div>
      <div className="card-sub" style={{ margin: '10px 0 0' }}>
        Each answer is marked by two AI models out of {rows[0]?.result.maxMarks ?? 3}; the final mark is their average, unless they differ by more than {quiz.reviewThreshold} marks, when your faculty sets it.
        {(attempt.violations ?? 0) > 0 ? ` You left the quiz screen ${attempt.violations} time${attempt.violations === 1 ? '' : 's'}; your faculty can see this.` : ''}
        {data.modelAnswersRevealed ? '' : ' Model answers and key points appear below once the quiz closes.'}
        {' '}Each model's feedback is under your answers below.
      </div>
    </div>
  );
}

const VIOLATION_TEXT = {
  tab_hidden: 'You switched to another tab or app.',
  window_blur: 'You moved to another window.',
  fullscreen_lost: 'You left full screen.',
};

/**
 * Taking a quiz, proctored: full screen, no copy/paste/right-click, and every
 * time the student leaves the quiz screen it is reported. Two warnings; the
 * third hands the quiz in with what they had written. A web page can only
 * detect a tab switch, never prevent it, so this is a deterrent with a record
 * faculty can see, not a sandbox.
 */
export function TakeQuiz() {
  const { classId, quizId } = useParams();
  const draftKey = `aca.dquiz.${quizId}`;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [answers, setAnswers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState(null); // { tone, text }
  const submittedRef = useRef(false);
  const answersRef = useRef(answers);
  answersRef.current = answers;
  const dataRef = useRef(data);
  dataRef.current = data;

  const accept = (r) => {
    setData(r);
    if (r.questions && !r.attempt?.submittedAt) {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(draftKey) ?? 'null'); } catch { /* ignore */ }
      const fromServer = r.questions.map((q) => r.attempt?.draft?.[q.ordinal] ?? '');
      setAnswers((prev) => (prev.length === r.questions.length ? prev
        : Array.isArray(saved) && saved.length === r.questions.length ? saved : fromServer));
    }
  };
  const load = () => { api(`/classes/${classId}/quizzes/${quizId}`).then(accept).catch((e) => setError(e.message)); };
  useEffect(() => { load(); }, [classId, quizId]); // eslint-disable-line react-hooks/exhaustive-deps

  const submitted = Boolean(data?.attempt?.submittedAt);
  const taking = Boolean(data && data.questions && !submitted && data.quiz.status === 'open');
  // Live camera + microphone proctoring, when faculty switched it on for this quiz.
  // `payload` and `finish` are defined further down; they are only called later, never during render.
  const proctor = useProctoring({
    kind: 'quiz',
    publicId: quizId,
    enabled: true,
    active: taking,
    getAnswers: () => payload(),
    onTerminated: (r) => finish(r.view, {
      tone: 'bad',
      text: 'Your quiz was ended by proctoring and your answers so far were handed in. You can ask your instructor to review it below.',
    }),
  });
  const deadline = data?.attempt?.deadline ?? (data && !data.attempt ? data.quiz.dueAt : null) ?? null;
  const secondsLeft = deadline ? Math.round((new Date(deadline).getTime() - now) / 1000) : null;

  /** Answers against each question's own number (students see their own shuffled order). */
  const payload = () => (dataRef.current?.questions ?? []).map((q, i) => ({ ordinal: q.ordinal, answer: answersRef.current[i] ?? '' }));

  // Countdown while answering; poll while the models are marking.
  useEffect(() => {
    if (taking && deadline) { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }
    if (submitted && data?.attempt?.gradingStatus === 'grading') { const t = setInterval(load, 4000); return () => clearInterval(t); }
    return undefined;
  }, [taking, deadline, submitted, data?.attempt?.gradingStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep a copy of the answers on the server, so a quiz handed in by
  // proctoring (or after a crash) is marked on what was written.
  useEffect(() => {
    if (!taking) return undefined;
    const t = setTimeout(() => {
      api(`/classes/${classId}/quizzes/${quizId}/draft`, { method: 'POST', body: { answers: payload() } }).catch(() => {});
    }, 2500);
    return () => clearTimeout(t);
  }, [answers, taking]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (view, message) => {
    submittedRef.current = true;
    localStorage.removeItem(draftKey);
    setConfirming(false);
    accept(view);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (message) setNotice(message);
  };

  const onViolation = async (type) => {
    if (submittedRef.current) return;
    setNotice({ tone: 'warn', text: `${VIOLATION_TEXT[type] ?? 'You left the quiz screen.'} This has been recorded.` });
    try {
      const r = await api(`/classes/${classId}/quizzes/${quizId}/violation`, { method: 'POST', body: { type, answers: payload() } });
      if (r.terminated) {
        finish(r.view, { tone: 'bad', text: `You left the quiz screen ${r.max} times, so your quiz was handed in with the answers you had written.` });
        return;
      }
      if (!r.counted) return;
      setData((d) => (d?.attempt ? { ...d, attempt: { ...d.attempt, violations: r.count } } : d));
      setNotice({
        tone: 'warn',
        text: r.warningsLeft === 1
          ? `${VIOLATION_TEXT[type] ?? 'You left the quiz screen.'} Final warning: leaving the quiz screen once more hands your quiz in.`
          : `${VIOLATION_TEXT[type] ?? 'You left the quiz screen.'} Warning ${r.count} of ${r.max - 1}.`,
      });
    } catch { /* best-effort: never break the page the student is writing on */ }
  };
  const { fullscreen, enterFullscreen, blockedHint } = useExamLockdown({ active: taking, onExit: () => {}, onViolation });
  const fsSupported = typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);
  const outOfFullscreen = taking && fsSupported && !fullscreen;

  const write = (i, text) => setAnswers((prev) => {
    const next = prev.map((a, j) => (j === i ? text : a));
    try { localStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  });

  const submit = async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setBusy(true); setError(null);
    try {
      finish(await api(`/classes/${classId}/quizzes/${quizId}/submit`, { method: 'POST', body: { answers: payload() } }));
    } catch (e) {
      submittedRef.current = false;
      setError(e.message);
    } finally { setBusy(false); }
  };
  useEffect(() => {
    if (taking && secondsLeft != null && secondsLeft <= 0 && !submittedRef.current) submit();
  }, [taking, secondsLeft]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    setBusy(true); setError(null);
    // Full screen must be requested straight from the click.
    const fsPromise = enterFullscreen();
    try {
      await fsPromise;
      accept(await api(`/classes/${classId}/quizzes/${quizId}/start`, { method: 'POST', body: {} }));
    } catch (e) {
      setError(e.message);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    } finally { setBusy(false); }
  };

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={4} /></div>;
  const { quiz, attempt } = data;
  const marking = attempt?.gradingStatus ? MARKING[attempt.gradingStatus] : null;
  const maxViolations = data.proctoring?.maxViolations ?? 3;
  const blank = answers.filter((a) => !String(a ?? '').trim()).length;

  return (
    <div className="page" style={{ maxWidth: 900 }}>
      {proctor.gate}
      {proctor.badge}
      {proctor.warningBanner}
      {proctor.debugPanel}
      {taking ? (
        <div className="card" style={{ position: 'sticky', top: 0, zIndex: 5, marginBottom: 12, padding: '10px 14px' }}>
          <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5 }}>
              <strong>Proctored quiz.</strong> Stay in full screen; copy, paste and right-click are off; leaving this screen is recorded.
            </span>
            <span className="row" style={{ gap: 10 }}>
              <Pill tone={(attempt?.violations ?? 0) > 0 ? 'warn' : 'ok'}>left screen {attempt?.violations ?? 0} / {maxViolations - 1} warnings</Pill>
              {proctor.faults ? <Pill tone={proctor.faults.count >= proctor.faults.max - 1 ? 'bad' : 'warn'}>camera faults {proctor.faults.count} / {proctor.faults.max}</Pill> : null}
              {secondsLeft != null ? <span className="mono" style={{ fontWeight: 700, color: secondsLeft < 60 ? 'var(--bad)' : undefined }}>{fmtClock(secondsLeft)}</span> : null}
            </span>
          </div>
          {blockedHint ? <div style={{ fontSize: 12, color: 'var(--warn)', marginTop: 6 }}>{blockedHint}</div> : null}
        </div>
      ) : null}

      <div className="page-head">
        {taking ? null : <div style={{ fontSize: 12.5, marginBottom: 4 }}><Link to="/quizzes">← Class quizzes</Link></div>}
        <h1>{quiz.title}</h1>
        <p><Pill>{quiz.topicName}</Pill> {data.class.name} · {quiz.questionCount} questions · {quiz.maxScore} marks
          {quiz.timeLimitMinutes ? ` · ${quiz.timeLimitMinutes} min limit` : ''}{quiz.dueAt ? ` · due ${fmtDateTime(quiz.dueAt)}` : ''}</p>
        {quiz.description ? <p style={{ whiteSpace: 'pre-wrap' }}>{quiz.description}</p> : null}
      </div>
      <ErrorBox error={error} />
      {notice ? (
        <div className={`alert ${notice.tone === 'bad' ? 'error' : 'warn'}`} role="alert" style={{ marginBottom: 14 }}>
          {notice.text} {taking ? <button className="sm ghost" onClick={() => setNotice(null)}>OK</button> : null}
        </div>
      ) : null}

      {submitted && attempt.endedReason === 'proctor_ai' ? (
        <AppealPanel
          quizId={quizId}
          onReopened={async () => {
            // The server reopened the attempt: refresh the camera status (the session is live again), then the quiz.
            submittedRef.current = false;
            await proctor.refresh();
            load();
          }}
        />
      ) : null}

      {submitted ? (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="row between">
            <div>
              <h3 style={{ margin: 0 }}>{attempt.score != null ? `Your score: ${fmtMarks(attempt.score)} / ${attempt.maxScore}` : 'Your answers are in'}</h3>
              <div className="card-sub" style={{ margin: '4px 0 0' }}>
                Submitted {fmtDateTime(attempt.submittedAt)}
                {attempt.endedReason === 'proctor_violations' ? ' · handed in automatically after leaving the quiz screen' : ''}
                {attempt.endedReason === 'proctor_ai' ? ' · ended automatically by camera proctoring' : ''}
              </div>
            </div>
            {marking ? <Pill tone={marking.tone}>{marking.label}</Pill> : null}
          </div>
          {attempt.gradingStatus === 'grading' ? <div className="card-sub" style={{ margin: '10px 0 0' }}><span className="spin" /> Two AI models are marking your answers. This page updates by itself.</div> : null}
          {attempt.gradingStatus === 'needs_review' ? <div className="card-sub" style={{ margin: '10px 0 0' }}>The models disagreed on some answers, so your faculty will set those marks. Your total appears once they have.</div> : null}
        </div>
      ) : null}
      {submitted ? <QuizEvaluation data={data} /> : null}
      {submitted ? null : quiz.status === 'closed' ? (
        <div className="alert warn" style={{ marginBottom: 14 }}>This quiz has closed{attempt ? '' : ' and you did not take it'}.</div>
      ) : !data.questions ? (
        <div className="card">
          <h3>Before you start</h3>
          <ul style={{ lineHeight: 1.7, paddingLeft: 18, margin: '0 0 12px' }}>
            <li>The quiz opens in <strong>full screen</strong> and stays proctored until you submit.</li>
            <li><strong>Copy, paste, cut and right-click are disabled.</strong> Write your answers yourself.</li>
            <li>Switching tab or app, moving to another window or leaving full screen is <strong>recorded and shown to your faculty</strong>.
              You get {maxViolations - 1} warnings; the {maxViolations === 3 ? 'third' : `${maxViolations}th`} time, your quiz is handed in with what you have written.</li>
            {quiz.timeLimitMinutes ? <li>You'll have <strong>{quiz.timeLimitMinutes} minutes</strong> from when you press Start; answers are handed in automatically when time runs out.</li> : null}
            <li>You can submit only once.</li>
          </ul>
          <button className="primary" onClick={() => proctor.guard(start)} disabled={busy}>{busy ? <span className="spin" /> : null} Start quiz in full screen</button>
        </div>
      ) : null}

      {outOfFullscreen ? (
        <div className="card" style={{ marginBottom: 14, textAlign: 'center', padding: 28 }}>
          <h3>You're out of full screen</h3>
          <div className="card-sub">The questions are hidden until you return. Leaving full screen was recorded.</div>
          <button className="primary" onClick={() => { enterFullscreen(); }}>Return to full screen</button>
        </div>
      ) : data.questions ? data.questions.map((q, i) => (
        <div className="quiz-item" key={q.ordinal}>
          <div className="row" style={{ gap: 8, alignItems: 'flex-start', marginBottom: 8 }}>
            <span className="quiz-n">{q.number ?? q.ordinal}</span>
            <div style={{ flex: 1, fontWeight: 550, whiteSpace: 'pre-wrap', userSelect: taking ? 'none' : undefined }}>{q.prompt}</div>
            <span style={{ fontSize: 12, color: 'var(--text-faint)' }}>{q.marks} marks</span>
          </div>
          {taking ? (
            <>
              <textarea rows={6} maxLength={6000} value={answers[i] ?? ''} onChange={(e) => write(i, e.target.value)}
                placeholder="Write your answer in plain text." aria-label={`Answer to question ${q.number ?? q.ordinal}`}
                spellCheck={false} autoComplete="off" />
              <div style={{ textAlign: 'right', fontSize: 11.5, color: 'var(--text-faint)' }}>{(answers[i] ?? '').trim().split(/\s+/).filter(Boolean).length} words</div>
            </>
          ) : q.result ? (
            <>
              <div style={{ whiteSpace: 'pre-wrap', padding: 10, background: 'var(--bg-elev)', borderRadius: 8, fontSize: 13.5 }}>
                {q.result.answer || <span style={{ color: 'var(--text-faint)' }}>(no answer)</span>}
              </div>
              <AnswerMarks r={q.result} />
            </>
          ) : null}
          {data.modelAnswersRevealed && q.modelAnswer ? (
            <div className="quiz-why" style={{ whiteSpace: 'pre-wrap' }}>
              <strong>Model answer:</strong> {q.modelAnswer}
              {q.keyPoints?.length ? <ul style={{ margin: '6px 0 0' }}>{q.keyPoints.map((k) => <li key={k}>{k}</li>)}</ul> : null}
            </div>
          ) : null}
        </div>
      )) : null}

      {taking && !outOfFullscreen ? (
        <div className="card" style={{ position: 'sticky', bottom: 0 }}>
          {confirming ? (
            <div className="row between" style={{ gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13 }}>
                {blank ? `${blank} question${blank === 1 ? ' is' : 's are'} unanswered and will get 0. ` : ''}Submit now? You can't change your answers afterwards.
              </span>
              <span className="row">
                <button onClick={() => setConfirming(false)} disabled={busy}>Keep writing</button>
                <button className="primary" onClick={submit} disabled={busy}>{busy ? <span className="spin" /> : null} Submit</button>
              </span>
            </div>
          ) : (
            <div className="row between">
              <span style={{ fontSize: 13 }}>{answers.filter((a) => String(a ?? '').trim()).length} of {data.questions.length} answered</span>
              <button className="primary" onClick={() => setConfirming(true)} disabled={busy}>Submit answers</button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
