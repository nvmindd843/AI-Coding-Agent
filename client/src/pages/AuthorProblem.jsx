import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import CodeEditor from '../CodeEditor.jsx';
import { api } from '../api.js';
import { Pill, Empty, ErrorBox, Loading, TOPIC_LABEL, fmtDate } from '../ui.jsx';

const DIFFICULTIES = ['easy', 'medium', 'hard'];

const emptyTest = (hidden) => ({ key: Math.random().toString(36).slice(2), input: '', hidden, explanation: '' });

const EMPTY_DRAFT = () => ({
  title: '',
  statement: '',
  inputFormat: '',
  outputFormat: '',
  constraints: [''],
  topic: '',
  difficulty: 'easy',
  timeComplexity: '',
  spaceComplexity: '',
  referenceLanguage: 'python',
  referenceCode: '',
  tests: [emptyTest(false), emptyTest(false), emptyTest(true), emptyTest(true)],
});

/**
 * Instructor-authored problems.
 *
 * No test generator to write: supply a correct reference solution and a
 * handful of inputs, and every expected output is derived by running that
 * solution — never typed in here. The reference runs twice on submission, so
 * a crash or non-deterministic output is caught before the problem is saved,
 * not discovered by a student later.
 *
 * A newly authored problem is private to its author until attached to a
 * class, which happens from this same page once it exists.
 */
