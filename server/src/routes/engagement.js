import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { requireAuth } from '../auth/index.js';
import { requirePermission } from '../auth/permissions.js';
import { validate } from './validate.js';
import { achievementsFor, leaderboardFor, studyPlanFor } from '../engagement/index.js';

export const engagementRouter = Router();
engagementRouter.use(requireAuth);

// Streaks, badges, study plans and leaderboard settings are the student experience.
// (Leaderboards themselves are readable by a class's owner, below.)
const studentsOnly = requirePermission('goals');

/** GET /api/engagement/achievements — streak, points and badges. */
engagementRouter.get('/achievements', studentsOnly, async (req, res, next) => {
  try {
    res.json({ ...(await achievementsFor(req.user.id)), leaderboardOptIn: Boolean(req.user.leaderboard_optin) });
  } catch (err) {
    next(err);
  }
});

/** PATCH /api/engagement/settings — opt in or out of class leaderboards. */
engagementRouter.patch('/settings', studentsOnly, validate(z.object({ leaderboardOptIn: z.boolean() })), async (req, res, next) => {
  try {
    await db.run('UPDATE users SET leaderboard_optin = ? WHERE id = ?', req.body.leaderboardOptIn ? 1 : 0, req.user.id);
    res.json({ leaderboardOptIn: req.body.leaderboardOptIn });
  } catch (err) {
    next(err);
  }
});

/** GET /api/engagement/study-plan — this week's goals. */
engagementRouter.get('/study-plan', studentsOnly, async (req, res, next) => {
  try {
    res.json(await studyPlanFor(req.user.id));
  } catch (err) {
    next(err);
  }
});

/** GET /api/engagement/leaderboard/:classId — members who opted in; visible to members and the class's instructor. */
engagementRouter.get('/leaderboard/:classId', async (req, res, next) => {
  try {
    const cls = await db.get('SELECT id, public_id, name, instructor_id FROM classes WHERE public_id = ?', req.params.classId);
    const member = cls && (await db.get('SELECT 1 FROM class_members WHERE class_id = ? AND user_id = ?', cls.id, req.user.id));
    if (!cls || (!member && cls.instructor_id !== req.user.id)) return res.status(404).json({ error: 'Class not found.' });
    res.json({ class: { id: cls.public_id, name: cls.name }, ...(await leaderboardFor(cls.id)), you: { optedIn: Boolean(req.user.leaderboard_optin) } });
  } catch (err) {
    next(err);
  }
});

/** GET /api/engagement/my-classes — classes this user can see a leaderboard for. */
engagementRouter.get('/my-classes', studentsOnly, async (req, res, next) => {
  try {
    const rows = await db.all(
      `SELECT c.public_id AS id, c.name FROM classes c
       WHERE c.instructor_id = ? OR c.id IN (SELECT class_id FROM class_members WHERE user_id = ?)
       ORDER BY LOWER(c.name)`,
      req.user.id,
      req.user.id,
    );
    res.json({ classes: rows });
  } catch (err) {
    next(err);
  }
});
