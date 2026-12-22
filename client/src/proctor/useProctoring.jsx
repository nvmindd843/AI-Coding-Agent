import { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken } from '../api.js';
import { startDetector } from './detector.js';

/**
 * Student side of live proctoring.
 *
 *   const proctor = useProctoring({ kind: 'quiz', publicId, enabled, active });
 *   <button onClick={() => proctor.guard(start)}>Start</button>
 *   {proctor.gate}    // consent + camera check, shown only when needed
 *   {proctor.badge}   // small self-view while the exam runs
 *
 * `guard(fn)` runs `fn` straight away when the exam is not proctored (or the
 * camera is already connected). Otherwise it opens the gate and runs `fn` from
 * the student's "Begin" click, which keeps the user gesture that full screen
 * needs.
 *
 * `active` is "the exam is in progress". While it is true the camera is kept
 * connected, reconnects by itself after a dropped connection or a page reload,
 * and reports a camera or microphone that stops. When it turns false the camera
 * disconnects. Nothing here decides anything about the student: it only keeps
 * the stream up and tells the server what it sees. The server is what refuses to
 * start the exam, and it confirms with the media server that the camera and
 * microphone are really publishing.
 *
 * The LiveKit client is loaded only when proctoring is actually in use.
 */

let livekit;
const CLIP_MS = 10_000; // each clip is playable on its own
const KEEP_CLIPS = 6; // the last minute stays in memory, nowhere else
const AFTER_MS = 30_000; // after a flag, keep sending for this long

/**
 * Nothing is uploaded while all is well. The last minute of video is held in
 * memory as short clips; when something is flagged, flag() sends the clips
 * already held (the lead-up) and keeps sending for 30 s more. The server only
 * accepts clips around a flagged moment, so this is a saving, not the safeguard.
 * Returns { stop, flag }.
 */
function startBuffer(getTracks, path) {
  let stopped = false;
  let rec = null;
  let queue = Promise.resolve();
  let sendUntil = 0;
  const ring = [];
  const upload = async (blob, type, query) => {
    for (let i = 0; i < 30; i += 1) {
      try {
        const res = await fetch(`/api${path}?${query}`, {
          method: 'POST',
          headers: { 'content-type': type, authorization: `Bearer ${getToken()}` },
          body: blob,
        });
        if (res.ok || (res.status < 500 && res.status !== 429)) return;
      } catch { /* offline: retry */ }
      await new Promise((r) => setTimeout(r, 5000));
    }
  };
  const send = (c) => { queue = queue.then(() => upload(c.blob, c.type, `started=${c.started}&ms=${c.ms}`)); };
  const next = () => {
    if (stopped) return;
    const live = getTracks().filter((t) => t.readyState === 'live');
    if (!live.length) { setTimeout(next, 1000); return; }
    const mimeType = ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    const current = new MediaRecorder(new MediaStream(live), { mimeType, videoBitsPerSecond: 150_000, audioBitsPerSecond: 32_000 });
    const parts = [];
    const started = Date.now();
    const timer = setTimeout(() => current.state !== 'inactive' && current.stop(), CLIP_MS);
    current.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    current.onstop = () => {
      clearTimeout(timer);
      const type = current.mimeType.split(';')[0];
      if (parts.length) {
        const clip = { blob: new Blob(parts, { type }), type, started, ms: Date.now() - started };
        if (Date.now() < sendUntil) send(clip);
        else { ring.push(clip); while (ring.length > KEEP_CLIPS) ring.shift(); }
      }
      if (!stopped) setTimeout(next, 0);
    };
    current.start();
    rec = current;
  };
  next();
  return {
    flag() {
      sendUntil = Date.now() + AFTER_MS;
      while (ring.length) send(ring.shift());
    },
    stop() {
      stopped = true;
      if (rec && rec.state !== 'inactive') rec.stop();
    },
  };
}

