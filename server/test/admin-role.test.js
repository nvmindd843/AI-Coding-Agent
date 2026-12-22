/**
 * The administrator role: platform-wide student progress dashboard, drill-down
 * into any student, oversight/edit rights over every class and problem, and
 * full management of faculty and student accounts and credentials.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { db, initDb } from '../src/db/index.js';
import { ensureBankReady } from '../src/questions/bankLoader.js';
import { parseCsv } from '../src/util/csv.js';

let base;
let server;
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

const call = async (p, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${p}`, {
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
  const email = `${label}-${stamp}@example.com`;
  const r = await call('/api/auth/register', { method: 'POST', body: { email, password: 'test-password-123', displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (role) await db.run('UPDATE users SET role = ? WHERE id = ?', role, r.body.user.id);
  return { token: r.body.token, id: r.body.user.id, email };
};

const bankQs = (n) => db.all("SELECT id, title, topic_slug, difficulty FROM questions WHERE source = 'bank' ORDER BY id LIMIT ?", n);
const addSub = (userId, q, { verdict = 'Accepted', score, at = 'NOW()' } = {}) =>
  db.run(
    `INSERT INTO submissions (public_id, user_id, question_id, question_title, topic_slug, difficulty, language, code,
                              submitted_at, verdict, score, passed_count, failed_count, total_count)
     VALUES (?, ?, ?, ?, ?, ?, 'python', 'print(1)', ${at}, ?, ?, 1, 0, 1)`,
    `ar-${Math.random().toString(36).slice(2, 10)}`, userId, q.id, q.title, q.topic_slug, q.difficulty, verdict, score ?? (verdict === 'Accepted' ? 100 : 0),
  );

let admin; let faculty; let faculty2; let alice; let bob; let cara; let cls;

before(async () => {
  await initDb();
  await ensureBankReady();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  admin = await register('arole-admin', 'admin');
  faculty = await register('arole-faculty', 'instructor');
  faculty2 = await register('arole-faculty2', 'instructor');
  alice = await register('arole-alice');
  bob = await register('arole-bob');
  cara = await register('arole-cara');

  cls = (await call('/api/classes', { method: 'POST', token: faculty.token, body: { name: `Arole Class ${stamp}` } })).body.class;
  for (const u of [alice, bob, cara]) await call('/api/classes/join', { method: 'POST', token: u.token, body: { code: cls.joinCode } });

  const [q1, q2, q3] = await bankQs(3);
  // alice: strong and recent; bob: weak scores and gone quiet; cara: never submitted
  await addSub(alice.id, q1); await addSub(alice.id, q2); await addSub(alice.id, q3);
  for (let i = 0; i < 4; i += 1) await addSub(bob.id, q1, { verdict: 'Wrong Answer', score: 10, at: "NOW() - INTERVAL '40 days'" });
});
after(async () => {
  server.close();
  await db.close();
});

describe('access control', () => {
  test('faculty and students cannot reach any of the admin endpoints', async () => {
    const paths = ['/api/admin/dashboard', '/api/admin/students', `/api/admin/users/${alice.id}/progress`, '/api/admin/classes', '/api/admin/problems'];
    for (const p of paths) {
      assert.equal((await call(p, { token: faculty.token })).status, 403, p);
      assert.equal((await call(p, { token: alice.token })).status, 403, p);
      assert.equal((await call(p)).status, 401, p);
    }
  });
});

describe('overall student progress dashboard', () => {
  test('reports platform-wide student progress', async () => {
    const r = await call('/api/admin/dashboard', { token: admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body;
    assert.ok(d.students.total >= 3);
    assert.equal(d.students.active7d + d.students.idle + d.students.inactive + d.students.neverSubmitted, d.students.total, 'statuses partition the students');
    assert.ok(d.students.neverSubmitted >= 1, 'cara never submitted');
    assert.ok(d.progress.submissions >= 7);
    assert.ok(d.progress.acceptRate >= 0 && d.progress.acceptRate <= 100);
    assert.ok(Array.isArray(d.trend) && d.trend.every((t) => t.accepted <= t.submissions));
    assert.equal(d.topics.length, 15);
    assert.ok(d.difficulty.length >= 1);
    assert.ok(d.counts.classes >= 1);
    assert.ok(Object.values(d.skillDistribution).reduce((a, b) => a + b, 0) === d.students.total);
    const names = d.topPerformers.map((s) => s.name);
    assert.ok(names.every((n) => typeof n === 'string'));
    assert.ok(d.topPerformers.length <= 8);
  });

  test('flags students needing attention and breaks progress down by faculty', async () => {
    const d = (await call('/api/admin/dashboard', { token: admin.token })).body;
    assert.ok(d.needsAttention.total >= 1);
    // the shared dev DB holds many students; look bob up directly rather than rely on the top-10 cut
    const bobRow = (await call(`/api/admin/students?q=arole-bob-${stamp}`, { token: admin.token })).body.students[0];
    assert.equal(bobRow.status, 'inactive');
    assert.ok(bobRow.averageScore < 40);
    // The breakdown is capped at the busiest 100 faculty members, and this
    // database holds hundreds, so assert its SHAPE here and this particular
    // faculty member's figures through a route that is not capped. Looking
    // for a three-student fixture inside a top-100 cut was only ever passing
    // because the database used to be small.
    assert.ok(d.facultyTotal >= 2);
    assert.ok(d.faculty.length > 0 && d.faculty.length <= 100);
    for (const f of d.faculty.slice(0, 5)) {
      assert.equal(typeof f.students, 'number');
      assert.equal(typeof f.classes, 'number');
      assert.ok(f.name && f.email);
    }
    // ordered by how many students they teach, busiest first
    const counts = d.faculty.map((f) => f.students);
    assert.deepEqual(counts, [...counts].sort((x, y) => y - x));

    const ourClass = (await call('/api/admin/classes', { token: admin.token })).body.classes
      .find((c) => c.id === cls.id);
    assert.ok(ourClass, 'the class is listed');
    assert.equal(ourClass.instructor.id, faculty.id);
    assert.equal(ourClass.members, 3);
    assert.ok(ourClass.averageScore !== null);
  });
});

describe('student progress list and drill-down', () => {
  test('search, status filter, sorting and paging', async () => {
    const q = `arole-.*-${stamp}`.replace('.*', '');
    const all = await call(`/api/admin/students?q=-${stamp}&limit=50`, { token: admin.token });
    assert.equal(all.status, 200, JSON.stringify(all.body));
    assert.equal(all.body.total, 3, q);
    const byName = Object.fromEntries(all.body.students.map((s) => [s.name, s]));
    assert.equal(byName['arole-alice'].status, 'active');
    assert.equal(byName['arole-alice'].solved, 3);
    assert.equal(byName['arole-alice'].submissions, 3);
    assert.equal(byName['arole-alice'].classes, 1);
    assert.equal(byName['arole-bob'].status, 'inactive');
    assert.equal(byName['arole-cara'].status, 'never');

    const never = await call(`/api/admin/students?q=-${stamp}&status=never`, { token: admin.token });
    assert.deepEqual(never.body.students.map((s) => s.name), ['arole-cara']);

    const bySolved = await call(`/api/admin/students?q=-${stamp}&sort=solved&dir=desc`, { token: admin.token });
    assert.equal(bySolved.body.students[0].name, 'arole-alice');

    const page = await call(`/api/admin/students?q=-${stamp}&limit=2&offset=2`, { token: admin.token });
    assert.equal(page.body.students.length, 1);
    assert.equal(page.body.total, 3);

    assert.equal((await call('/api/admin/students?sort=password_hash', { token: admin.token })).status, 400, 'sort is whitelisted');
  });

  test('csv export matches the table', async () => {
    const r = await call(`/api/admin/students/export.csv?q=-${stamp}`, { token: admin.token });
    assert.equal(r.status, 200);
    const rows = parseCsv(r.text);
    assert.equal(rows[0][0], 'id');
    assert.equal(rows.length - 1, 3);
    assert.doesNotMatch(r.text, /password|totp/i);
  });

  test('drill-down shows summary, topics, recent work and classes', async () => {
    const r = await call(`/api/admin/users/${alice.id}/progress`, { token: admin.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.email, alice.email);
    assert.equal(r.body.summary.submissions ?? r.body.summary.totals?.submissions, 3);
    assert.equal(r.body.recent.length, 3);
    assert.equal(r.body.classes[0].name, `Arole Class ${stamp}`);
    assert.equal(r.body.classes[0].instructor, 'arole-faculty');
    assert.equal(r.body.user.passwordHash, undefined);
    assert.equal((await call('/api/admin/users/999999999/progress', { token: admin.token })).status, 404);
    const fac = await call(`/api/admin/users/${faculty.id}/progress`, { token: admin.token });
    assert.equal(fac.body.teaches.length, 1);
  });
});

describe('admin has full rights over every class', () => {
  test('can open any class dashboard, student detail and exports; other faculty still cannot', async () => {
    assert.equal((await call(`/api/classes/${cls.id}`, { token: admin.token })).status, 200);
    assert.equal((await call(`/api/classes/${cls.id}/students/${alice.id}`, { token: admin.token })).status, 200);
    const g = await call(`/api/classes/${cls.id}/gradebook.csv`, { token: admin.token });
    assert.equal(g.status, 200);
    assert.match(g.text, /arole-alice/);
    assert.equal((await call(`/api/classes/${cls.id}`, { token: faculty2.token })).status, 404, 'faculty isolation is unchanged');
  });

  test('can edit the class: attach a faculty-authored problem, rotate the join code', async () => {
    const authored = await call('/api/questions/author', {
      method: 'POST', token: faculty.token,
      body: {
        title: `Arole Sum ${stamp}`,
        statement: 'Given two integers a and b, print their sum. Used to test the admin role.',
        inputFormat: 'Two integers a and b.', outputFormat: 'Print a + b.', constraints: ['-1000 <= a, b <= 1000'],
        topic: 'math', difficulty: 'easy', referenceLanguage: 'python',
        referenceCode: 'a, b = map(int, input().split())\nprint(a + b)\n',
        tests: [{ input: '2 3\n', hidden: false }, { input: '0 0\n', hidden: true }],
      },
    });
    assert.equal(authored.status, 201, JSON.stringify(authored.body));
    const attach = await call(`/api/classes/${cls.id}/problems`, { method: 'POST', token: admin.token, body: { questionId: authored.body.question.id } });
    assert.equal(attach.status, 201, JSON.stringify(attach.body));
    assert.equal((await call(`/api/classes/${cls.id}/problems/${authored.body.question.id}/status`, { token: admin.token })).status, 200);
    const rotated = await call(`/api/classes/${cls.id}/rotate-code`, { method: 'POST', token: admin.token });
    assert.equal(rotated.status, 200, JSON.stringify(rotated.body));
    assert.equal((await call(`/api/classes/${cls.id}/problems`, { method: 'POST', token: faculty2.token, body: { questionId: authored.body.question.id } })).status, 404);
  });

  test('lists every class, renames it, reassigns it, and deletes it', async () => {
    const list = await call('/api/admin/classes', { token: admin.token });
    const mine = list.body.classes.find((c) => c.id === cls.id);
    assert.ok(mine);
    assert.equal(mine.instructor.id, faculty.id);
    assert.equal(mine.members, 3);

    assert.equal((await call(`/api/admin/classes/${cls.id}`, { method: 'PATCH', token: admin.token, body: { instructorId: alice.id } })).status, 400, 'cannot hand a class to a student');
    const moved = await call(`/api/admin/classes/${cls.id}`, { method: 'PATCH', token: admin.token, body: { name: `Renamed ${stamp}`, instructorId: faculty2.id } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal((await call(`/api/classes/${cls.id}`, { token: faculty2.token })).status, 200, 'new owner has access');
    assert.equal((await call(`/api/classes/${cls.id}`, { token: faculty.token })).status, 404, 'old owner lost it');

    assert.equal((await call(`/api/admin/classes/${cls.id}`, { method: 'DELETE', token: admin.token, body: {} })).status, 400, 'confirm required');
    assert.equal((await call(`/api/admin/classes/${cls.id}`, { method: 'DELETE', token: admin.token, body: { confirm: true } })).status, 200);
    assert.equal((await call(`/api/classes/${cls.id}`, { token: admin.token })).status, 404);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM submissions WHERE user_id = ?', alice.id)).n, 3, 'students keep their history');
  });
});

describe('admin manages faculty and student credentials', () => {
  test('creates accounts of any role with a temporary or chosen password', async () => {
    const mk = (body) => call('/api/admin/users', { method: 'POST', token: admin.token, body });
    const f = await mk({ email: `new-fac-${stamp}@example.com`, displayName: 'New Faculty', role: 'instructor' });
    assert.equal(f.status, 201, JSON.stringify(f.body));
    assert.ok(f.body.temporaryPassword);
    assert.equal(f.body.user.role, 'instructor');
    const login = await call('/api/auth/login', { method: 'POST', body: { email: `new-fac-${stamp}@example.com`, password: f.body.temporaryPassword } });
    assert.equal(login.status, 200);

    const s = await mk({ email: `new-stu-${stamp}@example.com`, displayName: 'New Student', password: 'chosen-password-1' });
    assert.equal(s.body.temporaryPassword, undefined, 'a chosen password is never echoed back');
    assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: `new-stu-${stamp}@example.com`, password: 'chosen-password-1' } })).status, 200);

    assert.equal((await mk({ email: `new-stu-${stamp}@example.com`, displayName: 'Dup' })).status, 409);
    const a = await mk({ email: `new-adm-${stamp}@example.com`, displayName: 'Second Admin', role: 'admin' });
    assert.equal(a.body.user.role, 'admin');
  });

  test('changes email, generates a temporary password and signs the user out everywhere', async () => {
    const u = await register('cred-user');
    const taken = await call(`/api/admin/users/${u.id}/email`, { method: 'PATCH', token: admin.token, body: { email: alice.email } });
    assert.equal(taken.status, 409);

    const ch = await call(`/api/admin/users/${u.id}/email`, { method: 'PATCH', token: admin.token, body: { email: `changed-${stamp}@Example.com` } });
    assert.equal(ch.status, 200);
    assert.equal((await call('/api/auth/me', { token: u.token })).status, 401, 'old session ended');
    assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: u.email, password: 'test-password-123' } })).status, 401, 'old email no longer works');

    const tmp = await call(`/api/admin/users/${u.id}/temporary-password`, { method: 'POST', token: admin.token });
    assert.equal(tmp.status, 200);
    const login = await call('/api/auth/login', { method: 'POST', body: { email: `changed-${stamp}@example.com`, password: tmp.body.temporaryPassword } });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal((await call(`/api/admin/users/${u.id}/sign-out`, { method: 'POST', token: admin.token })).status, 200);
    assert.equal((await call('/api/auth/me', { token: login.body.token })).status, 401);
  });

  test('delete is guarded: confirm, not yourself, not a faculty member who still owns classes', async () => {
    const del = (id, body = { confirm: true }) => call(`/api/admin/users/${id}`, { method: 'DELETE', token: admin.token, body });
    assert.equal((await del(admin.id)).status, 400, 'cannot delete yourself');

    const owner = await register('del-owner', 'instructor');
    await call('/api/classes', { method: 'POST', token: owner.token, body: { name: `Del Class ${stamp}` } });
    const blocked = await del(owner.id);
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /Reassign/);

    const victim = await register('del-victim');
    assert.equal((await del(victim.id, {})).status, 400, 'confirm required');
    assert.equal((await del(victim.id)).status, 200);
    assert.equal((await db.get('SELECT COUNT(*) AS n FROM users WHERE id = ?', victim.id)).n, 0);
    assert.equal((await del(victim.id)).status, 404);
  });
});

describe('admin manages problems', () => {
  test('lists faculty-authored problems, toggles visibility, deletes only unused ones', async () => {
    const mkQ = async (title) => (await call('/api/questions/author', {
      method: 'POST', token: faculty.token,
      body: {
        title, statement: 'Given two integers a and b, print their sum. Used to test admin problem management.',
        inputFormat: 'Two integers a and b.', outputFormat: 'Print a + b.', constraints: ['-1000 <= a, b <= 1000'],
        topic: 'math', difficulty: 'easy', referenceLanguage: 'python',
        referenceCode: 'a, b = map(int, input().split())\nprint(a + b)\n',
        tests: [{ input: '2 3\n', hidden: false }, { input: '0 0\n', hidden: true }],
      },
    })).body.question;
    const used = await mkQ(`Admin Used ${stamp}`);
    const unused = await mkQ(`Admin Unused ${stamp}`);
    const usedRow = await db.get('SELECT id, title, topic_slug, difficulty FROM questions WHERE public_id = ?', used.id);
    await addSub(alice.id, usedRow);

    const list = await call('/api/admin/problems', { token: admin.token });
    const row = list.body.problems.find((p) => p.id === used.id);
    assert.equal(row.author.name, 'arole-faculty');
    assert.equal(row.submissions, 1);
    assert.equal(row.isPublic, false);

    assert.equal((await call(`/api/admin/problems/${used.id}/visibility`, { method: 'PATCH', token: admin.token, body: { isPublic: true } })).status, 200);
    assert.equal((await db.get('SELECT is_public FROM questions WHERE public_id = ?', used.id)).is_public, 1);

    const refuse = await call(`/api/admin/problems/${used.id}`, { method: 'DELETE', token: admin.token, body: { confirm: true } });
    assert.equal(refuse.status, 409);
    assert.match(refuse.body.error, /history/);
    assert.equal((await call(`/api/admin/problems/${unused.id}`, { method: 'DELETE', token: admin.token, body: { confirm: true } })).status, 200);
    assert.equal((await call(`/api/admin/problems/${unused.id}`, { method: 'DELETE', token: admin.token, body: { confirm: true } })).status, 404);
  });
});
