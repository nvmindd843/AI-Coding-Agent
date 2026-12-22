/**
 * Demo data from a class roster: one faculty account, one class per division,
 * a student account per SRN and graded submissions. (Class quizzes are
 * written and marked by AI models, so they are created from the app.)
 *
 *   DEMO_PASSWORD=... node src/scripts/seedDemo.js [roster.csv]   create (or top up)
 *   node src/scripts/seedDemo.js --remove                delete what this script created
 *
 * Roster CSV (header row required):
 *   Division,Students,Student SRNs
 *   A,Name One; Name Two,01fe24bci001; 01fe24bci002
 * Names and SRNs in a row are paired by position. A student's login is
 * <srn>@kletech.ac.in. The default roster path is roster.local.csv next to
 * this script, which is git-ignored because it holds real names and SRNs.
 *
 * Accounts that ALREADY exist are left as they are (password, history):
 * they are only given their SRN and division and put in their class. New
 * accounts, and only those, get the shared demo password and generated
 * submissions, and are tagged external_user_id = 'seed-demo' so --remove
 * deletes exactly them (cascading to their submissions, memberships, quiz
 * attempts) plus the demo classes.
 *
 * Submissions are graded for real through POST /api/code/submit against each
 * problem's hidden tests. The code is the problem's reference solution
 * (correct), a one-operator mutant of it (usually wrong or partly right) or a
 * copy with a syntax error, chosen per student so every student's record is
 * different. Only the timestamps are moved back over the last three weeks.
 *
 * Run with EXEC_DRIVER=local to grade on this machine instead of spending
 * hosted code-runner runs.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import { db, initDb } from '../db/index.js';
import { registerUser, hashPasswordAsync } from '../auth/index.js';
import { generateMutants } from '../evaluation/mutate.js';

const TAG = 'seed-demo';
const DOMAIN = 'kletech.ac.in';
// Supplied at run time, never committed: DEMO_PASSWORD=... node src/scripts/seedDemo.js
const PASSWORD = process.env.DEMO_PASSWORD;
if (!PASSWORD && !process.argv.includes('--remove')) {
  console.error('Set DEMO_PASSWORD to the password the new accounts should get.');
  process.exit(1);
}
const FACULTY = { name: 'Mr. Amit K', email: 'amitk@kletech.ac.in' };
const CLASS_NAMES = { A: 'CS-AI-5TH-A-div', B: 'CS-AI-5TH-B-div' };
const CONCURRENCY = Number(process.env.SEED_CONCURRENCY || 6);

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ *
 * Roster
 * ------------------------------------------------------------------ */

