import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, logActivity, TOPICS } from '../db/index.js';
import { hashPasswordAsync, publicUser, revokeTokens } from '../auth/index.js';
import { validate, validateQuery } from './validate.js';
import { summaryFor, byTopic, recentSubmissions } from './analytics.js';
import { toCsv } from '../util/csv.js';

/**
 * What the platform administrator actually does: watch overall student
 * progress, drill into any student, oversee every class and faculty member,
 * and manage accounts, classes and problems with full edit rights.
 *
 * Mounted under requireAuth + requireAdmin (see admin.js).
 */
export const adminInsightsRouter = Router();

export const round1 = (n) => (n === null || n === undefined ? null : Math.round(Number(n) * 10) / 10);

/** Days since the given timestamp, or null. */
const DAYS_SQL = (col) => `(EXTRACT(EPOCH FROM (NOW() - ${col})) / 86400.0)`;

/** Per-student aggregate, shared by the list, the CSV and the dashboard. */
const STUDENT_AGG = `
  SELECT u.id, u.display_name AS name, u.email, u.skill_level, u.created_at, u.suspended, u.last_seen_at,
         u.srn, u.roll_no, u.mobile, u.division, u.semester, u.course,
         COALESCE(a.submissions, 0) AS submissions,
         COALESCE(a.solved, 0)      AS solved,
         a.avg_score                AS avg_score,
         a.last_submission          AS last_submission,
         (SELECT COUNT(*) FROM class_members m WHERE m.user_id = u.id) AS classes,
         CASE WHEN a.last_submission IS NULL THEN 'never'
              WHEN ${DAYS_SQL('a.last_submission')} <= 7  THEN 'active'
              WHEN ${DAYS_SQL('a.last_submission')} <= 30 THEN 'idle'
              ELSE 'inactive' END AS status
  FROM users u
  LEFT JOIN (
    SELECT user_id, COUNT(*) AS submissions, AVG(score) AS avg_score, MAX(submitted_at) AS last_submission,
           COUNT(DISTINCT CASE WHEN verdict = 'Accepted' THEN question_id END) AS solved
    FROM submissions GROUP BY user_id
  ) a ON a.user_id = u.id
  WHERE u.role = 'student'`;

export const studentRow = (r) => ({
  id: r.id,
  name: r.name,
  email: r.email,
  skillLevel: r.skill_level,
  joinedAt: r.created_at,
  suspended: Boolean(r.suspended),
  submissions: r.submissions,
  solved: r.solved,
  averageScore: round1(r.avg_score) ?? 0,
  lastSubmission: r.last_submission,
  classes: r.classes,
  status: r.status,
  srn: r.srn ?? null,
  rollNo: r.roll_no ?? null,
  mobile: r.mobile ?? null,
  division: r.division ?? null,
  semester: r.semester ?? null,
  course: r.course ?? null,
});

/* ------------------------------------------------------------- dashboard */

