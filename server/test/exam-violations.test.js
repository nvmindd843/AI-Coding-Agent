/**
 * Proctoring violation detection and logging (tab-switch / window-blur /
 * fullscreen-loss). This is a DETECTION mechanism, not prevention -- no
 * website can stop someone opening a new tab or switching windows; browsers
 * deliberately refuse to let a page trap the user. What is tested here is
 * that a report is attributed correctly, cannot be forged against someone
 * else's sitting, and is visible to the faculty member (or admin) resolving
 * a flagged attempt.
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
  const email = `ev-${label}-${stamp}@example.com`;
  const r = await call('/api/auth/register', { method: 'POST', body: { email, password: 'test-password-123', displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (role) await db.run('UPDATE users SET role = ? WHERE id = ?', role, r.body.user.id);
  return { token: r.body.token, id: r.body.user.id, email };
};

let teacher; let student; let question; let cls;

before(async () => {
  await initDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  teacher = await register('teacher', 'instructor');
  student = await register('student');

  const authored = await call('/api/questions/author', {
    method: 'POST', token: teacher.token,
    body: {
      title: `Violation Sum ${stamp}`,
      statement: 'Given two integers a and b, print their sum. Used to test violation logging.',
      inputFormat: 'Two integers a and b.', outputFormat: 'Print a + b.', constraints: ['-1000 <= a, b <= 1000'],
      topic: 'math', difficulty: 'easy', referenceLanguage: 'python', referenceCode: PY_SUM,
      tests: [{ input: '2 3\n', hidden: false }, { input: '0 0\n', hidden: true }],
    },
  });
  assert.equal(authored.status, 201, JSON.stringify(authored.body));
  question = authored.body.question;

  cls = (await call('/api/classes', { method: 'POST', token: teacher.token, body: { name: `Violation Class ${stamp}` } })).body.class;
  await call(`/api/classes/${cls.id}/problems`, { method: 'POST', token: teacher.token, body: { questionId: question.id } });
  await call(`/api/classes/${cls.id}/problems/${question.id}`, { method: 'PATCH', token: teacher.token, body: { timedMinutes: 30 } });
  await call('/api/classes/join', { method: 'POST', token: student.token, body: { code: cls.joinCode } });
});
after(async () => {
  server.close();
  await db.close();
});

describe('reporting a violation during a live timed test', () => {
  test('nothing is recorded before the clock has started', async () => {
    const r = await call(`/api/questions/${question.id}/exam-violation`, { method: 'POST', token: student.token, body: { type: 'tab_hidden' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.recorded, false, 'no live sitting to attach it to yet');
    assert.equal(r.body.count, 0);
  });

  test('once started, each report is counted and types accumulate independently', async () => {
    await call(`/api/questions/${question.id}/start-timer`, { method: 'POST', token: student.token });

    const first = await call(`/api/questions/${question.id}/exam-violation`, { method: 'POST', token: student.token, body: { type: 'tab_hidden' } });
    assert.equal(first.status, 200);
    assert.equal(first.body.recorded, true);
    assert.equal(first.body.count, 1);

    const second = await call(`/api/questions/${question.id}/exam-violation`, { method: 'POST', token: student.token, body: { type: 'window_blur' } });
    assert.equal(second.body.count, 2, 'counts across types, not per type');

    const bad = await call(`/api/questions/${question.id}/exam-violation`, { method: 'POST', token: student.token, body: { type: 'not_a_real_type' } });
    assert.equal(bad.status, 400, 'an unrecognised type is a validation error');
  });

  test('a violation is attributed to the reporting student only, never spoofable against another candidate', async () => {
    const other = await register('other');
    await call('/api/classes/join', { method: 'POST', token: other.token, body: { code: cls.joinCode } });
    await call(`/api/questions/${question.id}/start-timer`, { method: 'POST', token: other.token });
    const r = await call(`/api/questions/${question.id}/exam-violation`, { method: 'POST', token: other.token, body: { type: 'fullscreen_lost' } });
    assert.equal(r.body.count, 1, "the other student's own count starts fresh, unaffected by the first student's 2");
  });

  test('requires auth, and is a student-only (practice) endpoint', async () => {
    assert.equal((await call(`/api/questions/${question.id}/exam-violation`, { method: 'POST', body: { type: 'tab_hidden' } })).status, 401);
    assert.equal((await call(`/api/questions/${question.id}/exam-violation`, { method: 'POST', token: teacher.token, body: { type: 'tab_hidden' } })).status, 403);
  });
});

describe('violations are visible to faculty/admin resolving the attempt', () => {
  test('the verify endpoint reports the violation history for the flagged sitting', async () => {
    const session = await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(session.status, 200, JSON.stringify(session.body));

    const verify = await call(`/api/exam/verify/${session.body.token}`, { token: teacher.token });
    assert.equal(verify.status, 200, JSON.stringify(verify.body));
    assert.ok(Array.isArray(verify.body.violations));
    assert.equal(verify.body.violations.length, 2, 'the two earlier reports for this student');
    assert.deepEqual(verify.body.violations.map((v) => v.type).sort(), ['tab_hidden', 'window_blur']);
    assert.ok(verify.body.violations.every((v) => v.createdAt));
  });

  test('a practice sitting records violations too, and an admin can trace them', async () => {
    const practiceStudent = await register('practice-student');
    const admin = await register('violation-admin', 'admin');
    const bank = await db.get("SELECT public_id FROM questions WHERE title = 'Pairs With Target Sum'");

    const session = await call(`/api/questions/${bank.public_id}/exam-session`, { method: 'POST', token: practiceStudent.token });
    assert.equal(session.status, 200, JSON.stringify(session.body));
    assert.equal(session.body.kind, 'practice');

    const v = await call(`/api/questions/${bank.public_id}/exam-violation`, { method: 'POST', token: practiceStudent.token, body: { type: 'tab_hidden' } });
    assert.equal(v.status, 200);
    assert.equal(v.body.recorded, true, 'practice is proctored, so leaving the screen is recorded');
    assert.equal(v.body.count, 1);

    // Practice belongs to no class, so only an administrator can resolve it.
    const byAdmin = await call(`/api/exam/verify/${session.body.token}`, { token: admin.token });
    assert.equal(byAdmin.status, 200, JSON.stringify(byAdmin.body));
    assert.equal(byAdmin.body.kind, 'practice');
    assert.equal(byAdmin.body.violations.length, 1);
  });

  test('nothing is recorded once a practice sitting has been ended', async () => {
    const s2 = await register('practice-ended');
    const bank = await db.get("SELECT public_id FROM questions WHERE title = 'Pairs With Target Sum'");
    await call(`/api/questions/${bank.public_id}/exam-session`, { method: 'POST', token: s2.token });
    assert.equal((await call(`/api/questions/${bank.public_id}/exam-session`, { method: 'DELETE', token: s2.token })).status, 200);

    const v = await call(`/api/questions/${bank.public_id}/exam-violation`, { method: 'POST', token: s2.token, body: { type: 'tab_hidden' } });
    assert.equal(v.status, 200);
    assert.equal(v.body.recorded, false, 'no live sitting to attach it to');
  });
});
