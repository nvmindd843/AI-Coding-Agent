import { useEffect, useState } from 'react';
import { useAuth } from '../auth.jsx';

export default function AuthPage() {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState('signin');
  const [form, setForm] = useState({ email: '', password: '', displayName: '' });
  const [error, setError] = useState(null);
  const [pendingMessage, setPendingMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState('');
  // The server reports whether self sign-up is allowed (REGISTRATION=closed
  // hides the "Create account" tab; accounts then come from roster import).
  const [signupOpen, setSignupOpen] = useState(true);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h) => { if (h?.registration === 'closed') setSignupOpen(false); })
      .catch(() => {});
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setPendingMessage(null);
    setBusy(true);
    try {
      if (mode === 'signin') {
        const r = await signIn({ email: form.email, password: form.password, ...(needCode ? { totpCode: code.trim() } : {}) });
        if (r?.twoFactorRequired) setNeedCode(true);
      } else {
        const result = await signUp(form);
        if (result?.pending) {
          setPendingMessage(result.message);
          setMode('signin');
          setForm((f) => ({ ...f, password: '' }));
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="card auth-card">
        <div className="brand" style={{ padding: '0 0 14px' }}>
          <span className="dot" />
          AI Coding Agent
        </div>

        <div className="tabs">
          <button className={`tab ${mode === 'signin' ? 'active' : ''}`} onClick={() => { setMode('signin'); setPendingMessage(null); setNeedCode(false); setCode(''); }}>
            Sign in
          </button>
          {signupOpen ? (
            <button className={`tab ${mode === 'signup' ? 'active' : ''}`} onClick={() => { setMode('signup'); setPendingMessage(null); }}>
              Create account
            </button>
          ) : null}
        </div>

        {error ? <div className="alert error" role="alert">{error}</div> : null}
        {pendingMessage ? <div className="alert ok">{pendingMessage}</div> : null}

        <form onSubmit={submit}>
          {mode === 'signup' ? (
            <div className="field">
              <label htmlFor="displayName">Name</label>
              <input id="displayName" value={form.displayName} onChange={set('displayName')} required autoComplete="name" />
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" value={form.email} onChange={set('email')} required autoComplete="email" />
          </div>

          {needCode && mode === 'signin' ? (
            <div className="field">
              <label htmlFor="totp">Two-factor code</label>
              <input
                id="totp" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus
                inputMode="numeric" autoComplete="one-time-code" maxLength={12} aria-describedby="totp-help"
              />
              <div id="totp-help" style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 5 }}>
                Enter the 6-digit code from your authenticator app, or a recovery code.
              </div>
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={form.password}
              onChange={set('password')}
              required
              minLength={8}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            />
            {mode === 'signup' ? (
              <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 5 }}>At least 8 characters.</div>
            ) : null}
          </div>

          <button className="primary" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
            {busy ? <span className="spin" /> : null}
            {mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <div style={{ marginTop: 16, color: 'var(--text-faint)', fontSize: 12.5, lineHeight: 1.6 }}>
          This instance runs locally. Accounts and submissions are stored in a SQLite file on this machine.
        </div>
      </div>
    </div>
  );
}
