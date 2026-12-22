import { createEngine } from './detectionEngine.js';
import { createSpeechDetector } from './speechDetector.js';
import { INPUT, PHONE_CLASS, PERSON_CLASS, toTensorData, bestScore, bestBox } from './yolo.js';

/**
 * Runs detection in the student's own browser: it watches the camera and the
 * microphone, hands what it measures to the rules in detectionEngine.js, and
 * reports each confirmed violation through `onFault`. Nothing here decides
 * anything about the student: the server counts the faults and ends the exam.
 *
 * Face and phone detection use the Human library's blazeface and centernet
 * models, served from this app (/models), so nothing is fetched from a third
 * party. They are loaded only when a proctored exam actually starts.
 *
 * startDetector returns { stop }. If the models cannot load, onUnavailable is
 * called and nobody is penalised: the monitor shows "detector not running".
 */

const FRAME_MS = 150; // pause between video analyses (inference time comes on top)
const AUDIO_MS = 100;
const HEARTBEAT_MS = 15_000;

let humanModule;

async function loadHuman(backend) {
  humanModule ??= import('@vladmandic/human');
  const { Human } = await humanModule;
  const human = new Human({
    modelBasePath: '/models/',
    backend,
    cacheSensitivity: 0,
    debug: false,
    filter: { enabled: false },
    face: {
      enabled: true,
      detector: { modelPath: 'blazeface.json', rotation: false, maxDetected: 4, minConfidence: 0.5 },
      mesh: { enabled: false },
      iris: { enabled: false },
      description: { enabled: false },
      emotion: { enabled: false },
      antispoof: { enabled: false },
      liveness: { enabled: false },
    },
    body: { enabled: false },
    hand: { enabled: false },
    gesture: { enabled: false },
    segmentation: { enabled: false },
    object: { enabled: false },
  });
  await human.load();
  await human.warmup();
  return human;
}

/**
 * The phone model: YOLOv8-nano through onnxruntime-web, served from /models and /ort.
 * It uses the GPU (WebGPU) when the browser has it and falls back to wasm (CPU).
 *
 * Each picture is looked at through up to three views: the whole frame, and the
 * left and right squares zoomed in. A phone that is far from the camera is only
 * a few dozen pixels in one 640-pixel view and easy to miss; zoomed, it is not.
 * score(video) returns { phone, person, view } for the next view(s) in turn.
 */
async function openSession(kind) {
      const ort = kind === 'webgpu'
    ? await import('onnxruntime-web/webgpu')
    : await import('onnxruntime-web/wasm');
  // Only the .wasm is fetched; the loader code is inside the bundle (a separate .mjs would be refused by the dev server).
  ort.env.wasm.wasmPaths = { wasm: kind === 'webgpu' ? '/ort/ort-wasm-simd-threaded.jsep.wasm' : '/ort/ort-wasm-simd-threaded.wasm' };
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create('/models/yolov8n.onnx', { executionProviders: [kind] });
  return { ort, session };
}

const USE_WEBGPU = false;

