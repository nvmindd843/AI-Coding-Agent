import crypto from 'node:crypto';
import { db, TOPICS, topicName } from '../db/index.js';
import { MODULES } from '../learn/curriculum.js';
import { VERDICT } from '../evaluation/scoring.js';

/**
 * Class-level analytics for instructors.
 *
 * Access control lives here, not only in the routes: every function that
 * reads a student's data takes a class that has already been resolved through
 * `ownedClass`, and every query is restricted to that class's members. A
 * route that forgot a check would still only ever see members of a class the
 * instructor owns.
 *
 * Nothing is estimated. A student who has done nothing shows zeros and the
 * status "not started", which is the useful thing for a teacher to see.
 */

const round1 = (n) => (n == null ? null : Math.round(Number(n) * 10) / 10);

/** A student with no submission for this long is flagged as inactive. */
export const INACTIVE_AFTER_DAYS = 7;

/* ------------------------------------------------------------------ *
 * Classes and membership
 * ------------------------------------------------------------------ */

// No 0/O or 1/I/L, so a code read aloud in a lab or copied off a projector
// cannot be mistyped into a different valid code.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

async function newJoinCode() {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const bytes = crypto.randomBytes(6);
    const code = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    if (!(await db.get('SELECT 1 FROM classes WHERE join_code = ?', code))) return code;
  }
  throw new Error('Could not generate a unique join code.');
}

