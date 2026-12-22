import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Pill, Empty, ErrorBox, TOPIC_LABEL, fmtScore, fmtDate } from '../ui.jsx';

export default function Problems() {
  const [questions, setQuestions] = useState(null);
  const [meta, setMeta] = useState(null);
  const [topic, setTopic] = useState(() => new URLSearchParams(window.location.search).get('topic') ?? '');
  const [difficulty, setDifficulty] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/meta').then(setMeta).catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (topic) params.set('topic', topic);
    if (difficulty) params.set('difficulty', difficulty);
    params.set('limit', '100');
    setQuestions(null);
    api(`/questions?${params}`)
      .then((r) => setQuestions(r.questions))
      .catch((e) => setError(e.message));
  }, [topic, difficulty]);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Problems</h1>
        <p>Every question generated for you, with your best score on each.</p>
      </div>

      <ErrorBox error={error} />

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row">
          <div style={{ minWidth: 220 }}>
            <label htmlFor="f-topic">Topic</label>
            <select id="f-topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">All topics</option>
              {meta?.topics.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 180 }}>
            <label htmlFor="f-diff">Difficulty</label>
            <select id="f-diff" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
              <option value="">All difficulties</option>
              {meta?.difficulties.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <span className="spacer" />
          <Link className="btn primary" to="/problems/new">Generate a new question</Link>
        </div>
      </div>

      <div className="card">
        {!questions ? (
          <div className="skeleton" style={{ height: 160 }} />
        ) : questions.length === 0 ? (
          <Empty action={<Link className="btn primary" to="/problems/new">Generate a question</Link>}>
            No questions match this filter yet.
          </Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Problem</th><th>Topic</th><th>Difficulty</th>
                <th>Expected time</th><th>Solve rate</th><th>Attempts</th><th>Best score</th><th>Created</th><th />
              </tr>
            </thead>
            <tbody>
              {questions.map((q) => (
                <tr key={q.id}>
                  <td>
                    <Link to={`/problems/${q.id}`}>{q.title}</Link>
                    <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 12 }}>{q.id}</div>
                  </td>
                  <td><Pill>{TOPIC_LABEL(q.topic)}</Pill></td>
                  <td><Pill tone={q.difficulty}>{q.difficulty}</Pill></td>
                  <td className="mono">{q.timeComplexity}</td>
                  <td>
                    {q.solveRate == null ? (
                      <span style={{ color: 'var(--text-faint)' }}>no data yet</span>
                    ) : (
                      <span className="mono">{q.solveRate}%</span>
                    )}
                  </td>
                  <td>{q.attempts}</td>
                  <td>
                    {q.bestScore == null ? (
                      <span style={{ color: 'var(--text-faint)' }}>not attempted</span>
                    ) : (
                      <Pill tone={q.bestScore >= 100 ? 'ok' : q.bestScore >= 60 ? 'warn' : 'bad'}>
                        {fmtScore(q.bestScore)}
                      </Pill>
                    )}
                  </td>
                  <td style={{ color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{fmtDate(q.createdAt)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <Link className="btn sm" to={`/practice/${q.id}`}>Solve</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
