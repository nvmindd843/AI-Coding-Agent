import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBox, Loading } from '../ui.jsx';
import AppealsQueue from '../proctor/AppealsQueue.jsx';

/**
 * Faculty: watch a whole class sit an exam, and review afterwards.
 *
 * Built for a full room (up to 200 students). The page never tries to show
 * everyone at once: students are paged 24 to a screen, and the browser asks the
 * media server for video ONLY for the tiles on screen. Audio is fetched only for
 * the one student opened in the focus panel. A page of 24 costs about 6 Mbps;
 * the other 176 cost nothing until their page is opened.
 */

const PAGE_SIZE = 24;
const POLL_MS = 8000;

const STATUS = {
  live: { label: 'Live', tone: 'ok' },
  pending: { label: 'Connecting', tone: 'warn' },
  disconnected: { label: 'Disconnected', tone: 'bad' },
  not_joined: { label: 'Not joined', tone: 'dim' },
  ended: { label: 'Finished', tone: 'info' },
};

const EVENT_LABEL = {
  confirmed: 'Camera and microphone confirmed',
  connected: 'Connected',
  disconnected: 'Connection dropped',
  camera_off: 'Camera turned off',
  camera_on: 'Camera turned on',
  camera_lost: 'Camera stopped working',
  camera_restored: 'Camera restored',
  mic_off: 'Microphone turned off',
  mic_on: 'Microphone turned on',
  mic_lost: 'Microphone stopped working',
  mic_restored: 'Microphone restored',
  permission_revoked: 'Camera/mic permission withdrawn',
  network_offline: 'Student’s network dropped',
  network_online: 'Student’s network back',
  no_face: 'No face in view',
  multiple_faces: 'More than one face in view',
  camera_covered: 'Camera covered or dark',
  phone: 'A phone was seen (ended the exam)',
  speech: 'Talking was heard (ended the exam)',
  detector_unavailable: 'Detection could not start on this computer',
  appeal_requested: 'Asked for a review',
  appeal_approved: 'Review approved: exam reopened',
  appeal_declined: 'Review declined',
  left_exam_page: 'Left the exam page',
  recording_failed: 'A recording failed',
  exam_finished: 'Finished the exam',
};