async function loadYolo() {
  const canvas = document.createElement('canvas');
  canvas.width = INPUT;
  canvas.height = INPUT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let kind = 'wasm';
  let engine = null;
  const run = async () => {
    const { data } = ctx.getImageData(0, 0, INPUT, INPUT);
    const out = await engine.session.run({
      [engine.session.inputNames[0]]: new engine.ort.Tensor('float32', toTensorData(data), [1, 3, INPUT, INPUT]),
    });
    return out[engine.session.outputNames[0]];
  };
  if (USE_WEBGPU && navigator.gpu) {
    try {
      engine = await openSession('webgpu');
      ctx.fillStyle = 'rgb(114,114,114)';
      ctx.fillRect(0, 0, INPUT, INPUT);
      await run(); // prove it works before relying on it
      kind = 'webgpu';
    } catch (e) {
      console.warn('[proctor] webgpu failed, using wasm:', e?.message);
      engine = null;
    }
  }
  if (!engine) engine = await openSession('wasm');

  let cursor = 0;
  let lastMs = 1000;
  const FLOOR = 0.25; // normal phone confidence needed
  const EDGE_FLOOR = 0.15; // lower bar when the box touches the frame edge (phone half out of view)
  const viewsFor = (vw, vh) => {
    const sq = Math.min(vw, vh);
    return [
      { name: 'whole', sx: 0, sy: 0, sw: vw, sh: vh },
      { name: 'left', sx: 0, sy: 0, sw: sq, sh: sq },
      { name: 'right', sx: vw - sq, sy: 0, sw: sq, sh: sq },
      { name: 'top', sx: vw * 0.2, sy: 0, sw: vw * 0.6, sh: vh * 0.6 },
      { name: 'bottom', sx: vw * 0.2, sy: vh * 0.4, sw: vw * 0.6, sh: vh * 0.6 },
    ];
  };
  // Draws a view letterboxed into the 640 square; returns the mapping back to camera pixels.
  const draw = (video, v) => {
    const k = Math.min(INPUT / v.sw, INPUT / v.sh);
    const w = Math.round(v.sw * k);
    const h = Math.round(v.sh * k);
    const px = Math.floor((INPUT - w) / 2);
    const py = Math.floor((INPUT - h) / 2);
    ctx.fillStyle = 'rgb(114,114,114)';
    ctx.fillRect(0, 0, INPUT, INPUT);
    ctx.drawImage(video, v.sx, v.sy, v.sw, v.sh, px, py, w, h);
    return { k, px, py };
  };
  return {
    kind,
    get ms() { return lastMs; },
    async score(video) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const views = viewsFor(vw, vh);
      // Fast: every view every frame. Slow (CPU): the whole frame every time, plus one zoomed view in turn.
      const todo = lastMs < 80 ? views : [views[0], views[1 + (cursor++ % (views.length - 1))]];
      let phone = 0;
      let hit = 0;
      let person = 0;
      let where = '';
      const t0 = performance.now();
      for (const v of todo) {
        const m = draw(video, v);
        const o = await run();
        const b = bestBox(o.data, o.dims, PHONE_CLASS);
        if (b.score > phone) { phone = b.score; where = v.name; }
        // Box edges in camera-frame pixels: does it touch the edge of the picture?
        const x1 = v.sx + (b.cx - b.w / 2 - m.px) / m.k;
        const x2 = v.sx + (b.cx + b.w / 2 - m.px) / m.k;
        const y1 = v.sy + (b.cy - b.h / 2 - m.py) / m.k;
        const y2 = v.sy + (b.cy + b.h / 2 - m.py) / m.k;
        const atEdge = x1 <= vw * 0.04 || x2 >= vw * 0.96 || y1 <= vh * 0.04 || y2 >= vh * 0.96;
        if (b.score >= (atEdge ? EDGE_FLOOR : FLOOR)) hit = Math.max(hit, b.score, FLOOR);
        if (v.name === 'whole') person = bestScore(o.data, o.dims, PERSON_CLASS);
      }
      lastMs = (performance.now() - t0) / todo.length;
      return { phone, hit, person, view: where, views: todo.length };
    },
  };
}

