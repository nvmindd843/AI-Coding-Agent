import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, Cell,
} from 'recharts';
import { api } from '../api.js';
import {
  Stat, Pill, Empty, Loading, ErrorBox, SubmissionRow, CHART,
  TOPIC_LABEL, fmtScore, fmtMs, fmtDate, verdictTone,
} from '../ui.jsx';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const navigate = useNavigate();

  const load = () => {
    setError(null);
    api('/dashboard').then(setData).catch((e) => setError(e.message));
    // Assigned work lives on the classes side; a student had no way to see
    // which problem their faculty member had actually set until this.
    api('/classes/assignments')
      .then((r) => setAssignments(r.assignments))
      .catch(() => setAssignments([]));
  };
  const [assignments, setAssignments] = useState(null);
  useEffect(load, []);

  if (error) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={5} /></div>;

  const { summary, topicPerformance, difficultyPerformance, scoreProgression, activity, recentSubmissions, dueForReview } = data;
  const hasData = summary.submissions > 0;

  return (
    <div className="page">
      <div className="page-head row between">
        <div>
          <h1>Dashboard</h1>
          <p>
            Welcome back, {data.user.displayName}. Current skill level:{' '}
            <Pill tone="info">{data.user.skillLevel}</Pill>
          </p>
        </div>
        <button className="primary" onClick={() => navigate('/practice')}>
          Start practising
        </button>
      </div>

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Attempted" value={summary.problemsAttempted} hint="distinct problems" />
        <Stat label="Solved" value={summary.problemsSolved} hint="fully accepted" />
        <Stat label="Average score" value={fmtScore(summary.averageScore)} hint="across all submissions" />
        <Stat label="Best score" value={fmtScore(summary.bestScore)} hint="single submission" />
        <Stat label="Current streak" value={summary.currentStreak} hint={summary.currentStreak === 1 ? 'day' : 'days'} />
      </div>

      <div className="grid cols-4" style={{ marginBottom: 14 }}>
        <Stat label="Submissions" value={summary.submissions} />
        <Stat label="Accuracy" value={`${fmtScore(summary.accuracy)}%`} hint="individual test cases passed" />
        <Stat label="Success rate" value={`${fmtScore(summary.successRate)}%`} hint="submissions fully accepted" />
        <Stat label="Avg execution" value={fmtMs(summary.averageExecutionMs)} hint="slowest test per submission" />
      </div>

      {assignments?.length ? (
        <div className="card" style={{ marginBottom: 14 }}>
          <h3>Assigned to you</h3>
          <div className="card-sub">
            Set by your faculty member. A timed assignment starts its clock only when you open it and press start.
          </div>
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th scope="col">Problem</th><th scope="col">Class</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col" /></tr>
              </thead>
              <tbody>
                {assignments.map((a) => (
                  <tr key={`${a.classId}-${a.id}`}>
                    <td>
                      <strong>{a.title}</strong>
                      <div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>
                        {a.difficulty}{a.timedMinutes ? ` · timed ${a.timedMinutes} min` : ''}
                      </div>
                    </td>
                    <td>
                      {a.className}
                      <div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{a.instructor}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {a.dueAt ? fmtDate(a.dueAt) : <span style={{ color: 'var(--text-faint)' }}>no deadline</span>}
                      {a.overdue ? <> <Pill tone="bad">overdue</Pill></> : null}
                    </td>
                    <td>
                      {a.solved
                        ? <Pill tone="ok">solved</Pill>
                        : a.bestScore != null
                          ? <Pill tone="warn">attempted</Pill>
                          : <Pill>not started</Pill>}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <Link className="btn sm primary" to={`/practice/${a.id}`}>
                        {a.solved ? 'Open' : 'Solve'}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {dueForReview.length > 0 ? (
        <div className="card" style={{ marginBottom: 14 }}>
          <h3>Due for review</h3>
          <div className="card-sub">
            Solved a week or more ago and not revisited since — a quick re-solve is how it actually sticks.
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {dueForReview.map((d) => (
              <Link key={d.questionId} className="btn sm" to={`/practice/${d.questionId}`}>
                {d.title}
                <span style={{ color: 'var(--text-faint)', marginLeft: 6 }}>
                  · {d.daysSinceSolved}d ago
                </span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {!hasData ? (
        <div className="card">
          <Empty
            action={
              <button className="primary" onClick={() => navigate('/practice')}>
                Generate your first question
              </button>
            }
          >
            No submissions yet. Every figure and chart on this page is computed from
            your real submissions, so they stay empty until you solve something.
          </Empty>
        </div>
      ) : (
        <>
          <div className="grid cols-2" style={{ marginBottom: 14 }}>
            <div className="card">
              <h3>Score progression</h3>
              <div className="card-sub">
                Score on each of your last {scoreProgression.length} submissions, oldest first.
              </div>
              <ResponsiveContainer width="100%" height={230}>
                <LineChart data={scoreProgression} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid {...CHART.gridProps} />
                  <XAxis dataKey="index" {...CHART.axisProps} />
                  <YAxis domain={[0, 100]} {...CHART.axisProps} />
                  <Tooltip
                    {...CHART.tooltip}
                    labelFormatter={(i) => `Submission ${i}`}
                    formatter={(v, _n, p) => [`${fmtScore(v)} — ${p.payload.verdict}`, p.payload.title]}
                  />
                  <Line
                    type="monotone"
                    dataKey="score"
                    name="Score"
                    stroke={CHART.series[0]}
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 5, strokeWidth: 2, stroke: CHART.surface }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="card">
              <h3>Submission activity</h3>
              <div className="card-sub">Submissions and problems solved per day, last 30 days.</div>
              <ResponsiveContainer width="100%" height={230}>
                <AreaChart data={activity} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
                  <CartesianGrid {...CHART.gridProps} />
                  <XAxis dataKey="day" {...CHART.axisProps} tickFormatter={(d) => d?.slice(5)} />
                  <YAxis allowDecimals={false} {...CHART.axisProps} />
                  <Tooltip {...CHART.tooltip} />
                  <Legend wrapperStyle={CHART.legendStyle} />
                  <Area
                    type="monotone" dataKey="submissions" name="Submissions" stackId={undefined}
                    stroke={CHART.series[0]} strokeWidth={2} fill={CHART.series[0]} fillOpacity={0.16}
                  />
                  <Area
                    type="monotone" dataKey="solved" name="Solved"
                    stroke={CHART.series[3]} strokeWidth={2} fill={CHART.series[3]} fillOpacity={0.16}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid cols-2" style={{ marginBottom: 14 }}>
            <div className="card">
              <h3>Topic-wise performance</h3>
              <div className="card-sub">Average score per topic you have attempted.</div>
              {topicPerformance.length === 0 ? (
                <Empty>No topics attempted yet.</Empty>
              ) : (
                <ResponsiveContainer width="100%" height={Math.max(200, topicPerformance.length * 34)}>
                  <BarChart
                    data={topicPerformance}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 46, bottom: 0 }}
                    barCategoryGap={2}
                  >
                    <CartesianGrid {...CHART.gridProps} horizontal={false} vertical />
                    <XAxis type="number" domain={[0, 100]} {...CHART.axisProps} />
                    <YAxis
                      type="category" dataKey="topic" width={110}
                      {...CHART.axisProps} tickFormatter={TOPIC_LABEL}
                    />
                    <Tooltip
                      {...CHART.tooltip}
                      cursor={CHART.barCursor}
                      labelFormatter={TOPIC_LABEL}
                      formatter={(v, _n, p) => [
                        `${fmtScore(v)} avg over ${p.payload.attempts} attempt(s)`,
                        'Average score',
                      ]}
                    />
                    <Bar dataKey="averageScore" name="Average score" radius={[0, 4, 4, 0]} fill={CHART.series[0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            <div className="card">
              <h3>Difficulty-wise performance</h3>
              <div className="card-sub">Average score at each difficulty level.</div>
              <ResponsiveContainer width="100%" height={230}>
                <BarChart
                  data={difficultyPerformance}
                  margin={{ top: 4, right: 12, left: -18, bottom: 0 }}
                  barCategoryGap={2}
                >
                  <CartesianGrid {...CHART.gridProps} />
                  <XAxis dataKey="difficulty" {...CHART.axisProps} />
                  <YAxis domain={[0, 100]} {...CHART.axisProps} />
                  <Tooltip
                    {...CHART.tooltip}
                    cursor={CHART.barCursor}
                    formatter={(v, _n, p) => [
                      `${fmtScore(v)} avg over ${p.payload.attempts} attempt(s)`,
                      'Average score',
                    ]}
                  />
                  <Bar dataKey="averageScore" name="Average score" radius={[4, 4, 0, 0]}>
                    {difficultyPerformance.map((d, i) => (
                      // Difficulty is ordinal, so it reads as one hue at three
                      // steps rather than three unrelated categorical colours.
                      <Cell key={d.difficulty} fill={CHART.ordinal[i]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}

      <div className="card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>Recent submissions</h3>
          <Link to="/submissions">View all</Link>
        </div>
        {recentSubmissions.length === 0 ? (
          <Empty>Nothing submitted yet.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Problem</th>
                <th>Topic</th>
                <th>Difficulty</th>
                <th>Language</th>
                <th>Verdict</th>
                <th>Score</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {recentSubmissions.map((s) => (
                <SubmissionRow key={s.id} s={{ ...s, questionTitle: s.title, submittedAt: s.at }} />
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
