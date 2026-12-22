/**
 * The "aisd_changes(1)" requirements:
 *   1. Performance states the numbers plainly -- total submissions, solved by
 *      difficulty, and solved per topic -- so a student does not have to read
 *      a chart to answer "how many array problems have I solved".
 *   2. Every problem a student solves is proctored (full tab), and the clock
 *      starts with the sitting rather than needing a separate press.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { db, initDb } from '../src/db/index.js';

let base;
let server;
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const PY_SUM = 'a, b = map(int, input().split())\nprint(a + b)\n';

const call = async (p, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

const register = async (label, role) => {
  const email = `ac2-${label}-${stamp}@example.com`;
  const r = await call('/api/auth/register', { method: 'POST', body: { email, password: 'test-password-123', displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (role) await db.run('UPDATE users SET role = ? WHERE id = ?', role, r.body.user.id);
  return { token: r.body.token, id: r.body.user.id, email };
};

const clientSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'src');
const read = (rel) => fs.readFileSync(path.join(clientSrc, rel), 'utf8');

/** An accepted submission for a specific question, so counts are predictable. */
const solve = (userId, q, { repeat = false } = {}) => db.run(
  `INSERT INTO submissions (public_id, user_id, question_id, question_title, topic_slug, difficulty, language, code,
                            submitted_at, verdict, score, passed_count, failed_count, total_count, is_repeat)
   VALUES (?, ?, ?, ?, ?, ?, 'python', 'x', NOW(), 'Accepted', 100, 1, 0, 1, ?)`,
  `ac2-${Math.random().toString(36).slice(2, 10)}`, userId, q.id, q.title, q.topic_slug, q.difficulty, repeat ? 1 : 0,
);

before(async () => {
  await initDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await db.close();
});