const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const fmtDur = (ms) => {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
};
const fmtSize = (b) => (b == null ? '—' : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export default function ProctorMonitor({ kind }) {
  const { id: classId, quizId, questionId } = useParams();
  const publicId = kind === 'quiz' ? quizId : questionId;
  const qs = kind === 'assignment' ? `?class=${encodeURIComponent(classId)}` : '';
  const api_ = useCallback((verb, suffix = '') => `/proctor/${verb}/${kind}/${encodeURIComponent(publicId)}${suffix}${qs}`, [kind, publicId, qs]);
  const back = kind === 'quiz' ? `/classes/${classId}/quizzes/${quizId}` : `/classes/${classId}/assignments/${questionId}`;

  const [cfg, setCfg] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [focus, setFocus] = useState(null); // userId
  const [conn, setConn] = useState('off'); // off | connecting | live | error
  const [tick, setTick] = useState(0); // bumped when media tracks come and go

  const roomRef = useRef(null);
  const syncRef = useRef(() => {});

  /* ---- config + roster ---- */
  const loadConfig = useCallback(async () => {
    try {
      setCfg(await api(api_('config')));
    } catch (e) {
      setError(e.message);
    }
  }, [api_]);

  const loadRoster = useCallback(async () => {
    try {
      setData(await api(api_('monitor')));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [api_]);

  useEffect(() => { loadConfig(); loadRoster(); }, [loadConfig, loadRoster]);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) loadRoster(); }, POLL_MS);
    return () => clearInterval(t);
  }, [loadRoster]);

  const room = cfg?.room;
  const watchable = Boolean(room && !room.endedAt);

  /* ---- live connection (subscribe-only, hidden from students) ---- */
  useEffect(() => {
    if (!watchable) return undefined;
    let cancelled = false;
    let lkRoom = null;
    (async () => {
      setConn('connecting');
      try {
        const [{ Room, RoomEvent }, w] = await Promise.all([
          import('livekit-client'),
          api(api_('watch'), { method: 'POST', body: {} }),
        ]);
        if (cancelled) return;
        lkRoom = new Room({ adaptiveStream: false, dynacast: false });
        roomRef.current = lkRoom;
        const bump = () => { setTick((t) => t + 1); syncRef.current(); };
        lkRoom
          .on(RoomEvent.ParticipantConnected, bump)
          .on(RoomEvent.ParticipantDisconnected, bump)
          .on(RoomEvent.TrackPublished, bump)
          .on(RoomEvent.TrackUnpublished, bump)
          .on(RoomEvent.TrackSubscribed, () => setTick((t) => t + 1))
          .on(RoomEvent.TrackUnsubscribed, () => setTick((t) => t + 1))
          .on(RoomEvent.Disconnected, () => { if (!cancelled) setConn('error'); });
        // Nothing is subscribed until a tile asks for it.
        await lkRoom.connect(w.url, w.token, { autoSubscribe: false });
        if (cancelled) { lkRoom.disconnect(); return; }
        setConn('live');
        syncRef.current();
      } catch (e) {
        if (!cancelled) { setConn('error'); setError(e.message); }
      }
    })();
    return () => {
      cancelled = true;
      try { lkRoom?.disconnect(); } catch { /* closed */ }
      roomRef.current = null;
    };
  }, [watchable, api_]);

  /* ---- who is on screen ---- */
  const students = data?.students ?? [];
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return students.filter((s) => {
      if (needle && !`${s.name} ${s.email}`.toLowerCase().includes(needle)) return false;
      switch (filter) {
        case 'live': return s.status === 'live';
        case 'attention': return s.flags > 0 || s.faults > 0 || s.terminated || s.lockdownViolations > 0 || s.status === 'disconnected';
        case 'notjoined': return s.status === 'not_joined';
        case 'disconnected': return s.status === 'disconnected';
        default: return true;
      }
    });
  }, [students, filter, search]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const focused = students.find((s) => s.userId === focus) ?? null;

  /* ---- ask the media server for exactly what is on screen ---- */
  const visibleKey = visible.map((s) => s.identity).join(',');
  const focusIdentity = focused?.identity ?? null;
  useEffect(() => {
    syncRef.current = () => {
      const lkRoom = roomRef.current;
      if (!lkRoom || conn === 'off') return;
      const want = new Set(visibleKey ? visibleKey.split(',') : []);
      for (const p of lkRoom.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values()) {
          const isVideo = pub.kind === 'video';
          const should = isVideo ? want.has(p.identity) || p.identity === focusIdentity : p.identity === focusIdentity;
          if (pub.isSubscribed !== should) pub.setSubscribed(should);
        }
      }
    };
    syncRef.current();
  }, [visibleKey, focusIdentity, conn]);

  const counts = data?.counts;

  if (error && !data && !cfg) return <div className="page"><ErrorBox error={error} onRetry={() => { loadConfig(); loadRoster(); }} /></div>;
  if (!cfg || !data) return <div className="page"><Loading rows={4} /></div>;

  /* ---- not switched on yet ---- */
  if (!room) {
    return (
      <div className="page" style={{ maxWidth: 760 }}>
        <Link to={back} className="dim">← Back</Link>
        <h1>Live proctoring</h1>
        <SetupPanel cfg={cfg} onSave={async (body) => { setCfg(await api(api_('config'), { method: 'PUT', body })); loadRoster(); }} />
      </div>
    );
  }

  return (
    <div className="page proctor-page">
      <div className="row between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <Link to={back} className="dim">← Back</Link>
          <h1 style={{ margin: '4px 0' }}>Live proctoring</h1>
          <div className="dim">{data.exam.title} · {data.exam.className}</div>
        </div>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <ConnChip conn={conn} ended={Boolean(room.endedAt)} />
          {!room.endedAt ? (
            <button
              onClick={async () => {
                const turningOff = room.enabled;
                if (turningOff && !window.confirm('Stop requiring cameras? Students who have not started will be able to begin without one. Students already connected stay connected and recorded. Use this if the proctoring service has an outage.')) return;
                try {
                  await api(api_('config'), { method: 'PUT', body: { enabled: !turningOff } });
                  await loadConfig();
                } catch (e) { setError(e.message); }
              }}
            >
              {room.enabled ? 'Stop requiring cameras' : 'Require cameras again'}
            </button>
          ) : null}
          {!room.endedAt ? (
            <button
              className="bad"
              onClick={async () => {
                if (!window.confirm('End proctoring for everyone? Students are disconnected and this cannot be reopened. Recordings are kept.')) return;
                try { await api(api_('end'), { method: 'POST', body: {} }); await loadConfig(); await loadRoster(); } catch (e) { setError(e.message); }
              }}
            >
              End proctoring
            </button>
          ) : null}
        </div>
      </div>

      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {!room.enabled && !room.endedAt ? (
        <div className="alert warn" role="status">
          Cameras are <strong>not required</strong> right now: students can begin without one. Anyone already connected is still shown and recorded.
        </div>
      ) : null}

      <div className="proctor-stats">
        <Stat n={counts.live} label="live" tone="ok" />
        <Stat n={counts.disconnected} label="disconnected" tone={counts.disconnected ? 'bad' : 'dim'} />
        <Stat n={counts.notJoined} label="not joined" />
        <Stat n={counts.finished} label="finished" tone="info" />
        <Stat n={counts.flagged} label="need a look" tone={counts.flagged ? 'warn' : 'dim'} />
        <Stat n={`${counts.enrolled}`} label="enrolled" />
        <Stat n={`${data.students.filter((x) => x.status === 'live' && !x.detectorSilent).length}/${counts.live}`} label="detectors running" tone={data.students.some((x) => x.detectorSilent) ? 'bad' : 'ok'} />
        <Stat n={counts.terminated ?? 0} label="ended automatically" tone={counts.terminated ? 'bad' : 'dim'} />
        {kind === 'quiz' ? <Stat n={counts.appealsPending ?? 0} label="reviews waiting" tone={counts.appealsPending ? 'warn' : 'dim'} /> : null}
      </div>

      {kind === 'quiz' ? <AppealsQueue base={`/proctor/appeals/quiz/${encodeURIComponent(publicId)}`} onChanged={loadRoster} /> : null}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        {[['all', 'Everyone'], ['live', 'Live'], ['attention', 'Needs attention'], ['disconnected', 'Disconnected'], ['notjoined', 'Not joined']].map(([k, l]) => (
          <button key={k} className={`sm ${filter === k ? 'primary' : ''}`} onClick={() => { setFilter(k); setPage(0); }}>{l}</button>
        ))}
        <input placeholder="Find a student…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} style={{ minWidth: 200 }} />
        <span className="dim" style={{ marginLeft: 'auto' }}>{filtered.length} students · page {safePage + 1} of {pages}</span>
        <button className="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>‹ Prev</button>
        <button className="sm" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}>Next ›</button>
      </div>

      <div className={`proctor-layout ${focused ? 'has-focus' : ''}`}>
        <div className="proctor-grid">
          {visible.length === 0 ? <div className="dim">No students match.</div> : null}
          {visible.map((s) => (
            <Tile key={s.userId} s={s} roomRef={roomRef} tick={tick} selected={focus === s.userId} onOpen={() => setFocus(s.userId)} watching={conn === 'live'} />
          ))}
        </div>
        {focused ? (
          <FocusPanel
            key={focused.userId}
            s={focused}
            roomRef={roomRef}
            tick={tick}
            api_={api_}
            kind={kind}
            publicId={publicId}
            qs={qs}
            onClose={() => setFocus(null)}
            canWatch={conn === 'live'}
          />
        ) : null}
      </div>
    </div>
  );
}