export async function createClass({ instructorId, name }) {
  const publicId = `C-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const res = await db.run(
    'INSERT INTO classes (public_id, name, instructor_id, join_code) VALUES (?,?,?,?) RETURNING *',
    publicId,
    name.trim(),
    instructorId,
    await newJoinCode(),
  );
  return res.rows[0];
}

/**
 * Resolve a class the given instructor owns, or null.
 *
 * Returning null for "exists but belongs to someone else" as well as "does
 * not exist" is intentional: a 404 in both cases means an instructor cannot
 * probe for the existence of other people's classes.
 */
export async function ownedClass(instructorId, publicId) {
  return (await db.get('SELECT * FROM classes WHERE public_id = ? AND instructor_id = ?', publicId, instructorId)) ?? null;
}

export async function rotateJoinCode(classRow) {
  const code = await newJoinCode();
  await db.run('UPDATE classes SET join_code = ? WHERE id = ?', code, classRow.id);
  return code;
}

export const isMember = async (classId, userId) =>
  Boolean(await db.get('SELECT 1 FROM class_members WHERE class_id = ? AND user_id = ?', classId, userId));

/**
 * A student belongs to at most one class at a time -- a student sits in one
 * division, and letting them accumulate memberships means several faculty
 * members each see their work with no idea which of them is actually
 * teaching them. Returns the class they are already in, or null.
 *
 * `exceptClassId` lets the caller ignore the class being joined, so joining
 * a class you are already in stays a harmless no-op rather than an error.
 */
export async function existingClassFor(userId, exceptClassId = null) {
  if (exceptClassId != null) {
    return (
      (await db.get(
        `SELECT c.id, c.public_id, c.name FROM class_members m
         JOIN classes c ON c.id = m.class_id
         WHERE m.user_id = ? AND c.id != ?
         ORDER BY m.joined_at LIMIT 1`,
        userId,
        exceptClassId,
      )) ?? null
    );
  }
  return (
    (await db.get(
      `SELECT c.id, c.public_id, c.name FROM class_members m
       JOIN classes c ON c.id = m.class_id
       WHERE m.user_id = ?
       ORDER BY m.joined_at LIMIT 1`,
      userId,
    )) ?? null
  );
}

export async function joinByCode({ userId, code }) {
  const cls = await db.get('SELECT * FROM classes WHERE join_code = ?', String(code).trim().toUpperCase());
  if (!cls) return { ok: false, reason: 'not_found' };
  if (cls.instructor_id === userId) return { ok: false, reason: 'own_class' };

  const already = await existingClassFor(userId, cls.id);
  if (already) return { ok: false, reason: 'already_in_class', current: already };

  // Joining twice is not an error; the second join is simply a no-op.
  await db.run('INSERT INTO class_members (class_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', cls.id, userId);
  return { ok: true, class: cls };
}

/**
 * Classes a student could join from the list: open for self-enrolment, taught
 * by an active faculty member, and not already joined. Only what is needed to
 * choose (class name, who teaches it, size) -- never a roster or a join code.
 */
export async function availableClasses({ userId, q = '', limit = 100 }) {
  const needle = `%${String(q).trim()}%`;
  return (
    await db.all(
      `SELECT c.public_id, c.name, c.created_at, u.display_name AS instructor, u.email AS instructor_email,
              (SELECT COUNT(*) FROM class_members m WHERE m.class_id = c.id) AS members,
              (SELECT COUNT(*) FROM class_problems p WHERE p.class_id = c.id) AS problems
       FROM classes c JOIN users u ON u.id = c.instructor_id
       WHERE c.open_enrollment = 1 AND u.suspended = 0 AND u.role IN ('instructor', 'admin')
         AND c.instructor_id != ?
         AND c.id NOT IN (SELECT class_id FROM class_members WHERE user_id = ?)
         AND (c.name ILIKE ? OR u.display_name ILIKE ?)
       ORDER BY LOWER(c.name) LIMIT ?`,
      userId,
      userId,
      needle,
      needle,
      limit,
    )
  ).map((c) => ({
    id: c.public_id,
    name: c.name,
    faculty: { name: c.instructor, email: c.instructor_email },
    members: c.members,
    problems: c.problems,
    createdAt: c.created_at,
  }));
}

/** Join a class that is open for self-enrolment, by its id (the class list's Join button). */
export async function joinById({ userId, publicId }) {
  const cls = await db.get('SELECT * FROM classes WHERE public_id = ?', publicId);
  if (!cls) return { ok: false, reason: 'not_found' };
  if (cls.instructor_id === userId) return { ok: false, reason: 'own_class' };
  if (!cls.open_enrollment) return { ok: false, reason: 'closed' };

  const already = await existingClassFor(userId, cls.id);
  if (already) return { ok: false, reason: 'already_in_class', current: already };

  const had = await db.get('SELECT 1 FROM class_members WHERE class_id = ? AND user_id = ?', cls.id, userId);
  await db.run('INSERT INTO class_members (class_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', cls.id, userId);
  return { ok: true, class: cls, alreadyMember: Boolean(had) };
}

export async function setOpenEnrollment(classRow, open) {
  await db.run('UPDATE classes SET open_enrollment = ? WHERE id = ?', open ? 1 : 0, classRow.id);
}

export async function leaveClass({ userId, publicId }) {
  const cls = await db.get('SELECT id FROM classes WHERE public_id = ?', publicId);
  if (!cls) return false;
  return (await db.run('DELETE FROM class_members WHERE class_id = ? AND user_id = ?', cls.id, userId)).changes > 0;
}

export async function removeMember(classRow, userId) {
  return (await db.run('DELETE FROM class_members WHERE class_id = ? AND user_id = ?', classRow.id, userId)).changes > 0;
}

export async function classesForInstructor(instructorId) {
  return (
    await db.all(
      `SELECT c.public_id, c.name, c.join_code, c.created_at, c.open_enrollment,
              (SELECT COUNT(*) FROM class_members m WHERE m.class_id = c.id) AS members
       FROM classes c WHERE c.instructor_id = ? ORDER BY c.created_at DESC`,
      instructorId,
    )
  ).map((c) => ({
    id: c.public_id,
    name: c.name,
    joinCode: c.join_code,
    members: c.members,
    createdAt: c.created_at,
    openEnrollment: Boolean(c.open_enrollment),
  }));
}

/** Classes a student belongs to. The join code is not included: it is the instructor's to share. */
export async function classesForStudent(userId) {
  return (
    await db.all(
      `SELECT c.public_id, c.name, u.display_name AS instructor, m.joined_at
       FROM class_members m
       JOIN classes c ON c.id = m.class_id
       JOIN users u ON u.id = c.instructor_id
       WHERE m.user_id = ? ORDER BY m.joined_at DESC`,
      userId,
    )
  ).map((c) => ({ id: c.public_id, name: c.name, instructor: c.instructor, joinedAt: c.joined_at }));
}

/* ------------------------------------------------------------------ *
 * Per-student facts, computed once for the whole class
 * ------------------------------------------------------------------ */

const curriculumTitles = new Set(MODULES.flatMap((m) => m.problems));

async function memberFacts(classId) {
  const members = await db.all(
    `SELECT u.id, u.display_name, u.email, u.skill_level, m.joined_at
     FROM class_members m JOIN users u ON u.id = m.user_id
     WHERE m.class_id = ? ORDER BY LOWER(u.display_name)`,
    classId,
  );

  const stats = new Map(
    (
      await db.all(
        `SELECT s.user_id,
                COUNT(*)                                                        AS submissions,
                COUNT(DISTINCT CASE WHEN s.verdict = ? THEN s.question_id END)  AS solved,
                AVG(s.score)                                                    AS avg_score,
                MAX(s.submitted_at)                                             AS last_active,
                EXTRACT(EPOCH FROM (NOW() - MAX(s.submitted_at))) / 86400.0     AS days_since,
                SUM(CASE WHEN s.submitted_at >= NOW() - INTERVAL '7 days' THEN 1 ELSE 0 END) AS this_week
         FROM submissions s
         WHERE s.user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
         GROUP BY s.user_id`,
        VERDICT.ACCEPTED,
        classId,
      )
    ).map((r) => [r.user_id, r]),
  );

  // Titles each member has attempted and solved, for learning-path progress.
  const attemptedTitles = new Map();
  const solvedTitles = new Map();
  for (const r of await db.all(
    `SELECT s.user_id, s.question_title,
            MAX(CASE WHEN s.verdict = ? THEN 1 ELSE 0 END) AS solved
     FROM submissions s
     WHERE s.user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
     GROUP BY s.user_id, s.question_title`,
    VERDICT.ACCEPTED,
    classId,
  )) {
    if (!attemptedTitles.has(r.user_id)) attemptedTitles.set(r.user_id, new Set());
    if (!solvedTitles.has(r.user_id)) solvedTitles.set(r.user_id, new Set());
    attemptedTitles.get(r.user_id).add(r.question_title);
    if (r.solved) solvedTitles.get(r.user_id).add(r.question_title);
  }

  const quiz = new Map(
    (
      await db.all(
        `SELECT user_id, COUNT(DISTINCT item_id) AS correct
         FROM quiz_attempts
         WHERE correct = 1 AND user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
         GROUP BY user_id`,
        classId,
      )
    ).map((r) => [r.user_id, r.correct]),
  );

  const hints = new Map(
    (
      await db.all(
        `SELECT user_id, SUM(revealed) AS revealed
         FROM hint_reveals
         WHERE user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
         GROUP BY user_id`,
        classId,
      )
    ).map((r) => [r.user_id, r.revealed]),
  );

  return { members, stats, attemptedTitles, solvedTitles, quiz, hints };
}

function statusFor(stat) {
  if (!stat || stat.submissions === 0) return 'not_started';
  if (stat.days_since > INACTIVE_AFTER_DAYS) return 'inactive';
  return 'active';
}

/* ------------------------------------------------------------------ *
 * The dashboard
 * ------------------------------------------------------------------ */

export async function classDashboard(classRow) {
  const facts = await memberFacts(classRow.id);
  const quizTotal = (await db.get('SELECT COUNT(*) AS n FROM quiz_items')).n;
  const pathTotal = curriculumTitles.size;

  const roster = facts.members.map((m) => {
    const s = facts.stats.get(m.id);
    const solvedOnPath = [...(facts.solvedTitles.get(m.id) ?? [])].filter((t) => curriculumTitles.has(t)).length;
    return {
      id: m.id,
      name: m.display_name,
      email: m.email,
      skillLevel: m.skill_level,
      joinedAt: m.joined_at,
      submissions: s?.submissions ?? 0,
      solved: s?.solved ?? 0,
      averageScore: round1(s?.avg_score) ?? 0,
      submissionsThisWeek: s?.this_week ?? 0,
      lastActive: s?.last_active ?? null,
      pathSolved: solvedOnPath,
      pathPercent: pathTotal ? Math.round((solvedOnPath / pathTotal) * 100) : 0,
      quizCorrect: facts.quiz.get(m.id) ?? 0,
      hintsRevealed: facts.hints.get(m.id) ?? 0,
      status: statusFor(s),
    };
  });

  /* ---- topic weak spots, from each member's skill profile ---- */
  const profileRows = await db.all(
    `SELECT topic_slug, proficiency FROM skill_profiles
     WHERE user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)`,
    classRow.id,
  );

  const topics = TOPICS.map((t) => {
    const rows = profileRows.filter((p) => p.topic_slug === t.slug);
    const avg = rows.length ? rows.reduce((a, r) => a + r.proficiency, 0) / rows.length : null;
    return {
      topic: t.slug,
      name: t.name,
      studentsAttempted: rows.length,
      averageProficiency: round1(avg),
      struggling: rows.filter((r) => r.proficiency < 50).length,
    };
  });

  /* ---- learning-path module progress across the class ---- */
  const modules = MODULES.map((mod) => {
    let complete = 0;
    let inProgress = 0;
    let notStarted = 0;
    for (const member of facts.members) {
      const solved = facts.solvedTitles.get(member.id) ?? new Set();
      const attempted = facts.attemptedTitles.get(member.id) ?? new Set();
      const solvedHere = mod.problems.filter((t) => solved.has(t)).length;
      const touchedHere = mod.problems.some((t) => attempted.has(t));
      if (mod.problems.length && solvedHere === mod.problems.length) complete += 1;
      else if (touchedHere) inProgress += 1;
      else notStarted += 1;
    }
    return { id: mod.id, title: mod.title, complete, inProgress, notStarted };
  });

  /* ---- which problems this class finds hardest ---- */
  const problems = (
    await db.all(
      `SELECT q.public_id, q.title, q.topic_slug, q.difficulty,
              COUNT(DISTINCT s.user_id)                                        AS attempted,
              COUNT(DISTINCT CASE WHEN s.verdict = ? THEN s.user_id END)       AS solved,
              COUNT(*)                                                         AS submissions,
              AVG(s.score)                                                     AS avg_score
       FROM submissions s JOIN questions q ON q.id = s.question_id
       WHERE s.user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
       GROUP BY q.id`,
      VERDICT.ACCEPTED,
      classRow.id,
    )
  )
    .map((r) => ({
      id: r.public_id,
      title: r.title,
      topic: r.topic_slug,
      difficulty: r.difficulty,
      studentsAttempted: r.attempted,
      studentsSolved: r.solved,
      solveRate: r.attempted ? Math.round((r.solved / r.attempted) * 100) : 0,
      submissionsPerStudent: r.attempted ? round1(r.submissions / r.attempted) : 0,
      averageScore: round1(r.avg_score),
    }))
    // Lowest solve rate first; among equals, the one more students hit.
    .sort((a, b) => a.solveRate - b.solveRate || b.studentsAttempted - a.studentsAttempted);

  const count = (status) => roster.filter((r) => r.status === status).length;

  return {
    class: {
      id: classRow.public_id,
      name: classRow.name,
      joinCode: classRow.join_code,
      createdAt: classRow.created_at,
      openEnrollment: Boolean(classRow.open_enrollment),
    },
    summary: {
      members: roster.length,
      active: count('active'),
      inactive: count('inactive'),
      notStarted: count('not_started'),
      averageSolved: roster.length ? round1(roster.reduce((a, r) => a + r.solved, 0) / roster.length) : 0,
      averagePathPercent: roster.length
        ? Math.round(roster.reduce((a, r) => a + r.pathPercent, 0) / roster.length)
        : 0,
      submissionsThisWeek: roster.reduce((a, r) => a + r.submissionsThisWeek, 0),
      pathTotal,
      quizTotal,
      inactiveAfterDays: INACTIVE_AFTER_DAYS,
    },
    roster,
    topics,
    modules,
    problems,
  };
}

/* ------------------------------------------------------------------ *
 * One student, seen by their instructor
 * ------------------------------------------------------------------ */

/**
 * Per-module standing for one student. The caller has already confirmed that
 * the student belongs to a class the instructor owns.
 */
export async function studentPathProgress(userId) {
  const rows = await db.all(
    `SELECT question_title, MAX(CASE WHEN verdict = ? THEN 1 ELSE 0 END) AS solved
     FROM submissions WHERE user_id = ? GROUP BY question_title`,
    VERDICT.ACCEPTED,
    userId,
  );
  const solved = new Set(rows.filter((r) => r.solved).map((r) => r.question_title));
  const attempted = new Set(rows.map((r) => r.question_title));

  return MODULES.map((m) => ({
    id: m.id,
    title: m.title,
    total: m.problems.length,
    solved: m.problems.filter((t) => solved.has(t)).length,
    attempted: m.problems.filter((t) => attempted.has(t)).length,
  }));
}

export { topicName };
