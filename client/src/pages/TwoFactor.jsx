import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Pill, ErrorBox, Loading } from '../ui.jsx';

/**
 * Two-factor sign-in (TOTP) for faculty and administrator accounts.
 * Works with any authenticator app; no QR image is rendered, so the secret
 * is shown for manual entry (and as an otpauth link phones can open).
 */
export default function TwoFactor() {
  const { user, updateUser } = useAuth();
  const [status, setStatus] = useState(null);
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(null);
  const [offPassword, setOffPassword] = useState('');
  const [offCode, setOffCode] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const load = () => api('/auth/2fa/status').then(setStatus).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const begin = () => run(async () => setSetup(await api('/auth/2fa/setup', { method: 'POST', body: {} })));

  const enable = (e) => {
    e.preventDefault();
    return run(async () => {
      const r = await api('/auth/2fa/enable', { method: 'POST', body: { code } });
      setRecovery(r.recoveryCodes);
      setSetup(null);
      setCode('');
      updateUser({ ...user, twoFactorEnabled: true });
      await load();
    });
  };

  const disable = (e) => {
    e.preventDefault();
    return run(async () => {
      await api('/auth/2fa/disable', { method: 'POST', body: { password: offPassword, code: offCode }, keepSessionOn401: true });
      setShowOff(false);
      setOffPassword('');
      setOffCode('');
      setRecovery(null);
      updateUser({ ...user, twoFactorEnabled: false });
      await load();
    });
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>Two-factor sign-in</h3>
      {!status ? (
        <Loading rows={1} />
      ) : !status.eligible ? (
        <div className="card-sub" style={{ marginBottom: 0 }}>
          Available to faculty and administrator accounts, which can see other people's data.
        </div>
      ) : (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            <Pill tone={status.enabled ? 'ok' : 'warn'}>{status.enabled ? 'On' : 'Off'}</Pill>
            {status.enabled ? <span style={{ color: 'var(--text-dim)', fontSize: 13 }}>{status.recoveryCodesLeft} recovery codes left</span> : null}
          </div>
          <ErrorBox error={error} />

          {recovery ? (
            <div className="alert ok" role="status">
              <strong>Save these recovery codes now.</strong> Each works once if you lose your authenticator. They are not shown again.
              <pre style={{ marginTop: 8 }}><code>{recovery.join('\n')}</code></pre>
              <button className="sm" onClick={() => setRecovery(null)}>I've saved them</button>
            </div>
          ) : null}

          {!status.enabled && !setup ? (
            <>
              <div className="card-sub">Sign-in will also ask for a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy…).</div>
              <button className="primary" onClick={begin} disabled={busy}>{busy ? <span className="spin" /> : null} Set up two-factor</button>
            </>
          ) : null}

          {setup ? (
            <form onSubmit={enable}>
              <ol style={{ paddingLeft: 18, lineHeight: 1.7, marginTop: 0 }}>
                <li>In your authenticator app, add an account using <em>enter a setup key</em> (or <a href={setup.otpauthUrl}>open the link on your phone</a>).</li>
                <li>Key: <code className="mono" style={{ userSelect: 'all', fontWeight: 700 }}>{setup.secret.match(/.{1,4}/g).join(' ')}</code></li>
                <li>Enter the 6-digit code it shows to confirm.</li>
              </ol>
              <div className="row">
                <div>
                  <label htmlFor="tf-code">6-digit code</label>
                  <input id="tf-code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={8} required />
                </div>
                <button className="primary" style={{ alignSelf: 'flex-end' }} disabled={busy}>Turn on</button>
                <button type="button" className="ghost" style={{ alignSelf: 'flex-end' }} onClick={() => setSetup(null)}>Cancel</button>
              </div>
            </form>
          ) : null}

          {status.enabled ? (
            showOff ? (
              <form onSubmit={disable}>
                <div className="card-sub">Turning it off needs your password and a current code (or a recovery code).</div>
                <div className="row" style={{ alignItems: 'flex-end' }}>
                  <div>
                    <label htmlFor="tf-pw">Password</label>
                    <input id="tf-pw" type="password" value={offPassword} onChange={(e) => setOffPassword(e.target.value)} required autoComplete="current-password" />
                  </div>
                  <div>
                    <label htmlFor="tf-off">Code</label>
                    <input id="tf-off" value={offCode} onChange={(e) => setOffCode(e.target.value)} required autoComplete="one-time-code" />
                  </div>
                  <button className="primary" disabled={busy}>Turn off</button>
                  <button type="button" className="ghost" onClick={() => setShowOff(false)}>Cancel</button>
                </div>
              </form>
            ) : (
              <button className="ghost" onClick={() => setShowOff(true)}>Turn off…</button>
            )
          ) : null}
        </>
      )}
    </div>
  );
}
