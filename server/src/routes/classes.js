import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db, logActivity, TOPICS, transaction } from '../db/index.js';
import { requireAuth, requireInstructor, publicUser, registerUser, hashPasswordAsync } from '../auth/index.js';
import { requirePermission } from '../auth/permissions.js';
import { validate, validateQuery } from './validate.js';
import { fullSkillProfile } from '../analytics/skill.js';
import { summaryFor, recentSubmissions, byTopic } from './analytics.js';
import {
  createClass, ownedClass, rotateJoinCode, joinByCode, leaveClass, removeMember, isMember,
  availableClasses, joinById, setOpenEnrollment,
  classesForInstructor, classesForStudent, classDashboard, studentPathProgress,
} from '../analytics/cohort.js';
import {
  attachToClass, detachFromClass, problemsForClass, setAssignmentDueDate, assignmentStatus, plagiarismReport,
  assignmentsForStudent,
  canAccessQuestion, crossCohortMatches,
} from '../questions/instructorAuthor.js';
import {
  startLiveSession, endLiveSession, activeSessionForClass, liveSessionTally, publicSession,
} from '../analytics/liveSessions.js';

export const classesRouter = Router();

/**
 * Join codes are the only secret standing between a student and a class
 * roster, so guessing them has to be expensive. Six characters from a
 * 31-symbol alphabet is roughly 887 million codes; at this rate a single
 * account could try a few thousand a day.
 */
const joinLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many join attempts. Please wait a few minutes and check the code with your instructor.' },
});

/** Resolve :id to a class the caller owns, or answer 404 and stop. */
async function withOwnedClass(req, res, next) {
  try {
    // The platform administrator has the rights of every class's owner.
    const cls = req.user.role === 'admin'
      ? (await db.get('SELECT * FROM classes WHERE public_id = ?', req.params.id)) ?? null
      : await ownedClass(req.user.id, req.params.id);
    if (!cls) return res.status(404).json({ error: 'Class not found.' });
    req.class = cls;
    return next();
  } catch (err) {
    return next(err);
  }
}

/** Resolve :userId to a member of req.class, or answer 404 and stop. */
async function withMember(req, res, next) {
  try {
    const userId = Number(req.params.userId);
    if (!Number.isInteger(userId) || !(await isMember(req.class.id, userId))) {
      return res.status(404).json({ error: 'That student is not in this class.' });
    }
    req.student = await db.get('SELECT * FROM users WHERE id = ?', userId);
    return next();
  } catch (err) {
    return next(err);
  }
}

/* ------------------------------------------------------------------ *
 * Listing, for either role
 * ------------------------------------------------------------------ */

/** GET /api/classes — classes you teach, or classes you have joined. */
classesRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    res.json({
      role: req.user.role,
      // An admin owns any class they created themselves, so they get the same
      // "teaching" list a faculty member does -- without it, authoring a problem
      // as an admin has no class to attach it to.
      teaching: req.user.role === 'instructor' || req.user.role === 'admin'
        ? await classesForInstructor(req.user.id)
        : [],
      enrolled: await classesForStudent(req.user.id),
    });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Student actions
 * ------------------------------------------------------------------ */

/**
 * GET /api/classes/available — classes a student can join with one click:
 * name, faculty member, size. No codes and no rosters are exposed here.
 */
classesRouter.get('/available', requireAuth, requirePermission('join_class'), async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
    res.json({ classes: await availableClasses({ userId: req.user.id, q }) });
  } catch (err) {
    next(err);
  }
});

/** POST /api/classes/:id/join — the Join button on the class list. */
classesRouter.post('/:id/join', requireAuth, requirePermission('join_class'), async (req, res, next) => {
  try {
    const r = await joinById({ userId: req.user.id, publicId: req.params.id });
    if (!r.ok && r.reason === 'not_found') return res.status(404).json({ error: 'Class not found.' });
    if (!r.ok && r.reason === 'own_class') return res.status(400).json({ error: 'You teach this class, so you cannot join it as a student.' });
    if (!r.ok && r.reason === 'already_in_class') {
      return res.status(409).json({
        error: `You are already in ${r.current.name}. A student can be in only one class at a time — leave that one first.`,
        currentClass: { id: r.current.public_id, name: r.current.name },
      });
    }
    if (!r.ok) return res.status(403).json({ error: 'This class is not open for self-enrolment. Ask its faculty member for the join code.' });
    if (!r.alreadyMember) await logActivity(req.user.id, 'class.joined', { class: r.class.public_id, via: 'list' });
    return res.status(r.alreadyMember ? 200 : 201).json({ class: { id: r.class.public_id, name: r.class.name }, alreadyMember: r.alreadyMember });
  } catch (err) {
    return next(err);
  }
});