const loadLiveKit = () => (livekit ??= import('livekit-client'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TERMINAL = new Set(['FINISHED', 'CLOSED', 'NOT_ENABLED', 'NOT_OPEN', 'ROOM_FULL']);

const friendly = (e) => {
  const name = e?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The browser is blocking your camera or microphone. Click the camera icon in the address bar, allow both, then try again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No camera or microphone was found. Plug one in (or enable it in your system settings) and try again.';
  }
  if (name === 'NotReadableError') {
    return 'Your camera or microphone is being used by another app. Close it and try again.';
  }
  return e?.message || 'Could not start the camera.';
};

const WARNINGS = {
  no_face: 'No face detected. Look at the camera.',
  multiple_faces: 'More than one person is in view.',
  camera_covered: 'Your camera looks covered or dark.',
  phone: 'A phone is visible. Put it away now.',
  speech: 'Talking detected. Stay quiet.',
};
/** Show a small live readout of what the detector sees. Set to false once you are happy with it. */
const SHOW_DEBUG = true;
const FLAGGING_EVENTS = new Set(['camera_lost', 'mic_lost', 'permission_revoked']);

export function useProctoring({ kind, publicId, enabled = true, active = false, getAnswers, onTerminated }) {
  const [status, setStatus] = useState(null); // the server's answer; null until known
  const [ready, setReady] = useState(false);
  const [phase, setPhase] = useState('idle'); // idle | working | reconnecting
  const [error, setError] = useState(null);
  const [gateOpen, setGateOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [hasPending, setHasPending] = useState(false);
  const [warning, setWarning] = useState(null);
  const [debug, setDebug] = useState(null);
  const [faults, setFaults] = useState(null); // { count, max } once the server has counted one
  const detectorRef = useRef(null);
  const statusRef = useRef(null);
  const terminatedRef = useRef(false);
  const answersRef = useRef(getAnswers);
  const terminatedCb = useRef(onTerminated);
  answersRef.current = getAnswers;
  terminatedCb.current = onTerminated;

  const roomRef = useRef(null);
  const tracksRef = useRef([]);
  const stopRecording = useRef(null);
  const previewRef = useRef(null);
  const badgeRef = useRef(null);
  const pendingRef = useRef(null);
  const activeRef = useRef(active);
  const wasActive = useRef(false);
  const intentional = useRef(false);
  const busy = useRef(false);
  activeRef.current = active;
  statusRef.current = status;

  const path = `/proctor/%s/${kind}/${encodeURIComponent(publicId ?? '')}`;
  const url = (verb) => path.replace('%s', verb);

  const report = useCallback(
    (type, detail) => {
      if (!publicId) return;
      api(url('event'), { method: 'POST', body: { type, ...(detail ? { detail } : {}) } })
        .then(() => { if (FLAGGING_EVENTS.has(type)) stopRecording.current?.flag(); })
        .catch(() => {});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, publicId],
  );

  /* ---- a violation the detector has watched persist: tell the server, which keeps the score ---- */
  const handleFault = useCallback(async (ev) => {
    if (terminatedRef.current || !publicId) return;
    const evidence = ev.snapshot?.();
    let r = null;
    for (let i = 0; i < 3 && !r; i += 1) {
      try {
        r = await api(url('fault'), {
          method: 'POST',
          body: { kind: ev.kind, ...(ev.detail ? { detail: ev.detail } : {}), ...(answersRef.current ? { answers: answersRef.current() } : {}) },
        });
      } catch (e) {
        if (e?.payload?.code) return; // the server answered and said no
        await sleep(3000); // network trouble: try again
      }
    }
    if (!r?.recorded) return;
    setFaults({ count: r.count, max: r.max });
    stopRecording.current?.flag();
    evidence?.then((blob) => {
      if (!blob || !statusRef.current?.record) return;
      fetch(`/api${url('snapshot')}?fault=${r.faultId}`, {
        method: 'POST',
        headers: { 'content-type': 'image/jpeg', authorization: `Bearer ${getToken()}` },
        body: blob,
      }).catch(() => {});
    });
    if (r.terminated) {
      terminatedRef.current = true;
      setWarning(null);
      terminatedCb.current?.(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, publicId]);

  const showStatus = useCallback((st) => {
    const order = ['phone', 'speech', 'camera_covered', 'multiple_faces', 'no_face'];
    const bad = order.find((k) => (k === 'phone' ? st[k] > 0 : k === 'speech' ? st[k] >= 1500 : st[k] >= 500));
    setWarning((prev) => {
      const text = bad ? WARNINGS[bad] : null;
      return prev === text ? prev : text;
    });
  }, []);

  /* ---- ask the server whether this exam is proctored ---- */
  const refresh = useCallback(async () => {
    if (!enabled || !publicId) {
      setStatus({ required: false });
      return { required: false };
    }
    try {
      const s = await api(url('status'));
      setStatus(s);
      return s;
    } catch {
      // Not a proctored exam for this person (or the check failed): behave as before.
      const s = { required: false };
      setStatus(s);
      return s;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, kind, publicId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /* ---- tear down ---- */
  const teardown = useCallback(() => {
    intentional.current = true;
    try { roomRef.current?.disconnect(); } catch { /* already closed */ }
    roomRef.current = null;
    detectorRef.current?.stop();
    detectorRef.current = null;
    stopRecording.current?.stop();
    stopRecording.current = null;
    for (const t of tracksRef.current) {
      try { t.stop(); } catch { /* already stopped */ }
    }
    tracksRef.current = [];
    setWarning(null);
    setReady(false);
    setPhase('idle');
  }, []);

  /* ---- connect: devices, join, publish, confirm ---- */
  const connect = useCallback(
    async ({ quiet = false } = {}) => {
      if (busy.current) return false;
      busy.current = true;
      if (!quiet) setError(null);
      setPhase(quiet ? 'reconnecting' : 'working');
      intentional.current = false;
      try {
        const lk = await loadLiveKit();

        // Devices first: a refused permission should not use up a seat.
        for (const t of tracksRef.current) t.stop();
        const tracks = await lk.createLocalTracks({
          video: { facingMode: 'user', resolution: { width: 320, height: 240, frameRate: 10 } },
          // Keep quiet sounds audible: no noise suppression, normal gain.
          audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true },
        });
        tracksRef.current = tracks;
        const video = tracks.find((t) => t.kind === 'video');
        if (previewRef.current && video) video.attach(previewRef.current);

        const join = await api(url('join'), { method: 'POST', body: { consent: true } });

        const room = new lk.Room({ adaptiveStream: false, dynacast: true });
        roomRef.current = room;
        room
          .on(lk.RoomEvent.Reconnecting, () => { setPhase('reconnecting'); report('network_offline'); })
          .on(lk.RoomEvent.Reconnected, () => { setPhase('idle'); report('network_online'); })
          .on(lk.RoomEvent.Disconnected, () => {
            if (intentional.current || roomRef.current !== room) return;
            setReady(false);
            if (activeRef.current) loopReconnect();
          });
        await room.connect(join.url, join.token);

        for (const t of tracks) {
          await room.localParticipant.publishTrack(
            t,
            t.kind === 'video'
              ? { videoEncoding: { maxBitrate: 250_000, maxFramerate: 10 }, simulcast: false, name: 'camera' }
              : { audioPreset: lk.AudioPresets.speech, dtx: false, red: false, name: 'microphone' },
          );
          // A device that stops mid-exam is reported, then restarted if possible.
          t.on(lk.TrackEvent.Ended, () => deviceLost(t));
        }

        // The server asks the media server whether both really arrived. The
        // media server can lag a moment behind the browser, so retry briefly.
        let confirmed = false;
        let lastErr = null;
        for (let i = 0; i < 6 && !confirmed; i += 1) {
          try {
            await api(url('confirm'), { method: 'POST', body: {} });
            confirmed = true;
          } catch (e) {
            lastErr = e;
            if (e?.payload?.code !== 'NOT_READY') break;
            await sleep(1000);
          }
        }
        if (!confirmed) throw lastErr ?? new Error('Could not confirm your camera.');

        stopRecording.current?.stop();
        stopRecording.current = join.record
          ? startBuffer(() => tracksRef.current.map((t) => t.mediaStreamTrack), url('segment'))
          : null;

        // Detection runs here, on the student's own computer.
        detectorRef.current?.stop();
        detectorRef.current = null;
        if (statusRef.current?.detection !== false) {
          terminatedRef.current = false;
          detectorRef.current = startDetector({
            getVideoTrack: () => tracksRef.current.find((t) => t.kind === 'video')?.mediaStreamTrack,
            getAudioTrack: () => tracksRef.current.find((t) => t.kind === 'audio')?.mediaStreamTrack,
            onFault: handleFault,
            onStatus: showStatus,
            onDebug: SHOW_DEBUG ? setDebug : undefined,
            onHeartbeat: () => { api(url('detector'), { method: 'POST', body: {} }).catch(() => {}); },
            onUnavailable: (e) => report('detector_unavailable', String(e?.message ?? e).slice(0, 200)),
          });
        }

        setReady(true);
        setPhase('idle');
        refresh();
        return true;
      } catch (e) {
        const code = e?.payload?.code;
        setError(TERMINAL.has(code) ? e.message : friendly(e));
        if (TERMINAL.has(code)) intentional.current = true; // do not keep retrying
        for (const t of tracksRef.current) { try { t.stop(); } catch { /* ignore */ } }
        tracksRef.current = [];
        detectorRef.current?.stop();
        detectorRef.current = null;
        try { roomRef.current?.disconnect(); } catch { /* ignore */ }
        roomRef.current = null;
        setReady(false);
        setPhase('idle');
        return false;
      } finally {
        busy.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [kind, publicId],
  );

  const deviceLost = useCallback(
    async (track) => {
      if (intentional.current) return;
      const what = track.kind === 'video' ? 'camera' : 'mic';
      report(`${what === 'camera' ? 'camera' : 'mic'}_lost`);
      let told = false;
      // Keep trying to get it back for as long as the exam is running.
      while (activeRef.current && !intentional.current) {
        await sleep(3000);
        try {
          await track.restartTrack();
          report(`${what === 'camera' ? 'camera' : 'mic'}_restored`);
          return;
        } catch (e) {
          if (!told && (e?.name === 'NotAllowedError' || e?.name === 'SecurityError')) {
            told = true;
            report('permission_revoked');
          }
        }
      }
    },
    [report],
  );

  const loopReconnect = useCallback(async () => {
    for (let i = 0; i < 40 && activeRef.current && !intentional.current; i += 1) {
      await sleep(Math.min(8000, 1500 + i * 500));
      if (!activeRef.current || intentional.current) return;
      if (await connect({ quiet: true })) return;
      if (intentional.current) return; // the server said stop (finished / closed)
    }
  }, [connect]);

  /* ---- exam lifecycle ---- */
  // Resume after a reload mid-exam: the exam is running but there is no camera.
  useEffect(() => {
    if (active && status?.required && !ready && !status.finished && phase === 'idle' && !gateOpen) {
      setGateOpen(true);
    }
  }, [active, status, ready, phase, gateOpen]);

  // Exam over: let go of the camera.
  useEffect(() => {
    if (!active && wasActive.current) teardown();
    wasActive.current = active;
  }, [active, teardown]);

  useEffect(() => () => teardown(), [teardown]);

  /* ---- what the host page calls ---- */
  const guard = useCallback(
    async (fn) => {
      const s = status ?? (await refresh());
      if (!s?.required || ready) return fn();
      pendingRef.current = fn;
      setHasPending(true);
      setGateOpen(true);
      return undefined;
    },
    [status, ready, refresh],
  );

  const begin = () => {
    const fn = pendingRef.current;
    pendingRef.current = null;
    setHasPending(false);
    setGateOpen(false);
    fn?.();
  };

  const cancel = () => {
    pendingRef.current = null;
    setHasPending(false);
    setGateOpen(false);
    if (!activeRef.current) teardown();
  };

  // The preview <video> mounts after the tracks exist; attach when it appears.
  const setPreviewEl = useCallback((el) => {
    previewRef.current = el;
    const v = tracksRef.current.find((t) => t.kind === 'video');
    if (el && v) v.attach(el);
  }, []);
  const setBadgeEl = useCallback((el) => {
    badgeRef.current = el;
    const v = tracksRef.current.find((t) => t.kind === 'video');
    if (el && v) v.attach(el);
  }, []);

  const gate = gateOpen && status?.required ? (
    <div className="proctor-backdrop" role="dialog" aria-modal="true" aria-label="Camera and microphone check">
      <div className="card proctor-gate">
        <h2 style={{ marginTop: 0 }}>{hasPending ? 'Camera and microphone check' : 'Reconnect your camera'}</h2>
        {!hasPending ? (
          <p className="dim" style={{ marginTop: 0 }}>
            Your camera was disconnected. Reconnect it to carry on with the exam. The clock keeps running.
          </p>
        ) : null}
        <ul className="proctor-consent">
          {(status.consent ?? []).map((line) => <li key={line}>{line}</li>)}
        </ul>

        <div className="proctor-preview">
          <video ref={setPreviewEl} muted playsInline autoPlay />
          {!ready ? <span className="proctor-preview-hint">{phase === 'working' ? 'Connecting…' : 'Your camera preview appears here'}</span> : null}
        </div>

        {error ? <div className="alert error" role="alert" style={{ marginTop: 10 }}>{error}</div> : null}

        {!ready ? (
          <>
            <label className="row" style={{ gap: 8, margin: '12px 0', alignItems: 'flex-start' }}>
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: 3 }} />
              <span>I understand and agree to my camera and microphone being used as described above.</span>
            </label>
            <div className="row" style={{ gap: 8 }}>
              <button className="primary" disabled={!agreed || phase === 'working'} onClick={() => connect()}>
                {phase === 'working' ? 'Connecting…' : error ? 'Try again' : 'Turn on camera and microphone'}
              </button>
              {hasPending ? <button onClick={cancel}>Cancel</button> : null}
            </div>
          </>
        ) : (
          <div style={{ marginTop: 12 }}>
            <div className="ok-text" style={{ marginBottom: 10 }}>✓ Camera and microphone are working.</div>
            <button className="primary" onClick={hasPending ? begin : () => setGateOpen(false)}>
              {hasPending ? 'Begin exam' : 'Continue exam'}
            </button>
          </div>
        )}
      </div>
    </div>
  ) : null;

  const badge = status?.required && (ready || phase === 'reconnecting') ? (
    <div className={`proctor-badge ${ready && phase !== 'reconnecting' ? '' : 'warn'}`} aria-live="polite">
      <video ref={setBadgeEl} muted playsInline autoPlay />
      <span className="proctor-badge-label">
        <span className="proctor-dot" />
        {phase === 'reconnecting' ? 'Reconnecting camera…' : status.detection ? 'Proctored · monitored' : 'Proctored · live'}
      </span>
    </div>
  ) : null;

  // What the detector is seeing right now, shown over the exam so a student can fix it before it counts.
  const warningBanner = warning ? (
    <div className="alert error proctor-warning" role="alert" aria-live="assertive">
      <strong>{warning}</strong>
    </div>
  ) : null;

  const debugPanel = SHOW_DEBUG && debug && ready ? (
    <div style={{ position: 'fixed', left: 10, bottom: 10, zIndex: 960, background: 'rgba(0,0,0,.82)', color: '#cfe', font: '11px/1.5 monospace', padding: '8px 10px', borderRadius: 8, maxWidth: 360 }}>
      <div><b>detector:</b> {debug.stage} · {debug.backend}</div>
      <div>faces: {String(debug.faces)} · phone score: {debug.phone} · frames: {debug.frames} · {debug.ms}ms</div>
      <div>objects: {debug.objects}</div>
      <div>brightness: {String(debug.luma)} (spread {String(debug.std)})</div>
      <div>mic: {debug.mic} {debug.talking ? '· TALKING' : ''}</div>
    </div>
  ) : null;

  return {
    debugPanel,
    status,
    required: Boolean(status?.required),
    ready,
    guard,
    gate,
    badge,
    teardown,
    refresh,
    warning,
    warningBanner,
    faults,
  };
}
