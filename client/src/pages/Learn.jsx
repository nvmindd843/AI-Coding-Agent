import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Pill, Stat, Meter, ErrorBox, Loading, TOPIC_LABEL, fmtScore } from '../ui.jsx';

const LANG_LABEL = { python: 'Python', java: 'Java', javascript: 'JavaScript' };
const LANGS = ['python', 'java', 'javascript'];

export default function Learn() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [quizOpen, setQuizOpen] = useState(null);

  const load = () => {
    setError(null);
    api('/learn').then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (error) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={4} /></div>;

  const { modules, next, summary } = data;

  return (
    <div className="page">
      <div className="page-head">
        <h1>Learning path</h1>
        <p>
          Nine modules in order, from reading input to graphs. Each one explains the idea, shows
          the syntax in all three languages, and then drills it with problems that are graded by
          running your code. Nothing is locked — the order is a recommendation, not a gate.
        </p>
      </div>

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat
          label="Path problems solved"
          value={`${summary.totalSolved} / ${summary.totalProblems}`}
          hint={
            summary.overallSolved > summary.totalSolved
              ? `${summary.overallSolved} solved in total, including off-path practice`
              : 'counts only problems on this learning path'
          }
        />
        <Stat label="Path complete" value={`${summary.percent}%`} />
        <Stat label="Modules finished" value={`${summary.modulesComplete} / ${summary.moduleCount}`} />
        <Stat
          label="Questions right"
          value={`${summary.quizCorrect} / ${summary.quizTotal}`}
          hint="understanding checks"
        />
        <Stat
          label="Next up"
          value={next ? next.title : 'All done'}
          hint={next ? next.moduleTitle : 'Every problem on the path is solved'}
        />
      </div>

      {next ? (
        <div className="card row between" style={{ marginBottom: 14, alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>
              Continue with {next.title}
            </div>
            <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>
              {next.moduleTitle} · <Pill>{TOPIC_LABEL(next.topic)}</Pill>{' '}
              <Pill tone={next.difficulty}>{next.difficulty}</Pill>
              {next.attempts > 0
                ? ` · ${next.attempts} attempt${next.attempts === 1 ? '' : 's'} so far, best ${fmtScore(next.bestScore ?? 0)}`
                : ' · not started yet'}
            </div>
          </div>
          <Link className="btn primary" to={`/practice/${next.id}`}>Open problem</Link>
        </div>
      ) : null}

      {modules.map((m, i) => (
        <div className="card module" key={m.id} style={{ marginBottom: 12 }}>
          <div className="row between" style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 8, marginBottom: 3 }}>
                <span className="module-n">{i + 1}</span>
                <h3 style={{ margin: 0 }}>{m.title}</h3>
                {m.complete ? <Pill tone="ok">complete</Pill> : null}
              </div>
              <div style={{ color: 'var(--text-dim)', fontSize: 13 }}>{m.goal}</div>
            </div>
            <button className="sm" onClick={() => setOpen(open === m.id ? null : m.id)}>
              {open === m.id ? 'Hide the notes' : 'Read the notes'}
            </button>
          </div>

          <div style={{ margin: '12px 0 6px', maxWidth: 460 }}>
            <div className="row between" style={{ fontSize: 12, marginBottom: 4 }}>
              <span style={{ color: 'var(--text-faint)' }}>
                {m.solved} of {m.total} solved
              </span>
              <strong>{m.percent}%</strong>
            </div>
            <Meter value={m.percent} />
          </div>

          {open === m.id ? <Notes concept={m.concept} /> : null}

          {m.quiz?.total > 0 ? (
            <Quiz
              moduleId={m.id}
              summary={m.quiz}
              open={quizOpen === m.id}
              onToggle={() => setQuizOpen(quizOpen === m.id ? null : m.id)}
              onAnswered={load}
            />
          ) : null}

          <table style={{ marginTop: 10 }}>
            <thead>
              <tr><th>Problem</th><th>Topic</th><th>Difficulty</th><th>Best score</th><th /></tr>
            </thead>
            <tbody>
              {m.problems.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link to={`/practice/${p.id}`}>{p.title}</Link>{' '}
                    {p.status === 'solved' ? (
                      <Pill tone="ok">solved</Pill>
                    ) : p.status === 'attempted' ? (
                      <Pill tone="warn">in progress</Pill>
                    ) : null}
                  </td>
                  <td><Pill>{TOPIC_LABEL(p.topic)}</Pill></td>
                  <td><Pill tone={p.difficulty}>{p.difficulty}</Pill></td>
                  <td>{p.bestScore == null ? 'not attempted' : fmtScore(p.bestScore)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <Link className="btn sm" to={`/practice/${p.id}`}>
                      {p.status === 'not_started' ? 'Solve' : 'Open'}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/**
 * Understanding checks for one module.
 *
 * Items are fetched only when opened, and an unanswered item genuinely does
 * not contain its answer — the server withholds it, so there is nothing to
 * read out of the page.
 */
function Quiz({ moduleId, summary, open, onToggle, onAnswered }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open || items) return;
    api(`/learn/${moduleId}/quiz`)
      .then((r) => setItems(r.items))
      .catch((e) => setError(e.message));
  }, [open, moduleId, items]);

  const submit = async (item, given) => {
    try {
      const res = await api(`/learn/quiz/${item.id}`, { method: 'POST', body: { answer: given } });
      setItems((prev) =>
        prev.map((p) =>
          p.id === item.id
            ? { ...p, answered: true, correct: res.correct, yourAnswer: given, explanation: res.explanation, revealed: res.answer }
            : p,
        ),
      );
      onAnswered?.(); // refresh the module counters
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div style={{ marginTop: 10 }}>
      <div className="row between">
        <button className="sm" onClick={onToggle}>
          {open ? 'Hide the questions' : 'Check your understanding'}
        </button>
        <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
          {summary.correct} of {summary.total} answered correctly
        </span>
      </div>

      {open ? (
        <div className="quiz">
          <ErrorBox error={error} />
          {!items ? (
            <div className="skeleton" style={{ height: 90 }} />
          ) : (
            items.map((item, i) => <QuizItem key={item.id} n={i + 1} item={item} onSubmit={submit} />)
          )}
        </div>
      ) : null}
    </div>
  );
}

function QuizItem({ n, item, onSubmit }) {
  const [typed, setTyped] = useState('');

  const answered = item.answered;
  const tone = answered ? (item.correct ? 'ok' : 'bad') : null;

  return (
    <div className="quiz-item">
      <div className="row" style={{ gap: 8, alignItems: 'flex-start', marginBottom: 8 }}>
        <span className="quiz-n">{n}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 550 }}>{item.prompt}</div>
        </div>
        {answered ? <Pill tone={tone}>{item.correct ? 'correct' : 'not quite'}</Pill> : null}
      </div>

      {item.snippet ? <pre className="coaching-code">{item.snippet}</pre> : null}

      {item.kind === 'mcq' ? (
        <div className="quiz-options">
          {item.options.map((opt) => {
            const chosen = answered && item.yourAnswer === opt;
            return (
              <button
                key={opt}
                className={`quiz-opt ${chosen ? (item.correct ? 'right' : 'wrong') : ''}`}
                disabled={answered}
                onClick={() => onSubmit(item, opt)}
              >
                {opt}
              </button>
            );
          })}
        </div>
      ) : answered ? (
        <div className="quiz-answered mono">
          <span style={{ color: 'var(--text-faint)' }}>You answered </span>
          {JSON.stringify(item.yourAnswer)}
        </div>
      ) : (
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <textarea
            className="mono"
            rows={2}
            spellCheck={false}
            placeholder="Type exactly what it prints"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            style={{ flex: 1, minWidth: 0 }}
          />
          <button className="sm primary" disabled={!typed.trim()} onClick={() => onSubmit(item, typed)}>
            Check
          </button>
        </div>
      )}

      {answered && !item.correct && item.revealed != null ? (
        <div className="quiz-reveal mono">
          <span style={{ color: 'var(--text-faint)' }}>It prints </span>
          {JSON.stringify(item.revealed)}
        </div>
      ) : null}

      {answered && item.explanation ? (
        <p className="quiz-why">{item.explanation}</p>
      ) : null}
    </div>
  );
}

function Notes({ concept }) {
  const [lang, setLang] = useState('python');
  return (
    <div className="notes">
      <h4 className="notes-head">The idea</h4>
      <p className="notes-body">{concept.idea}</p>

      <div className="row between" style={{ margin: '14px 0 6px' }}>
        <h4 className="notes-head" style={{ margin: 0 }}>Syntax</h4>
        <div className="tabs" style={{ margin: 0, border: 'none' }}>
          {LANGS.map((l) => (
            <button
              key={l}
              className={`sm ${lang === l ? 'primary' : 'ghost'}`}
              onClick={() => setLang(l)}
            >
              {LANG_LABEL[l]}
            </button>
          ))}
        </div>
      </div>
      <pre className="coaching-code">{concept.syntax[lang]}</pre>

      <h4 className="notes-head" style={{ marginTop: 14 }}>Mistakes that catch people</h4>
      <ul className="notes-list">
        {concept.mistakes.map((x, i) => <li key={i}>{x}</li>)}
      </ul>
    </div>
  );
}
