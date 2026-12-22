import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

/**
 * Shown to a student whose quiz was ended by automatic proctoring: why it
 * ended, and a 5 minute window to ask their instructor to review it. If the
 * instructor approves, `onReopened` is called and the quiz opens again where
 * it stopped, with the answers and the time that was left.
 */

const REASONS = {
  no_face: 'your face was not visible',
  multiple_faces: 'more than one person was in view',
  camera_covered: 'the camera was covered or dark',
  phone: 'a phone was seen',
  speech: 'talking was heard',
};

const mmss = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function AppealPanel({ quizId, onReopened }) {
  const [t, setT] = useState(undefined); // undefined = loading, null = nothing to show
  const [now, setNow] = useState(Date.now());
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reopened = useRef(false);

  const load = () =>
    api(`/proctor/status/quiz/${encodeURIComponent(quizId)}`)
      .then((s) => setT(s.termination ?? null))
      .catch(() => setT(null));

  useEffect(() => { load(); }, [quizId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  // While waiting for the instructor, check for the answer.
  useEffect(() => {
    if (t?.appeal?.status !== 'pending') return undefined;
    const poll = setInterval(load, 5000);
    return () => clearInterval(poll);
  }, [t?.appeal?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (t?.appeal?.status === 'approved' && !reopened.current) {
      // The server has put the attempt back; the page reloads it.
      reopened.current = true;
      onReopened?.();
    }
  }, [t?.appeal?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const request = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/proctor/appeal/quiz/${encodeURIComponent(quizId)}`, { method: 'POST', body: message.trim() ? { message: message.trim() } : {} });
      await load();
    } catch (e) {
      setError(e.message);
      await load();
    } finally {
      setBusy(false);
    }
  };

  if (!t) return null;
  const left = new Date(t.appealExpiresAt).getTime() - now;
  const open = t.canAppeal && left > 0;
  const status = t.appeal?.status;

  return (
    <div className="card" style={{ marginBottom: 14, borderColor: 'var(--bad)' }} role="status">
      <h3 style={{ margin: 0 }}>Your quiz was ended automatically</h3>
      <p className="card-sub" style={{ margin: '6px 0 10px' }}>
        Proctoring ended it because {REASONS[t.reason] ?? 'a rule was broken'}. The answers you had written were handed in and are being marked.
        A person decides on a review, not the software.
      </p>

      {open ? (
        <>
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Request a review: <span className="mono">{mmss(left)}</span> left</div>
          <textarea
            value={message}
            maxLength={500}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Optional: tell your instructor what happened (for example, someone walked behind me)"
            style={{ width: '100%', minHeight: 64 }}
          />
          {error ? <div className="alert error" style={{ marginTop: 8 }}>{error}</div> : null}
          <div style={{ marginTop: 8 }}>
            <button className="primary" disabled={busy} onClick={request}>{busy ? 'Sending…' : 'Ask my instructor to review'}</button>
          </div>
        </>
      ) : null}

      {status === 'pending' ? <div>Your request is with your instructor. This page updates by itself.</div> : null}
      {status === 'approved' ? <div className="ok-text">Approved. Your quiz is reopening with your answers and the time you had left.</div> : null}
      {status === 'declined' ? (
        <div>
          Your instructor reviewed the recording and kept the result{t.appeal.note ? `: “${t.appeal.note}”` : '.'}
        </div>
      ) : null}
      {!open && !t.appeal ? <div className="dim">The 5 minutes to ask for a review have passed.</div> : null}
    </div>
  );
}
