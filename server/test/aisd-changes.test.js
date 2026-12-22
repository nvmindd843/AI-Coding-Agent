/**
 * The changes asked for after the second round of testing:
 *
 *  1. opening a problem must not drop a student into a locked exam screen --
 *     proctoring is for timed assignments, and nothing else;
 *  2. the QR code must actually scan on a phone;
 *  3. the exam clock must never render blank;
 *  4. (peer review, since removed);
 *  5. a practice calendar on the performance page.
 *
 * Plus the rule that was asked for earlier and had not been built: two
 * warnings for leaving the exam screen, and the third ends the test with the
 * work so far marked and recorded.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { db, initDb } from '../src/db/index.js';
import { MAX_VIOLATIONS } from '../src/exam/watermark.js';

let base;
let server;
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const PY_SUM = 'a, b = map(int, input().split())\nprint(a + b)\n';
const PY_WRONG = 'print(0)\n';

const call = async (p, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

const register = async (label, role) => {
  const email = `${label}-${stamp}-${Math.random().toString(36).slice(2, 5)}@example.com`;
  const r = await call('/api/auth/register', { method: 'POST', body: { email, password: 'test-password-123', displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (role) await db.run('UPDATE users SET role = ? WHERE id = ?', role, r.body.user.id);
  return { token: r.body.token, id: r.body.user.id, email, name: label };
};

const clientSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'src');
const read = (rel) => fs.readFileSync(path.join(clientSrc, rel), 'utf8');

let teacher;
let cls;

/** A fresh timed assignment on its own question, so sittings never collide. */
const newTimedProblem = async (label) => {
  const authored = await call('/api/questions/author', {
    method: 'POST',
    token: teacher.token,
    body: {
      title: `${label} ${stamp}`,
      statement: 'Given two integers a and b, print their sum. Used to test proctoring end to end.',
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
  const q = authored.body.question;
  await call(`/api/classes/${cls.id}/problems`, { method: 'POST', token: teacher.token, body: { questionId: q.id } });
  await call(`/api/classes/${cls.id}/problems/${q.id}`, { method: 'PATCH', token: teacher.token, body: { timedMinutes: 30 } });
  return q;
};

/** A student enrolled in the class, sitting `q` with the clock running. */
const sitting = async (label, q) => {
  const s = await register(label);
  await call('/api/classes/join', { method: 'POST', token: s.token, body: { code: cls.joinCode } });
  const started = await call(`/api/questions/${q.id}/start-timer`, { method: 'POST', token: s.token });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const session = await call(`/api/questions/${q.id}/exam-session`, { method: 'POST', token: s.token });
  assert.equal(session.status, 200, JSON.stringify(session.body));
  return { ...s, session: session.body };
};

before(async () => {
  await initDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  teacher = await register('ch-teacher', 'instructor');
  cls = (await call('/api/classes', { method: 'POST', token: teacher.token, body: { name: `Changes ${stamp}` } })).body.class;
});
after(async () => {
  server.close();
  await db.close();
});

describe('1. every problem a student solves is proctored', () => {
  test('a bank problem opens a PRACTICE sitting: lockdown and watermark, but no clock', async () => {
    const s = await register('ch-free');
    const q = await db.get("SELECT public_id FROM questions WHERE title = 'Pairs With Target Sum'");

    const detail = await call(`/api/questions/${q.public_id}`, { token: s.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.timedAssignment, null, 'no deadline: practice is not graded against one');
    assert.equal(detail.body.examAttempt, null, 'and no timed attempt to resume');

    const session = await call(`/api/questions/${q.public_id}/exam-session`, { method: 'POST', token: s.token });
    assert.equal(session.status, 200, JSON.stringify(session.body));
    assert.equal(session.body.kind, 'practice');
    assert.equal(session.body.attempt, null, 'practice has no attempt that can end');
    assert.match(session.body.notice.heading, /PRACTICE/i);
    assert.doesNotMatch(session.body.notice.forAssistants, /invigilated examination/i);
    assert.match(session.body.qrText, /PROCTORED PRACTICE/);

    // Running code is untouched by any of this.
    const run = await call('/api/code/run', { method: 'POST', token: s.token, body: { questionId: q.public_id, language: 'python', code: 'print(0)\n' } });
    assert.equal(run.status, 200, JSON.stringify(run.body).slice(0, 200));
  });

  test('the lockdown switches on for any student solving any problem', () => {
    const practice = read('pages/Practice.jsx');
    assert.match(practice, /const proctored = user\?\.role === 'student';/);
    // A timed assignment is an exam sitting; anything else is practice.
    assert.match(practice, /const sessionKind = timedAssignment \? 'exam' : 'practice'/);
    assert.match(practice, /const examActive = Boolean\(examSession\) && !timeExpired && !attemptOver/);
    assert.match(practice, /active: examActive/);
  });

  test('the countdown is only drawn for a sitting that has a deadline; practice counts up', () => {
    const practice = read('pages/Practice.jsx');
    assert.match(practice, /\{examActive \? \([\s\S]{0,200}?<ExamBanner/);
    // Practice gets an elapsed clock rather than a blank "--:--" countdown.
    assert.match(practice, /elapsedSeconds/);
    const overlay = read('pages/ExamOverlay.jsx');
    assert.match(overlay, /const practice = session\?\.kind === 'practice'/);
    assert.match(overlay, /practice \? elapsedSeconds : secondsLeft/);
  });
});

describe('2. the QR code scans', () => {
  test('it carries a self-contained notice, not a bare private-network link', async () => {
    const q = await newTimedProblem('QR Check');
    const s = await sitting('ch-qr', q);

    // A link alone could not resolve from a phone -- the platform is served
    // from a private address -- which is why scanning reported an error.
    assert.ok(s.session.qrText, 'the QR payload is exposed for assertion');
    assert.ok(!/^https?:\/\//.test(s.session.qrText.trim()), 'not a bare URL');
    assert.match(s.session.qrText, /PROCTORED EXAM/);
    assert.match(s.session.qrText, /DO NOT ANSWER/i);
    assert.match(s.session.qrText, new RegExp(s.name));
    assert.ok(s.session.qrText.includes(s.session.verifyUrl), 'the verification URL still travels inside it');

    // ASCII only and short, or the code gets too dense to read off a screen.
    assert.ok(!/[^\x20-\x7e\n]/.test(s.session.qrText), 'ASCII only');
    assert.ok(s.session.qrText.length < 320, `QR payload is ${s.session.qrText.length} chars`);

    assert.match(s.session.qrSvg, /^<svg/);
    // A quiet zone, or scanners miss the finder patterns against a page.
    assert.match(s.session.qrSvg, /viewBox="0 0 (\d+) \1"/);

    // The density is the whole ballgame. A phone needs roughly three screen
    // pixels per module to read a code off a display, and the card is drawn at
    // 150-180px, so the code must stay sparse. Guarded here because the payload
    // is prose, and prose grows.
    const modules = Number(s.session.qrSvg.match(/viewBox="0 0 (\d+)/)[1]);
    assert.ok(modules <= 53, `QR is ${modules} modules a side; too dense to scan at the size it is drawn`);

    // ...and the stylesheet must not undo that on a small screen.
    const css = read('styles.css');
    const small = css.match(/@media \(max-width: 1100px\), \(max-height: 760px\) \{[\s\S]*?\}\s*\}/)?.[0] ?? '';
    const shrunk = Number(small.match(/\.exam-qr \{ width: (\d+)px/)?.[1] ?? 0);
    assert.ok(shrunk >= 150, `on a small screen the QR shrinks to ${shrunk}px, below the ~150px a phone can read`);
  });
});

describe('3 + proctoring: two warnings, then the test ends on the work so far', () => {
  test('the first two are warnings and the third ends it, graded on the editor snapshot', async () => {
    const q = await newTimedProblem('Three Strikes');
    const s = await sitting('ch-strikes', q);
    assert.equal(MAX_VIOLATIONS, 3);

    // What the candidate has written so far.
    const snap = await call(`/api/questions/${q.id}/exam-snapshot`, { method: 'POST', token: s.token, body: { language: 'python', code: PY_SUM } });
    assert.equal(snap.status, 200);
    assert.equal(snap.body.saved, true);

    const violate = (type) => call(`/api/questions/${q.id}/exam-violation`, { method: 'POST', token: s.token, body: { type } });

    const v1 = await violate('tab_hidden');
    assert.equal(v1.body.count, 1);
    assert.equal(v1.body.warningsLeft, 2);
    assert.equal(v1.body.terminated, false);

    const v2 = await violate('window_blur');
    assert.equal(v2.body.count, 2);
    assert.equal(v2.body.warningsLeft, 1);
    assert.equal(v2.body.terminated, false);

    // Still working normally after two warnings.
    assert.equal((await call(`/api/questions/${q.id}`, { token: s.token })).body.examAttempt.over, false);

    const v3 = await violate('fullscreen_lost');
    assert.equal(v3.body.terminated, true, JSON.stringify(v3.body));
    assert.equal(v3.body.count, 3);
    assert.equal(v3.body.warningsLeft, 0);

    // The work on screen was marked, and it is a real submission.
    assert.equal(v3.body.finalVerdict, 'Accepted', JSON.stringify(v3.body));
    assert.equal(Math.round(v3.body.finalScore), 100);
    const saved = await db.get(
      'SELECT verdict, score FROM submissions WHERE user_id = ? AND question_id = (SELECT id FROM questions WHERE public_id = ?) ORDER BY id DESC',
      s.id, q.id,
    );
    assert.equal(saved.verdict, 'Accepted');

    // Recorded as terminated, with the reason, for the faculty member to read.
    const attempt = await db.get(
      'SELECT status, end_reason, ended_at FROM assignment_attempts WHERE user_id = ? AND question_id = (SELECT id FROM questions WHERE public_id = ?)',
      s.id, q.id,
    );
    assert.equal(attempt.status, 'terminated');
    assert.equal(attempt.end_reason, 'proctor_violations');
    assert.ok(attempt.ended_at);

    // And it is over: no more submissions, no new sitting, no fresh snapshot.
    const late = await call('/api/code/submit', { method: 'POST', token: s.token, body: { questionId: q.id, language: 'python', code: PY_SUM } });
    assert.equal(late.status, 403, JSON.stringify(late.body));
    assert.match(late.body.error, /ended/i);
    assert.equal((await call(`/api/questions/${q.id}/exam-session`, { method: 'POST', token: s.token })).status, 409);
    assert.equal((await call(`/api/questions/${q.id}/exam-snapshot`, { method: 'POST', token: s.token, body: { language: 'python', code: PY_SUM } })).body.saved, false);

    // A reload lands on the ended screen rather than offering a fresh start,
    // and still shows the mark -- the outcome is recorded on the attempt, not
    // held in the page, which otherwise forgot it and claimed nothing had
    // been marked.
    const after = await call(`/api/questions/${q.id}`, { token: s.token });
    assert.equal(after.body.examAttempt.over, true);
    assert.equal(after.body.examAttempt.endReason, 'proctor_violations');
    assert.equal(after.body.examAttempt.violations, 3);
    assert.equal(after.body.examAttempt.finalVerdict, 'Accepted');
    assert.equal(Math.round(after.body.examAttempt.finalScore), 100);
  });

  test('a sitting with nothing written still ends cleanly, and earlier submissions stand', async () => {
    const q = await newTimedProblem('Empty Editor');
    const s = await sitting('ch-empty', q);

    // One real submission, then the rules are broken without writing anything.
    const first = await call('/api/code/submit', { method: 'POST', token: s.token, body: { questionId: q.id, language: 'python', code: PY_WRONG } });
    assert.equal(first.status, 201, JSON.stringify(first.body).slice(0, 200));

    let last;
    for (let i = 0; i < 3; i += 1) {
      last = await call(`/api/questions/${q.id}/exam-violation`, { method: 'POST', token: s.token, body: { type: 'tab_hidden' } });
    }
    assert.equal(last.body.terminated, true);
    assert.equal(last.body.finalScore, null, 'nothing to mark, so nothing is invented');
    const reload = await call(`/api/questions/${q.id}`, { token: s.token });
    assert.equal(reload.body.examAttempt.finalVerdict, null, 'and the reload says the same');

    const rows = await db.get(
      'SELECT COUNT(*) AS n FROM submissions WHERE user_id = ? AND question_id = (SELECT id FROM questions WHERE public_id = ?)',
      s.id, q.id,
    );
    assert.equal(rows.n, 1, 'the submission they did make is untouched');
  });

  test('ending it yourself is final, and is recorded differently from being thrown out', async () => {
    const q = await newTimedProblem('Student Ends');
    const s = await sitting('ch-ends', q);

    const ended = await call(`/api/questions/${q.id}/exam-end`, { method: 'POST', token: s.token, body: {} });
    assert.equal(ended.status, 200, JSON.stringify(ended.body));
    assert.equal(ended.body.attempt.over, true);
    assert.equal(ended.body.attempt.endReason, 'student_ended');
    assert.equal(ended.body.attempt.status, 'ended');

    assert.equal((await call('/api/code/submit', { method: 'POST', token: s.token, body: { questionId: q.id, language: 'python', code: PY_SUM } })).status, 403);

    // Ending twice cannot rewrite how it ended.
    await call(`/api/questions/${q.id}/exam-end`, { method: 'POST', token: s.token, body: {} });
    const row = await db.get(
      'SELECT end_reason FROM assignment_attempts WHERE user_id = ? AND question_id = (SELECT id FROM questions WHERE public_id = ?)',
      s.id, q.id,
    );
    assert.equal(row.end_reason, 'student_ended');
  });

  test('one candidate violations never touch another sitting', async () => {
    const q = await newTimedProblem('Separate Sittings');
    const a = await sitting('ch-sep-a', q);
    const b = await sitting('ch-sep-b', q);

    for (let i = 0; i < 3; i += 1) {
      await call(`/api/questions/${q.id}/exam-violation`, { method: 'POST', token: a.token, body: { type: 'tab_hidden' } });
    }

    assert.equal((await call(`/api/questions/${q.id}`, { token: a.token })).body.examAttempt.over, true);
    const other = (await call(`/api/questions/${q.id}`, { token: b.token })).body.examAttempt;
    assert.equal(other.over, false);
    assert.equal(other.violations, 0);
    assert.equal((await call(`/api/questions/${q.id}/exam-snapshot`, { method: 'POST', token: b.token, body: { language: 'python', code: PY_SUM } })).body.saved, true);
  });
});

describe('5. the practice calendar', () => {
  test('a year of daily activity comes back with the performance figures', async () => {
    const s = await register('ch-cal');
    const q = await db.get("SELECT id, public_id, title, topic_slug, difficulty FROM questions WHERE title = 'Pairs With Target Sum'");
    const add = (daysAgo) => db.run(
      `INSERT INTO submissions (public_id, user_id, question_id, question_title, topic_slug, difficulty, language, code,
                                submitted_at, verdict, score, passed_count, failed_count, total_count)
       VALUES (?, ?, ?, ?, ?, ?, 'python', 'x', NOW() - (?::int * INTERVAL '1 day'), 'Accepted', 100, 1, 0, 1)`,
      `cal-${Math.random().toString(36).slice(2, 10)}`, s.id, q.id, q.title, q.topic_slug, q.difficulty, daysAgo,
    );

    await add(0);
    await add(0);
    await add(200);
    await add(400); // older than a year: must not appear

    const perf = await call('/api/performance', { token: s.token });
    assert.equal(perf.status, 200);
    assert.ok(Array.isArray(perf.body.calendar));
    const days = perf.body.calendar.map((d) => d.day);
    assert.equal(new Set(days).size, days.length, 'one row per day');
    assert.equal(perf.body.calendar.find((d) => d.day === new Date().toISOString().slice(0, 10))?.submissions, 2);
    assert.equal(perf.body.calendar.length, 2, 'a year back, and no further');
  });

  test('the page draws it as a week-by-week grid with a legend', () => {
    const src = read('pages/Performance.jsx');
    assert.match(src, /export function ContributionCalendar/);
    assert.match(src, /<ContributionCalendar days=\{calendar \?\? \[\]\}/);
    assert.match(src, /cal-week/);
    assert.match(src, /cal-legend/);
    // Colour alone must not carry it: every square states its own count.
    assert.match(src, /title=\{`\$\{d\.key\}: \$\{d\.submissions\} submission/);
    const css = read('styles.css');
    for (const level of ['l1', 'l2', 'l3', 'l4']) assert.match(css, new RegExp(`\\.cal-cell\\.${level}`));
    assert.match(css, /\[data-theme="contrast"\] \.cal-cell/, 'the high-contrast theme needs its own steps');
  });
});
