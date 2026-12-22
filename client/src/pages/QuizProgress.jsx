import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell } from 'recharts';
import { api } from '../api.js';
import { Pill, Stat, CHART } from '../ui.jsx';

/** Class quiz results on the student's Performance page: per quiz and per topic. */
export default function QuizProgress() {
  const [quizzes, setQuizzes] = useState(null);
  useEffect(() => { api('/class-quizzes/mine').then((r) => setQuizzes(r.quizzes)).catch(() => setQuizzes([])); }, []);
  if (!quizzes || quizzes.length === 0) return null;

  const marked = quizzes.filter((q) => q.attempt?.score != null && q.attempt.maxScore)
    .map((q) => ({ ...q, percent: Math.round((q.attempt.score / q.attempt.maxScore) * 100) }));
  const pending = quizzes.filter((q) => q.attempt?.submittedAt && q.attempt.score == null).length;
  const missed = quizzes.filter((q) => q.status === 'closed' && !q.attempt?.submittedAt).length;
  const todo = quizzes.filter((q) => q.status === 'open' && !q.attempt?.submittedAt).length;
  const avg = marked.length ? Math.round(marked.reduce((s, q) => s + q.percent, 0) / marked.length) : null;

  const byTopic = Object.values(marked.reduce((m, q) => {
    m[q.topic] ??= { topic: q.topicName, total: 0, n: 0 };
    m[q.topic].total += q.percent;
    m[q.topic].n += 1;
    return m;
  }, {})).map((t) => ({ topic: t.topic, percent: Math.round(t.total / t.n) }));

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="row between">
        <h3 style={{ margin: 0 }}>Class quizzes</h3>
        <Link className="btn sm ghost" to="/quizzes">All quizzes</Link>
      </div>
      <div className="card-sub">Written-answer quizzes from your faculty, marked by two AI models (and your faculty where they disagreed).</div>
      <div className="grid cols-4" style={{ marginBottom: 12 }}>
        <Stat label="Average score" value={avg == null ? '—' : `${avg}%`} hint={`${marked.length} fully marked`} />
        <Stat label="Being marked / in review" value={pending} />
        <Stat label="Still to take" value={todo} />
        <Stat label="Missed" value={missed} />
      </div>
      {byTopic.length ? (
        <div className="grid cols-2" style={{ alignItems: 'start' }}>
          <ResponsiveContainer width="100%" height={Math.max(140, byTopic.length * 34)}>
            <BarChart data={byTopic} layout="vertical" margin={{ top: 4, right: 18, left: 30, bottom: 0 }}>
              <CartesianGrid {...CHART.gridProps} horizontal={false} vertical />
              <XAxis type="number" domain={[0, 100]} {...CHART.axisProps} />
              <YAxis type="category" dataKey="topic" width={110} {...CHART.axisProps} />
              <Tooltip {...CHART.tooltip} formatter={(v) => [`${v}%`, 'Average']} />
              <Bar dataKey="percent" radius={[0, 4, 4, 0]}>
                {byTopic.map((t) => <Cell key={t.topic} fill={t.percent >= 70 ? '#15803d' : t.percent >= 40 ? '#d97706' : '#b91c1c'} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <table>
            <thead><tr><th>Quiz</th><th>Score</th></tr></thead>
            <tbody>
              {marked.map((q) => (
                <tr key={q.id}>
                  <td><Link to={`/quizzes/${q.classId}/${q.id}`}>{q.title}</Link> <Pill>{q.topicName}</Pill></td>
                  <td>{q.attempt.score} / {q.attempt.maxScore} ({q.percent}%)</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