function Stat({ n, label, tone = '' }) {
  return (
    <div className="proctor-stat">
      <b className={tone ? `${tone}-text` : ''}>{n}</b>
      <span>{label}</span>
    </div>
  );
}

function ConnChip({ conn, ended }) {
  if (ended) return <span className="chip info">Closed</span>;
  const m = { connecting: ['warn', 'Connecting…'], live: ['ok', '● Watching live'], error: ['bad', 'Live view lost: reload'], off: ['dim', 'Not watching'] }[conn];
  return <span className={`chip ${m[0]}`}>{m[1]}</span>;
}

/** Attach the student's camera track (when subscribed) to a <video>. */
function useRemoteVideo(roomRef, identity, tick, withAudio) {
  const vRef = useRef(null);
  const aRef = useRef(null);
  useEffect(() => {
    const p = roomRef.current?.remoteParticipants.get(identity);
    const camPub = [...(p?.trackPublications.values() ?? [])].find((x) => x.kind === 'video');
    const micPub = [...(p?.trackPublications.values() ?? [])].find((x) => x.kind === 'audio');
    const vt = camPub?.videoTrack;
    const at = withAudio ? micPub?.audioTrack : null;
    if (vt && vRef.current) vt.attach(vRef.current);
    if (at && aRef.current) at.attach(aRef.current);
    return () => {
      if (vt && vRef.current) vt.detach(vRef.current);
      if (at && aRef.current) at.detach(aRef.current);
    };
  }, [roomRef, identity, tick, withAudio]);
  const hasVideo = Boolean([...(roomRef.current?.remoteParticipants.get(identity)?.trackPublications.values() ?? [])].find((x) => x.kind === 'video' && x.isSubscribed));
  return { vRef, aRef, hasVideo };
}

