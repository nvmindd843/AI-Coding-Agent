/**
 * Class quizzes: model-written descriptive questions, two model graders,
 * averaged marks, and faculty review when the graders disagree.
 * Uses the deterministic fake provider (AI_PROVIDER=fake): see src/ai/llm.js.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { db, initDb } from '../src/db/index.js';

process.env.AI_PROVIDER = 'fake';

let base;
let server;
const stamp = Date.now();

const call = async (path, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, body: json, text };
};

const register = async (label, role) => {
  const email = `${label}-${stamp}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const r = await call('/api/auth/register', { method: 'POST', body: { email, password: 'test-password-123', displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (role) await db.run('UPDATE users SET role = ? WHERE id = ?', role, r.body.user.id);
  return { token: r.body.token, id: r.body.user.id };
};

/** Poll the student's view until marking has finished. */
async function waitForMarks(path, token) {
  for (let i = 0; i < 60; i += 1) {
    const r = await call(path, { token });
    if (r.body.attempt?.gradingStatus && r.body.attempt.gradingStatus !== 'grading') return r;
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error('marking did not finish');
}

/** A student's view lists questions in their own order; index them by the question's own number. */
const byOrdinal = (r) => Object.fromEntries(r.body.questions.map((q) => [q.ordinal, q]));

let faculty;
let otherFaculty;
let s1;
let s2;
let outsider;
let cls;
let generated;

before(async () => {
  await initDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  faculty = await register('dq-faculty', 'instructor');
  otherFaculty = await register('dq-faculty2', 'instructor');
  s1 = await register('dq-s1');
  s2 = await register('dq-s2');
  outsider = await register('dq-outsider');
  cls = (await call('/api/classes', { method: 'POST', token: faculty.token, body: { name: `DQ Class ${stamp}` } })).body.class;
  for (const s of [s1, s2]) {
    assert.equal((await call('/api/classes/join', { method: 'POST', token: s.token, body: { code: cls.joinCode } })).status, 201);
  }
});
after(async () => {
  server.close();
  await db.close();
});

describe('descriptive class quizzes', () => {
  let quizId;

  test('the generator model drafts 5 questions on the chosen topic; students and other faculty cannot', async () => {
    const r = await call(`/api/classes/${cls.id}/quizzes/generate`, { method: 'POST', token: faculty.token, body: { topic: 'trees' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.questions.length, 5);
    assert.match(r.body.questions[0].prompt, /Trees/);
    assert.ok(r.body.questions[0].modelAnswer);
    assert.ok(r.body.questions[0].keyPoints.length > 0);
    assert.ok(r.body.model);
    generated = r.body;

    assert.equal((await call(`/api/classes/${cls.id}/quizzes/generate`, { method: 'POST', token: s1.token, body: { topic: 'trees' } })).status, 403);
    assert.equal((await call(`/api/classes/${cls.id}/quizzes/generate`, { method: 'POST', token: otherFaculty.token, body: { topic: 'trees' } })).status, 404);
  });

  test('faculty edits the draft and saves it; a draft is invisible to students', async () => {
    const questions = generated.questions.map((q, i) => (i === 0 ? { ...q, prompt: 'What is a binary search tree? Explain its ordering property.' } : q));
    const r = await call(`/api/classes/${cls.id}/quizzes`, {
      method: 'POST', token: faculty.token,
      body: { topic: 'trees', title: 'Trees descriptive 1', status: 'draft', reviewThreshold: 1, generatorModel: generated.model, questions },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    quizId = r.body.quiz.id;
    assert.equal(r.body.quiz.generatorModel, generated.model);
    assert.equal((await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: s1.token })).status, 404);

    const full = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: faculty.token });
    assert.equal(full.body.questions[0].prompt, 'What is a binary search tree? Explain its ordering property.');
    assert.equal(full.body.questions[0].marks, 3);
    assert.equal(full.body.quiz.reviewThreshold, 1);
  });

  test('a quiz has exactly 5 questions of 3 marks, easy to medium; the threshold is at most 3', async () => {
    const gen = (difficulty) => call(`/api/classes/${cls.id}/quizzes/generate`, { method: 'POST', token: faculty.token, body: { topic: 'trees', difficulty } });
    assert.equal((await gen('hard')).status, 400);
    for (const d of ['easy', 'medium', 'mixed']) assert.equal((await gen(d)).status, 200);
    const post = (body) => call(`/api/classes/${cls.id}/quizzes`, { method: 'POST', token: faculty.token, body: { topic: 'trees', title: 'x', ...body } });
    assert.equal((await post({ questions: generated.questions.slice(0, 4) })).status, 400);
    assert.equal((await post({ questions: [...generated.questions, generated.questions[0]] })).status, 400);
    assert.equal((await post({ questions: generated.questions, reviewThreshold: 4 })).status, 400);
    const tenMarks = await post({ status: 'draft', questions: generated.questions.map((q) => ({ ...q, marks: 10 })) });
    assert.equal(tenMarks.status, 201);
    const full = await call(`/api/classes/${cls.id}/quizzes/${tenMarks.body.quiz.id}`, { token: faculty.token });
    assert.deepEqual(full.body.questions.map((q) => q.marks), [3, 3, 3, 3, 3]);
    assert.equal(full.body.quiz.reviewThreshold, 1.5);
    assert.equal((await call(`/api/classes/${cls.id}/quizzes/${tenMarks.body.quiz.id}`, { method: 'DELETE', token: faculty.token })).status, 200);
  });

  test('once open, members see the questions without the model answers; outsiders see nothing', async () => {
    assert.equal((await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { method: 'PATCH', token: faculty.token, body: { status: 'open' } })).status, 200);
    const before = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: s1.token });
    assert.equal(before.status, 200);
    assert.equal(before.body.questions, null, 'proctored: questions appear only once the student starts');
    assert.equal((await call(`/api/classes/${cls.id}/quizzes/${quizId}/submit`, { method: 'POST', token: s1.token, body: { answers: ['a', 'b', 'c', 'd', 'e'] } })).status, 409);
    const r = await call(`/api/classes/${cls.id}/quizzes/${quizId}/start`, { method: 'POST', token: s1.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.questions.length, 5);
    assert.equal(r.body.attempt.violations, 0);
    assert.equal(r.body.proctoring.maxViolations, 3);
    assert.deepEqual(r.body.questions.map((q) => q.number), [1, 2, 3, 4, 5]);
    assert.ok(!JSON.stringify(r.body).includes('A good answer about'));
    assert.equal(r.body.quiz.maxScore, 15);
    assert.equal((await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: outsider.token })).status, 404);
  });

  test('every student gets the same questions, each in their own fixed order', async () => {
    const orderOf = async (who) => (await call(`/api/classes/${cls.id}/quizzes/${quizId}/start`, { method: 'POST', token: who.token })).body.questions.map((q) => q.ordinal);
    const a1 = await orderOf(s1);
    assert.deepEqual(await orderOf(s1), a1, 'the same student always sees the same order');
    assert.deepEqual([...a1].sort(), [1, 2, 3, 4, 5]);
    // Across many students the order varies (the chance 12 students all match is negligible).
    const orders = new Set([a1.join()]);
    for (let i = 0; i < 12; i += 1) {
      const s = await register(`dq-shuffle${i}`);
      await call('/api/classes/join', { method: 'POST', token: s.token, body: { code: cls.joinCode } });
      const o = await orderOf(s);
      assert.deepEqual([...o].sort(), [1, 2, 3, 4, 5]);
      orders.add(o.join());
      await call(`/api/classes/${cls.id}/membership`, { method: 'DELETE', token: s.token });
    }
    assert.ok(orders.size > 1, 'students see different orders');
  });

  test('two graders mark each answer; the final mark is their average', async () => {
    const answers = [ // plain strings: in question-number order
      'one two', // 2 words -> 1 from both
      'a b c d e f g h i j k l m n o p q r s t u v', // 22 words -> capped at 3
      '', // blank -> 0 without asking a model
      'DISAGREE this answer splits the graders', // A gives 3, B gives 0 -> review
      'short', // 1 word -> 0.5
    ];
    const sub = await call(`/api/classes/${cls.id}/quizzes/${quizId}/submit`, { method: 'POST', token: s1.token, body: { answers } });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    // The fake models answer instantly, so marking may already be done.
    assert.ok(['grading', 'needs_review'].includes(sub.body.attempt.gradingStatus));

    const r = await waitForMarks(`/api/classes/${cls.id}/quizzes/${quizId}`, s1.token);
    const q = byOrdinal(r);
    assert.equal(q[1].result.graderA.score, 1);
    assert.equal(q[1].result.graderB.score, 1);
    assert.equal(q[1].result.finalScore, 1);
    assert.equal(q[1].result.answer, 'one two');
    assert.equal(q[2].result.finalScore, 3);
    assert.equal(q[3].result.finalScore, 0);
    assert.equal(q[3].result.status, 'graded');
    assert.equal(q[4].result.graderA.score, 3);
    assert.equal(q[4].result.graderB.score, 0);
    assert.equal(q[4].result.average, 1.5);
    assert.equal(q[4].result.status, 'needs_review');
    assert.equal(q[4].result.finalScore, null);
    assert.equal(q[5].result.finalScore, 0.5);
    // Class comparison stays hidden until enough classmates are marked.
    assert.equal(r.body.classStats.averagePercent, undefined);
    assert.equal(r.body.classStats.minimum, 3);
    assert.equal(r.body.attempt.gradingStatus, 'needs_review');
    assert.equal(r.body.attempt.score, null);

    const again = await call(`/api/classes/${cls.id}/quizzes/${quizId}/submit`, { method: 'POST', token: s1.token, body: { answers } });
    assert.equal(again.status, 409);
  });

  test('faculty see the disagreement in the review queue and set the final mark', async () => {
    const other = await call('/api/class-quizzes/review', { token: otherFaculty.token });
    assert.equal(other.body.items.length, 0);
    assert.equal((await call('/api/class-quizzes/review', { token: s1.token })).status, 403);

    const q = await call('/api/class-quizzes/review', { token: faculty.token });
    assert.equal(q.status, 200);
    const item = q.body.items.find((i) => i.quiz.id === quizId);
    assert.ok(item, JSON.stringify(q.body));
    assert.equal(item.difference, 3);
    assert.match(item.answer, /DISAGREE/);

    assert.equal((await call(`/api/class-quizzes/answers/${item.id}/review`, { method: 'POST', token: otherFaculty.token, body: { score: 1.5 } })).status, 404);
    assert.equal((await call(`/api/class-quizzes/answers/${item.id}/review`, { method: 'POST', token: faculty.token, body: { score: 4 } })).status, 400);
    const ok = await call(`/api/class-quizzes/answers/${item.id}/review`, { method: 'POST', token: faculty.token, body: { score: 1.5, comment: 'Partly right.' } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.answer.finalScore, 1.5);
    assert.equal(ok.body.answer.status, 'reviewed');

    const r = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: s1.token });
    assert.equal(r.body.attempt.gradingStatus, 'graded');
    assert.equal(r.body.attempt.score, 1 + 3 + 0 + 1.5 + 0.5);
    assert.equal(r.body.attempt.maxScore, 15);
    assert.equal(byOrdinal(r)[4].result.reviewComment, 'Partly right.');
  });

  test('faculty results, one student\'s answers, and the CSV', async () => {
    const r = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: faculty.token });
    assert.equal(r.body.results.summary.submitted, 1);
    assert.equal(r.body.results.summary.averagePercent, 40);
    const row = r.body.results.students.find((s) => s.id === s1.id);
    assert.equal(row.score, 6);

    const one = await call(`/api/classes/${cls.id}/quizzes/${quizId}/students/${s1.id}`, { token: faculty.token });
    assert.equal(one.status, 200);
    assert.equal(one.body.questions[3].result.graderB.score, 0);
    assert.ok(one.body.questions[3].modelAnswer);

    const csv = await call(`/api/classes/${cls.id}/quizzes/${quizId}/results.csv`, { token: faculty.token });
    assert.match(csv.text, /dq-s1.*,graded,6,15,40,/);
  });

  test('raising the threshold clears flags that no longer apply; questions lock once started', async () => {
    // As the app sends them: each answer against its question, in the student's shuffled order.
    const paper = (await call(`/api/classes/${cls.id}/quizzes/${quizId}/start`, { method: 'POST', token: s2.token })).body.questions;
    const text = { 1: 'DISAGREE again', 2: 'x', 3: 'y', 4: 'z', 5: 'w' };
    const sub = await call(`/api/classes/${cls.id}/quizzes/${quizId}/submit`, {
      method: 'POST', token: s2.token, body: { answers: paper.map((q) => ({ ordinal: q.ordinal, answer: text[q.ordinal] })) },
    });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    let r = await waitForMarks(`/api/classes/${cls.id}/quizzes/${quizId}`, s2.token);
    for (const [ord, t] of Object.entries(text)) assert.equal(byOrdinal(r)[ord].result.answer, t);
    assert.equal(byOrdinal(r)[1].result.status, 'needs_review');

    assert.equal((await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { method: 'PATCH', token: faculty.token, body: { reviewThreshold: 4 } })).status, 400);
    const p = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { method: 'PATCH', token: faculty.token, body: { reviewThreshold: 3 } });
    assert.equal(p.status, 200);
    r = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: s2.token });
    assert.equal(byOrdinal(r)[1].result.status, 'graded');
    assert.equal(byOrdinal(r)[1].result.finalScore, 1.5);
    assert.equal(r.body.attempt.gradingStatus, 'graded');

    const put = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, {
      method: 'PUT', token: faculty.token, body: { topic: 'trees', title: 'x', questions: generated.questions },
    });
    assert.equal(put.status, 409);
  });

  test('proctoring: two warnings for leaving the screen, the third hands the quiz in with the saved answers', async () => {
    const s3 = await register('dq-s3');
    await call('/api/classes/join', { method: 'POST', token: s3.token, body: { code: cls.joinCode } });
    const base = `/api/classes/${cls.id}/quizzes/${quizId}`;
    // Nothing to report against before starting.
    assert.equal((await call(`${base}/violation`, { method: 'POST', token: s3.token, body: { type: 'tab_hidden' } })).status, 409);
    const paper = (await call(`${base}/start`, { method: 'POST', token: s3.token })).body.questions;
    const draft = paper.map((q) => ({ ordinal: q.ordinal, answer: q.ordinal === 2 ? 'drafted answer' : '' }));
    assert.equal((await call(`${base}/draft`, { method: 'POST', token: s3.token, body: { answers: draft } })).body.saved, true);
    const restored = await call(base, { token: s3.token });
    assert.equal(restored.body.attempt.draft[2], 'drafted answer');

    const v1 = await call(`${base}/violation`, { method: 'POST', token: s3.token, body: { type: 'tab_hidden' } });
    assert.deepEqual([v1.body.count, v1.body.warningsLeft, v1.body.terminated], [1, 2, false]);
    // Alt+Tab out of full screen reports twice at once: counted once.
    const dup = await call(`${base}/violation`, { method: 'POST', token: s3.token, body: { type: 'fullscreen_lost' } });
    assert.deepEqual([dup.body.count, dup.body.counted], [1, false]);
    assert.equal((await call(`${base}/violation`, { method: 'POST', token: s3.token, body: { type: 'copy' } })).status, 400);

    await new Promise((r) => setTimeout(r, 2100));
    const v2 = await call(`${base}/violation`, { method: 'POST', token: s3.token, body: { type: 'window_blur' } });
    assert.deepEqual([v2.body.count, v2.body.warningsLeft, v2.body.terminated], [2, 1, false]);

    await new Promise((r) => setTimeout(r, 2100));
    const latest = paper.map((q) => ({ ordinal: q.ordinal, answer: q.ordinal === 2 ? 'drafted answer, finished' : '' }));
    const v3 = await call(`${base}/violation`, { method: 'POST', token: s3.token, body: { type: 'fullscreen_lost', answers: latest } });
    assert.equal(v3.status, 200, JSON.stringify(v3.body));
    assert.equal(v3.body.terminated, true);
    assert.equal(v3.body.view.attempt.endedReason, 'proctor_violations');
    assert.ok(v3.body.view.attempt.submittedAt);

    const marked = await waitForMarks(base, s3.token);
    assert.equal(byOrdinal(marked)[2].result.answer, 'drafted answer, finished');
    assert.equal(byOrdinal(marked)[1].result.finalScore, 0);
    assert.equal((await call(`${base}/submit`, { method: 'POST', token: s3.token, body: { answers: ['x', 'x', 'x', 'x', 'x'] } })).status, 409);
    assert.equal((await call(`${base}/violation`, { method: 'POST', token: s3.token, body: { type: 'tab_hidden' } })).status, 409);

    const fac = await call(base, { token: faculty.token });
    const row = fac.body.results.students.find((x) => x.id === s3.id);
    assert.equal(row.violations, 3);
    assert.equal(row.endedReason, 'proctor_violations');
    assert.deepEqual(row.violationLog.map((v) => v.type), ['tab_hidden', 'window_blur', 'fullscreen_lost']);
    const csv = await call(`${base}/results.csv`, { token: faculty.token });
    assert.match(csv.text, /Left the screen,Ended by proctoring/);
    assert.match(csv.text, /dq-s3.*,3,yes,/);
  });

  test('closing the quiz reveals model answers to students who took it', async () => {
    await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { method: 'PATCH', token: faculty.token, body: { status: 'closed' } });
    const r = await call(`/api/classes/${cls.id}/quizzes/${quizId}`, { token: s1.token });
    assert.equal(r.body.modelAnswersRevealed, true);
    assert.ok(r.body.questions[1].modelAnswer);
    const mine = await call('/api/class-quizzes/mine', { token: s1.token });
    assert.equal(mine.body.quizzes.find((q) => q.id === quizId).attempt.score, 6);
    // Three students now have final marks: the class comparison appears.
    assert.equal(r.body.classStats.marked, 3);
    assert.equal(r.body.classStats.bestPercent, 40);
    assert.ok(r.body.classStats.averagePercent > 0 && r.body.classStats.averagePercent < 40);
  });

  test('regrade sends an answer back to the models', async () => {
    const one = await call(`/api/classes/${cls.id}/quizzes/${quizId}/students/${s1.id}`, { token: faculty.token });
    const answerId = one.body.questions[0].result.id;
    const r = await call(`/api/class-quizzes/answers/${answerId}/regrade`, { method: 'POST', token: faculty.token, body: {} });
    assert.equal(r.status, 200);
    const after = await waitForMarks(`/api/classes/${cls.id}/quizzes/${quizId}`, s1.token);
    assert.equal(byOrdinal(after)[1].result.finalScore, 1);
  });
});
