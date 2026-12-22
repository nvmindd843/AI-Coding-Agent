import { useEffect, useState } from 'react';
import { api, setToken } from '../api.js';
import TwoFactor from './TwoFactor.jsx';
import { useAuth } from '../auth.jsx';
import { Pill, ErrorBox, fmtMs } from '../ui.jsx';

export default function Settings() {
  const { user, updateUser } = useAuth();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [preferredLanguage, setPreferredLanguage] = useState(user.preferredLanguage);
  const [languages, setLanguages] = useState([]);
  const [limits, setLimits] = useState(null);
  const [health, setHealth] = useState(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaved, setPwSaved] = useState(false);
  const [pwError, setPwError] = useState(null);
  const [pwBusy, setPwBusy] = useState(false);

  useEffect(() => {
    api('/code/languages').then((r) => { setLanguages(r.languages); setLimits(r.limits); }).catch(() => {});
    api('/health').then(setHealth).catch(() => {});
  }, []);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const r = await api('/profile', { method: 'PATCH', body: { displayName, preferredLanguage } });
      updateUser(r.user);
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setPwBusy(true);
    setPwError(null);
    setPwSaved(false);
    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      setPwBusy(false);
      return;
    }
    try {
      const r = await api('/profile/password', { method: 'POST', body: { currentPassword, newPassword }, keepSessionOn401: true });
      // Other sessions were just ended server-side; keep this one alive.
      if (r.token) setToken(r.token);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwSaved(true);
    } catch (err) {
      setPwError(err.message);
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 860 }}>
      <div className="page-head">
        <h1>Settings</h1>
        <p>Your preferences, and what this server can actually do.</p>
      </div>

      <ErrorBox error={error} />
      {saved ? <div className="alert ok">Preferences saved.</div> : null}

      <form className="card" style={{ marginBottom: 14 }} onSubmit={save}>
        <h3>Preferences</h3>
        <div className="grid cols-2">
          <div className="field">
            <label htmlFor="name">Display name</label>
            <input id="name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={80} />
          </div>
          <div className="field">
            <label htmlFor="lang">Default language</label>
            <select id="lang" value={preferredLanguage} onChange={(e) => setPreferredLanguage(e.target.value)}>
              {languages.map((l) => (
                <option key={l.id} value={l.id} disabled={!l.available}>
                  {l.label}{l.available ? '' : ' — unavailable'}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button className="primary" disabled={busy}>{busy ? <span className="spin" /> : null} Save</button>
      </form>

      <form className="card" style={{ marginBottom: 14 }} onSubmit={changePassword}>
        <h3>Change password</h3>
        <div className="card-sub">Your current password is required, even though you're already signed in.</div>
        <ErrorBox error={pwError} />
        {pwSaved ? <div className="alert ok">Password changed.</div> : null}
        <div className="grid cols-2">
          <div className="field">
            <label htmlFor="current-pw">Current password</label>
            <input
              id="current-pw" type="password" autoComplete="current-password" required
              value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)}
            />
          </div>
          <div />
          <div className="field">
            <label htmlFor="new-pw">New password</label>
            <input
              id="new-pw" type="password" autoComplete="new-password" required minLength={8}
              value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="confirm-pw">Confirm new password</label>
            <input
              id="confirm-pw" type="password" autoComplete="new-password" required minLength={8}
              value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
        </div>
        <button className="primary" disabled={pwBusy}>{pwBusy ? <span className="spin" /> : null} Change password</button>
      </form>

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Execution environment</h3>
        <div className="card-sub">
          Submitted code runs in an isolated working directory under strict limits. Languages whose
          toolchain is missing on this machine are disabled rather than hidden.
        </div>
        <table>
          <thead><tr><th>Language</th><th>Status</th><th>Version</th></tr></thead>
          <tbody>
            {languages.map((l) => (
              <tr key={l.id}>
                <td>{l.label}</td>
                <td>
                  <Pill tone={l.available ? 'ok' : 'bad'}>{l.available ? 'available' : 'not installed'}</Pill>
                </td>
                <td className="mono" style={{ color: 'var(--text-dim)' }}>{l.version ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {limits ? (
          <div style={{ marginTop: 14, color: 'var(--text-dim)' }}>
            Per test case: <strong>{fmtMs(limits.timeoutMs)}</strong> wall clock,{' '}
            <strong>{limits.memoryMb} MB</strong> memory. Compilation gets up to{' '}
            <strong>{fmtMs(limits.compileTimeoutMs)}</strong>.
          </div>
        ) : null}
      </div>

      <TwoFactor />

      <div className="card">
        <h3>Server</h3>
        {!health ? (
          <div className="skeleton" style={{ height: 60 }} />
        ) : (
          <table>
            <tbody>
              <tr><td style={{ width: 220, color: 'var(--text-dim)' }}>Environment</td><td className="mono">{health.env}</td></tr>
              <tr>
                <td style={{ color: 'var(--text-dim)' }}>Practice problems</td>
                <td>
                  <Pill tone="ok">{health.questionGeneration}</Pill>
                  {health.model ? <span className="mono" style={{ marginLeft: 8 }}>{health.model}</span> : null}
                </td>
              </tr>
              <tr>
                <td style={{ color: 'var(--text-dim)' }}>Execution queue</td>
                <td className="mono">
                  {health.execution.active} running, {health.execution.queued} queued (limit {health.execution.limit})
                </td>
              </tr>
            </tbody>
          </table>
        )}
        {health && !health.model ? (
          <div className="alert" style={{ marginTop: 12, marginBottom: 0 }}>
            No <code>ANTHROPIC_API_KEY</code> is configured, so Practice serves from the built-in
            bank of {health.bank?.available ?? 0} problems. That is a fully working setup — hidden
            tests, scoring, feedback and adaptive difficulty all behave identically, and so do the
            learning path, hints and worked solutions.
            <div style={{ color: 'var(--text-faint)', fontSize: 12.5, marginTop: 6 }}>
              Adding a key to <code>.env</code> and restarting switches Practice to writing new
              problems on demand, which removes the fixed limit of {health.bank?.total ?? 0}.
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