function Tile({ s, roomRef, tick, selected, onOpen, watching }) {
  const { vRef, hasVideo } = useRemoteVideo(roomRef, s.identity, tick, false);
  const st = STATUS[s.status] ?? STATUS.not_joined;
  const attention = s.flags > 0 || s.faults > 0 || s.terminated || s.lockdownViolations > 0 || s.status === 'disconnected';
  return (
    <button className={`proctor-tile ${selected ? 'selected' : ''} ${attention ? 'attention' : ''}`} onClick={onOpen} title={s.email}>
      <div className="proctor-video">
        <video ref={vRef} muted playsInline autoPlay />
        {!hasVideo ? (
          <span className="proctor-novideo">
            {s.status === 'live' ? (watching ? 'Loading video…' : 'Not watching') : st.label}
          </span>
        ) : null}
      </div>
      <div className="proctor-meta">
        <span className="proctor-name">{s.name}</span>
        <span className="row" style={{ gap: 4 }}>
          {s.terminated ? <span className="chip bad" title={`Ended automatically: ${EVENT_LABEL[s.terminatedReason] ?? s.terminatedReason}`}>⛔ ended{s.appealStatus === 'pending' ? ' · appeal' : ''}</span> : null}
          {!s.terminated && s.faults > 0 ? <span className="chip warn" title="Camera and microphone faults counted so far (the third ends the exam)">⚠ {s.faults}/3</span> : null}
          {s.detectorSilent ? <span className="chip bad" title="The detector in the student's browser has stopped reporting">detector off</span> : null}
          {s.flags > 0 ? <span className="chip warn" title={`Last: ${EVENT_LABEL[s.lastFlag] ?? s.lastFlag}`}>⚑ {s.flags}</span> : null}
          {s.lockdownViolations > 0 ? <span className="chip bad" title="Left the exam screen">⤴ {s.lockdownViolations}</span> : null}
          <span className={`chip ${st.tone}`}>{st.label}</span>
        </span>
      </div>
    </button>
  );
}

