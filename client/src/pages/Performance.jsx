import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, Cell,
  ScatterChart, Scatter, ZAxis,
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
} from 'recharts';
import { api } from '../api.js';
import QuizProgress from './QuizProgress.jsx';
import {
  Stat, Pill, Meter, Empty, ErrorBox, CHART, TOPIC_LABEL,
  STATUS_LABEL, fmtScore, fmtMs,
} from '../ui.jsx';

export default function Performance() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    api('/performance').then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (error) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><div className="skeleton" style={{ height: 300 }} /></div>;

  const {
    summary, skill, topicPerformance, difficultyPerformance, scoreProgression, activity, calendar,
    byLanguage, verdictBreakdown, failureCategories,
    scoreDistribution, efficiency, categoryBreakdown, difficultyTrend,
    debugging, confidenceCalibration,
  } = data;

  // Peak memory needs an OS facility this host may not have. If nothing was
  // sampled, the chart drops the memory axis rather than plotting zeroes.
  const memoryMeasured = efficiency.some((e) => e.memorySampled);

  if (summary.submissions === 0) {
    return (
      <div className="page">
        <div className="page-head"><h1>Performance</h1></div>
        <div className="card">
          <Empty action={<Link className="btn primary" to="/practice">Start practising</Link>}>
            This page is built entirely from your submissions. Solve a problem and it will fill in.
          </Empty>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>Performance</h1>
        <p>Detailed analytics computed from your {summary.submissions} submissions.</p>
      </div>

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Skill level" value={skill.level} />
        <Stat label="Accuracy" value={`${fmtScore(summary.accuracy)}%`} hint="test cases passed" />
        <Stat label="Success rate" value={`${fmtScore(summary.successRate)}%`} hint="submissions accepted" />
        <Stat label="Avg execution" value={fmtMs(summary.averageExecutionMs)} />
        <Stat label="Streak" value={`${summary.currentStreak}d`} />
      </div>

      <AtAGlance
        summary={summary}
        topicPerformance={topicPerformance}
        difficultyPerformance={difficultyPerformance}
      />

      <QuizProgress />

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Practice calendar</h3>
        <div className="card-sub">
          Every day you submitted something, over the last year. Consistency shows up here more honestly
          than any single score does.
        </div>
        <ContributionCalendar days={calendar ?? []} currentStreak={summary.currentStreak} />
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Score over time</h3>
          <div className="card-sub">Your last {scoreProgression.length} submissions, oldest first.</div>
          <ResponsiveContainer width="100%" height={250}>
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
                type="monotone" dataKey="score" name="Score"
                stroke={CHART.series[0]} strokeWidth={2} dot={false}
                activeDot={{ r: 5, strokeWidth: 2, stroke: CHART.surface }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <h3>Problems solved over time</h3>
          <div className="card-sub">Daily submissions and problems solved, last 90 days.</div>
          <ResponsiveContainer width="100%" height={250}>
            <AreaChart data={activity} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
              <CartesianGrid {...CHART.gridProps} />
              <XAxis dataKey="day" {...CHART.axisProps} tickFormatter={(d) => d?.slice(5)} />
              <YAxis allowDecimals={false} {...CHART.axisProps} />
              <Tooltip {...CHART.tooltip} />
              <Legend wrapperStyle={CHART.legendStyle} />
              <Area type="monotone" dataKey="submissions" name="Submissions"
                stroke={CHART.series[0]} strokeWidth={2} fill={CHART.series[0]} fillOpacity={0.16} />
              <Area type="monotone" dataKey="solved" name="Solved"
                stroke={CHART.series[3]} strokeWidth={2} fill={CHART.series[3]} fillOpacity={0.16} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Topic-wise score</h3>
          <div className="card-sub">Average score per attempted topic.</div>
          <ResponsiveContainer width="100%" height={Math.max(200, topicPerformance.length * 34)}>
            <BarChart data={topicPerformance} layout="vertical"
              margin={{ top: 4, right: 16, left: 46, bottom: 0 }} barCategoryGap={2}>
              <CartesianGrid {...CHART.gridProps} horizontal={false} vertical />
              <XAxis type="number" domain={[0, 100]} {...CHART.axisProps} />
              <YAxis type="category" dataKey="topic" width={110} {...CHART.axisProps} tickFormatter={TOPIC_LABEL} />
              <Tooltip {...CHART.tooltip} cursor={CHART.barCursor} labelFormatter={TOPIC_LABEL}
                formatter={(v, _n, p) => [`${fmtScore(v)} over ${p.payload.attempts} attempt(s)`, 'Average score']} />
              <Bar dataKey="averageScore" name="Average score" radius={[0, 4, 4, 0]} fill={CHART.series[0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <h3>Difficulty-wise score</h3>
          <div className="card-sub">Average score at each level.</div>
          <ResponsiveContainer width="100%" height={250}>
            <BarChart data={difficultyPerformance} margin={{ top: 4, right: 12, left: -18, bottom: 0 }} barCategoryGap={2}>
              <CartesianGrid {...CHART.gridProps} />
              <XAxis dataKey="difficulty" {...CHART.axisProps} />
              <YAxis domain={[0, 100]} {...CHART.axisProps} />
              <Tooltip {...CHART.tooltip} cursor={CHART.barCursor}
                formatter={(v, _n, p) => [`${fmtScore(v)} over ${p.payload.attempts} attempt(s)`, 'Average score']} />
              <Bar dataKey="averageScore" name="Average score" radius={[4, 4, 0, 0]}>
                {difficultyPerformance.map((d, i) => (
                  <Cell key={d.difficulty} fill={CHART.ordinal[i]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid cols-3" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Strong areas</h3>
          <div className="card-sub">Proficiency of 75% or above.</div>
          <SkillList items={skill.strong} empty="Nothing here yet — keep going." />
        </div>
        <div className="card">
          <h3>Average areas</h3>
          <div className="card-sub">Proficiency between 50% and 75%.</div>
          <SkillList items={skill.average} empty="No topics in this band." />
        </div>
        <div className="card">
          <h3>Needs improvement</h3>
          <div className="card-sub">Proficiency below 50% — practise targets these first.</div>
          <SkillList items={skill.weak} empty="No weak topics." />
        </div>
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Topic proficiency radar</h3>
          <div className="card-sub">All 15 topics at once — proficiency is 0 where unattempted.</div>
          <ResponsiveContainer width="100%" height={320}>
            <RadarChart data={skill.topics.map((t) => ({ topic: TOPIC_LABEL(t.slug), proficiency: t.proficiency ?? 0 }))}>
              <PolarGrid stroke={CHART.grid} />
              <PolarAngleAxis dataKey="topic" tick={{ fill: CHART.axis, fontSize: 10.5 }} />
              <PolarRadiusAxis domain={[0, 100]} tick={{ fill: CHART.axis, fontSize: 10 }} axisLine={false} />
              <Tooltip {...CHART.tooltip} formatter={(v) => [`${fmtScore(v)}%`, 'Proficiency']} />
              <Radar
                dataKey="proficiency" name="Proficiency"
                stroke={CHART.series[0]} fill={CHART.series[0]} fillOpacity={0.28} strokeWidth={2}
              />
            </RadarChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <h3>Score distribution</h3>
          <div className="card-sub">How many submissions land in each score band.</div>
          {scoreDistribution.every((b) => b.count === 0) ? (
            <Empty>No submissions yet.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={320}>
              <BarChart data={scoreDistribution} margin={{ top: 4, right: 12, left: -18, bottom: 0 }} barCategoryGap={4}>
                <CartesianGrid {...CHART.gridProps} />
                <XAxis dataKey="bucket" {...CHART.axisProps} />
                <YAxis allowDecimals={false} {...CHART.axisProps} />
                <Tooltip {...CHART.tooltip} cursor={CHART.barCursor}
                  formatter={(v) => [`${v} submission${v === 1 ? '' : 's'}`, 'Count']} />
                <Bar dataKey="count" name="Submissions" radius={[4, 4, 0, 0]} fill={CHART.series[2]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Execution efficiency</h3>
          <div className="card-sub">
            {memoryMeasured
              ? 'Time vs. peak memory for each submission — outliers point at inefficient solutions.'
              : 'Execution time for each submission — outliers point at inefficient solutions.'}
          </div>
          {!memoryMeasured && efficiency.length > 0 ? (
            <div className="alert" style={{ marginBottom: 12, fontSize: 12.5 }} role="note">
              This server could not sample peak memory for your submissions, so the memory axis is
              not plotted — the same reason each submission reports memory as “not measured”.
            </div>
          ) : null}
          <ResponsiveContainer width="100%" height={300}>
            <ScatterChart margin={{ top: 4, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid {...CHART.gridProps} />
              <XAxis
                type="number" dataKey="timeMs" name="Time" unit=" ms"
                {...CHART.axisProps} label={{ value: 'Time (ms)', position: 'insideBottom', offset: -4, fill: CHART.axis, fontSize: 11 }}
              />
              <YAxis
                type="number" dataKey={memoryMeasured ? 'memoryMb' : 'score'} name={memoryMeasured ? 'Memory' : 'Score'}
                unit={memoryMeasured ? ' MB' : ''} domain={memoryMeasured ? undefined : [0, 100]}
                {...CHART.axisProps}
                label={{ value: memoryMeasured ? 'Memory (MB)' : 'Score', angle: -90, position: 'insideLeft', fill: CHART.axis, fontSize: 11 }}
              />
              <ZAxis range={[60, 60]} />
              <Tooltip
                {...CHART.tooltip}
                cursor={{ strokeDasharray: '3 3', stroke: CHART.grid }}
                formatter={(v, n) => (n === 'Memory' ? [`${v} MB`, n] : [`${v} ms`, n])}
                labelFormatter={() => ''}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const p = payload[0].payload;
                  return (
                    <div style={CHART.tooltip.contentStyle}>
                      <div style={CHART.tooltip.labelStyle}>{p.title}</div>
                      <div>{p.verdict} · score {fmtScore(p.score)}</div>
                      <div>{p.timeMs} ms · {p.memorySampled ? `${p.memoryMb} MB` : 'memory not measured'}</div>
                    </div>
                  );
                }}
              />
              <Scatter
                name="Submissions"
                data={efficiency.map((e) => ({ ...e, memoryMb: Math.round((e.memoryKb / 1024) * 10) / 10 }))}
              >
                {efficiency.map((e, i) => (
                  <Cell key={i} fill={CHART.verdict[e.verdict] ?? CHART.verdictFallback} fillOpacity={0.75} />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <h3>Test category pass rate</h3>
          <div className="card-sub">Passed vs. failed test cases in each category, across all submissions.</div>
          {categoryBreakdown.length === 0 ? (
            <Empty>No test results yet.</Empty>
          ) : (
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={categoryBreakdown} margin={{ top: 4, right: 12, left: -18, bottom: 0 }} barCategoryGap={4}>
                <CartesianGrid {...CHART.gridProps} />
                <XAxis dataKey="category" {...CHART.axisProps} />
                <YAxis allowDecimals={false} {...CHART.axisProps} />
                <Tooltip {...CHART.tooltip} cursor={CHART.barCursor}
                  formatter={(v, n, p) => [v, n === 'Passed' ? `Passed (${fmtScore(p.payload.passRate)}%)` : n]} />
                <Legend wrapperStyle={CHART.legendStyle} />
                <Bar dataKey="passed" name="Passed" stackId="cat" fill="#15803d" radius={[0, 0, 0, 0]} />
                <Bar dataKey="failed" name="Failed" stackId="cat" fill="#b91c1c" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Difficulty attempted over time</h3>
        <div className="card-sub">Difficulty level of each submission across your history — climbing steps show adaptive progression.</div>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={difficultyTrend} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
            <CartesianGrid {...CHART.gridProps} />
            <XAxis dataKey="index" {...CHART.axisProps} />
            <YAxis
              dataKey="difficultyRank" domain={[1, 3]} ticks={[1, 2, 3]}
              tickFormatter={(v) => ({ 1: 'easy', 2: 'medium', 3: 'hard' }[v] ?? v)}
              {...CHART.axisProps}
            />
            <Tooltip
              {...CHART.tooltip}
              labelFormatter={(i) => `Submission ${i}`}
              formatter={(v, _n, p) => [`${p.payload.difficulty} — ${p.payload.verdict}`, 'Difficulty']}
            />
            <Line
              type="stepAfter" dataKey="difficultyRank" name="Difficulty"
              stroke={CHART.series[1]} strokeWidth={2} dot={{ r: 3, fill: CHART.series[1] }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="grid cols-3">
        <div className="card">
          <h3>Verdict breakdown</h3>
          <table>
            <thead><tr><th>Verdict</th><th>Count</th></tr></thead>
            <tbody>
              {verdictBreakdown.map((v) => (
                <tr key={v.verdict}>
                  <td><Pill tone={v.verdict === 'Accepted' ? 'ok' : v.verdict === 'Partially Accepted' ? 'warn' : 'bad'}>{v.verdict}</Pill></td>
                  <td>{v.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>By language</h3>
          <table>
            <thead><tr><th>Language</th><th>Attempts</th><th>Avg score</th><th>Avg time</th></tr></thead>
            <tbody>
              {byLanguage.map((l) => (
                <tr key={l.language}>
                  <td className="mono">{l.language}</td>
                  <td>{l.attempts}</td>
                  <td>{fmtScore(l.averageScore)}</td>
                  <td>{fmtMs(l.averageTimeMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>Where tests fail</h3>
          <div className="card-sub">Failure counts by test category across all submissions.</div>
          {failureCategories.length === 0 ? (
            <Empty>No failed tests. </Empty>
          ) : (
            <table>
              <thead><tr><th>Category</th><th>Result</th><th>Count</th></tr></thead>
              <tbody>
                {failureCategories.slice(0, 12).map((f, i) => (
                  <tr key={i}>
                    <td>{f.category}</td>
                    <td><Pill tone="bad">{STATUS_LABEL[f.status] ?? f.status}</Pill></td>
                    <td>{f.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {skill.unattempted.length > 0 ? (
        <div className="card" style={{ marginTop: 14 }}>
          <h3>Not attempted yet</h3>
          <div className="row">
            {skill.unattempted.map((t) => (
              <Link key={t.slug} className="btn sm" to="/practice">{t.name}</Link>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid cols-2" style={{ marginTop: 14 }}>
        <div className="card">
          <h3>Debugging skill</h3>
          <div className="card-sub">
            How efficiently you find and fix your own mistakes — tracked separately from solving skill above.
          </div>

          <div>
            <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginBottom: 4 }}>
              Self-debugging (fixing your own code)
            </div>
            {!debugging.selfDebugging.available ? (
              <div style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>{debugging.selfDebugging.note}</div>
            ) : (
              <div style={{ fontSize: 13 }}>
                <strong>{debugging.selfDebugging.avgAttemptsToSolve}</strong> submissions on average to reach
                Accepted, across {debugging.selfDebugging.solved} solved problems ({debugging.selfDebugging.band})
              </div>
            )}
          </div>
        </div>

        <div className="card">
          <h3>Confidence calibration</h3>
          <div className="card-sub">
            Compares how sure you said you were at submit time against what actually happened — a topic
            needs at least a few confidence-rated submissions before showing up here.
          </div>
          {confidenceCalibration.length === 0 ? (
            <Empty>Rate your confidence (1-5) when submitting to see this.</Empty>
          ) : (
            confidenceCalibration.map((c) => (
              <div key={c.topic} style={{ marginBottom: 12 }}>
                <div className="row between" style={{ marginBottom: 4 }}>
                  <span>{TOPIC_LABEL(c.topic)}</span>
                  <Pill tone={c.band === 'well-calibrated' ? 'ok' : 'warn'}>{c.band}</Pill>
                </div>
                <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
                  Avg stated confidence {c.avgConfidence}/5 · actual accept rate {c.acceptRate}% ·{' '}
                  {c.samples} submission{c.samples === 1 ? '' : 's'}
                </div>
                <div style={{ color: 'var(--text-dim)', fontSize: 12, marginTop: 2 }}>{c.note}</div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function SkillList({ items, empty }) {
  if (!items.length) return <Empty>{empty}</Empty>;
  return (
    <div>
      {items.map((t) => (
        <div key={t.slug} style={{ marginBottom: 12 }}>
          <div className="row between" style={{ marginBottom: 4 }}>
            <span>{t.name}</span>
            <strong>{fmtScore(t.proficiency)}%</strong>
          </div>
          <Meter value={t.proficiency} />
          <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 3 }}>
            {t.solved} solved of {t.attempts} attempt{t.attempts === 1 ? '' : 's'} · next: {t.nextDifficulty}
          </div>
        </div>
      ))}
    </div>
  );
}


/* ------------------------------------------------------------------ *
 * Practice calendar
 * ------------------------------------------------------------------ */

const DAY_MS = 86_400_000;
const utcDay = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const iso = (d) => d.toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 0 for a day with nothing, then four steps. Thresholds are deliberately low:
 *  a student doing two or three problems a day is practising well. */
function level(submissions) {
  if (!submissions) return 0;
  if (submissions <= 2) return 1;
  if (submissions <= 5) return 2;
  if (submissions <= 9) return 3;
  return 4;
}

function longestRun(dayKeys) {
  const set = new Set(dayKeys);
  let best = 0;
  for (const key of set) {
    // only start counting from the first day of a run
    const prev = iso(new Date(Date.parse(`${key}T00:00:00Z`) - DAY_MS));
    if (set.has(prev)) continue;
    let run = 0;
    let cur = Date.parse(`${key}T00:00:00Z`);
    while (set.has(iso(new Date(cur)))) {
      run += 1;
      cur += DAY_MS;
    }
    best = Math.max(best, run);
  }
  return best;
}

/**
 * A year of practice as a week-by-week grid, in the shape everyone already
 * knows from GitHub: one column per week, one square per day, darker when more
 * was submitted. Only days with activity come from the server; the rest of the
 * grid is filled in here.
 */
export function ContributionCalendar({ days, currentStreak }) {
  const byDay = new Map(days.map((d) => [d.day, d]));

  const end = utcDay(new Date());
  const firstShown = new Date(end.getTime() - 363 * DAY_MS);
  // Back up to the Sunday on or before it, so every column is a whole week.
  const start = new Date(firstShown.getTime() - firstShown.getUTCDay() * DAY_MS);

  const weeks = [];
  for (let t = start.getTime(); t <= end.getTime(); t += DAY_MS) {
    const date = new Date(t);
    if (date.getUTCDay() === 0) weeks.push([]);
    const key = iso(date);
    const hit = byDay.get(key);
    weeks[weeks.length - 1].push({
      key,
      date,
      submissions: hit?.submissions ?? 0,
      solved: hit?.solved ?? 0,
    });
  }

  const total = days.reduce((a, d) => a + (d.submissions ?? 0), 0);
  const solved = days.reduce((a, d) => a + (d.solved ?? 0), 0);
  const activeDays = days.filter((d) => (d.submissions ?? 0) > 0).length;
  const longest = longestRun(days.filter((d) => (d.submissions ?? 0) > 0).map((d) => d.day));

  // A month label sits above the first week that starts a new month.
  const monthLabels = weeks.map((week, i) => {
    const first = week[0]?.date;
    if (!first) return null;
    const prev = weeks[i - 1]?.[0]?.date;
    if (i === 0 || (prev && prev.getUTCMonth() !== first.getUTCMonth())) return MONTHS[first.getUTCMonth()];
    return null;
  });

  return (
    <div className="cal">
      <div className="cal-summary" role="status">
        <strong>{total}</strong> submission{total === 1 ? '' : 's'} on <strong>{activeDays}</strong> day
        {activeDays === 1 ? '' : 's'} in the last year · <strong>{solved}</strong> solved ·
        current streak <strong>{currentStreak}d</strong> · longest <strong>{longest}d</strong>
      </div>

      <div className="cal-scroll">
        <div className="cal-months" aria-hidden="true">
          {monthLabels.map((m, i) => <span key={i} className="cal-month">{m ?? ''}</span>)}
        </div>

        <div className="cal-body">
          <div className="cal-daynames" aria-hidden="true">
            <span>Mon</span><span>Wed</span><span>Fri</span>
          </div>
          <div className="cal-grid">
            {weeks.map((week) => (
              <div className="cal-week" key={week[0].key}>
                {week.map((d) => (
                  <span
                    key={d.key}
                    className={`cal-cell l${level(d.submissions)}`}
                    title={`${d.key}: ${d.submissions} submission${d.submissions === 1 ? '' : 's'}${d.solved ? `, ${d.solved} solved` : ''}`}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="cal-legend" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((l) => <span key={l} className={`cal-cell l${l}`} />)}
        <span>More</span>
      </div>
    </div>
  );
}

/**
 * The same figures the charts below are drawn from, written out as plain
 * numbers.
 *
 * The graphs answer "how am I trending"; they are a poor way to answer "how
 * many array problems have I actually solved". A student asking that should
 * not have to read a bar chart to find out, so the counts are stated: total
 * submissions, solved by difficulty, and solved per topic.
 */
function AtAGlance({ summary, topicPerformance, difficultyPerformance }) {
  // Only topics actually attempted, hardest-earned first, so the list is a
  // real picture of where the work went rather than every topic at zero.
  // attemptsCounted follows the same rule as the headline totals -- spaced
  // repetition repeats are practice, not fresh attempts -- so these columns
  // add up to "Total submissions" instead of quietly exceeding it.
  const counted = (r) => r.attemptsCounted ?? r.attempts;
  const topics = topicPerformance
    .filter((t) => t.attempts > 0)
    .slice()
    .sort((a, b) => b.solved - a.solved || b.attempts - a.attempts || a.name.localeCompare(b.name));

  const byDifficulty = ['easy', 'medium', 'hard'].map(
    (d) => difficultyPerformance.find((x) => x.difficulty === d) ?? { difficulty: d, solved: 0, attempts: 0 },
  );

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>At a glance</h3>
      <div className="card-sub">
        Your totals in plain numbers — the same data the charts below are drawn from.
      </div>

      <div className="grid cols-4" style={{ marginBottom: 14 }}>
        <Stat label="Total submissions" value={summary.submissions} />
        <Stat
          label="Problems solved"
          value={summary.problemsSolved}
          hint={`out of ${summary.problemsAttempted} attempted`}
        />
        {byDifficulty.map((d) => (
          <Stat
            key={d.difficulty}
            label={`${d.difficulty[0].toUpperCase()}${d.difficulty.slice(1)} solved`}
            value={d.solved}
            hint={counted(d) ? `${counted(d)} submission${counted(d) === 1 ? '' : 's'}` : 'none attempted'}
          />
        ))}
      </div>

      <h4 style={{ margin: '0 0 8px' }}>Solved by topic</h4>
      {topics.length === 0 ? (
        <Empty>No topic attempted yet.</Empty>
      ) : (
        <div className="table-scroll">
          <table>
            <caption className="sr-only">Problems solved in each topic</caption>
            <thead>
              <tr>
                <th scope="col">Topic</th>
                <th scope="col">Solved</th>
                <th scope="col">Submissions</th>
                <th scope="col">Average score</th>
              </tr>
            </thead>
            <tbody>
              {topics.map((t) => (
                <tr key={t.topic}>
                  <td>{t.name ?? TOPIC_LABEL(t.topic)}</td>
                  <td className="mono"><strong>{t.solved}</strong></td>
                  <td className="mono">{counted(t)}</td>
                  <td className="mono">{fmtScore(t.averageScore)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
