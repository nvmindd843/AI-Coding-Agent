/**
 * Regression tests for the supplementary-audit fixes (N-01 .. N-17).
 * Driven over HTTP against the real API, like workflow.test.js.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { db, initDb } from '../src/db/index.js';
import { assignmentStatus } from '../src/questions/instructorAuthor.js';

let base;
let server;
const stamp = Date.now();
const PY_SUM = 'a, b = map(int, input().split())\nprint(a + b)\n';

const api = async (path, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

const register = async (label, password = 'test-password-123') => {
  const email = `${label}-${stamp}-${Math.random().toString(36).slice(2, 7)}@example.com`;
  const r = await api('/api/auth/register', { method: 'POST', body: { email, password, displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { email, token: r.body.token, id: r.body.user.id, password };
};

const asInstructor = async (label) => {
  const u = await register(label);
  await db.run("UPDATE users SET role = 'instructor' WHERE id = ?", u.id);
  return u;
};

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

describe('sessions (N-08, N-10, N-11)', () => {
  test('changing the password ends other sessions and returns a fresh working token', async () => {
    const u = await register('pw-change');
    const bad = await api('/api/profile/password', {
      method: 'POST', token: u.token, body: { currentPassword: 'wrong-password', newPassword: 'new-password-456' },
    });
    assert.equal(bad.status, 401);

    const ok = await api('/api/profile/password', {
      method: 'POST', token: u.token, body: { currentPassword: u.password, newPassword: 'new-password-456' },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.token);

    assert.equal((await api('/api/auth/me', { token: u.token })).status, 401, 'old token must be revoked');
    assert.equal((await api('/api/auth/me', { token: ok.body.token })).status, 200);
  });

  test('logout-all revokes every token for the account', async () => {
    const u = await register('logout-all');
    assert.equal((await api('/api/auth/logout-all', { method: 'POST', token: u.token })).status, 200);
    assert.equal((await api('/api/auth/me', { token: u.token })).status, 401);
    const again = await api('/api/auth/login', { method: 'POST', body: { email: u.email, password: u.password } });
    assert.equal(again.status, 200);
    assert.equal((await api('/api/auth/me', { token: again.body.token })).status, 200);
  });

  test('repeated failed logins for one account are rate limited', async () => {
    const u = await register('login-limit');
    let last;
    for (let i = 0; i < 12; i += 1) {
      last = await api('/api/auth/login', { method: 'POST', body: { email: u.email, password: 'definitely-wrong' } });
    }
    assert.equal(last.status, 429);
  });
});

describe('timed assignments (N-01, N-02) and due dates (N-03)', () => {
  let teacher;
  let cls;
  let question;

  before(async () => {
    teacher = await asInstructor('audit-teacher');
    const authored = await api('/api/questions/author', {
      method: 'POST', token: teacher.token,
      body: {
        title: `Audit Sum ${stamp}`,
        statement: 'Given two integers a and b, print their sum. Used to test audit fixes end to end.',
        inputFormat: 'Two integers a and b.',
        outputFormat: 'Print a + b.',
        constraints: ['-1000 <= a, b <= 1000'],
        topic: 'math',
        difficulty: 'easy',
        referenceLanguage: 'python',
        referenceCode: PY_SUM,
        tests: [{ input: '2 3\n', hidden: false }, { input: '0 0\n', hidden: true }],
      },
    });
    assert.equal(authored.status, 201, JSON.stringify(authored.body));
    question = authored.body.question;
    cls = (await api('/api/classes', { method: 'POST', token: teacher.token, body: { name: `Audit Class ${stamp}` } })).body.class;
    await api(`/api/classes/${cls.id}/problems`, { method: 'POST', token: teacher.token, body: { questionId: question.id } });
    await api(`/api/classes/${cls.id}/problems/${question.id}`, { method: 'PATCH', token: teacher.token, body: { timedMinutes: 30 } });
  });

  const join = async (label) => {
    const s = await register(label);
    await api('/api/classes/join', { method: 'POST', token: s.token, body: { code: cls.joinCode } });
    return s;
  };
  const submit = (s, code = PY_SUM) => api('/api/code/submit', {
    method: 'POST', token: s.token, body: { questionId: question.id, language: 'python', code },
  });

  test('submitting a timed assignment before starting the timer is refused', async () => {
    const s = await join('audit-unstarted');
    const r = await submit(s);
    assert.equal(r.status, 403, JSON.stringify(r.body));
  });

  test('a submission a few seconds past the deadline is still accepted (grace), well past it is not', async () => {
    const s = await join('audit-grace');
    await api(`/api/questions/${question.id}/start-timer`, { method: 'POST', token: s.token });
    const backdate = (secondsAgo) => db.run(
      "UPDATE assignment_attempts SET started_at = NOW() - (?::int * INTERVAL '1 second') WHERE user_id = ? AND question_id = (SELECT id FROM questions WHERE public_id = ?)",
      secondsAgo, s.id, question.id,
    );

    await backdate(30 * 60 + 3);
    const detail = await api(`/api/questions/${question.id}`, { token: s.token });
    assert.equal(detail.body.timedAssignment.expired, true);
    const graced = await submit(s);
    assert.equal(graced.status, 201, JSON.stringify(graced.body));

    await backdate(31 * 60);
    assert.equal((await submit(s)).status, 403);
  });

  test('compare-solution is withheld during a live timed assignment until solved', async () => {
    const s = await join('audit-compare');
    await api(`/api/questions/${question.id}/start-timer`, { method: 'POST', token: s.token });
    const wrong = await submit(s, 'print(0)\n');
    assert.equal(wrong.status, 201, JSON.stringify(wrong.body));
    const sid = (await db.get('SELECT public_id FROM submissions WHERE user_id = ? ORDER BY id DESC', s.id)).public_id;
    const blocked = await api(`/api/submissions/${sid}/compare-solution`, { method: 'POST', token: s.token });
    assert.equal(blocked.status, 403, JSON.stringify(blocked.body));
  });

  test('a solve later on the due date itself is classed late, an earlier one on time', async () => {
    const stu = await join('audit-due');
    const q = await db.get('SELECT id, title, topic_slug, difficulty FROM questions WHERE public_id = ?', question.id);
    const classId = (await db.get('SELECT id FROM classes WHERE public_id = ?', cls.id)).id;
    await db.run('UPDATE class_problems SET due_at = ? WHERE class_id = ? AND question_id = ?',
      '2030-01-15T10:00:00.000Z', classId, q.id);

    const insertAccepted = async (when) => {
      await db.run('DELETE FROM submissions WHERE user_id = ? AND question_id = ?', stu.id, q.id);
      await db.run(
        `INSERT INTO submissions (public_id, user_id, question_id, question_title, topic_slug, difficulty, language, code,
                                  submitted_at, verdict, score, passed_count, failed_count, total_count)
         VALUES (?, ?, ?, ?, ?, ?, 'python', 'x', ?, 'Accepted', 100, 1, 0, 1)`,
        `audit-${Math.random().toString(36).slice(2)}`, stu.id, q.id, q.title, q.topic_slug, q.difficulty, when,
      );
    };
    const statusOf = async () => (await assignmentStatus({ classId, questionId: q.id })).roster.find((r) => r.userId === stu.id).status;

    await insertAccepted('2030-01-15T09:00:00Z');
    assert.equal(await statusOf(), 'on_time');
    await insertAccepted('2030-01-15T11:00:00Z');
    assert.equal(await statusOf(), 'late');
    await db.run('DELETE FROM submissions WHERE user_id = ?', stu.id); // keep dated-2030 fixtures out of the shared dev DB
  });
});

describe('skill level (N-04, N-17)', () => {
  test('repeating one easy problem does not raise the level; an instructor override survives', async () => {
    const s = await register('audit-skill');
    const q = await db.get("SELECT public_id FROM questions WHERE title = 'Pairs With Target Sum'");
    const submit = () => api('/api/code/submit', {
      method: 'POST', token: s.token, body: { questionId: q.public_id, language: 'python', code: 'print(0)\n' },
    });
    for (let i = 0; i < 4; i += 1) assert.equal((await submit()).status, 201);
    assert.equal((await db.get('SELECT skill_level FROM users WHERE id = ?', s.id)).skill_level, 'beginner');

    await db.run("UPDATE users SET skill_level = 'advanced', skill_level_override = 1 WHERE id = ?", s.id);
    await submit();
    assert.equal((await db.get('SELECT skill_level FROM users WHERE id = ?', s.id)).skill_level, 'advanced');
  });
});
