import { Router } from 'express';
import { db } from '../db/index.js';
import { requireAuth, publicUser } from '../auth/index.js';
import { requirePermission } from '../auth/permissions.js';
import { validateQuery } from './validate.js';
import { summaryFor, byTopic, recentSubmissions } from './analytics.js';
import { listStudents, studentQuery, round1 } from './adminInsights.js';
import { toCsv } from '../util/csv.js';

/**
 * The faculty experience: how MY classes and MY students are doing. Every
 * query here is scoped to classes the caller owns -- a faculty member never
 * sees another faculty member's roster, however they phrase the request.
 */
export const facultyRouter = Router();
facultyRouter.use(requireAuth, requirePermission('view_class_progress'));

const DAY = 86_400_000;
const ts = (v) => {
  if (!v) return NaN;
  const s = String(v);
  return Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
};

/** GET /api/faculty/dashboard — classes, students needing attention, deadlines, recent activity. */
facultyRouter.get('/dashboard', async (req, res, next) => {
  try {
    const me = req.user.id;

    const classes = await db.all(
      `SELECT c.id, c.public_id AS pid, c.name, c.join_code, c.created_at,
              (SELECT COUNT(*) FROM class_members m WHERE m.class_id = c.id) AS members,
              (SELECT COUNT(*) FROM class_problems p WHERE p.class_id = c.id) AS problems
       FROM classes c WHERE c.instructor_id = ? ORDER BY c.created_at DESC`,
      me,
    );

    // One row per (class, student) with that student's aggregate, computed once.
    const rows = await db.all(
      `SELECT c.id AS class_id, c.public_id AS class_pid, c.name AS class_name,
              u.id AS user_id, u.display_name AS name, u.email,
              COALESCE(a.submissions, 0) AS submissions, a.avg_score, a.last_submission
       FROM classes c
       JOIN class_members m ON m.class_id = c.id
       JOIN users u ON u.id = m.user_id
       LEFT JOIN (
         SELECT user_id, COUNT(*) AS submissions, AVG(score) AS avg_score, MAX(submitted_at) AS last_submission
         FROM submissions GROUP BY user_id
       ) a ON a.user_id = u.id
       WHERE c.instructor_id = ?`,
      me,
    );

    const now = Date.now();
    const perClass = new Map(classes.map((c) => [c.id, { active: 0, scores: [], attention: 0 }]));
    const distinct = new Map();
    const attention = [];
    for (const r of rows) {
      const agg = perClass.get(r.class_id);
      const last = ts(r.last_submission);
      const activeNow = Number.isFinite(last) && now - last <= 7 * DAY;
      if (activeNow) agg.active += 1;
      if (r.submissions > 0) agg.scores.push(r.avg_score);
      const never = r.submissions === 0;
      const low = r.submissions >= 3 && r.avg_score < 40;
      const quiet = r.submissions >= 3 && Number.isFinite(last) && now - last > 14 * DAY;
      if (never || low || quiet) {
        agg.attention += 1;
        attention.push({
          userId: r.user_id, name: r.name, email: r.email, classId: r.class_pid, className: r.class_name,
          averageScore: round1(r.avg_score) ?? 0, lastSubmission: r.last_submission,
          reason: never ? 'has not started' : low ? 'low average score' : 'no recent activity',
        });
      }
      if (!distinct.has(r.user_id)) distinct.set(r.user_id, { active: activeNow, submissions: r.submissions, avg: r.avg_score });
    }

    const students = [...distinct.values()];
    const scored = students.filter((s) => s.submissions > 0);

    const recent = (
      await db.all(
        `SELECT s.public_id, u.id AS user_id, u.display_name AS name, s.question_title, s.verdict, s.score, s.submitted_at
         FROM submissions s JOIN users u ON u.id = s.user_id
         WHERE s.user_id IN (SELECT m.user_id FROM class_members m JOIN classes c ON c.id = m.class_id WHERE c.instructor_id = ?)
         ORDER BY s.id DESC LIMIT 10`,
        me,
      )
    ).map((r) => ({ id: r.public_id, userId: r.user_id, name: r.name, title: r.question_title, verdict: r.verdict, score: r.score, at: r.submitted_at }));

    const authored = (
      await db.get("SELECT COUNT(*) AS n FROM questions WHERE source = 'instructor' AND created_by = ?", me)
    ).n;

    res.json({
      totals: {
        classes: classes.length,
        students: students.length,
        activeThisWeek: students.filter((s) => s.active).length,
        averageScore: scored.length ? round1(scored.reduce((a, s) => a + s.avg, 0) / scored.length) : null,
        problemsAuthored: authored,
        needAttention: new Set(attention.map((a) => a.userId)).size,
      },
      classes: classes.map((c) => {
        const agg = perClass.get(c.id);
        return {
          id: c.pid, name: c.name, joinCode: c.join_code, members: c.members, problems: c.problems,
          activeThisWeek: agg.active, needAttention: agg.attention,
          averageScore: agg.scores.length ? round1(agg.scores.reduce((a, b) => a + b, 0) / agg.scores.length) : null,
        };
      }),
      attention: attention.sort((a, b) => a.averageScore - b.averageScore).slice(0, 12),
      recent,
    });
  } catch (err) {
    next(err);
  }
});

/** GET /api/faculty/students — students across the caller's classes. */
facultyRouter.get('/students', validateQuery(studentQuery), async (req, res, next) => {
  try {
    const { limit, offset } = req.validatedQuery;
    res.json({ ...(await listStudents(req.validatedQuery, req.user.id)), limit, offset });
  } catch (err) {
    next(err);
  }
});

facultyRouter.get('/students/export.csv', validateQuery(studentQuery.omit({ limit: true, offset: true })), async (req, res, next) => {
  try {
    const { students } = await listStudents({ ...req.validatedQuery, limit: 100000, offset: 0 }, req.user.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="my-students.csv"');
    res.send(toCsv(
      ['name', 'email', 'skill_level', 'status', 'submissions', 'problems_solved', 'average_score', 'last_submission_utc'],
      students.map((s) => [s.name, s.email, s.skillLevel, s.status, s.submissions, s.solved, s.averageScore, s.lastSubmission ?? '']),
    ));
  } catch (err) {
    next(err);
  }
});

/** GET /api/faculty/students/:id/progress — one of MY students (404 for anyone else's). */
facultyRouter.get('/students/:id/progress', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const mine = await db.all(
      `SELECT c.public_id AS id, c.name FROM class_members m JOIN classes c ON c.id = m.class_id
       WHERE m.user_id = ? AND c.instructor_id = ? ORDER BY c.name`,
      id,
      req.user.id,
    );
    if (mine.length === 0) return res.status(404).json({ error: 'That student is not in any of your classes.' });
    const [user, summary, topics, recent] = await Promise.all([
      db.get('SELECT * FROM users WHERE id = ?', id),
      summaryFor(id),
      byTopic(id),
      recentSubmissions(id, 15),
    ]);
    res.json({
      user: publicUser(user),
      lastSeenAt: null,
      classes: mine.map((c) => ({ ...c, instructor: req.user.display_name })),
      teaches: [],
      summary,
      topics,
      recent,
    });
  } catch (err) {
    next(err);
  }
});
