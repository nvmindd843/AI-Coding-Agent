/**
 * The detection rules, with plain numbers: no camera, no models.
 * (client/src/proctor/detectionEngine.js and speechDetector.js)
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createEngine, DEFAULT_RULES } from '../../client/src/proctor/detectionEngine.js';
import { createSpeechDetector } from '../../client/src/proctor/speechDetector.js';

const OK = { luma: 110, std: 40 };
/** Feed `ms` of one situation, a frame every 100 ms; returns every event fired. */
const run = (eng, t0, ms, frame) => {
  const events = [];
  for (let t = t0; t < t0 + ms; t += 100) events.push(...eng.video({ t, ...frame }));
  return events;
};

describe('no face / two faces / covered camera: a fault after 2 seconds', () => {
  for (const [kind, frame] of [
    ['no_face', { faces: 0, ...OK }],
    ['multiple_faces', { faces: 2, ...OK }],
    ['camera_covered', { faces: 0, luma: 4, std: 1 }],
  ]) {
    test(`${kind}: nothing at 1.9 s, one fault at 2 s`, () => {
      const e = createEngine();
      assert.deepEqual(run(e, 0, 1900, frame), []);
      const fired = run(e, 1900, 200, frame);
      assert.equal(fired.length, 1);
      assert.equal(fired[0].kind, kind);
    });
  }
  test('a long episode is ONE fault, not one every 2 seconds', () => {
    const e = createEngine();
    assert.equal(run(e, 0, 30_000, { faces: 0, ...OK }).length, 1);
  });
  test('it counts again only after the problem has cleared', () => {
    const e = createEngine();
    assert.equal(run(e, 0, 3000, { faces: 0, ...OK }).length, 1);
    assert.equal(run(e, 3000, 2000, { faces: 1, ...OK }).length, 0); // back on screen for 2 s
    const again = run(e, 5000, 3000, { faces: 0, ...OK });
    assert.equal(again.length, 1);
  });
  test('a flicker while waiting restarts the clock: the face was there', () => {
    const e = createEngine();
    run(e, 0, 1500, { faces: 0, ...OK });
    run(e, 1500, 100, { faces: 1, ...OK });
    assert.equal(run(e, 1600, 1500, { faces: 0, ...OK }).length, 0); // only 1.5 s since the flicker
  });
  test('a covered camera is one fault, not also a "no face" fault', () => {
    const e = createEngine();
    const fired = run(e, 0, 5000, { faces: 0, luma: 3, std: 1 });
    assert.deepEqual(fired.map((f) => f.kind), ['camera_covered']);
  });
  test('a camera showing a flat grey wall (no detail) counts as covered', () => {
    const e = createEngine();
    assert.equal(run(e, 0, 2500, { faces: 0, luma: 120, std: 2 })[0].kind, 'camera_covered');
  });
  test('models not ready yet (faces unknown) never fault', () => {
    const e = createEngine();
    assert.equal(run(e, 0, 10_000, { faces: null, ...OK }).length, 0);
  });
  test('different problems in a row are separate faults', () => {
    const e = createEngine();
    const a = run(e, 0, 2500, { faces: 0, ...OK });
    const b = run(e, 2500, 2500, { faces: 2, ...OK });
    assert.deepEqual([...a, ...b].map((f) => f.kind), ['no_face', 'multiple_faces']);
  });
});

describe('phone: ends the exam straight away', () => {
  const frames = (e, scores, dt = 100) => scores.flatMap((sc, i) => e.video({ t: i * dt, faces: 1, phoneScore: sc, ...OK }));
  test('one confident sighting is enough', () => {
    const e = createEngine();
    assert.equal(e.video({ t: 0, faces: 1, phoneScore: 0.85, ...OK })[0].kind, 'phone');
  });
  test('a phone far away or half hidden (weak but steady) builds up and fires', () => {
    const e = createEngine();
    const out = frames(e, Array(12).fill(0.25));
    assert.equal(out.length, 1);
    assert.equal(out[0].kind, 'phone');
  });
  test('a steady weak sighting fires within about 5 frames at 0.25', () => {
    const e = createEngine();
    let fired = -1;
    for (let i = 0; i < 12 && fired < 0; i += 1) if (e.video({ t: i * 100, faces: 1, phoneScore: 0.25, ...OK }).length) fired = i;
    assert.ok(fired >= 3 && fired <= 5, `fired at frame ${fired}`);
  });
  test('a flickering phone (seen, missed, seen) still adds up', () => {
    const e = createEngine();
    assert.equal(frames(e, [0.4, 0, 0.45, 0, 0.4, 0.3]).length, 1);
  });
  test('a lone weak blip fades away and never fires', () => {
    const e = createEngine();
    assert.equal(frames(e, [0.2, 0, 0, 0, 0, 0, 0.2, 0, 0, 0, 0, 0, 0.2, 0, 0, 0]).length, 0);
  });
  test('noise below the floor never adds up, however long', () => {
    const e = createEngine();
    assert.equal(frames(e, Array(500).fill(DEFAULT_RULES.phoneFloor - 0.01)).length, 0);
  });
  test('after it fires the engine is locked: nothing more is reported', () => {
    const e = createEngine();
    e.video({ t: 0, faces: 1, phoneScore: 0.9, ...OK });
    assert.equal(e.locked, true);
    assert.equal(run(e, 200, 5000, { faces: 0, ...OK }).length, 0);
  });
});