function readRoster(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(1);
  const students = [];
  const seen = new Map();
  const problems = [];
  for (const line of lines) {
    const [division, names, srns] = line.split(',').map((c) => c.trim());
    const nameList = names.split(';').map((n) => n.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const srnList = srns.split(';').map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (nameList.length !== srnList.length) {
      problems.push(`Row "${line}": ${nameList.length} names but ${srnList.length} SRNs; row skipped.`);
      continue;
    }
    nameList.forEach((name, i) => {
      const srn = srnList[i];
      if (seen.has(srn)) {
        problems.push(`SRN ${srn} is listed for both "${seen.get(srn)}" and "${name}"; only "${seen.get(srn)}" was created.`);
        return;
      }
      seen.set(srn, name);
      students.push({ name, srn, division: division.toUpperCase(), email: `${srn.toLowerCase()}@${DOMAIN}` });
    });
  }
  return { students, problems };
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

let base;
const call = async (p, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${json.error ?? ''} ${JSON.stringify(json.details ?? '')}`);
  return json;
};
const login = async (email) => (await call('/api/auth/login', { method: 'POST', body: { email, password: PASSWORD } })).token;

/** Seeded PRNG, so a student's generated record is stable across re-runs. */
function rng(seed) {
  let s = crypto.createHash('sha256').update(seed).digest().readUInt32LE(0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 2 ** 32;
  };
}
const pick = (rand, arr) => arr[Math.floor(rand() * arr.length)];
function shuffle(rand, arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Create the account if it is new; an existing account keeps its password. */
async function ensureUser({ email, name, role, fields = {} }) {
  let user = await db.get('SELECT * FROM users WHERE email = ?', email);
  let created = false;
  if (!user) {
    user = await registerUser({ email, passwordHash: await hashPasswordAsync(PASSWORD), displayName: name, skipApproval: true });
    created = true;
    fields = { ...fields, external_user_id: TAG };
  }
  const sets = ['approval_status = ?'];
  const params = ['approved'];
  // Never demote an existing admin or faculty member who happens to be on the roster.
  if (created || user.role === 'student') { sets.push('role = ?'); params.push(role); }
  for (const [k, v] of Object.entries(fields)) { sets.push(`${k} = ?`); params.push(v); }
  await db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...params, user.id);
  return { user: await db.get('SELECT * FROM users WHERE id = ?', user.id), created };
}

const brokenSyntax = (code) => code.replace(/:\s*\n/, '\n');

/** Run fn over items with at most `n` in flight. */
async function pool(items, n, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

/* ------------------------------------------------------------------ *
 * Remove
 * ------------------------------------------------------------------ */

async function remove() {
  const fac = await db.get('SELECT id, external_user_id FROM users WHERE email = ?', FACULTY.email);
  const cls = fac
    ? await db.run('DELETE FROM classes WHERE instructor_id = ? AND name = ANY(?)', fac.id, Object.values(CLASS_NAMES))
    : { changes: 0 };
  const users = await db.run('DELETE FROM users WHERE external_user_id = ?', TAG);
  console.log(`Removed ${cls.changes} demo classes and ${users.changes} accounts this script created.`);
}

/* ------------------------------------------------------------------ *
 * Seed
 * ------------------------------------------------------------------ */

async function seed(rosterFile) {
  const { students: roster, problems } = readRoster(rosterFile);
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  try {
    const { user: faculty, created: facultyCreated } = await ensureUser({
      email: FACULTY.email, name: FACULTY.name, role: 'instructor', fields: { designation: 'Faculty' },
    });
    const ours = facultyCreated || faculty.external_user_id === TAG;
    if (!ours) console.log(`Faculty ${FACULTY.email} already existed: password left unchanged.`);
    const facultyToken = ours ? await login(FACULTY.email) : null;

    // ---- classes ----
    const classes = {};
    for (const [div, name] of Object.entries(CLASS_NAMES)) {
      let cls = await db.get('SELECT * FROM classes WHERE instructor_id = ? AND name = ?', faculty.id, name);
      if (!cls) {
        if (!facultyToken) throw new Error('The faculty account already existed and its password is unknown; cannot create classes through the API.');
        const r = await call('/api/classes', { method: 'POST', token: facultyToken, body: { name } });
        cls = await db.get('SELECT * FROM classes WHERE public_id = ?', r.class.id);
      }
      classes[div] = cls;
    }

    // ---- students ----
    const students = [];
    const kept = [];
    for (const s of roster) {
      const { user, created } = await ensureUser({
        email: s.email, name: s.name, role: 'student',
        fields: { srn: s.srn, division: s.division, semester: '5', course: 'CSE (AI)', academic_year: '2026-27' },
      });
      const cls = classes[s.division];
      if (!cls) { problems.push(`${s.name} (${s.srn}): unknown division "${s.division}".`); continue; }
      // A student is in one class at a time: move them into their division's class.
      await db.run('DELETE FROM class_members WHERE user_id = ? AND class_id <> ?', user.id, cls.id);
      await db.run('INSERT INTO class_members (class_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', cls.id, user.id);
      if (created || user.external_user_id === TAG) students.push({ ...s, user });
      else kept.push(s);
    }
    console.log(`Faculty: 1. Students on roster: ${roster.length} (A: ${roster.filter((s) => s.division === 'A').length}, B: ${roster.filter((s) => s.division === 'B').length}).`);
    if (kept.length) console.log(`Already had accounts, left unchanged apart from class/SRN: ${kept.map((s) => `${s.name} <${s.email}>`).join(', ')}`);

    // ---- submissions ----
    const questions = await db.all(
      "SELECT public_id, title, difficulty, reference_code, reference_language FROM questions WHERE source = 'bank' ORDER BY id",
    );
    const easy = questions.filter((q) => q.difficulty === 'easy');
    const harder = questions.filter((q) => q.difficulty !== 'easy');
    const mutantCache = new Map(questions.map((q) => [q.public_id, generateMutants(q.reference_code, q.reference_language)]));

    const levelOf = (rand) => {
      const r = rand();
      return r < 0.3 ? 'strong' : r < 0.7 ? 'average' : r < 0.94 ? 'weak' : 'inactive';
    };

    const todo = [];
    for (const s of students) {
      const n = await db.get('SELECT COUNT(*) AS n FROM submissions WHERE user_id = ?', s.user.id);
      if (n.n === 0) todo.push(s);
    }
    let done = 0;
    let graded = 0;
    const tally = {};
    const failed = [];
    await pool(todo, CONCURRENCY, async (s) => {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          await seedStudent(s);
          return;
        } catch (err) {
          console.error(`\n  ${s.name} (${s.srn}) attempt ${attempt} failed: ${err.message}`);
          await new Promise((r) => setTimeout(r, 2000 * attempt));
          // Do not pile a second set of submissions on top of a partial one.
          const n = await db.get('SELECT COUNT(*) AS n FROM submissions WHERE user_id = ?', s.user.id).catch(() => ({ n: 0 }));
          if (n.n > 0) { done += 1; return; }
        }
      }
      failed.push(s);
    });
    process.stdout.write('\n');
    if (failed.length) console.log(`Students left without submissions after 3 tries: ${failed.map((s) => s.srn).join(', ')}`);
    console.log('Verdicts:', JSON.stringify(tally));

    async function seedStudent(s) {
      const rand = rng(s.srn);
      const level = levelOf(rand);
      s.level = level;
      if (level === 'inactive') { done += 1; return; }
      const count = { strong: 4 + Math.floor(rand() * 3), average: 3 + Math.floor(rand() * 3), weak: 2 + Math.floor(rand() * 3) }[level];
      const chosen = level === 'strong'
        ? [...shuffle(rand, easy).slice(0, count - 2), ...shuffle(rand, harder).slice(0, 2)]
        : level === 'average'
          ? [...shuffle(rand, easy).slice(0, count - 1), ...shuffle(rand, harder).slice(0, 1)]
          : shuffle(rand, easy).slice(0, count);

      const plan = [];
      for (const q of chosen) {
        const mutants = mutantCache.get(q.public_id);
        const wrong = () => (mutants.length ? pick(rand, mutants).code : brokenSyntax(q.reference_code));
        const r = rand();
        let codes;
        if (level === 'strong') codes = r < 0.7 ? [q.reference_code] : [wrong(), q.reference_code];
        else if (level === 'average') codes = r < 0.35 ? [q.reference_code] : r < 0.8 ? [wrong(), q.reference_code] : [wrong()];
        else codes = r < 0.2 ? [brokenSyntax(q.reference_code), wrong(), q.reference_code] : r < 0.5 ? [wrong(), q.reference_code] : [wrong()];
        for (const code of codes) plan.push({ q, code });
      }

      const token = await login(s.email);
      const spanDays = 21;
      const endDaysAgo = level === 'weak' ? 6 + rand() * 6 : rand() * 4;
      for (const [i, p] of plan.entries()) {
        const res = await call('/api/code/submit', {
          method: 'POST', token, body: { questionId: p.q.public_id, language: p.q.reference_language, code: p.code },
        });
        const daysAgo = endDaysAgo + (spanDays - endDaysAgo) * (1 - i / Math.max(1, plan.length - 1)) * (0.6 + rand() * 0.4);
        const when = new Date(Date.now() - daysAgo * 86_400_000 - rand() * 6 * 3_600_000).toISOString();
        await db.run('UPDATE submissions SET submitted_at = ? WHERE id = ?', when, res.submissionId);
        await db.run('UPDATE mistake_log SET created_at = ? WHERE submission_id = ?', when, res.submissionId);
        tally[res.verdict] = (tally[res.verdict] ?? 0) + 1;
        graded += 1;
      }
      await db.run('UPDATE users SET last_seen_at = (SELECT MAX(submitted_at) FROM submissions WHERE user_id = ?) WHERE id = ?', s.user.id, s.user.id);
      done += 1;
      process.stdout.write(`\r  students ${done}/${todo.length}, submissions graded ${graded}      `);
    }

    for (const [div, cls] of Object.entries(classes)) {
      const n = await db.get('SELECT COUNT(*) AS n FROM class_members WHERE class_id = ?', cls.id);
      console.log(`Class ${cls.name}: ${n.n} students, join code ${cls.join_code}`);
    }
    if (problems.length) console.log(`\nRoster problems:\n  ${problems.join('\n  ')}`);
  } finally {
    server.close();
  }
}

await initDb();
try {
  if (process.argv.includes('--remove')) await remove();
  else await seed(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(__dirname, 'roster.local.csv'));
} finally {
  await db.close();
}