describe('1. Performance states the numbers plainly', () => {
  test('the payload carries total submissions and per-topic / per-difficulty solved counts', async () => {
    const u = await register('perf');
    const easyArrays = await db.get("SELECT id, title, topic_slug, difficulty FROM questions WHERE topic_slug = 'arrays' AND difficulty = 'easy' LIMIT 1");
    const otherArrays = await db.get("SELECT id, title, topic_slug, difficulty FROM questions WHERE topic_slug = 'arrays' AND difficulty = 'easy' AND id != ? LIMIT 1", easyArrays.id);
    const strings = await db.get("SELECT id, title, topic_slug, difficulty FROM questions WHERE topic_slug = 'strings' LIMIT 1");
    await solve(u.id, easyArrays);
    await solve(u.id, otherArrays);
    await solve(u.id, strings);
    // A spaced-repetition repeat: practice, not a fresh attempt.
    await solve(u.id, strings, { repeat: true });

    const r = await call('/api/performance', { token: u.token });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 200));

    // "Arrays 2" -- the exact figure the request asked to surface.
    const arrays = r.body.topicPerformance.find((t) => t.topic === 'arrays');
    assert.equal(arrays.solved, 2, JSON.stringify(arrays));
    assert.equal(r.body.topicPerformance.find((t) => t.topic === 'strings').solved, 1);

    // Total submissions, and solved broken out by difficulty.
    assert.equal(r.body.summary.submissions, 3, 'the repeat is not a fresh attempt');

    // The breakdown has to add up to the total it sits next to, otherwise the
    // "clear picture" reads as a bug. Repeats are excluded from both.
    const sumTopics = r.body.topicPerformance.reduce((n, t) => n + t.attemptsCounted, 0);
    const sumDiff = r.body.difficultyPerformance.reduce((n, d) => n + d.attemptsCounted, 0);
    assert.equal(sumTopics, r.body.summary.submissions, JSON.stringify(r.body.topicPerformance));
    assert.equal(sumDiff, r.body.summary.submissions);
    // The raw count is still reported, for the charts that want every run.
    assert.equal(r.body.topicPerformance.find((t) => t.topic === 'strings').attempts, 2);
    const easy = r.body.difficultyPerformance.find((d) => d.difficulty === 'easy');
    assert.ok(easy.solved >= 2, JSON.stringify(r.body.difficultyPerformance));
    for (const d of ['easy', 'medium', 'hard']) {
      assert.ok(r.body.difficultyPerformance.some((x) => x.difficulty === d), `${d} is always reported, even at zero`);
    }
  });

  test('the page renders them as numbers, not only as charts', () => {
    const perf = read('pages/Performance.jsx');
    assert.match(perf, /At a glance/);
    assert.match(perf, /Total submissions/);
    assert.match(perf, /Solved by topic/);
    assert.match(perf, /solved`\}/, 'a per-difficulty solved tile');
    // Driven by the real payload, not hardcoded.
    assert.match(perf, /topicPerformance\s*$|topicPerformance=\{topicPerformance\}/m);
    assert.match(perf, /summary\.problemsSolved/);
    // The table and the tiles use the figure that adds up to the total.
    assert.match(perf, /const counted = \(r\) => r\.attemptsCounted \?\? r\.attempts/);
  });
});

describe('2. every problem is proctored, and the clock starts with the sitting', () => {
  let teacher;
  let student;
  let timedQuestion;
  let cls;

  before(async () => {
    teacher = await register('teacher', 'instructor');
    student = await register('student');
    const authored = await call('/api/questions/author', {
      method: 'POST', token: teacher.token,
      body: {
        title: `Auto Clock ${stamp}`,
        statement: 'Given two integers a and b, print their sum. Used to test the auto-started clock.',
        inputFormat: 'Two integers a and b.', outputFormat: 'Print a + b.', constraints: ['-1000 <= a, b <= 1000'],
        topic: 'math', difficulty: 'easy', referenceLanguage: 'python', referenceCode: PY_SUM,
        tests: [{ input: '2 3\n', hidden: false }, { input: '0 0\n', hidden: true }],
      },
    });
    assert.equal(authored.status, 201, JSON.stringify(authored.body));
    timedQuestion = authored.body.question;
    cls = (await call('/api/classes', { method: 'POST', token: teacher.token, body: { name: `Auto Clock ${stamp}` } })).body.class;
    await call(`/api/classes/${cls.id}/problems`, { method: 'POST', token: teacher.token, body: { questionId: timedQuestion.id } });
    await call(`/api/classes/${cls.id}/problems/${timedQuestion.id}`, { method: 'PATCH', token: teacher.token, body: { timedMinutes: 30 } });
    await call('/api/classes/join', { method: 'POST', token: student.token, body: { code: cls.joinCode } });
  });

  test('a practice problem is proctored with a watermark but no deadline', async () => {
    const bank = await db.get("SELECT public_id FROM questions WHERE source = 'bank' LIMIT 1");
    const r = await call(`/api/questions/${bank.public_id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.kind, 'practice');
    assert.ok(r.body.qrSvg.startsWith('<svg'));
    assert.equal(r.body.startedAt, null, 'no countdown on practice');
    assert.equal(r.body.candidate.email, student.email, 'still watermarked with who is sitting it');
  });

  test('a timed assignment still issues an exam sitting, with its clock running', async () => {
    const started = await call(`/api/questions/${timedQuestion.id}/start-timer`, { method: 'POST', token: student.token });
    assert.equal(started.status, 200, JSON.stringify(started.body));

    const r = await call(`/api/questions/${timedQuestion.id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.kind, 'exam');
    assert.ok(r.body.startedAt, 'the clock is running');
    assert.match(r.body.notice.heading, /ASSESSMENT/i);
    assert.match(r.body.qrText, /PROCTORED EXAM/);
  });

  test('faculty and admins are still never proctored, on any problem', async () => {
    const admin = await register('admin', 'admin');
    const bank = await db.get("SELECT public_id FROM questions WHERE source = 'bank' LIMIT 1");
    assert.equal((await call(`/api/questions/${bank.public_id}/exam-session`, { method: 'POST', token: teacher.token })).status, 403);
    assert.equal((await call(`/api/questions/${bank.public_id}/exam-session`, { method: 'POST', token: admin.token })).status, 403);
  });

  test('starting the sitting also starts the clock -- there is no separate press', () => {
    const practice = read('pages/Practice.jsx');
    // One action: full screen, start-timer, and the session, in that order.
    assert.match(
      practice,
      /const beginSession = async \(\) => \{[\s\S]{0,700}?await enterFullscreen\(\)[\s\S]{0,500}?start-timer[\s\S]{0,300}?exam-session/,
      'begin takes full screen, the clock and the session together',
    );
    // No surviving "start the clock" step separate from entering the screen.
    assert.doesNotMatch(read('pages/ExamOverlay.jsx'), /Start the clock<\/button>/);
  });

  test('the practice clock counts up and the exam clock counts down', () => {
    const overlay = read('pages/ExamOverlay.jsx');
    assert.match(overlay, /const shown = practice \? elapsedSeconds : secondsLeft/);
    assert.match(overlay, /practice \? 'on this problem' : 'remaining'/);
    // A count-up clock must never render as "low on time".
    assert.match(overlay, /const low = !practice && secondsLeft != null/);
  });
});