describe('speech: 5 seconds of talking ends the exam', () => {
  const talk = (e, t0, ms, on = true) => {
    const out = [];
    for (let t = t0; t < t0 + ms; t += 100) out.push(...e.audio({ t, speech: on }));
    return out;
  };
  test('nothing at 4.9 s, fires at 5 s', () => {
    const e = createEngine();
    assert.equal(talk(e, 0, 4900).length, 0);
    assert.equal(talk(e, 4900, 200)[0].kind, 'speech');
  });
  test('short pauses for breath are bridged: it is still one stretch of talking', () => {
    const e = createEngine();
    const out = [];
    for (let t = 0; t < 8000; t += 100) {
      const pause = t % 2000 >= 1700; // 300 ms gap every 2 s
      out.push(...e.audio({ t, speech: !pause }));
    }
    assert.equal(out.length, 1);
  });
  test('a pause longer than 0.6 s starts the count again', () => {
    const e = createEngine();
    talk(e, 0, 4000);
    talk(e, 4000, 800, false);
    assert.equal(talk(e, 4800, 4000).length, 0); // 4 s since the pause: not yet
  });
  test('a cough or a few words in total do not add up across the exam', () => {
    const e = createEngine();
    const out = [];
    for (let k = 0; k < 20; k += 1) {
      out.push(...talk(e, k * 10_000, 800));
      out.push(...talk(e, k * 10_000 + 800, 9200, false));
    }
    assert.equal(out.length, 0);
  });
});

describe('what the student is warned about before it counts', () => {
  test('status shows how long each problem has lasted', () => {
    const e = createEngine();
    run(e, 0, 1000, { faces: 0, ...OK });
    assert.ok(e.status().no_face >= 800);
    run(e, 1000, 300, { faces: 1, ...OK });
    assert.equal(e.status().no_face, undefined);
  });
});

describe('speech detector: tells talking from clicks', () => {
  const quiet = { rms: 0.004, voiceRatio: 0.3 };
  const voice = { rms: 0.05, voiceRatio: 0.85 };
  test('a steady room is not speech, and the floor follows it', () => {
    const d = createSpeechDetector();
    for (let i = 0; i < 50; i += 1) assert.equal(d.push(quiet), false);
  });
  test('speech is detected after two agreeing ticks', () => {
    const d = createSpeechDetector();
    for (let i = 0; i < 20; i += 1) d.push(quiet);
    assert.equal(d.push(voice), false);
    assert.equal(d.push(voice), true);
  });
  test('a lone keyboard click (loud, but not voice-like, and one tick) is not speech', () => {
    const d = createSpeechDetector();
    for (let i = 0; i < 20; i += 1) d.push(quiet);
    assert.equal(d.push({ rms: 0.06, voiceRatio: 0.2 }), false);
    for (let i = 0; i < 5; i += 1) assert.equal(d.push(quiet), false);
  });
  test('typing (isolated clicks every few ticks) never reads as talking', () => {
    const d = createSpeechDetector();
    let talking = 0;
    for (let i = 0; i < 300; i += 1) talking += d.push(i % 4 === 0 ? { rms: 0.05, voiceRatio: 0.7 } : quiet) ? 1 : 0;
    assert.equal(talking, 0);
  });
  test('a noisy room raises the bar: a fan is not speech', () => {
    const d = createSpeechDetector();
    for (let i = 0; i < 60; i += 1) assert.equal(d.push({ rms: 0.02, voiceRatio: 0.7 }), false);
  });
});