export default function AuthorProblem() {
  const [problems, setProblems] = useState(null);
  const [classes, setClasses] = useState(null);
  const [meta, setMeta] = useState(null);
  const [languages, setLanguages] = useState([]);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [justCreated, setJustCreated] = useState(null);

  const load = () => {
    setError(null);
    api('/questions/authored').then((r) => setProblems(r.problems)).catch((e) => setError(e.message));
    api('/classes').then((r) => setClasses(r.teaching)).catch(() => {});
  };
  useEffect(load, []);
  useEffect(() => {
    api('/meta').then(setMeta).catch(() => {});
    api('/code/languages').then((r) => setLanguages(r.languages)).catch(() => {});
  }, []);

  if (error && !problems) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!problems) return <div className="page"><Loading rows={3} /></div>;

  return (
    <div className="page" style={{ maxWidth: 1040 }}>
      <div className="page-head row between" style={{ alignItems: 'flex-start' }}>
        <div>
          <h1>Author a problem</h1>
          <p>
            Write a correct reference solution and a few test cases. Every expected output is derived
            by running that solution — nothing here is typed in by hand. A new problem is private to
            you until you attach it to a class.
          </p>
        </div>
        <button className="primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Cancel' : 'New problem'}
        </button>
      </div>

      {showForm ? (
        <DraftForm
          meta={meta}
          languages={languages}
          onCreated={(q) => {
            setShowForm(false);
            setJustCreated(q);
            load();
          }}
        />
      ) : null}

      {justCreated ? (
        <div className="alert" style={{ marginBottom: 14 }}>
          <strong>{justCreated.title}</strong> was authored successfully ({justCreated.hiddenTestCount + justCreated.visibleTests.length} test
          cases, {justCreated.visibleTests.length} visible). Attach it to a class below to let students see it.
        </div>
      ) : null}

      <div className="card">
        <h3>Your problems</h3>
        {problems.length === 0 ? (
          <Empty>Nothing authored yet. Click “New problem” to write your first one.</Empty>
        ) : (
          <table>
            <thead>
              <tr><th>Problem</th><th>Topic</th><th>Difficulty</th><th>Tests</th><th>Attached to</th><th>Public link</th><th>Created</th><th /></tr>
            </thead>
            <tbody>
              {problems.map((p) => (
                <ProblemRow key={p.id} p={p} classes={classes} onChange={load} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function ProblemRow({ p, classes, onChange }) {
  const [picked, setPicked] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [shareBusy, setShareBusy] = useState(false);

  const attachedIds = new Set(p.classes.map((c) => c.id));
  const available = (classes ?? []).filter((c) => !attachedIds.has(c.id));

  const attach = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/classes/${picked}/problems`, {
        method: 'POST',
        body: { questionId: p.id, dueAt: dueAt ? new Date(dueAt).toISOString() : undefined },
      });
      setPicked('');
      setDueAt('');
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const detach = async (classId) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/classes/${classId}/problems/${p.id}`, { method: 'DELETE' });
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const changeDueDate = async (classId, nextLocalValue) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/classes/${classId}/problems/${p.id}`, {
        method: 'PATCH',
        body: { dueAt: nextLocalValue ? new Date(nextLocalValue).toISOString() : null },
      });
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const changeTimedMinutes = async (classId, nextValue) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/classes/${classId}/problems/${p.id}`, {
        method: 'PATCH',
        body: { timedMinutes: nextValue ? Number(nextValue) : null },
      });
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const togglePublic = async () => {
    setShareBusy(true);
    setError(null);
    try {
      await api(`/questions/${p.id}/visibility`, { method: 'PATCH', body: { isPublic: !p.isPublic } });
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setShareBusy(false);
    }
  };

  const shareLink = `${window.location.origin}/practice/${p.id}`;
  const [copied, setCopied] = useState(false);
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard permission denied — the link is still shown to copy by hand */
    }
  };

  return (
    <tr>
      <td><Link to={`/practice/${p.id}`}>{p.title}</Link></td>
      <td><Pill>{TOPIC_LABEL(p.topic)}</Pill></td>
      <td>
        <Pill tone={p.difficulty}>{p.difficulty}</Pill>
        {p.calibration?.flag ? (
          <div
            title={p.calibration.flag.message}
            style={{ marginTop: 4, fontSize: 11, color: 'var(--warn, #b45309)', cursor: 'help' }}
          >
            ⚠ may be mislabeled
          </div>
        ) : p.calibration?.attempted ? (
          <div style={{ marginTop: 4, fontSize: 11, color: 'var(--text-faint)' }}>
            {p.calibration.solveRate}% solve rate ({p.calibration.attempted})
          </div>
        ) : null}
      </td>
      <td>{p.visibleCount} visible / {p.testCount} total</td>
      <td style={{ minWidth: 260 }}>
        {p.classes.length === 0 ? (
          <span style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>not attached — private to you</span>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {p.classes.map((c) => (
              <div key={c.id} className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {c.name}
                  <button className="pill-x" title={`Detach from ${c.name}`} disabled={busy} onClick={() => detach(c.id)}>×</button>
                </span>
                <Link to={`/classes/${c.id}/assignments/${p.id}`} style={{ fontSize: 11.5 }}>
                  completion
                </Link>
                <input
                  type="datetime-local"
                  className="mono"
                  style={{ fontSize: 11.5, padding: '2px 5px', width: 160 }}
                  defaultValue={c.dueAt ? c.dueAt.slice(0, 16) : ''}
                  onBlur={(e) => {
                    if (e.target.value !== (c.dueAt ? c.dueAt.slice(0, 16) : '')) changeDueDate(c.id, e.target.value);
                  }}
                  title="Due date (leave blank for none)"
                />
                <input
                  type="number"
                  min={1}
                  max={480}
                  className="mono"
                  placeholder="min"
                  style={{ fontSize: 11.5, padding: '2px 5px', width: 60 }}
                  defaultValue={c.timedMinutes ?? ''}
                  onBlur={(e) => {
                    if (Number(e.target.value || 0) !== (c.timedMinutes ?? 0)) changeTimedMinutes(c.id, e.target.value);
                  }}
                  title="Timed window in minutes once the student starts it (blank = untimed)"
                />
              </div>
            ))}
          </div>
        )}
        <ErrorBox error={error} />
        {available.length > 0 ? (
          <div className="row" style={{ marginTop: 6, gap: 6, flexWrap: 'wrap' }}>
            <select value={picked} onChange={(e) => setPicked(e.target.value)} style={{ width: 'auto', fontSize: 12.5 }}>
              <option value="">Attach to class…</option>
              {available.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input
              type="datetime-local"
              className="mono"
              style={{ fontSize: 11.5, padding: '2px 5px', width: 160 }}
              value={dueAt}
              onChange={(e) => setDueAt(e.target.value)}
              title="Optional due date"
            />
            <button className="sm" disabled={!picked || busy} onClick={attach}>Attach</button>
          </div>
        ) : null}
      </td>
      <td style={{ minWidth: 150 }}>
        <button className="sm ghost" disabled={shareBusy} onClick={togglePublic}>
          {p.isPublic ? 'Make private' : 'Make public'}
        </button>
        {p.isPublic ? (
          <div className="row" style={{ marginTop: 6, gap: 6 }}>
            <input readOnly className="mono" value={shareLink} style={{ fontSize: 11, padding: '2px 5px', width: 190 }} onFocus={(e) => e.target.select()} />
            <button className="sm ghost" onClick={copyLink}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
        ) : (
          <div style={{ color: 'var(--text-faint)', fontSize: 11.5, marginTop: 4 }}>private</div>
        )}
      </td>
      <td>{fmtDate(p.createdAt)}</td>
      <td />
    </tr>
  );
}

function DraftForm({ meta, languages, onCreated }) {
  const [draft, setDraft] = useState(EMPTY_DRAFT());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const set = (field) => (e) => setDraft((d) => ({ ...d, [field]: e.target.value }));

  const setConstraint = (i, value) =>
    setDraft((d) => ({ ...d, constraints: d.constraints.map((c, j) => (j === i ? value : c)) }));
  const addConstraint = () => setDraft((d) => ({ ...d, constraints: [...d.constraints, ''] }));
  const removeConstraint = (i) =>
    setDraft((d) => ({ ...d, constraints: d.constraints.filter((_, j) => j !== i) }));

  const setTest = (key, field, value) =>
    setDraft((d) => ({ ...d, tests: d.tests.map((t) => (t.key === key ? { ...t, [field]: value } : t)) }));
  const addTest = (hidden) => setDraft((d) => ({ ...d, tests: [...d.tests, emptyTest(hidden)] }));
  const removeTest = (key) => setDraft((d) => ({ ...d, tests: d.tests.filter((t) => t.key !== key) }));

  const visibleCount = draft.tests.filter((t) => !t.hidden).length;
  const canSubmit =
    draft.title.trim().length >= 3 &&
    draft.statement.trim().length >= 30 &&
    draft.inputFormat.trim().length >= 5 &&
    draft.outputFormat.trim().length >= 5 &&
    draft.topic &&
    draft.referenceCode.trim().length >= 10 &&
    draft.tests.length >= 2 &&
    visibleCount >= 1 &&
    draft.tests.every((t) => t.input.trim().length > 0) &&
    draft.constraints.some((c) => c.trim().length >= 2);

  const currentLang = languages.find((l) => l.id === draft.referenceLanguage);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        title: draft.title.trim(),
        statement: draft.statement.trim(),
        inputFormat: draft.inputFormat.trim(),
        outputFormat: draft.outputFormat.trim(),
        constraints: draft.constraints.map((c) => c.trim()).filter(Boolean),
        topic: draft.topic,
        difficulty: draft.difficulty,
        referenceLanguage: draft.referenceLanguage,
        referenceCode: draft.referenceCode,
        tests: draft.tests.map((t) => ({
          input: t.input,
          hidden: t.hidden,
          ...(t.hidden ? {} : { explanation: t.explanation.trim() || undefined }),
        })),
      };
      if (draft.timeComplexity.trim()) body.timeComplexity = draft.timeComplexity.trim();
      if (draft.spaceComplexity.trim()) body.spaceComplexity = draft.spaceComplexity.trim();

      const res = await api('/questions/author', { method: 'POST', body });
      onCreated(res.question);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={submit} style={{ marginBottom: 14 }}>
      <h3>New problem</h3>

      <div className="grid cols-2" style={{ gap: 12, marginBottom: 12 }}>
        <div className="field" style={{ margin: 0 }}>
          <label>Title</label>
          <input value={draft.title} onChange={set('title')} maxLength={120} placeholder="e.g. Merge Two Sorted Lists" />
        </div>
        <div className="row" style={{ gap: 12 }}>
          <div className="field" style={{ margin: 0, flex: 1 }}>
            <label>Topic</label>
            <select value={draft.topic} onChange={set('topic')}>
              <option value="">Choose a topic…</option>
              {meta?.topics.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}
            </select>
          </div>
          <div className="field" style={{ margin: 0 }}>
            <label>Difficulty</label>
            <select value={draft.difficulty} onChange={set('difficulty')}>
              {DIFFICULTIES.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="field">
        <label>Statement</label>
        <textarea rows={4} value={draft.statement} onChange={set('statement')} maxLength={8000}
          placeholder="Describe the problem in plain prose: what is given, what must be computed and printed." />
      </div>

      <div className="grid cols-2" style={{ gap: 12 }}>
        <div className="field">
          <label>Input format</label>
          <textarea rows={2} value={draft.inputFormat} onChange={set('inputFormat')} maxLength={2000}
            placeholder="Exactly how stdin is structured, line by line." />
        </div>
        <div className="field">
          <label>Output format</label>
          <textarea rows={2} value={draft.outputFormat} onChange={set('outputFormat')} maxLength={2000}
            placeholder="Exactly what must be written to stdout." />
        </div>
      </div>

      <div className="field">
        <label>Constraints</label>
        {draft.constraints.map((c, i) => (
          <div className="row" key={i} style={{ marginBottom: 6 }}>
            <input
              value={c}
              onChange={(e) => setConstraint(i, e.target.value)}
              maxLength={300}
              placeholder="e.g. 1 <= n <= 100000"
              style={{ flex: 1 }}
            />
            {draft.constraints.length > 1 ? (
              <button type="button" className="sm ghost" onClick={() => removeConstraint(i)}>Remove</button>
            ) : null}
          </div>
        ))}
        <button type="button" className="sm ghost" onClick={addConstraint}>+ Add constraint</button>
      </div>

      <div className="grid cols-2" style={{ gap: 12 }}>
        <div className="field">
          <label>Time complexity <span style={{ color: 'var(--text-faint)', fontWeight: 400 }}>(optional)</span></label>
          <input value={draft.timeComplexity} onChange={set('timeComplexity')} maxLength={60} placeholder="e.g. O(n log n) — leave blank if unsure" />
        </div>
        <div className="field">
          <label>Space complexity <span style={{ color: 'var(--text-faint)', fontWeight: 400 }}>(optional)</span></label>
          <input value={draft.spaceComplexity} onChange={set('spaceComplexity')} maxLength={60} placeholder="e.g. O(n) — leave blank if unsure" />
        </div>
      </div>

      <div className="field">
        <div className="row between" style={{ marginBottom: 6 }}>
          <label style={{ margin: 0 }}>Reference solution — this is what defines the correct answer</label>
          <select
            value={draft.referenceLanguage}
            onChange={set('referenceLanguage')}
            style={{ width: 'auto' }}
          >
            {languages.map((l) => (
              <option key={l.id} value={l.id} disabled={!l.available}>
                {l.label}{l.available ? '' : ' — unavailable'}
              </option>
            ))}
          </select>
        </div>
        {!currentLang?.available ? (
          <div className="alert warn" style={{ marginBottom: 8 }}>
            {currentLang?.label ?? draft.referenceLanguage} is not available on this server. Pick another language.
          </div>
        ) : null}
        <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
          <CodeEditor
            height="260px"
            language={currentLang?.monaco ?? 'plaintext'}
            value={draft.referenceCode}
            onChange={(v) => setDraft((d) => ({ ...d, referenceCode: v ?? '' }))}
          />
        </div>
        <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 6 }}>
          Read stdin, write stdout. It will be run against every test case below, twice — a crash or
          an inconsistent answer on the second run blocks saving.
        </div>
      </div>

      <div className="field">
        <label>Test cases</label>
        <div style={{ color: 'var(--text-dim)', fontSize: 12.5, marginBottom: 8 }}>
          Only the input — the expected output is derived by running the reference solution above.
          Visible tests are shown to students as worked examples and in the “Run” panel; hidden tests
          are graded but never shown.
        </div>
        {draft.tests.map((t, i) => (
          <TestRow key={t.key} t={t} index={i} onChange={setTest} onRemove={removeTest} removable={draft.tests.length > 2} />
        ))}
        <div className="row">
          <button type="button" className="sm ghost" onClick={() => addTest(false)}>+ Add visible test</button>
          <button type="button" className="sm ghost" onClick={() => addTest(true)}>+ Add hidden test</button>
        </div>
      </div>

      <ErrorBox error={error} />

      <div className="row" style={{ marginTop: 10 }}>
        <button className="primary" disabled={!canSubmit || busy}>
          {busy ? <span className="spin" /> : null} {busy ? 'Validating and saving…' : 'Save problem'}
        </button>
        <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
          Running the reference solution against every test case can take a few seconds.
        </span>
      </div>
    </form>
  );
}

function TestRow({ t, index, onChange, onRemove, removable }) {
  return (
    <div className="card" style={{ background: 'var(--bg)', marginBottom: 8, padding: 10 }}>
      <div className="row between" style={{ marginBottom: 6 }}>
        <div className="row" style={{ gap: 8 }}>
          <span style={{ fontWeight: 600, fontSize: 12.5 }}>Test {index + 1}</span>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, fontWeight: 400 }}>
            <input
              type="checkbox"
              checked={t.hidden}
              onChange={(e) => onChange(t.key, 'hidden', e.target.checked)}
            />
            Hidden from students
          </label>
        </div>
        {removable ? (
          <button type="button" className="sm ghost" onClick={() => onRemove(t.key)}>Remove</button>
        ) : null}
      </div>
      <textarea
        className="mono"
        rows={2}
        value={t.input}
        onChange={(e) => onChange(t.key, 'input', e.target.value)}
        placeholder="Exact stdin for this test"
      />
      {!t.hidden ? (
        <input
          style={{ marginTop: 6 }}
          value={t.explanation}
          onChange={(e) => onChange(t.key, 'explanation', e.target.value)}
          maxLength={500}
          placeholder="Optional: one line explaining this example"
        />
      ) : null}
    </div>
  );
}