/** PATCH /api/classes/:id/enrollment — list the class for students to join, or take it off the list. */
classesRouter.patch(
  '/:id/enrollment',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  validate(z.object({ open: z.boolean() })),
  async (req, res, next) => {
    try {
      await setOpenEnrollment(req.class, req.body.open);
      await logActivity(req.user.id, 'class.enrollment_changed', { class: req.class.public_id, open: req.body.open });
      res.json({ openEnrollment: req.body.open });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /api/classes/assignments — every problem assigned to this student,
 * across all their classes. This is what tells a student which question
 * their faculty member actually set; before it existed the assignment was
 * visible only to the faculty side.
 */
classesRouter.get('/assignments', requireAuth, requirePermission('join_class'), async (req, res, next) => {
  try {
    res.json({ assignments: await assignmentsForStudent(req.user.id) });
  } catch (err) {
    next(err);
  }
});

/** POST /api/classes/join — join with a code from your instructor. */
classesRouter.post(
  '/join',
  requireAuth,
  joinLimiter,
  validate(z.object({ code: z.string().min(4).max(12) })),
  async (req, res, next) => {
    try {
      const result = await joinByCode({ userId: req.user.id, code: req.body.code });
      if (!result.ok && result.reason === 'own_class') {
        return res.status(400).json({ error: 'You teach this class, so you cannot join it as a student.' });
      }
      if (!result.ok && result.reason === 'already_in_class') {
        return res.status(409).json({
          error: `You are already in ${result.current.name}. A student can be in only one class at a time — leave that one first.`,
          currentClass: { id: result.current.public_id, name: result.current.name },
        });
      }
      if (!result.ok) {
        return res.status(404).json({ error: 'No class uses that code. Check it with your instructor.' });
      }
      await logActivity(req.user.id, 'class.joined', { class: result.class.public_id });
      return res.status(201).json({
        class: { id: result.class.public_id, name: result.class.name },
      });
    } catch (err) {
      return next(err);
    }
  },
);

/** DELETE /api/classes/:id/membership — leave a class. */
classesRouter.delete('/:id/membership', requireAuth, async (req, res, next) => {
  try {
    const left = await leaveClass({ userId: req.user.id, publicId: req.params.id });
    if (!left) return res.status(404).json({ error: 'You are not in that class.' });
    await logActivity(req.user.id, 'class.left', { class: req.params.id });
    return res.json({ left: true });
  } catch (err) {
    return next(err);
  }
});

/* ------------------------------------------------------------------ *
 * Instructor actions — every route below requires the role AND ownership
 * ------------------------------------------------------------------ */

/** POST /api/classes — create a class. */
classesRouter.post(
  '/',
  requireAuth,
  requireInstructor,
  validate(z.object({ name: z.string().trim().min(1).max(80) })),
  async (req, res, next) => {
    try {
      const cls = await createClass({ instructorId: req.user.id, name: req.body.name });
      await logActivity(req.user.id, 'class.created', { class: cls.public_id });
      return res.status(201).json({
        class: { id: cls.public_id, name: cls.name, joinCode: cls.join_code, members: 0, createdAt: cls.created_at },
      });
    } catch (err) {
      return next(err);
    }
  },
);

/** GET /api/classes/:id — the cohort dashboard. */
classesRouter.get('/:id', requireAuth, requireInstructor, withOwnedClass, async (req, res, next) => {
  try {
    res.json(await classDashboard(req.class));
  } catch (err) {
    next(err);
  }
});

const rosterLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many roster imports in a short time. Please wait a few minutes.' },
});

/** A short, readable temporary password: unambiguous characters only. */
function generateTempPassword() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (const b of crypto.randomBytes(10)) out += alphabet[b % alphabet.length];
  return out;
}

