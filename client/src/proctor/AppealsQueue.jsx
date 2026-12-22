import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';

/**
 * Faculty: students whose quiz was ended by automatic proctoring and who asked
 * for a review. Each appeal opens straight at the moment that ended the exam
 * (10 seconds before it), with the snapshots and the earlier faults beside it,
 * so there is nothing to scrub through. A person decides; the system does not
 * re-run the detector on its own verdict.
 */

const FAULT = {
  no_face: 'No face in view',
  multiple_faces: 'More than one face',
  camera_covered: 'Camera covered or dark',
  phone: 'Phone seen',
  speech: 'Talking heard',
};
const fmt = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');

function Appeal({ a, base, onDecided }) {
  const [media, setMedia] = useState(null); // { clip, shots }
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  const open = async () => {
    setErr(null);
    try {
      const clip = a.clip ? (await api(`/proctor/recordings/${a.clip.recordingId}/link`)).url : null;
      const shots = [];
      for (const id of a.snapshots.slice(0, 6)) shots.push((await api(`/proctor/recordings/${id}/link`)).url);
      setMedia({ clip, shots });
    } catch (e) { setErr(e.message); }
  };
  const decide = async (approve) => {
    if (approve && !window.confirm('Reopen this exam? The student gets their answers and the time they had left back.')) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`${base}/${a.id}/decide`.replace('/appeals/', '/appeals/'), { method: 'POST', body: { approve, ...(note.trim() ? { note: note.trim() } : {}) } });
      onDecided();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const pending = a.status === 'pending';
  return (
    <div className="card" style={{ marginBottom: 10, borderColor: pending ? 'var(--warn)' : undefined }}>
      <div className="row between" style={{ gap: 8, flexWrap: 'wrap' }}>
        <div>
          <strong>{a.name}</strong> <span className="dim">{a.email}</span>
          <div className="dim" style={{ fontSize: 12 }}>
            Asked {fmt(a.requestedAt)} · ended by: <strong>{FAULT[a.faultKind] ?? a.faultKind ?? 'unknown'}</strong> at {fmt(a.faultAt)}
          </div>
        </div>
        <span className={`chip ${pending ? 'warn' : a.status === 'approved' ? 'ok' : 'dim'}`}>{pending ? 'Waiting for you' : a.status}</span>
      </div>
      {a.message ? <p style={{ margin: '8px 0' }}>“{a.message}”</p> : null}

      <div className="proctor-timeline" style={{ margin: '8px 0' }}>
        {a.faults.map((f) => (
          <div key={f.id} className={`proctor-event ${f.terminating ? 'flagged' : ''}`}>
            <span className="mono">{fmt(f.at)}</span>
            <span>{f.terminating ? '⛔ ' : '⚑ '}{FAULT[f.kind] ?? f.kind}{f.terminating ? ' (ended the exam)' : ''}{f.voidedAt ? ' (removed)' : ''}</span>
          </div>
        ))}
      </div>

      {!media ? (
        <button className="sm" onClick={open} disabled={!a.clip && a.snapshots.length === 0}>
          {a.clip || a.snapshots.length ? 'Show the clip and snapshots' : 'No footage was kept for this one'}
        </button>
      ) : (
        <div>
          {media.clip ? (
            <video src={`${media.clip}#t=${a.clip.startSeconds}`} controls style={{ width: '100%', borderRadius: 8 }} />
          ) : <div className="dim">The clip around that moment is not available.</div>}
          {media.shots.length ? (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {media.shots.map((u) => <img key={u} src={u} alt="Snapshot taken when the fault was flagged" style={{ width: 150, borderRadius: 6 }} />)}
            </div>
          ) : null}
          <div className="dim" style={{ fontSize: 11 }}>Opens 10 seconds before the moment that ended the exam. Links expire in 5 minutes; opening them is logged.</div>
        </div>
      )}
      {err ? <div className="alert error" role="alert" style={{ marginTop: 8 }}>{err}</div> : null}

      {pending ? (
        <div style={{ marginTop: 10 }}>
          <input placeholder="Optional note for the student and the record" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} style={{ width: '100%', marginBottom: 6 }} />
          <div className="row" style={{ gap: 8 }}>
            <button className="primary" disabled={busy} onClick={() => decide(true)}>Approve and reopen the exam</button>
            <button className="bad" disabled={busy} onClick={() => decide(false)}>Decline</button>
          </div>
        </div>
      ) : a.note ? <div className="dim" style={{ marginTop: 6 }}>Your note: {a.note}</div> : null}
    </div>
  );
}

export default function AppealsQueue({ base, onChanged }) {
  const [list, setList] = useState(null);
  const load = useCallback(() => api(base).then((r) => setList(r.appeals)).catch(() => setList([])), [base]);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 10000);
    return () => clearInterval(t);
  }, [load]);
  if (!list || list.length === 0) return null;
  const waiting = list.filter((a) => a.status === 'pending').length;
  return (
    <section style={{ margin: '12px 0' }} aria-label="Review requests">
      <h3 style={{ margin: '0 0 8px' }}>Review requests {waiting ? <span className="chip warn">{waiting} waiting</span> : null}</h3>
      {list.map((a) => <Appeal key={a.id} a={a} base={`${base}`} onDecided={() => { load(); onChanged?.(); }} />)}
    </section>
  );
}