/** GET /api/admin/dashboard — overall progress of the student body. */
adminInsightsRouter.get('/dashboard', async (req, res, next) => {
  try {
    const [studentsRows, totals, trend, difficultyRows, profile, faculty, facultyScoreRows, counts] = await Promise.all([
      db.all(STUDENT_AGG),
      db.get(
        `SELECT COUNT(*) AS submissions,
                SUM(CASE WHEN verdict = 'Accepted' THEN 1 ELSE 0 END) AS accepted,
                AVG(score) AS avg_score
         FROM submissions s JOIN users u ON u.id = s.user_id WHERE u.role = 'student'`,
      ),
      db.all(
        `SELECT to_char(s.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*) AS submissions,
                SUM(CASE WHEN s.verdict = 'Accepted' THEN 1 ELSE 0 END) AS accepted,
                COUNT(DISTINCT s.user_id) AS students
         FROM submissions s JOIN users u ON u.id = s.user_id
         WHERE u.role = 'student' AND s.submitted_at >= NOW() - INTERVAL '30 days' AND s.submitted_at <= NOW()
         GROUP BY day ORDER BY day`,
      ),
      db.all(
        `SELECT s.difficulty, COUNT(*) AS submissions,
                AVG(CASE WHEN s.verdict = 'Accepted' THEN 1.0 ELSE 0 END) AS accept_rate, AVG(s.score) AS avg_score
         FROM submissions s JOIN users u ON u.id = s.user_id WHERE u.role = 'student' GROUP BY s.difficulty`,
      ),
      db.all(
        `SELECT p.topic_slug, AVG(p.proficiency) AS avg, COUNT(*) AS students, SUM(CASE WHEN p.proficiency < 50 THEN 1 ELSE 0 END) AS struggling
         FROM skill_profiles p JOIN users u ON u.id = p.user_id WHERE u.role = 'student' GROUP BY p.topic_slug`,
      ),
      db.all(
        `SELECT u.id, u.display_name AS name, u.email, u.suspended,
                COUNT(DISTINCT c.id) AS classes, COUNT(DISTINCT m.user_id) AS students
         FROM users u LEFT JOIN classes c ON c.instructor_id = u.id LEFT JOIN class_members m ON m.class_id = c.id
         WHERE u.role = 'instructor' GROUP BY u.id ORDER BY students DESC, u.display_name LIMIT 100`,
      ),
      db.all(
        `SELECT c.instructor_id AS id, AVG(s.score) AS avg_score, MAX(s.submitted_at) AS last
         FROM classes c JOIN class_members m ON m.class_id = c.id JOIN submissions s ON s.user_id = m.user_id
         GROUP BY c.instructor_id`,
      ),
      db.get(
        `SELECT (SELECT COUNT(*) FROM users WHERE role='instructor') AS faculty,
                (SELECT COUNT(*) FROM users WHERE role='admin') AS admins,
                (SELECT COUNT(*) FROM classes) AS classes,
                (SELECT COUNT(*) FROM users WHERE approval_status='pending') AS pending,
                (SELECT COUNT(*) FROM users WHERE suspended = 1) AS suspended`,
      ),
    ]);

    const students = studentsRows.map(studentRow);
    const by = (status) => students.filter((s) => s.status === status).length;
    const difficulty = difficultyRows.map((d) => ({
      difficulty: d.difficulty,
      submissions: d.submissions,
      acceptRate: round1(d.accept_rate * 100),
      averageScore: round1(d.avg_score),
    }));
    const topics = TOPICS.map((t) => {
      const r = profile.find((p) => p.topic_slug === t.slug);
      return { topic: t.slug, name: t.name, studentsAttempted: r?.students ?? 0, averageProficiency: round1(r?.avg), struggling: r?.struggling ?? 0 };
    });

    const skill = {};
    for (const s of students) skill[s.skillLevel] = (skill[s.skillLevel] ?? 0) + 1;

    const ranked = students.filter((s) => s.submissions > 0);
    const topPerformers = [...ranked].sort((a, b) => b.solved - a.solved || b.averageScore - a.averageScore).slice(0, 8);
    const daysSince = (ts) => {
      if (!ts) return Infinity;
      const s = String(ts);
      return (Date.now() - Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`)) / 86_400_000;
    };
    const attention = ranked
      .filter((s) => s.submissions >= 3 && (s.averageScore < 40 || daysSince(s.lastSubmission) > 14))
      .map((s) => ({ ...s, reason: s.averageScore < 40 ? 'low average score' : 'no recent activity' }))
      .sort((a, b) => a.averageScore - b.averageScore);

    const facultyScores = new Map(facultyScoreRows.map((r) => [r.id, r]));

    res.json({
      generatedAt: new Date().toISOString(),
      students: {
        total: students.length,
        active7d: by('active'),
        idle: by('idle'),
        inactive: by('inactive'),
        neverSubmitted: by('never'),
      },
      progress: {
        submissions: totals.submissions,
        acceptRate: totals.submissions ? round1((totals.accepted / totals.submissions) * 100) : 0,
        averageScore: round1(totals.avg_score) ?? 0,
        problemsSolved: students.reduce((a, s) => a + s.solved, 0),
      },
      counts,
      trend,
      difficulty,
      topics,
      skillDistribution: skill,
      topPerformers,
      needsAttention: { total: attention.length, students: attention.slice(0, 10) },
      facultyTotal: counts.faculty,
      faculty: faculty.map((f) => ({
        id: f.id, name: f.name, email: f.email, suspended: Boolean(f.suspended),
        classes: f.classes, students: f.students,
        averageScore: round1(facultyScores.get(f.id)?.avg_score),
        lastActivity: facultyScores.get(f.id)?.last ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------- students */

export const SORTS = {
  name: 'LOWER(name)', submissions: 'submissions', solved: 'solved',
  averageScore: 'avg_score', lastActive: 'last_submission', joined: 'created_at',
};

export const studentQuery = z.object({
  q: z.string().trim().max(200).optional(),
  status: z.enum(['active', 'idle', 'inactive', 'never']).optional(),
  sort: z.enum(Object.keys(SORTS)).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** Students in any of this faculty member's classes. */
const FACULTY_SCOPE = `AND u.id IN (SELECT m.user_id FROM class_members m JOIN classes c ON c.id = m.class_id WHERE c.instructor_id = ?)`;

/** `scopeInstructorId` limits the table to one faculty member's students (undefined = everyone, for the admin). */
export async function listStudents({ q, status, sort, dir, limit, offset }, scopeInstructorId) {
  const scoped = scopeInstructorId !== undefined;
  const agg = scoped ? `${STUDENT_AGG} ${FACULTY_SCOPE}` : STUDENT_AGG;
  const where = [];
  const params = scoped ? [scopeInstructorId] : [];
  if (q) { where.push('(name ILIKE ? OR email ILIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (status) { where.push('status = ?'); params.push(status); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.get(`SELECT COUNT(*) AS n FROM (${agg}) sub ${whereSql}`, ...params)).n;
  const nulls = dir === 'asc' ? 'NULLS FIRST' : 'NULLS LAST';
  const rows = await db.all(
    `SELECT * FROM (${agg}) sub ${whereSql} ORDER BY ${SORTS[sort]} ${dir.toUpperCase()} ${nulls}, id LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  return { total, students: rows.map(studentRow) };
}

/** GET /api/admin/students — every student with progress figures; searchable, filterable, sortable. */
adminInsightsRouter.get('/students', validateQuery(studentQuery), async (req, res, next) => {
  try {
    const { limit, offset } = req.validatedQuery;
    res.json({ ...(await listStudents(req.validatedQuery)), limit, offset });
  } catch (err) {
    next(err);
  }
});

/** GET /api/admin/students/export.csv — the same table, as a spreadsheet. */
adminInsightsRouter.get('/students/export.csv', validateQuery(studentQuery.omit({ limit: true, offset: true })), async (req, res, next) => {
  try {
    const { students } = await listStudents({ ...req.validatedQuery, limit: 100000, offset: 0 });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="student-progress.csv"');
    res.send(toCsv(
      ['id', 'name', 'email', 'srn', 'roll_no', 'mobile', 'division', 'semester', 'course',
       'skill_level', 'status', 'classes', 'submissions', 'problems_solved', 'average_score', 'last_submission_utc', 'joined_utc'],
      students.map((s) => [
        s.id, s.name, s.email, s.srn ?? '', s.rollNo ?? '', s.mobile ?? '', s.division ?? '', s.semester ?? '', s.course ?? '',
        s.skillLevel, s.status, s.classes, s.submissions, s.solved, s.averageScore, s.lastSubmission ?? '', s.joinedAt,
      ]),
    ));
  } catch (err) {
    next(err);
  }
});

/** GET /api/admin/users/:id/progress — one account's full progress picture. */
adminInsightsRouter.get('/users/:id/progress', async (req, res, next) => {
  try {
    const user = await db.get('SELECT * FROM users WHERE id = ?', Number(req.params.id));
    if (!user) return res.status(404).json({ error: 'No such user.' });
    const [classes, teaches, summary, topics, recent] = await Promise.all([
      db.all(
        `SELECT c.public_id AS id, c.name, f.display_name AS instructor FROM class_members m
         JOIN classes c ON c.id = m.class_id JOIN users f ON f.id = c.instructor_id WHERE m.user_id = ? ORDER BY c.name`,
        user.id,
      ),
      db.all('SELECT public_id AS id, name FROM classes WHERE instructor_id = ? ORDER BY name', user.id),
      summaryFor(user.id),
      byTopic(user.id),
      recentSubmissions(user.id, 15),
    ]);
    res.json({
      user: publicUser(user),
      lastSeenAt: user.last_seen_at,
      classes,
      teaches,
      summary,
      topics,
      recent,
    });
  } catch (err) {
    next(err);
  }
});

/* --------------------------------------------------------------- classes */

/** GET /api/admin/classes — every class, with its faculty member and headline figures. */
adminInsightsRouter.get('/classes', async (req, res, next) => {
  try {
    const rows = await db.all(
      `SELECT c.public_id AS id, c.name, c.join_code, c.created_at, f.id AS instructor_id, f.display_name AS instructor, f.email AS instructor_email,
              (SELECT COUNT(*) FROM class_members m WHERE m.class_id = c.id) AS members,
              (SELECT COUNT(*) FROM class_problems p WHERE p.class_id = c.id) AS problems,
              (SELECT AVG(s.score) FROM submissions s WHERE s.user_id IN (SELECT user_id FROM class_members WHERE class_id = c.id)) AS avg_score
       FROM classes c JOIN users f ON f.id = c.instructor_id ORDER BY c.created_at DESC`,
    );
    res.json({
      classes: rows.map((c) => ({
        id: c.id, name: c.name, joinCode: c.join_code, createdAt: c.created_at,
        instructor: { id: c.instructor_id, name: c.instructor, email: c.instructor_email },
        members: c.members, problems: c.problems, averageScore: round1(c.avg_score),
      })),
    });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/admin/classes/:id — rename a class or hand it to another faculty member. */
adminInsightsRouter.patch(
  '/classes/:id',
  validate(z.object({ name: z.string().trim().min(1).max(120).optional(), instructorId: z.number().int().positive().optional() })),
  async (req, res, next) => {
    try {
      const cls = await db.get('SELECT * FROM classes WHERE public_id = ?', req.params.id);
      if (!cls) return res.status(404).json({ error: 'Class not found.' });
      const { name, instructorId } = req.body;

      if (instructorId && instructorId !== cls.instructor_id) {
        const to = await db.get('SELECT id, role, email FROM users WHERE id = ?', instructorId);
        if (!to || (to.role !== 'instructor' && to.role !== 'admin')) {
          return res.status(400).json({ error: 'A class can only be assigned to a faculty or administrator account.' });
        }
        await db.run('UPDATE classes SET instructor_id = ? WHERE id = ?', instructorId, cls.id);
        await logActivity(req.user.id, 'admin.class_reassigned', { class: cls.public_id, to: to.email });
      }
      if (name && name !== cls.name) {
        await db.run('UPDATE classes SET name = ? WHERE id = ?', name, cls.id);
        await logActivity(req.user.id, 'admin.class_renamed', { class: cls.public_id, name });
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
);

/** DELETE /api/admin/classes/:id — remove a class and its enrolments (students' submissions are kept). */
adminInsightsRouter.delete('/classes/:id', validate(z.object({ confirm: z.literal(true) })), async (req, res, next) => {
  try {
    const cls = await db.get('SELECT id, public_id, name FROM classes WHERE public_id = ?', req.params.id);
    if (!cls) return res.status(404).json({ error: 'Class not found.' });
    await db.run('DELETE FROM classes WHERE id = ?', cls.id);
    await logActivity(req.user.id, 'admin.class_deleted', { class: cls.public_id, name: cls.name });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------- accounts */

const tempPassword = () => crypto.randomBytes(9).toString('base64url');

const profileField = z.string().trim().max(120).optional();

// Shared by student and faculty rows; a student uses srn/rollNo/mobile/
// division/semester/course, a faculty record additionally uses department/
// designation/academicYear/courseCode/userId. None of this is validated
// against a master list and none of it affects Classes -- plain descriptive
// text on the account, same as the brief asked for.
const profileSchema = z.object({
  srn: profileField,
  rollNo: profileField,
  mobile: profileField,
  division: profileField,
  semester: profileField,
  course: profileField,
  department: profileField,
  designation: profileField,
  academicYear: profileField,
  courseCode: profileField,
  userId: profileField,
}).partial().optional();

const PROFILE_COLUMNS = [
  ['srn', 'srn'], ['rollNo', 'roll_no'], ['mobile', 'mobile'], ['division', 'division'],
  ['semester', 'semester'], ['course', 'course'], ['department', 'department'],
  ['designation', 'designation'], ['academicYear', 'academic_year'], ['courseCode', 'course_code'],
  ['userId', 'external_user_id'],
];

/** POST /api/admin/users — create one account of any role (admin included) with a temporary or chosen password. */
adminInsightsRouter.post(
  '/users',
  validate(z.object({
    email: z.string().email().max(200),
    displayName: z.string().trim().min(1).max(80),
    role: z.enum(['student', 'instructor', 'admin']).default('student'),
    password: z.string().min(8).max(200).optional(),
    profile: profileSchema,
  })),
  async (req, res, next) => {
    try {
      const email = req.body.email.trim().toLowerCase();
      if (await db.get('SELECT 1 FROM users WHERE email = ?', email)) {
        return res.status(409).json({ error: 'An account with that email already exists.' });
      }
      const password = req.body.password ?? tempPassword();
      const profile = req.body.profile ?? {};
      const cols = PROFILE_COLUMNS.filter(([key]) => profile[key]);
      const colNames = cols.map(([, col]) => col).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const info = await db.run(
        `INSERT INTO users (email, password_hash, display_name, role, approval_status${colNames ? `, ${colNames}` : ''})
         VALUES (?, ?, ?, ?, 'approved'${colNames ? `, ${placeholders}` : ''})
         RETURNING *`,
        email,
        await hashPasswordAsync(password),
        req.body.displayName,
        req.body.role,
        ...cols.map(([key]) => profile[key]),
      );
      const created = info.rows[0];
      await logActivity(req.user.id, 'admin.user_created', { target: email, role: req.body.role });
      res.status(201).json({ user: publicUser(created), ...(req.body.password ? {} : { temporaryPassword: password }) });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * PATCH /api/admin/users/:id/profile — edit an account's institutional
 * profile fields (SRN, roll no, division, department, designation, etc.).
 * Separate from the role/skill/suspend PATCH below, which is about platform
 * access, not roster data.
 */
adminInsightsRouter.patch(
  '/users/:id/profile',
  validate(z.object({ profile: profileSchema })),
  async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const target = await db.get('SELECT id, email FROM users WHERE id = ?', id);
      if (!target) return res.status(404).json({ error: 'No such user.' });
      const profile = req.body.profile ?? {};
      const cols = PROFILE_COLUMNS.filter(([key]) => key in profile);
      if (cols.length === 0) return res.json({ ok: true });
      const setSql = cols.map(([, col]) => `${col} = ?`).join(', ');
      await db.run(`UPDATE users SET ${setSql} WHERE id = ?`, ...cols.map(([key]) => profile[key] || null), id);
      await logActivity(req.user.id, 'admin.profile_updated', { target: target.email, fields: cols.map(([key]) => key) });
      res.json({ ok: true, user: publicUser(await db.get('SELECT * FROM users WHERE id = ?', id)) });
    } catch (err) {
      next(err);
    }
  },
);

/** PATCH /api/admin/users/:id/email — change the sign-in email. */
adminInsightsRouter.patch('/users/:id/email', validate(z.object({ email: z.string().email().max(200) })), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const target = await db.get('SELECT id, email FROM users WHERE id = ?', id);
    if (!target) return res.status(404).json({ error: 'No such user.' });
    const email = req.body.email.trim().toLowerCase();
    if (email === target.email) return res.json({ ok: true });
    if (await db.get('SELECT 1 FROM users WHERE email = ? AND id != ?', email, id)) {
      return res.status(409).json({ error: 'Another account already uses that email.' });
    }
    await db.run('UPDATE users SET email = ? WHERE id = ?', email, id);
    await revokeTokens(id); // tokens carry the old email; make them sign in again
    await logActivity(req.user.id, 'admin.email_changed', { from: target.email, to: email });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** POST /api/admin/users/:id/sign-out — end every session for an account. */
adminInsightsRouter.post('/users/:id/sign-out', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const target = await db.get('SELECT email FROM users WHERE id = ?', id);
    if (!target) return res.status(404).json({ error: 'No such user.' });
    await revokeTokens(id);
    await logActivity(req.user.id, 'admin.sessions_revoked', { target: target.email });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** POST /api/admin/users/:id/temporary-password — set a random password and return it once. */
adminInsightsRouter.post('/users/:id/temporary-password', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const target = await db.get('SELECT email FROM users WHERE id = ?', id);
    if (!target) return res.status(404).json({ error: 'No such user.' });
    const password = tempPassword();
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPasswordAsync(password), id);
    await revokeTokens(id);
    await logActivity(req.user.id, 'admin.password_reset', { target: target.email, generated: true });
    res.json({ temporaryPassword: password });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/admin/users/:id — permanently remove an account and everything
 * of theirs (submissions, progress). Refused for yourself, for the last
 * administrator, and for a faculty member who still owns classes (reassign
 * those first, otherwise deleting them would wipe each class's roster).
 */
adminInsightsRouter.delete('/users/:id', validate(z.object({ confirm: z.literal(true) })), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const target = await db.get('SELECT id, email, role FROM users WHERE id = ?', id);
    if (!target) return res.status(404).json({ error: 'No such user.' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account.' });
    if (target.role === 'admin' && (await db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")).n <= 1) {
      return res.status(400).json({ error: 'That is the only administrator account.' });
    }
    const owned = (await db.get('SELECT COUNT(*) AS n FROM classes WHERE instructor_id = ?', id)).n;
    if (owned > 0) {
      return res.status(409).json({ error: `This account owns ${owned} class${owned === 1 ? '' : 'es'}. Reassign them to another faculty member first.` });
    }
    await db.run('DELETE FROM users WHERE id = ?', id);
    await logActivity(req.user.id, 'admin.user_deleted', { target: target.email, role: target.role });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------- problems */

/** GET /api/admin/problems — every faculty-authored problem, with author, visibility and usage. */
adminInsightsRouter.get('/problems', async (req, res, next) => {
  try {
    const rows = await db.all(
      `SELECT q.public_id AS id, q.title, q.topic_slug, q.difficulty, q.is_public, q.created_at,
              u.id AS author_id, u.display_name AS author,
              (SELECT COUNT(*) FROM class_problems p WHERE p.question_id = q.id) AS classes,
              (SELECT COUNT(*) FROM submissions s WHERE s.question_id = q.id) AS submissions
       FROM questions q LEFT JOIN users u ON u.id = q.created_by
       WHERE q.source = 'instructor' ORDER BY q.created_at DESC LIMIT 500`,
    );
    res.json({
      problems: rows.map((r) => ({
        id: r.id, title: r.title, topic: r.topic_slug, difficulty: r.difficulty, isPublic: Boolean(r.is_public),
        createdAt: r.created_at, author: r.author_id ? { id: r.author_id, name: r.author } : null,
        classes: r.classes, submissions: r.submissions,
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminInsightsRouter.patch('/problems/:id/visibility', validate(z.object({ isPublic: z.boolean() })), async (req, res, next) => {
  try {
    const r = await db.run(
      "UPDATE questions SET is_public = ? WHERE public_id = ? AND source = 'instructor'",
      req.body.isPublic ? 1 : 0,
      req.params.id,
    );
    if (!r.changes) return res.status(404).json({ error: 'Problem not found.' });
    await logActivity(req.user.id, 'admin.problem_visibility', { question: req.params.id, isPublic: req.body.isPublic });
    res.json({ id: req.params.id, isPublic: req.body.isPublic });
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/admin/problems/:id — only while nobody has submitted to it (otherwise hide it instead). */
adminInsightsRouter.delete('/problems/:id', validate(z.object({ confirm: z.literal(true) })), async (req, res, next) => {
  try {
    const q = await db.get("SELECT id, title FROM questions WHERE public_id = ? AND source = 'instructor'", req.params.id);
    if (!q) return res.status(404).json({ error: 'Problem not found.' });
    const subs = (await db.get('SELECT COUNT(*) AS n FROM submissions WHERE question_id = ?', q.id)).n;
    if (subs > 0) {
      return res.status(409).json({ error: `${subs} submission${subs === 1 ? '' : 's'} exist for this problem, so deleting it would erase students' history. Make it private instead.` });
    }
    await db.run('DELETE FROM questions WHERE id = ?', q.id);
    await logActivity(req.user.id, 'admin.problem_deleted', { question: req.params.id, title: q.title });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});
