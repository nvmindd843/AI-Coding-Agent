import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Pill, Stat, Empty, ErrorBox, Loading, fmtDate } from '../ui.jsx';

/**
 * Goals: streak, points and badges, this week's study plan, and the
 * opt-in class leaderboard -- the motivational side of the platform.
 */
export default function Achievements() {
  const [ach, setAch] = useState(null);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [optBusy, setOptBusy] = useState(false);

  const load = () => {
    setError(null);
    api('/engagement/achievements').then(setAch).catch((e) => setError(e.message));
    api('/engagement/study-plan').then(setPlan).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const setOptIn = async (value) => {
    setOptBusy(true);
    try {
      await api('/engagement/settings', { method: 'PATCH', body: { leaderboardOptIn: value } });
      setAch((a) => ({ ...a, leaderboardOptIn: value }));
    } catch (e) {
      setError(e.message);
    } finally {
      setOptBusy(false);
    }
  };

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Goals</h1>
        <p>Your streak, badges and this week's study plan.</p>
      </div>

      <ErrorBox error={error} onRetry={load} />

      {!ach ? (
        <Loading rows={2} />
      ) : (
        <div className="grid cols-4" style={{ marginBottom: 14 }}>
          <Stat label="Current streak" value={`${ach.streak.current} day${ach.streak.current === 1 ? '' : 's'}`}
            hint={ach.streak.practicedToday ? 'practised today' : ach.streak.current > 0 ? 'practise today to keep it' : 'solve something to start one'} />
          <Stat label="Longest streak" value={`${ach.streak.longest} day${ach.streak.longest === 1 ? '' : 's'}`} />
          <Stat label="Problems solved" value={ach.solved} />
          <Stat label="Points" value={ach.points} hint="10 easy · 20 medium · 30 hard" />
        </div>
      )}

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>This week's study plan</h3>
        <div className="card-sub">
          Built from your weakest topics, resetting every Monday (UTC). Finish a goal by solving problems in that topic.
        </div>
        {!plan ? (
          <Loading rows={2} />
        ) : (
          <>
            <div style={{ marginBottom: 10, color: 'var(--text-dim)' }} role="status">
              {plan.completed} of {plan.total} goals complete · week of {plan.weekStart}
            </div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
              {plan.goals.map((g) => (
                <li key={g.id} className={g.complete ? 'goal-done' : ''}>
                  <div className="row between" style={{ marginBottom: 4 }}>
                    <strong>{g.title}</strong>
                    <span className="row" style={{ gap: 8 }}>
                      {g.complete ? <Pill tone="ok">done</Pill> : <span className="mono">{g.done}/{g.target}</span>}
                      {!g.complete && g.kind === 'topic' ? (
                        <Link to={`/problems?topic=${g.topicSlug}`}>Find problems</Link>
                      ) : null}
                    </span>
                  </div>
                  <div className="goal-bar" role="progressbar" aria-label={g.title} aria-valuemin={0} aria-valuemax={g.target} aria-valuenow={g.done}>
                    <span style={{ width: `${(g.done / g.target) * 100}%` }} />
                  </div>
                  <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 3 }}>{g.reason}</div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Badges</h3>
        {!ach ? (
          <Loading rows={2} />
        ) : (
          <>
            <div className="card-sub">{ach.badges.filter((b) => b.earned).length} of {ach.badges.length} earned.</div>
            <ul className="badge-grid" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {ach.badges.map((b) => (
                <li key={b.id} className={`badge-tile ${b.earned ? '' : 'locked'}`}>
                  <div className="badge-name">
                    {b.earned ? '🏅' : '🔒'} {b.name}
                    <span className="sr-only">{b.earned ? ' (earned)' : ' (not yet earned)'}</span>
                  </div>
                  <div className="badge-desc">{b.description}</div>
                  {b.earned ? <div style={{ fontSize: 11.5, color: 'var(--text-faint)', marginTop: 4 }}>Earned {fmtDate(b.earnedAt)}</div> : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <Leaderboards ach={ach} optBusy={optBusy} setOptIn={setOptIn} />
    </div>
  );
}

function Leaderboards({ ach, optBusy, setOptIn }) {
  const [classes, setClasses] = useState(null);
  const [selected, setSelected] = useState('');
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/engagement/my-classes').then((r) => {
      setClasses(r.classes);
      if (r.classes[0]) setSelected(r.classes[0].id);
    }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!selected) { setBoard(null); return; }
    setError(null);
    api(`/engagement/leaderboard/${selected}`).then(setBoard).catch((e) => setError(e.message));
  }, [selected, ach?.leaderboardOptIn]);

  return (
    <div className="card">
      <h3>Class leaderboard</h3>
      <div className="card-sub">
        Opt-in only. Classmates who haven't opted in are never named — they are only counted.
      </div>

      {ach ? (
        <label className="row" style={{ gap: 10, cursor: 'pointer', marginBottom: 14 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={ach.leaderboardOptIn} disabled={optBusy} onChange={(e) => setOptIn(e.target.checked)} />
          <span>Show me on class leaderboards (by name)</span>
        </label>
      ) : null}

      <ErrorBox error={error} />

      {!classes ? (
        <Loading rows={1} />
      ) : classes.length === 0 ? (
        <Empty>Join a class to see its leaderboard.</Empty>
      ) : (
        <>
          <div style={{ maxWidth: 320, marginBottom: 12 }}>
            <label htmlFor="lb-class">Class</label>
            <select id="lb-class" value={selected} onChange={(e) => setSelected(e.target.value)}>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          {!board ? (
            <Loading rows={2} />
          ) : board.entries.length === 0 ? (
            <Empty>No one in this class has opted in yet ({board.hidden} member{board.hidden === 1 ? '' : 's'} not shown).</Empty>
          ) : (
            <>
              <table>
                <caption className="sr-only">Leaderboard for {board.class.name}</caption>
                <thead><tr><th scope="col">Rank</th><th scope="col">Student</th><th scope="col">Points</th><th scope="col">Solved</th><th scope="col">Streak</th></tr></thead>
                <tbody>
                  {board.entries.map((e) => (
                    <tr key={e.userId}>
                      <td className="rank-cell">{e.rank}</td>
                      <td>{e.name}</td>
                      <td className="mono">{e.points}</td>
                      <td className="mono">{e.solved}</td>
                      <td className="mono">{e.streak}d</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {board.hidden > 0 ? (
                <div style={{ color: 'var(--text-faint)', fontSize: 12.5, marginTop: 8 }}>
                  {board.hidden} other member{board.hidden === 1 ? '' : 's'} chose not to appear.
                </div>
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}