/**
 * POST /api/classes/:id/roster — bulk-add students from a CSV the
 * instructor pastes or uploads client-side (parsed into rows before it
 * reaches here, so this never has to parse untrusted CSV text itself).
 *
 * A row whose email is not yet registered gets a brand-new student account
 * with a server-generated temporary password, returned once in this
 * response and never stored or logged in plain text anywhere -- there is no
 * email service on this platform to deliver it instead, so the instructor
 * is trusted to hand it to the student through whatever channel they
 * already use to communicate with their class.
 */
classesRouter.post(
  '/:id/roster',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  rosterLimiter,
  validate(
    z.object({
      rows: z
        .array(
          z.object({
            email: z.string().email().max(200),
            displayName: z.string().trim().min(1).max(80).optional(),
          }),
        )
        .min(1)
        .max(300),
    }),
  ),
  async (req, res, next) => {
   try {
    const skipped = [];
    const seen = new Set();
    const plan = [];

    // Pass 1, outside any transaction: de-duplicate rows and hash the
    // passwords for new accounts. Hashing is the slow part, and doing it here
    // keeps a pooled connection from being held open while it runs.
    for (const row of req.body.rows) {
      const email = row.email.trim().toLowerCase();
      if (seen.has(email)) {
        skipped.push({ email, reason: 'Duplicate row in this import.' });
        continue;
      }
      seen.add(email);

      const existing = await db.get('SELECT id, role FROM users WHERE email = ?', email);
      if (existing) {
        plan.push({ email, existing: true });
        continue;
      }
      const tempPassword = generateTempPassword();
      plan.push({
        email,
        existing: false,
        displayName: row.displayName?.trim() || email.split('@')[0],
        tempPassword,
        passwordHash: await hashPasswordAsync(tempPassword),
      });
    }

    // Pass 2, all or nothing: if any row fails, no account is created and no
    // one is enrolled, so a retried import never finds a half-applied roster.
    const { created, joined, skippedInTx } = await transaction(async () => {
      const created = [];
      const joined = [];
      const skippedInTx = [];
      for (const p of plan) {
        const existing = p.existing ? await db.get('SELECT * FROM users WHERE email = ?', p.email) : null;
        if (existing) {
          if (existing.role !== 'student') {
            skippedInTx.push({ email: p.email, reason: `Already registered as ${existing.role}, not added.` });
            continue;
          }
          await db.run(
            'INSERT INTO class_members (class_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
            req.class.id,
            existing.id,
          );
          joined.push({ email: p.email, displayName: existing.display_name });
          continue;
        }

        const user = await registerUser({
          email: p.email, passwordHash: p.passwordHash, displayName: p.displayName, skipApproval: true,
        });
        await db.run(
          'INSERT INTO class_members (class_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
          req.class.id,
          user.id,
        );
        created.push({ email: p.email, displayName: p.displayName, temporaryPassword: p.tempPassword });
      }

      await logActivity(req.user.id, 'class.roster_imported', {
        class: req.class.public_id,
        created: created.length,
        joined: joined.length,
        skipped: skipped.length + skippedInTx.length,
      });
      return { created, joined, skippedInTx };
    });
    skipped.push(...skippedInTx);

    res.status(201).json({ created, joined, skipped });
   } catch (err) {
    next(err);
   }
  },
);