export function startDetector({ getVideoTrack, getAudioTrack, onFault, onStatus, onHeartbeat, onUnavailable, onDebug }) {
  let stopped = false;
  const timers = [];
  const engine = createEngine();
  const t0 = performance.now();
  const clock = () => performance.now() - t0;

  // What the detector sees right now, published twice a second for the on-screen debug panel.
  const dbg = { stage: 'loading models…', faces: '-', phone: 0, objects: '-', luma: '-', std: '-', ms: '-', mic: '-', talking: false, frames: 0, backend: '-' };
  const publishDebug = () => {
    if (stopped) return;
    onDebug?.({ ...dbg });
    timers.push(setTimeout(publishDebug, 500));
  };
  publishDebug();

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  // Kept in the page (invisible) so the browser keeps decoding frames for it.
  Object.assign(video.style, { position: 'fixed', left: '-9999px', top: '0', width: '4px', height: '4px', opacity: '0', pointerEvents: 'none' });
  document.body.appendChild(video);
  const small = document.createElement('canvas');
  small.width = 64;
  small.height = 48;
  const sctx = small.getContext('2d', { willReadFrequently: true });
  const shot = document.createElement('canvas');
  let boundTrack = null;

  const bind = async () => {
    const track = getVideoTrack();
    if (!track || track.readyState !== 'live') return false;
    if (track !== boundTrack) {
      boundTrack = track;
      video.srcObject = new MediaStream([track]);
      await video.play().catch(() => {});
    }
    return video.videoWidth > 0;
  };

  /** Mean brightness and spread of a tiny copy of the frame: catches a covered or blank camera. */
  const brightness = () => {
    sctx.drawImage(video, 0, 0, small.width, small.height);
    const { data } = sctx.getImageData(0, 0, small.width, small.height);
    let sum = 0;
    let sq = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += y;
      sq += y * y;
    }
    const mean = sum / n;
    return { luma: mean, std: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
  };

  /** A still of what the camera sees right now, kept as evidence. */
  const snapshot = () =>
    new Promise((resolve) => {
      try {
        if (!video.videoWidth) return resolve(null);
        shot.width = 320;
        shot.height = Math.round((320 * video.videoHeight) / video.videoWidth) || 240;
        shot.getContext('2d').drawImage(video, 0, 0, shot.width, shot.height);
        shot.toBlob((b) => resolve(b), 'image/jpeg', 0.6);
      } catch {
        resolve(null);
      }
    });

  const emit = (events) => {
    for (const ev of events) {
      if (stopped) return;
      // Take the picture at the instant, before anything else happens.
      const evidence = snapshot();
      onFault({ ...ev, snapshot: () => evidence });
    }
  };

  const publishStatus = () => onStatus?.(engine.status());

  /* ---- video loop ---- */
  (async () => {
    let human;
    let yolo = null;
    // The phone model loads alongside; if it fails, faces and audio still work and faculty are told.
    loadYolo()
      .then((y) => { yolo = y; })
      .catch((e) => {
        console.error('[proctor] phone model failed:', e);
        dbg.objects = `PHONE MODEL FAILED: ${e?.message ?? e}`;
        if (!stopped) onUnavailable?.(new Error(`phone model failed: ${e?.message ?? e}`));
      });
    try {
      try {
        human = await loadHuman('webgl');
        dbg.backend = 'webgl';
      } catch (e) {
        console.warn('[proctor] webgl failed, trying cpu:', e?.message);
        human = await loadHuman('cpu');
        dbg.backend = 'cpu (slow)';
      }
      dbg.stage = 'running';
    } catch (e) {
      console.error('[proctor] detector could not start:', e);
      dbg.stage = `FAILED: ${e?.message ?? e}`;
      if (!stopped) onUnavailable?.(e);
      return;
    }
    let awayUntil = 0;
    const loop = async () => {
      if (stopped) return;
      const began = performance.now();
      try {
        if (document.hidden || !document.hasFocus()) awayUntil = performance.now() + 1500;
        if (performance.now() < awayUntil) {
          // Tab hidden or window unfocused: the browser blacks out the camera. That is the "left screen" counter's job, not a camera fault.
          emit(engine.video({ t: clock(), faces: 1, phoneScore: 0, luma: 128, std: 30 }));
        } else if (await bind()) {
          const { luma, std } = brightness();
          dbg.luma = Math.round(luma);
          dbg.std = Math.round(std);
          const covered = luma < engine.rules.coveredLuma || std < engine.rules.coveredStd;
          let faces = null;
          let phoneScore = 0;
          // A covered camera has nothing worth analysing.
          if (!covered) {
            const res = await human.detect(video);
            faces = res.face.length;
          }
          // The phone check also runs when the face is hidden: a phone held over the face is the obvious case.
          if (yolo && !covered) {
            const r = await yolo.score(video);
            phoneScore = r.hit;
            dbg.objects = `phone ${r.phone.toFixed(2)}${r.view ? ` (${r.view})` : ''} · person ${r.person.toFixed(2)} · ${r.views} view${r.views > 1 ? 's' : ''}/frame · ${yolo.kind} · cam ${video.videoWidth}x${video.videoHeight}`;
          } else if (!yolo && !String(dbg.objects).startsWith('PHONE MODEL FAILED')) {
            dbg.objects = 'phone model loading…';
          }
          dbg.faces = faces ?? 'covered';
          dbg.phone = Number(phoneScore.toFixed(2));
          dbg.ms = Math.round(performance.now() - began);
          dbg.frames += 1;
          emit(engine.video({ t: clock(), faces, phoneScore, luma, std }));
          publishStatus();
        }
      } catch (e) {
        // One bad frame is not worth reporting; a detector that keeps failing goes quiet and is flagged.
        console.warn('[proctor] frame failed:', e?.message);
      }
      if (!stopped) timers.push(setTimeout(loop, Math.max(50, FRAME_MS - (performance.now() - began))));
    };
    loop();
  })();

  /* ---- audio loop ---- */
  let audioCtx = null;
  let analyser = null;
  let source = null;
  let boundAudio = null;
  const vad = createSpeechDetector();
  const timeBuf = new Float32Array(2048);
  let freqBuf = null;
  const audioTick = () => {
    if (stopped) return;
    try {
      const track = getAudioTrack();
      if (track && track.readyState === 'live') {
        if (!audioCtx) {
          audioCtx = new (window.AudioContext || window.webkitAudioContext)();
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 2048;
          freqBuf = new Float32Array(analyser.frequencyBinCount);
        }
        if (track !== boundAudio) {
          source?.disconnect();
          source = audioCtx.createMediaStreamSource(new MediaStream([track]));
          source.connect(analyser);
          boundAudio = track;
        }
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
        analyser.getFloatTimeDomainData(timeBuf);
        let sq = 0;
        for (let i = 0; i < timeBuf.length; i += 1) sq += timeBuf[i] * timeBuf[i];
        const rms = Math.sqrt(sq / timeBuf.length);
        analyser.getFloatFrequencyData(freqBuf);
        const hz = audioCtx.sampleRate / analyser.fftSize;
        let voice = 0;
        let total = 0;
        for (let i = 1; i < freqBuf.length; i += 1) {
          const f = i * hz;
          if (f < 80 || f > 8000) continue;
          const p = 10 ** (freqBuf[i] / 10);
          total += p;
          if (f >= 300 && f <= 3400) voice += p;
        }
        const talking = vad.push({ rms, voiceRatio: total > 0 ? voice / total : 0 });
        dbg.mic = `${rms.toFixed(3)} (voice ${total > 0 ? Math.round((voice / total) * 100) : 0}%)`;
        dbg.talking = talking;
        emit(engine.audio({ t: clock(), speech: talking }));
      }
    } catch (e) {
      console.warn('[proctor] audio tick failed:', e?.message);
    }
    timers.push(setTimeout(audioTick, AUDIO_MS));
  };
  audioTick();

  /* ---- "still running" signal ---- */
  const beat = () => {
    if (stopped) return;
    onHeartbeat?.();
    timers.push(setTimeout(beat, HEARTBEAT_MS));
  };
  timers.push(setTimeout(beat, 5000));

  return {
    stop() {
      stopped = true;
      engine.stop();
      for (const t of timers) clearTimeout(t);
      try { source?.disconnect(); } catch { /* ignore */ }
      try { audioCtx?.close(); } catch { /* ignore */ }
      video.srcObject = null;
      video.remove();
    },
  };
}