function FocusPanel({ s, roomRef, tick, api_, kind, publicId, qs, onClose, canWatch }) {
  const { vRef, aRef, hasVideo } = useRemoteVideo(roomRef, s.identity, tick, true);
  const [detail, setDetail] = useState(null);
  const [err, setErr] = useState(null);
  const [player, setPlayer] = useState(null);
  const [muted, setMuted] = useState(false);

  const load = useCallback(async () => {
    if (!s.sessionId) { setDetail(null); return; }
    try {
      setDetail(await api(`/proctor/session/${kind}/${encodeURIComponent(publicId)}/${s.sessionId}${qs}`));
    } catch (e) { setErr(e.message); }
  }, [s.sessionId, kind, publicId, qs]);
  useEffect(() => { load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [load]);

  const play = async (rec) => {
    setErr(null);
    try {
      const r = await api(`/proctor/recordings/${rec.id}/link`);
      setPlayer({ url: r.url, kind: rec.kind, id: rec.id });
    } catch (e) { setErr(e.message); }
  };

  const st = STATUS[s.status] ?? STATUS.not_joined;
  return (
    <aside className="card proctor-focus">
      <div className="row between">
        <div>
          <h3 style={{ margin: 0 }}>{s.name}</h3>
          <div className="dim" style={{ fontSize: 12 }}>{s.email}</div>
        </div>
        <button className="sm" onClick={onClose} aria-label="Close">✕</button>
      </div>

      <div className="proctor-video big">
        <video ref={vRef} playsInline autoPlay />
        <audio ref={aRef} autoPlay muted={muted} />
        {!hasVideo ? <span className="proctor-novideo">{s.status === 'live' ? (canWatch ? 'Loading video…' : 'Not watching') : st.label}</span> : null}
      </div>
      <div className="row" style={{ gap: 8, margin: '8px 0' }}>
        <span className={`chip ${st.tone}`}>{st.label}</span>
        <button className="sm" onClick={() => setMuted((m) => !m)}>{muted ? '🔇 Unmute audio' : '🔊 Mute audio'}</button>
        <span className="dim" style={{ fontSize: 12 }}>Joins: {s.joins}{s.firstJoinedAt ? ` · first ${fmtTime(s.firstJoinedAt)}` : ''}</span>
      </div>

      {err ? <div className="alert error" role="alert">{err}</div> : null}

      <h4 style={{ marginBottom: 4 }}>Timeline</h4>
      <div className="proctor-timeline">
        {!detail ? <span className="dim">{s.sessionId ? 'Loading…' : 'This student has not joined.'}</span> : null}
        {detail?.events.length === 0 ? <span className="dim">Nothing recorded yet.</span> : null}
        {detail?.events.map((e, i) => (
          <div key={`${e.at}-${i}`} className={`proctor-event ${e.flagged ? 'flagged' : ''}`}>
            <span className="mono">{fmtTime(e.at)}</span>
            <span>{e.flagged ? '⚑ ' : ''}{EVENT_LABEL[e.type] ?? e.type}{e.detail ? ` (${e.detail})` : ''}</span>
          </div>
        ))}
      </div>

      <h4 style={{ marginBottom: 4 }}>Flagged clips and snapshots</h4>
      {!detail || detail.recordings.length === 0 ? (
        <div className="dim">{detail ? 'None. Video is only kept around a flagged moment, for 10 days after the exam.' : '—'}</div>
      ) : (
        <table className="proctor-recs">
          <tbody>
            {detail.recordings.map((r) => (
              <tr key={r.id}>
                <td>{r.kind === 'audio' ? '🎤 Audio' : r.kind === 'snapshot' ? '📷 Snapshot' : '🎥 Clip'}</td>
                <td className="mono">{fmtTime(r.startedAt)}</td>
                <td>{fmtDur(r.durationMs)}</td>
                <td>{fmtSize(r.sizeBytes)}</td>
                <td>
                  {r.status === 'complete' ? <button className="sm" onClick={() => play(r)}>Play</button>
                    : <span className="chip dim">{r.status === 'deleted' ? 'Deleted (retention)' : r.status}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {player ? (
        <div style={{ marginTop: 8 }}>
          {player.kind === 'audio'
            ? <audio key={player.id} src={player.url} controls autoPlay style={{ width: '100%' }} />
            : player.kind === 'snapshot'
              ? <img key={player.id} src={player.url} alt="Snapshot taken when the fault was flagged" style={{ width: '100%', borderRadius: 8 }} />
              : <video key={player.id} src={player.url} controls autoPlay style={{ width: '100%', borderRadius: 8 }} />}
          <div className="dim" style={{ fontSize: 11 }}>This link expires in 5 minutes. Opening a recording is logged.</div>
        </div>
      ) : null}
    </aside>
  );
}

function SetupPanel({ cfg, onSave }) {
  const [record, setRecord] = useState(true);
  const [cap, setCap] = useState(cfg.defaults.maxStudents);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  if (!cfg.configured) {
    return (
      <div className="card">
        <p>Live proctoring isn’t set up on this server yet. An administrator needs to add the media server and recording storage settings (see <code>.env.example</code>, “Live video + audio proctoring”).</p>
      </div>
    );
  }
  return (
    <div className="card">
      <p style={{ marginTop: 0 }}>
        Turn this on and students must connect their camera and microphone before they can begin. You can watch the whole class live. Each student’s browser checks for no face, a second face, a covered camera, a phone and talking; the third fault, a phone, or about 5 seconds of talking ends the exam and hands the answers in. Nothing is recorded unless something is flagged.
      </p>
      <label className="row" style={{ gap: 8, margin: '10px 0' }}>
        <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} />
        <span>Keep a short clip and snapshot when something is flagged (deleted 10 days after the exam)</span>
      </label>
      <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
        <label>Most students at once (max {cfg.maxStudentsLimit})
          <input type="number" min={1} max={cfg.maxStudentsLimit} value={cap} onChange={(e) => setCap(Number(e.target.value))} style={{ display: 'block', width: 120 }} />
        </label>
      </div>
      {err ? <div className="alert error" role="alert" style={{ marginTop: 10 }}>{err}</div> : null}
      <button
        className="primary"
        style={{ marginTop: 14 }}
        disabled={busy}
        onClick={async () => {
          setBusy(true); setErr(null);
          try { await onSave({ enabled: true, record, maxStudents: cap }); } catch (e) { setErr(e.message); } finally { setBusy(false); }
        }}
      >
        {busy ? 'Saving…' : 'Turn on live proctoring'}
      </button>
      <p className="dim" style={{ fontSize: 12, marginBottom: 0 }}>
        Recording can’t be switched once a student has joined, and closing proctoring can’t be undone. Flagged footage is deleted automatically 10 days after the exam, and is held while a review request is open.
      </p>
    </div>
  );
}