/** One CSV field, quoted only when it needs to be. */
function csvField(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/**
 * GET /api/classes/:id/gradebook.csv — student x problem best-score grid.
 *
 * Columns are the problems attached to this class (what was actually
 * assigned), not every problem a student may have tried elsewhere, so the
 * sheet matches what the instructor asked for.
 */
classesRouter.get('/:id/gradebook.csv', requireAuth, requireInstructor, withOwnedClass, async (req, res, next) => {
  try {
    const problems = await db.all(
      `SELECT q.id, q.public_id, q.title
       FROM class_problems cp JOIN questions q ON q.id = cp.question_id
       WHERE cp.class_id = ? ORDER BY cp.added_at`,
      req.class.id,
    );

    const members = await db.all(
      `SELECT u.id, u.display_name, u.email
       FROM class_members m JOIN users u ON u.id = m.user_id
       WHERE m.class_id = ? ORDER BY LOWER(u.display_name)`,
      req.class.id,
    );

    const header = ['Student', 'Email', ...problems.map((p) => p.title), 'Average'].map(csvField).join(',');
    const lines = [header];
    for (const m of members) {
      const scores = await Promise.all(
        problems.map(async (p) => (
          await db.get(
            "SELECT MAX(score) AS best FROM submissions WHERE user_id = ? AND question_id = ? AND verdict = 'Accepted'",
            m.id,
            p.id,
          )
        )?.best ?? null),
      );
      const graded = scores.filter((s) => s != null);
      const avg = graded.length ? Math.round((graded.reduce((a, b) => a + b, 0) / graded.length) * 10) / 10 : '';
      lines.push(
        [m.display_name, m.email, ...scores.map((s) => (s == null ? '' : s)), avg].map(csvField).join(','),
      );
    }

    const csv = lines.join('\r\n') + '\r\n';
    const filename = `${req.class.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'gradebook'}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await logActivity(req.user.id, 'class.gradebook_exported', { class: req.class.public_id });
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

/**
 * Topic-level performance across a whole class: for each member, their
 * solve rate per topic. Like the rest of a student's performance figures
 * elsewhere in this product (their dashboard, their skill profile, the
 * per-student instructor view), this is computed from EVERYTHING they have
 * ever submitted, not just problems this particular class assigned -- the
 * question a cohort heatmap is answering is "where is this class weak",
 * which needs their real practice history, not just this class's list.
 */
async function topicMatrixFor(classRow) {
  const members = await db.all(
    `SELECT u.id, u.display_name, u.email
     FROM class_members m JOIN users u ON u.id = m.user_id
     WHERE m.class_id = ? ORDER BY LOWER(u.display_name)`,
    classRow.id,
  );

  const rows = await db.all(
    `SELECT s.user_id, s.topic_slug,
            COUNT(DISTINCT s.question_id) AS attempted,
            COUNT(DISTINCT CASE WHEN s.verdict = 'Accepted' THEN s.question_id END) AS solved
     FROM submissions s
     WHERE s.user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
     GROUP BY s.user_id, s.topic_slug`,
    classRow.id,
  );

  const byUser = new Map();
  for (const r of rows) {
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, new Map());
    byUser.get(r.user_id).set(r.topic_slug, { attempted: r.attempted, solved: r.solved });
  }

  const students = members.map((m) => ({
    id: m.id,
    displayName: m.display_name,
    email: m.email,
    cells: Object.fromEntries(
      TOPICS.map((t) => {
        const cell = byUser.get(m.id)?.get(t.slug);
        const solveRate = cell?.attempted ? Math.round((cell.solved / cell.attempted) * 100) : null;
        return [t.slug, { attempted: cell?.attempted ?? 0, solved: cell?.solved ?? 0, solveRate }];
      }),
    ),
  }));

  return { topics: TOPICS, students };
}

/** GET /api/classes/:id/topic-matrix — the JSON behind the cohort heatmap. */
classesRouter.get('/:id/topic-matrix', requireAuth, requireInstructor, withOwnedClass, async (req, res, next) => {
  try {
    res.json(await topicMatrixFor(req.class));
  } catch (err) {
    next(err);
  }
});

/** GET /api/classes/:id/topic-matrix.csv — the same matrix as a spreadsheet. */
classesRouter.get('/:id/topic-matrix.csv', requireAuth, requireInstructor, withOwnedClass, async (req, res, next) => {
  try {
    const { topics, students } = await topicMatrixFor(req.class);
    const header = ['Student', 'Email', ...topics.map((t) => t.name)].map(csvField).join(',');
    const lines = [header];
    for (const s of students) {
      const cells = topics.map((t) => {
        const c = s.cells[t.slug];
        return c.solveRate == null ? '' : `${c.solveRate}%`;
      });
      lines.push([s.displayName, s.email, ...cells].map(csvField).join(','));
    }
    const csv = lines.join('\r\n') + '\r\n';
    const filename = `${req.class.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'topic-matrix'}-topics.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await logActivity(req.user.id, 'class.topic_matrix_exported', { class: req.class.public_id });
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/classes/:id/problems — problems attached to this class.
 *
 * Readable by the owning instructor or any member, since a student enrolled
 * in the class needs to find what has been assigned to it. A class public_id
 * is resolved without the owner-only filter `ownedClass` applies, and access
 * is then checked against both roles explicitly.
 */
classesRouter.get('/:id/problems', requireAuth, async (req, res, next) => {
  try {
    const cls = await db.get('SELECT * FROM classes WHERE public_id = ?', req.params.id);
    if (!cls) return res.status(404).json({ error: 'Class not found.' });

    const allowed = req.user.role === 'admin' || cls.instructor_id === req.user.id || (await isMember(cls.id, req.user.id));
    if (!allowed) return res.status(404).json({ error: 'Class not found.' });

    res.json({ problems: await problemsForClass(cls.id) });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/classes/:id/problems — attach a problem to this class.
 *
 * Restricted to problems the instructor authored themselves. The bank and
 * generated catalogues are already visible to every student, so attaching
 * them to a class would add a link without changing access; the point of
 * this endpoint is releasing an instructor's own, otherwise-private problem.
 */
const isoDateTime = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'must be a valid date/time')
  .optional()
  .nullable();

classesRouter.post(
  '/:id/problems',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  validate(z.object({ questionId: z.string().min(1).max(64), dueAt: isoDateTime })),
  async (req, res, next) => {
    try {
      const q = req.user.role === 'admin'
        ? await db.get("SELECT id FROM questions WHERE public_id = ? AND source = 'instructor'", req.body.questionId)
        : await db.get(
            "SELECT id FROM questions WHERE public_id = ? AND source = 'instructor' AND created_by = ?",
            req.body.questionId,
            req.user.id,
          );
      if (!q) {
        return res.status(404).json({ error: 'No problem with that id was authored by you.' });
      }
      const dueAt = req.body.dueAt ? new Date(req.body.dueAt).toISOString() : null;
      await attachToClass({ classId: req.class.id, questionId: q.id, dueAt });
      await logActivity(req.user.id, 'class.problem_attached', { class: req.class.public_id, question: req.body.questionId, dueAt });
      res.status(201).json({ problems: await problemsForClass(req.class.id) });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * PATCH /api/classes/:id/problems/:questionId — change or clear an
 * assignment's due date and/or timed-assessment window.
 *
 * `timedMinutes: null` clears timing (the assignment reverts to untimed);
 * a positive integer sets how long a student gets once THEY start it --
 * see POST /api/questions/:id/start-timer, which is where the clock
 * actually begins, never this instant.
 */
classesRouter.patch(
  '/:id/problems/:questionId',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  validate(z.object({ dueAt: isoDateTime, timedMinutes: z.number().int().min(1).max(480).optional().nullable() })),
  async (req, res, next) => {
    try {
      const q = await db.get('SELECT id FROM questions WHERE public_id = ?', req.params.questionId);
      if (!q) return res.status(404).json({ error: 'That problem is not attached to this class.' });

      let touched = false;
      if (req.body.dueAt !== undefined) {
        const dueAt = req.body.dueAt ? new Date(req.body.dueAt).toISOString() : null;
        if (!(await setAssignmentDueDate({ classId: req.class.id, questionId: q.id, dueAt }))) {
          return res.status(404).json({ error: 'That problem is not attached to this class.' });
        }
        await logActivity(req.user.id, 'class.due_date_changed', { class: req.class.public_id, question: req.params.questionId, dueAt });
        touched = true;
      }
      if (req.body.timedMinutes !== undefined) {
        const info = await db.run(
          'UPDATE class_problems SET timed_minutes = ? WHERE class_id = ? AND question_id = ?',
          req.body.timedMinutes,
          req.class.id,
          q.id,
        );
        if (info.changes === 0) return res.status(404).json({ error: 'That problem is not attached to this class.' });
        await logActivity(req.user.id, 'class.timed_window_changed', {
          class: req.class.public_id, question: req.params.questionId, timedMinutes: req.body.timedMinutes,
        });
        touched = true;
      }
      if (!touched) return res.status(400).json({ error: 'Nothing to change.' });

      res.json({ problems: await problemsForClass(req.class.id) });
    } catch (err) {
      next(err);
    }
  },
);

/** GET /api/classes/:id/problems/:questionId/status — per-student completion for one assignment. */
classesRouter.get(
  '/:id/problems/:questionId/status',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  async (req, res, next) => {
    try {
      const q = await db.get('SELECT id, title FROM questions WHERE public_id = ?', req.params.questionId);
      const status = q && (await assignmentStatus({ classId: req.class.id, questionId: q.id }));
      if (!status) return res.status(404).json({ error: 'That problem is not attached to this class.' });
      const timed = await db.get('SELECT timed_minutes FROM class_problems WHERE class_id = ? AND question_id = ?', req.class.id, q.id);
      res.json({ questionTitle: q.title, timedMinutes: timed?.timed_minutes ?? null, ...status });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /api/classes/:id/problems/:questionId/similarity — pairwise code
 * similarity across the class's submissions to one assigned problem.
 *
 * A signal for a teacher to read, not an accusation: see the comment on
 * plagiarismReport() for what the score does and does not mean.
 */
classesRouter.get(
  '/:id/problems/:questionId/similarity',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  async (req, res, next) => {
    try {
      const q = await db.get('SELECT id, title FROM questions WHERE public_id = ?', req.params.questionId);
      const report = q && (await plagiarismReport({ classId: req.class.id, questionId: q.id }));
      if (!report) return res.status(404).json({ error: 'That problem is not attached to this class.' });
      const crossCohort = await crossCohortMatches({ classId: req.class.id, questionId: q.id, instructorId: req.class.instructor_id });
      res.json({ questionTitle: q.title, ...report, crossCohort });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /api/classes/:id/problems/:questionId/compare?a=<userId>&b=<userId> —
 * the two students' best submissions, for a side-by-side diff. `a` must be in
 * this class; `b` may be in this class or in another class this instructor
 * owns that was assigned the same problem (the cross-cohort case), so it can
 * never reach into someone else's classes.
 */
classesRouter.get(
  '/:id/problems/:questionId/compare',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  validateQuery(z.object({ a: z.coerce.number().int().positive(), b: z.coerce.number().int().positive() })),
  async (req, res, next) => {
    try {
      const q = await db.get('SELECT id, title FROM questions WHERE public_id = ?', req.params.questionId);
      const attached = q && (await db.get('SELECT 1 FROM class_problems WHERE class_id = ? AND question_id = ?', req.class.id, q.id));
      if (!attached) return res.status(404).json({ error: 'That problem is not attached to this class.' });

      const { a, b } = req.validatedQuery;
      const inThisClass = (uid) => isMember(req.class.id, uid);
      const inMyOtherClass = async (uid) =>
        Boolean(
          await db.get(
            `SELECT 1 FROM class_members m JOIN classes c ON c.id = m.class_id JOIN class_problems cp ON cp.class_id = c.id
             WHERE m.user_id = ? AND c.instructor_id = ? AND cp.question_id = ?`,
            uid,
            req.class.instructor_id,
            q.id,
          ),
        );
      if (!(await inThisClass(a)) || !((await inThisClass(b)) || (await inMyOtherClass(b)))) {
        return res.status(404).json({ error: 'Those students are not in your classes for this problem.' });
      }

      const side = async (uid) => {
        const r = await db.get(
          `SELECT s.code, s.language, s.score, s.submitted_at, u.display_name, u.email FROM submissions s JOIN users u ON u.id = s.user_id
           WHERE s.user_id = ? AND s.question_id = ? ORDER BY s.score DESC, s.submitted_at DESC LIMIT 1`,
          uid,
          q.id,
        );
        return r && { userId: uid, name: r.display_name, email: r.email, language: r.language, score: r.score, submittedAt: r.submitted_at, code: r.code };
      };
      const left = await side(a);
      const right = await side(b);
      if (!left || !right) return res.status(404).json({ error: 'One of the students has no submission for this problem.' });
      res.json({ questionTitle: q.title, a: left, b: right });
    } catch (err) {
      next(err);
    }
  },
);

/** DELETE /api/classes/:id/problems/:questionId — detach a problem from this class. */
classesRouter.delete('/:id/problems/:questionId', requireAuth, requireInstructor, withOwnedClass, async (req, res, next) => {
  try {
    const q = await db.get('SELECT id FROM questions WHERE public_id = ?', req.params.questionId);
    if (!q || !(await detachFromClass({ classId: req.class.id, questionId: q.id }))) {
      return res.status(404).json({ error: 'That problem is not attached to this class.' });
    }
    await logActivity(req.user.id, 'class.problem_detached', { class: req.class.public_id, question: req.params.questionId });
    res.json({ detached: true });
  } catch (err) {
    next(err);
  }
});

/** POST /api/classes/:id/rotate-code — invalidate the old code, e.g. after it was shared too widely. */
classesRouter.post('/:id/rotate-code', requireAuth, requireInstructor, withOwnedClass, async (req, res, next) => {
  try {
    const joinCode = await rotateJoinCode(req.class);
    await logActivity(req.user.id, 'class.code_rotated', { class: req.class.public_id });
    res.json({ joinCode });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/classes/:id/live — push a problem to the whole class with a
 * single shared deadline, for an in-class pop quiz rather than an async
 * assignment. Refused while another session is already running; the
 * instructor must end that one first, so "the live quiz" is never
 * ambiguous to anyone looking at the class right now.
 */
classesRouter.post(
  '/:id/live',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  validate(z.object({ questionId: z.string().min(1).max(64), minutes: z.number().int().min(1).max(180) })),
  async (req, res, next) => {
    try {
      const q = await db.get('SELECT * FROM questions WHERE public_id = ?', req.body.questionId);
      if (!q || !(await canAccessQuestion(q, req.user.id))) {
        return res.status(404).json({ error: 'Question not found.' });
      }
      if (q.source === 'instructor') {
        const released = q.is_public
          || (await db.get('SELECT 1 FROM class_problems WHERE class_id = ? AND question_id = ?', req.class.id, q.id));
        if (!released) {
          return res.status(400).json({
            error: 'Attach or publish this problem to the class before pushing it live — students cannot open it otherwise.',
          });
        }
      }

      const session = await startLiveSession({ classId: req.class.id, questionId: q.id, startedBy: req.user.id, minutes: req.body.minutes });
      res.status(201).json({ session: publicSession(session, q.public_id), tally: await liveSessionTally(session) });
    } catch (err) {
      if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
      return next(err);
    }
  },
);

/** POST /api/classes/:id/live/end — end the running session early. */
classesRouter.post('/:id/live/end', requireAuth, requireInstructor, withOwnedClass, async (req, res, next) => {
  try {
    const ended = await endLiveSession({ classId: req.class.id, endedBy: req.user.id });
    if (!ended) return res.status(404).json({ error: 'No live session is running for this class.' });
    const q = await db.get('SELECT public_id FROM questions WHERE id = ?', ended.question_id);
    res.json({ session: publicSession(ended, q.public_id), tally: await liveSessionTally(ended) });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/classes/:id/live — the current (or most recently run) session.
 * An instructor gets the full roster tally; a member gets only the
 * aggregate pass count, never classmates' names — the per-student detail
 * is the instructor's to see, the same boundary as everywhere else a
 * roster is shown.
 */
classesRouter.get('/:id/live', requireAuth, async (req, res, next) => {
  try {
    const cls = await db.get('SELECT * FROM classes WHERE public_id = ?', req.params.id);
    if (!cls) return res.status(404).json({ error: 'Class not found.' });

    const isOwner = cls.instructor_id === req.user.id || req.user.role === 'admin';
    if (!isOwner && !(await isMember(cls.id, req.user.id))) return res.status(404).json({ error: 'Class not found.' });

    const session = await activeSessionForClass(cls.id);
    if (!session) return res.json({ session: null });

    const q = await db.get('SELECT public_id FROM questions WHERE id = ?', session.question_id);
    const tally = await liveSessionTally(session);
    if (isOwner) {
      return res.json({ session: publicSession(session, q.public_id), tally });
    }
    return res.json({
      session: publicSession(session, q.public_id),
      tally: { total: tally.total, passing: tally.passing, passRate: tally.passRate },
    });
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/classes/:id/members/:userId — remove a student from the class. */
classesRouter.delete(
  '/:id/members/:userId',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  withMember,
  async (req, res, next) => {
    try {
      await removeMember(req.class, req.student.id);
      await logActivity(req.user.id, 'class.member_removed', { class: req.class.public_id, student: req.student.id });
      res.json({ removed: true });
    } catch (err) {
      next(err);
    }
  },
);

/** GET /api/classes/:id/students/:userId — one student's progress. */
classesRouter.get(
  '/:id/students/:userId',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  withMember,
  async (req, res, next) => {
    try {
      const s = req.student;
      const [membership, summary, topics, skill, path, recent, quizRow, hintsRow] = await Promise.all([
        db.get('SELECT note FROM class_members WHERE class_id = ? AND user_id = ?', req.class.id, s.id),
        summaryFor(s.id),
        byTopic(s.id),
        fullSkillProfile(s.id),
        studentPathProgress(s.id),
        recentSubmissions(s.id, 20),
        db.get('SELECT COUNT(DISTINCT item_id) AS n FROM quiz_attempts WHERE user_id = ? AND correct = 1', s.id),
        db.get('SELECT COALESCE(SUM(revealed), 0) AS n FROM hint_reveals WHERE user_id = ?', s.id),
      ]);
      res.json({
        class: { id: req.class.public_id, name: req.class.name },
        student: publicUser(s),
        note: membership?.note ?? '',
        summary,
        topics,
        skill,
        path,
        recentSubmissions: recent,
        quizCorrect: quizRow.n,
        hintsRevealed: hintsRow.n,
      });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * PATCH /api/classes/:id/students/:userId — the "update some information"
 * capability a Faculty/Mentor needs day to day: a private note about this
 * student (visible only to instructors of THIS class, never the student
 * themselves) and, with the student's consent implicit in having joined a
 * class run by this instructor, their skill level — the same field Practice
 * uses to pick a starting difficulty, which an instructor is well placed to
 * correct after actually seeing the student's work.
 */
classesRouter.patch(
  '/:id/students/:userId',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  withMember,
  validate(
    z.object({
      note: z.string().max(2000).optional(),
      skillLevel: z.enum(['beginner', 'intermediate', 'advanced', 'expert']).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const { note, skillLevel } = req.body;
      if (note !== undefined) {
        await db.run(
          'UPDATE class_members SET note = ? WHERE class_id = ? AND user_id = ?',
          note,
          req.class.id,
          req.student.id,
        );
      }
      if (skillLevel) {
        await db.run('UPDATE users SET skill_level = ?, skill_level_override = 1 WHERE id = ?', skillLevel, req.student.id);
      }
      await logActivity(req.user.id, 'class.student_updated', { class: req.class.public_id, student: req.student.id });

      const membership = await db.get(
        'SELECT note FROM class_members WHERE class_id = ? AND user_id = ?',
        req.class.id,
        req.student.id,
      );
      res.json({
        note: membership?.note ?? '',
        student: publicUser(await db.get('SELECT * FROM users WHERE id = ?', req.student.id)),
      });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * GET /api/classes/:id/students/:userId/submissions/:submissionId
 *
 * A submission including its source, so an instructor can see how a student
 * actually approached a problem. Hidden-test data is withheld exactly as it is
 * from the student: results carry category and status, never inputs.
 */
classesRouter.get(
  '/:id/students/:userId/submissions/:submissionId',
  requireAuth,
  requireInstructor,
  withOwnedClass,
  withMember,
  async (req, res, next) => {
    try {
      const sub = await db.get(
        `SELECT s.*, q.public_id AS question_public_id, q.time_complexity, q.space_complexity
         FROM submissions s JOIN questions q ON q.id = s.question_id
         WHERE s.public_id = ? AND s.user_id = ?`,
        req.params.submissionId,
        req.student.id,
      );
      if (!sub) return res.status(404).json({ error: 'Submission not found.' });

      const results = (
        await db.all(
          'SELECT ordinal, category, is_hidden, status, weight, time_ms, memory_kb FROM evaluation_results WHERE submission_id = ? ORDER BY is_hidden, ordinal',
          sub.id,
        )
      ).map((r) => ({
        ordinal: r.ordinal,
        category: r.category,
        hidden: Boolean(r.is_hidden),
        status: r.status,
        weight: r.weight,
        timeMs: r.time_ms,
        memoryKb: r.memory_kb,
      }));

      return res.json({
        student: { id: req.student.id, name: req.student.display_name },
        submission: {
          id: sub.public_id,
          questionId: sub.question_public_id,
          questionTitle: sub.question_title,
          topic: sub.topic_slug,
          difficulty: sub.difficulty,
          language: sub.language,
          submittedAt: sub.submitted_at,
          verdict: sub.verdict,
          score: sub.score,
          passed: sub.passed_count,
          total: sub.total_count,
          code: sub.code,
          compileOutput: sub.compile_output,
          expectedComplexity: { time: sub.time_complexity, space: sub.space_complexity },
          results,
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);
