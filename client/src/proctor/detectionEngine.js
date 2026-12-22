/**
 * The detection RULES, with no camera, no models and no React in them, so they
 * can be tested with plain numbers. detector.js measures a frame and feeds the
 * numbers in; this decides when something has lasted long enough to count.
 *
 *   counted faults (no_face, multiple_faces, camera_covered): once after
 *     `sustainMs` of the problem. One long episode is ONE fault; a new one
 *     needs the problem to have cleared for `clearMs` first.
 *   phone: evidence builds up. Each frame's phone confidence (ignored below
 *     `phoneFloor`) is added to a running total that fades by `phoneDecay` each
 *     frame; at `phoneFire` it fires. So one confident sighting ends the exam,
 *     and a phone that is far away, partly hidden or flickering (a run of weak
 *     sightings) still adds up, while a lone weak blip fades away.
 *   speech: `speechMs` of talking, pauses up to `speechGapMs` bridged.
 * phone and speech END the exam, so the engine locks once either fires.
 */
export const DEFAULT_RULES = Object.freeze({
  sustainMs: 2000,
  clearMs: 1000,
  phoneFloor: 0.25, // YOLO confidences below this are noise
  phoneDecay: 0.75, // how much of the running total survives each frame
  phoneFire: 0.25, // running total that ends the exam (a steady 0.25 reaches it in 5 frames; 0.7 at once)
  speechMs: 5000,
  speechGapMs: 600,
  coveredLuma: 18,
  coveredStd: 2,
});

export const COUNTED = ['no_face', 'multiple_faces', 'camera_covered'];

export function createEngine(overrides = {}) {
  const r = { ...DEFAULT_RULES, ...overrides };
  const cond = Object.fromEntries(COUNTED.map((k) => [k, { since: null, fired: false, clearSince: null }]));
  let phoneEvidence = 0;
  let speech = { start: null, last: null };
  let locked = false;
  let now = 0;

  const step = (kind, active, t, out, detail) => {
    const c = cond[kind];
    if (active) {
      c.clearSince = null;
      if (c.since === null) c.since = t;
      if (!c.fired && t - c.since >= r.sustainMs) {
        c.fired = true;
        out.push({ kind, at: t, detail: detail(t - c.since) });
      }
      return;
    }
    if (!c.fired) { c.since = null; return; }
    if (c.clearSince === null) c.clearSince = t;
    if (t - c.clearSince >= r.clearMs) { c.since = null; c.fired = false; c.clearSince = null; }
  };

  return {
    rules: r,

    /** One video frame: { t, faces (number or null when the model is not ready), phoneScore, luma, std } */
    video({ t, faces, phoneScore = 0, luma, std }) {
      now = t;
      const out = [];
      if (locked) return out;
      const covered = luma < r.coveredLuma || std < r.coveredStd;
      step('camera_covered', covered, t, out, (ms) => `camera dark or blank for ${Math.round(ms / 100) / 10}s (brightness ${Math.round(luma)})`);
      step('no_face', !covered && faces === 0, t, out, (ms) => `no face for ${Math.round(ms / 100) / 10}s`);
      step('multiple_faces', !covered && faces !== null && faces >= 2, t, out, (ms) => `${faces} faces for ${Math.round(ms / 100) / 10}s`);
      phoneEvidence = phoneEvidence * r.phoneDecay + (phoneScore >= r.phoneFloor ? phoneScore : 0);
      if (phoneEvidence >= r.phoneFire) {
        locked = true;
        out.push({ kind: 'phone', at: t, detail: `cell phone seen (${Math.round(phoneScore * 100)}%)` });
      }
      return out;
    },

    /** One audio tick: { t, speech: boolean } */
    audio({ t, speech: talking }) {
      now = t;
      const out = [];
      if (locked) return out;
      if (talking) {
        if (speech.start === null) speech.start = t;
        speech.last = t;
        if (t - speech.start >= r.speechMs) {
          locked = true;
          out.push({ kind: 'speech', at: t, detail: `speech for ${Math.round((t - speech.start) / 100) / 10}s` });
        }
      } else if (speech.start !== null && t - speech.last > r.speechGapMs) {
        speech = { start: null, last: null };
      }
      return out;
    },

    /** What is going wrong right now and for how long (ms), for the on-screen warning. */
    status() {
      const s = {};
      for (const k of COUNTED) if (cond[k].since !== null) s[k] = now - cond[k].since;
      if (phoneEvidence >= 0.25) s.phone = phoneEvidence;
      if (speech.start !== null) s.speech = now - speech.start;
      return s;
    },

    get locked() { return locked; },
    stop() { locked = true; },
  };
}
