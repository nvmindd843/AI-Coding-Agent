import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Stat, Pill, Meter, Empty, ErrorBox, fmtScore, fmtDate } from '../ui.jsx';

export default function Profile() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/profile').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <div className="page"><ErrorBox error={error} /></div>;
  if (!data) return <div className="page"><div className="skeleton" style={{ height: 220 }} /></div>;

  const attempted = data.skill.topics.filter((t) => t.attempted);

  return (
    <div className="page" style={{ maxWidth: 1000 }}>
      <div className="page-head">
        <h1>Profile</h1>
        <p>Your account and full topic-wise skill profile.</p>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row between">
          <div>
            <div style={{ fontSize: 19, fontWeight: 640 }}>{user.displayName}</div>
            <div style={{ color: 'var(--text-dim)' }}>{user.email}</div>
            <div style={{ color: 'var(--text-faint)', fontSize: 12.5, marginTop: 4 }}>
              Member since {fmtDate(user.createdAt)} · preferred language{' '}
              <span className="mono">{user.preferredLanguage}</span>
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ color: 'var(--text-dim)', fontSize: 12 }}>Skill level</div>
            <Pill tone="info">{user.skillLevel}</Pill>
          </div>
        </div>
      </div>

      <div className="grid cols-5" style={{ marginBottom: 14 }}>
        <Stat label="Attempted" value={data.summary.problemsAttempted} />
        <Stat label="Solved" value={data.summary.problemsSolved} />
        <Stat label="Submissions" value={data.summary.submissions} />
        <Stat label="Average score" value={fmtScore(data.summary.averageScore)} />
        <Stat label="Best score" value={fmtScore(data.summary.bestScore)} />
      </div>

      <div className="card">
        <h3>Topic-wise skill profile</h3>
        <div className="card-sub">
          Proficiency is an exponentially weighted average of your scores, adjusted for the
          difficulty attempted. It drives which question you are served next.
        </div>

        {attempted.length === 0 ? (
          <Empty>No topics attempted yet.</Empty>
        ) : (
          <table>
            <thead>
              <tr><th>Topic</th><th style={{ width: 180 }}>Proficiency</th><th>Attempts</th><th>Solved</th><th>Last score</th><th>Next difficulty</th></tr>
            </thead>
            <tbody>
              {attempted
                .slice()
                .sort((a, b) => b.proficiency - a.proficiency)
                .map((t) => (
                  <tr key={t.slug}>
                    <td>{t.name}</td>
                    <td>
                      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                        <div style={{ flex: 1 }}><Meter value={t.proficiency} /></div>
                        <strong style={{ width: 44, textAlign: 'right' }}>{fmtScore(t.proficiency)}%</strong>
                      </div>
                    </td>
                    <td>{t.attempts}</td>
                    <td>{t.solved}</td>
                    <td>{fmtScore(t.lastScore)}</td>
                    <td><Pill tone={t.nextDifficulty}>{t.nextDifficulty}</Pill></td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}

        {data.skill.unattempted.length > 0 ? (
          <div style={{ marginTop: 16 }}>
            <div style={{ color: 'var(--text-faint)', fontSize: 12, marginBottom: 6 }}>NOT YET ATTEMPTED</div>
            <div className="row">
              {data.skill.unattempted.map((t) => <Pill key={t.slug}>{t.name}</Pill>)}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
