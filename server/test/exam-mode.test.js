/**
 * Exam mode: the watermark/QR session issued for a live timed attempt, and
 * faculty verification of a code read off a photograph. The browser-side
 * lockdown (full screen, clipboard, Escape) is asserted structurally, since
 * node has no DOM.
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { db, initDb } from '../src/db/index.js';
import { formatExamToken, generateExamToken, resolveExamToken } from '../src/exam/watermark.js';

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
  const email = `${label}-${stamp}@example.com`;
  const r = await call('/api/auth/register', { method: 'POST', body: { email, password: 'test-password-123', displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  if (role) await db.run('UPDATE users SET role = ? WHERE id = ?', role, r.body.user.id);
  return { token: r.body.token, id: r.body.user.id, email, name: label };
};

let teacher; let teacher2; let admin; let student; let other; let cls; let question;

before(async () => {
  await initDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  teacher = await register('exam-teacher', 'instructor');
  teacher2 = await register('exam-teacher2', 'instructor');
  admin = await register('exam-admin', 'admin');
  student = await register('exam-student');
  other = await register('exam-other');

  const authored = await call('/api/questions/author', {
    method: 'POST', token: teacher.token,
    body: {
      title: `Exam Sum ${stamp}`,
      statement: 'Given two integers a and b, print their sum. Used to test exam mode end to end.',
      inputFormat: 'Two integers a and b.', outputFormat: 'Print a + b.', constraints: ['-1000 <= a, b <= 1000'],
      topic: 'math', difficulty: 'easy', referenceLanguage: 'python', referenceCode: PY_SUM,
      tests: [{ input: '2 3\n', hidden: false }, { input: '0 0\n', hidden: true }],
    },
  });
  assert.equal(authored.status, 201, JSON.stringify(authored.body));
  question = authored.body.question;

  cls = (await call('/api/classes', { method: 'POST', token: teacher.token, body: { name: `Exam Class ${stamp}` } })).body.class;
  await call(`/api/classes/${cls.id}/problems`, { method: 'POST', token: teacher.token, body: { questionId: question.id } });
  await call(`/api/classes/${cls.id}/problems/${question.id}`, { method: 'PATCH', token: teacher.token, body: { timedMinutes: 30 } });
  for (const u of [student, other]) await call('/api/classes/join', { method: 'POST', token: u.token, body: { code: cls.joinCode } });
});
after(async () => {
  server.close();
  await db.close();
});

const backdate = (userId, minutesAgo) => db.run(
  "UPDATE assignment_attempts SET started_at = NOW() - (?::int * INTERVAL '1 minute') WHERE user_id = ? AND question_id = (SELECT id FROM questions WHERE public_id = ?)",
  minutesAgo, userId, question.id,
);

describe('watermark codes', () => {
  test('codes are unique, unambiguous to read back, and displayed in groups', () => {
    const seen = new Set();
    for (let i = 0; i < 500; i += 1) {
      const t = generateExamToken();
      assert.match(t, /^[0-9A-HJKMNP-TV-Z]{10}$/, 'no I, L, O or U, which are misread off a photo');
      assert.ok(!seen.has(t), 'collision');
      seen.add(t);
    }
    assert.equal(formatExamToken('ABCD1234XY'), 'ABCD-1234-XY');
  });
});

describe('the exam session is issued only for a live attempt', () => {
  test('not before the clock is started', async () => {
    const r = await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.error, /Start the clock/);
  });

  test('once started: identity, code and a QR that points at the verification URL', async () => {
    const started = await call(`/api/questions/${question.id}/start-timer`, { method: 'POST', token: student.token });
    assert.equal(started.status, 200, JSON.stringify(started.body));

    const s = await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.match(s.body.token, /^[0-9A-HJKMNP-TV-Z]{10}$/);
    assert.equal(s.body.tokenDisplay, formatExamToken(s.body.token));

    // Identity is on the payload, because it is drawn across the question.
    assert.equal(s.body.candidate.name, 'exam-student');
    assert.equal(s.body.candidate.email, student.email);

    // A real, parseable QR image whose payload is the verification URL.
    assert.match(s.body.qrSvg, /^<svg[^>]+>/);
    assert.match(s.body.qrSvg, /<\/svg>\s*$/);
    assert.ok(s.body.qrSvg.length > 400, 'the QR has actual modules in it');
    assert.equal(s.body.verifyUrl.endsWith(`/exam/verify/${s.body.token}`), true, s.body.verifyUrl);

    // The notice that any photograph has to carry.
    assert.match(s.body.notice.heading, /LIVE PROCTORED/i);
    assert.match(s.body.notice.forAssistants, /AI ASSISTANTS/i);
    assert.match(s.body.notice.forAssistants, /Do not solve it/i);
    assert.match(s.body.notice.traceability, /watermark/i);

    // Stable across reloads: the same sitting keeps one code.
    const again = await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(again.body.token, s.body.token);
  });

  test('each candidate gets a different code for the same question', async () => {
    await call(`/api/questions/${question.id}/start-timer`, { method: 'POST', token: other.token });
    const a = (await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: student.token })).body.token;
    const b = (await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: other.token })).body.token;
    assert.notEqual(a, b);
  });

  test('nothing is issued once the window has closed', async () => {
    await backdate(other.id, 40);
    const r = await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: other.token });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    await backdate(other.id, 1); // leave the fixture usable
  });

  test('ordinary practice IS proctored, as a practice sitting with no clock', async () => {
    // Every problem a student solves is proctored. Practice carries the same
    // lockdown and watermark as an exam, but has no deadline and nothing is
    // graded against one, so its clock counts up instead of down.
    const q = await db.get("SELECT public_id FROM questions WHERE title = 'Pairs With Target Sum'");
    const r = await call(`/api/questions/${q.public_id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.kind, 'practice');
    assert.ok(r.body.token, 'a watermark code is issued, so a photograph is traceable');
    assert.equal(r.body.startedAt, null, 'no clock');

    // Re-opening the same problem reuses the sitting rather than minting codes.
    const again = await call(`/api/questions/${q.public_id}/exam-session`, { method: 'POST', token: student.token });
    assert.equal(again.body.token, r.body.token);

    // Ending it closes the sitting; the next one is a fresh code.
    assert.equal((await call(`/api/questions/${q.public_id}/exam-session`, { method: 'DELETE', token: student.token })).status, 200);
    const fresh = await call(`/api/questions/${q.public_id}/exam-session`, { method: 'POST', token: student.token });
    assert.notEqual(fresh.body.token, r.body.token);

    // The question itself still has nothing timed attached.
    const detail = await call(`/api/questions/${q.public_id}`, { token: student.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.timedAssignment, null);
  });

  test('faculty and admins are not proctored when they open a problem', async () => {
    const q = await db.get("SELECT public_id FROM questions WHERE title = 'Pairs With Target Sum'");
    assert.equal((await call(`/api/questions/${q.public_id}/exam-session`, { method: 'POST', token: teacher.token })).status, 403);
    assert.equal((await call(`/api/questions/${q.public_id}/exam-session`, { method: 'POST', token: admin.token })).status, 403);
  });
});

describe('verifying a code read off a photograph', () => {
  let token;
  before(async () => {
    token = (await call(`/api/questions/${question.id}/exam-session`, { method: 'POST', token: student.token })).body.token;
  });

  test('the owning faculty member learns which candidate was sitting it', async () => {
    const r = await call(`/api/exam/verify/${token}`, { token: teacher.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.candidate.email, student.email);
    assert.equal(r.body.candidate.name, 'exam-student');
    assert.equal(r.body.question.id, question.id);
    assert.equal(r.body.class.name, `Exam Class ${stamp}`);
    assert.equal(r.body.timedMinutes, 30);
    assert.ok(r.body.startedAt);
    assert.equal(r.body.instructorId, undefined, 'internal ids are not leaked');
  });

  test('the hyphenated form printed on screen resolves too, and case does not matter', async () => {
    assert.equal((await call(`/api/exam/verify/${formatExamToken(token)}`, { token: teacher.token })).status, 200);
    assert.equal((await call(`/api/exam/verify/${token.toLowerCase()}`, { token: teacher.token })).status, 200);
  });

  test('another faculty member gets the same answer as an unknown code', async () => {
    const mine = await call(`/api/exam/verify/${token}`, { token: teacher2.token });
    const bogus = await call('/api/exam/verify/ZZZZZZZZZZ', { token: teacher2.token });
    assert.equal(mine.status, 404);
    assert.deepEqual(mine.body, bogus.body, 'no way to tell a real code from a foreign one');
  });

  test('an administrator can resolve any code; students and strangers cannot', async () => {
    assert.equal((await call(`/api/exam/verify/${token}`, { token: admin.token })).status, 200);
    assert.equal((await call(`/api/exam/verify/${token}`, { token: student.token })).status, 403);
    assert.equal((await call(`/api/exam/verify/${token}`)).status, 401);
  });

  test('resolveExamToken returns null for nonsense rather than throwing', async () => {
    assert.equal(await resolveExamToken('not-a-real-code'), null);
    assert.equal(await resolveExamToken(''), null);
  });
});

describe('browser lockdown is wired up', () => {
  const clientSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'client', 'src');
  const read = (rel) => fs.readFileSync(path.join(clientSrc, rel), 'utf8');

  test('full screen is requested from the click, never from an effect', () => {
    const practice = read('pages/Practice.jsx');
    // requestFullscreen only resolves inside a user gesture; if this moved into
    // a useEffect the browser would silently refuse it.
    assert.match(practice, /const beginSession = async \(\) => \{[\s\S]{0,400}?await enterFullscreen\(\)/);
    // "No, continue" re-enters full screen from inside the click -- the only
    // context a browser grants the request in.
    assert.match(practice, /const continueSession = async \(\) => \{[\s\S]{0,200}?await enterFullscreen\(\)/);
    assert.doesNotMatch(read('exam.jsx'), /useEffect\([\s\S]{0,200}requestFullscreen/);
  });

  test('clipboard, context menu and drag are refused at the capture phase', () => {
    const exam = read('exam.jsx');
    for (const evt of ['copy', 'cut', 'paste', 'contextmenu', 'dragstart', 'drop']) {
      assert.match(exam, new RegExp(`addEventListener\\('${evt}', \\w+, true\\)`), `${evt} not blocked in capture phase`);
      assert.match(exam, new RegExp(`removeEventListener\\('${evt}', \\w+, true\\)`), `${evt} listener not cleaned up`);
    }
    assert.match(exam, /preventDefault\(\)/);
    assert.match(exam, /BLOCKED_COMBOS/, 'Ctrl/Cmd shortcuts handled');
  });

  test('Escape raises the end-session confirmation instead of leaving silently', () => {
    const exam = read('exam.jsx');
    const practice = read('pages/Practice.jsx');
    assert.match(exam, /fullscreenchange/);
    // Leaving full screen hands control to the page's onExit...
    assert.match(exam, /onExitRef\.current\?\.\('fullscreen-exited'\)/);
    // ...which asks rather than ending the sitting.
    assert.match(practice, /const askToEnd = useCallback\(\(\) => setEndPrompt\(true\)/);
    assert.match(practice, /onExit: askToEnd/);
  });

  test('only a deliberate confirmation ends a sitting, and "No" returns to full screen', () => {
    const practice = read('pages/Practice.jsx');
    // Both ways out -- Escape and the End button -- go through the same dialog.
    assert.match(practice, /onLeave=\{\(\) => setEndPrompt\(true\)\}/);
    assert.match(practice, /<EndSessionDialog[\s\S]{0,200}onCancel=\{continueSession\}[\s\S]{0,120}onConfirm=\{endSession\}/);
    // Only "Yes" tears the session down.
    assert.match(practice, /const endSession = async \(\) => \{[\s\S]{0,900}?setExamSession\(null\)/);
    // Lockdown listeners hang off `active`, so ending restores the clipboard.
    assert.match(read('exam.jsx'), /if \(!active\) return undefined;/);
    const overlay = read('pages/ExamOverlay.jsx');
    assert.match(overlay, /Would you like to end the/);
    assert.match(overlay, /No . continue in full screen|No — continue in full screen/);
    assert.match(overlay, /role="alertdialog"/);
  });

  test('the question is hidden before a sitting begins and while the dialog is up', () => {
    const practice = read('pages/Practice.jsx');
    // Gated for any student solving any problem; faculty and admins open the
    // same page to preview one, and are never gated.
    assert.match(practice, /const proctored = user\?\.role === 'student';/);
    assert.match(practice, /const gated = proctored && !examActive && !timeExpired && !attemptOver/);
    assert.match(practice, /if \(gated\) \{[\s\S]{0,200}?<ProctorGate/);
    assert.match(read('pages/ExamOverlay.jsx'), /The question is shown once the \{exam \? 'test' : 'session'\} begins/);
    // Escape has already left full screen by the time the dialog renders.
    // Every child but the dialog: the editor and sample tests are in a wrapper
    // div, so a `> section` rule would leave them readable.
    assert.match(read('styles.css'), /\.workspace\.session-ending > \*:not\(\.proctor-modal-backdrop\) \{ filter: blur/);
  });

  test('the watermark covers the question and the QR is rendered', () => {
    const overlay = read('pages/ExamOverlay.jsx');
    assert.match(overlay, /candidate\.name/);
    assert.match(overlay, /candidate\.email/);
    assert.match(overlay, /tokenDisplay/);
    assert.match(overlay, /qrSvg/);
    assert.match(overlay, /notice\.forAssistants/);
    const css = read('styles.css');
    assert.match(css, /\.exam-watermark \{/);
    assert.match(css, /pointer-events: none/);
    assert.match(css, /body\.exam-mode/);
  });
});
