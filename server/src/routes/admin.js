import { Router } from 'express';
import { z } from 'zod';
import { db, logActivity } from '../db/index.js';
import { requireAuth, requireAdmin, publicUser, hashPasswordAsync, revokeTokens, ROLES, signupApprovalRequired } from '../auth/index.js';
import { validate, validateQuery } from './validate.js';
import { adminToolsRouter, activityFilters, activityQuerySchema } from './adminTools.js';
import { adminInsightsRouter } from './adminInsights.js';

/**
 * Platform administration.
 *
 * Every route here requires the 'admin' role, which cannot be granted over
 * HTTP — the first admin is always promoted with the same CLI script that
 * promotes an instructor (`npm --prefix server run set-role -- <email>
 * admin`), for the same reason self-service instructor promotion is
 * refused: becoming an administrator must require shell access to the
 * machine hosting the database, not just an API call.
 *
 * Once an admin account exists, though, managing OTHER accounts — roles,
 * profile fields, password resets — is exactly the kind of day-to-day work
 * an admin role exists to do without shelling in each time, so that part is
 * ordinary HTTP, gated by requireAdmin like anything else.
 */
export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);
adminRouter.use(adminToolsRouter);
adminRouter.use(adminInsightsRouter);

const countBy = async (table, column) => {
  const rows = await db.all(`SELECT ${column} AS k, COUNT(*) AS n FROM ${table} GROUP BY ${column}`);
  return Object.fromEntries(rows.map((r) => [r.k, r.n]));
};

/** GET /api/admin/overview — platform-wide counts, for an admin landing page. */
adminRouter.get('/overview', async (req, res, next) => {
  try {
    const [usersByRole, questionsBySource, classRow, subRow, recentSignups, pendingRow, staffRow] = await Promise.all([
      countBy('users', 'role'),
      countBy('questions', 'source'),
      db.get('SELECT COUNT(*) AS n FROM classes'),
      db.get('SELECT COUNT(*) AS n FROM submissions'),
      db.all('SELECT display_name, email, role, created_at FROM users ORDER BY created_at DESC LIMIT 8'),
      db.get("SELECT COUNT(*) AS n FROM users WHERE approval_status = 'pending'"),
      db.get("SELECT COUNT(*) AS n FROM users WHERE role IN ('instructor','admin') AND totp_enabled = 0"),
    ]);

    res.json({
      users: {
        total: Object.values(usersByRole).reduce((a, b) => a + b, 0),
        student: usersByRole.student ?? 0,
        instructor: usersByRole.instructor ?? 0,
        admin: usersByRole.admin ?? 0,
      },
      classes: classRow.n,
      submissions: subRow.n,
      questions: {
        total: Object.values(questionsBySource).reduce((a, b) => a + b, 0),
        bank: questionsBySource.bank ?? 0,
        generated: questionsBySource.generated ?? 0,
        instructor: questionsBySource.instructor ?? 0,
      },
      pendingSignups: pendingRow.n,
      staffWithout2fa: staffRow.n,
      recentSignups: recentSignups.map((u) => ({
        displayName: u.display_name, email: u.email, role: u.role, createdAt: u.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET/PATCH /api/admin/settings — platform-wide settings. Currently just
 * the sign-up approval gate; a single-row table (see platform_settings in
 * db/index.js) leaves room to add more without a new table each time.
 */
adminRouter.get('/settings', async (req, res, next) => {
  try {
    res.json({ requireSignupApproval: await signupApprovalRequired() });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch(
  '/settings',
  validate(z.object({ requireSignupApproval: z.boolean() })),
  async (req, res, next) => {
    try {
      await db.run(
        'UPDATE platform_settings SET require_signup_approval = ? WHERE id = 1',
        req.body.requireSignupApproval ? 1 : 0,
      );
      await logActivity(req.user.id, 'admin.settings_changed', { requireSignupApproval: req.body.requireSignupApproval });
      res.json({ requireSignupApproval: req.body.requireSignupApproval });
    } catch (err) {
      next(err);
    }
  },
);

/** GET /api/admin/users — every account, with optional search and role filter. */
adminRouter.get(
  '/users',
  validateQuery(
    z.object({
      q: z.string().trim().max(200).optional(),
      role: z.enum(ROLES).optional(),
      approvalStatus: z.enum(['pending', 'approved', 'rejected']).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    }),
  ),
  async (req, res, next) => {
    try {
      const { q, role, approvalStatus, limit, offset } = req.validatedQuery;
      const where = [];
      const params = [];
      if (role) {
        where.push('role = ?');
        params.push(role);
      }
      if (approvalStatus) {
        where.push('approval_status = ?');
        params.push(approvalStatus);
      }
      if (q) {
        where.push('(email ILIKE ? OR display_name ILIKE ?)');
        params.push(`%${q}%`, `%${q}%`);
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

      const total = (await db.get(`SELECT COUNT(*) AS n FROM users ${whereSql}`, ...params)).n;
      const rows = await db.all(
        `SELECT * FROM users ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      );

      res.json({ users: rows.map(publicUser), total, limit, offset });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * PATCH /api/admin/users/:id — edit another account's profile fields and/or
 * role. Changing your OWN role away from admin is refused when you are the
 * only admin account, so this route can never lock every admin out of the
 * admin area at once; restoring admin after that always still works via the
 * CLI script, same as granting the very first one did.
 */
adminRouter.patch(
  '/users/:id',
  validate(
    z.object({
      displayName: z.string().trim().min(1).max(80).optional(),
      role: z.enum(ROLES).optional(),
      skillLevel: z.enum(['beginner', 'intermediate', 'advanced', 'expert']).optional(),
      suspended: z.boolean().optional(),
      approvalStatus: z.enum(['pending', 'approved', 'rejected']).optional(),
    }),
  ),
  async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      const target = await db.get('SELECT * FROM users WHERE id = ?', id);
      if (!target) return res.status(404).json({ error: 'No such user.' });

      const { displayName, role, skillLevel, suspended, approvalStatus } = req.body;

      if (role && role !== target.role) {
        if (target.id === req.user.id && target.role === 'admin' && role !== 'admin') {
          const adminCount = (await db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")).n;
          if (adminCount <= 1) {
            return res.status(400).json({
              error: 'You are the only administrator. Promote another account to admin before stepping down from this one.',
            });
          }
        }
        await db.run('UPDATE users SET role = ? WHERE id = ?', role, id);
        await logActivity(req.user.id, 'admin.role_changed', { target: target.email, from: target.role, to: role });
      }
      if (displayName) {
        await db.run('UPDATE users SET display_name = ? WHERE id = ?', displayName, id);
      }
      if (skillLevel) {
        await db.run('UPDATE users SET skill_level = ?, skill_level_override = 1 WHERE id = ?', skillLevel, id);
      }
      if (suspended !== undefined && suspended !== Boolean(target.suspended)) {
        if (target.id === req.user.id && suspended) {
          return res.status(400).json({ error: 'You cannot suspend your own account.' });
        }
        await db.run('UPDATE users SET suspended = ? WHERE id = ?', suspended ? 1 : 0, id);
        await revokeTokens(id);
        await logActivity(req.user.id, suspended ? 'admin.user_suspended' : 'admin.user_reactivated', { target: target.email });
      }
      if (approvalStatus && approvalStatus !== target.approval_status) {
        await db.run('UPDATE users SET approval_status = ? WHERE id = ?', approvalStatus, id);
        await logActivity(req.user.id, `admin.signup_${approvalStatus}`, { target: target.email });
      }

      res.json({ user: publicUser(await db.get('SELECT * FROM users WHERE id = ?', id)) });
    } catch (err) {
      next(err);
    }
  },
);

/**
 * PATCH /api/admin/users/:id/password — reset another account's password.
 *
 * Unlike the self-service POST /api/profile/password, this does not ask for
 * the account's current password — an admin resetting a locked-out user's
 * password is the whole point of the route, and that user is by definition
 * not the one making this call.
 */
adminRouter.patch(
  '/users/:id/password',
  validate(z.object({ newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(200) })),
  async (req, res, next) => {
   try {
    const id = Number(req.params.id);
    const target = await db.get('SELECT id, email FROM users WHERE id = ?', id);
    if (!target) return res.status(404).json({ error: 'No such user.' });

    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPasswordAsync(req.body.newPassword), id);
    await revokeTokens(id); // whoever held the old password is signed out everywhere
    await logActivity(req.user.id, 'admin.password_reset', { target: target.email });
    res.json({ ok: true });
   } catch (err) {
    next(err);
   }
  },
);

/**
 * GET /api/admin/activity — the platform's audit trail.
 *
 * `activity_log` has been written to by every role-change, password reset,
 * class action and submission-adjacent event since early in the project;
 * this is the first route that reads it back. `detail` is stored as a JSON
 * string (or occasionally a plain string) and is returned parsed where
 * possible, raw otherwise, rather than failing the whole row.
 */
adminRouter.get(
  '/activity',
  validateQuery(
    activityQuerySchema.extend({
      limit: z.coerce.number().int().min(1).max(500).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    }),
  ),
  async (req, res, next) => {
    try {
      const { limit, offset } = req.validatedQuery;
      const { whereSql, params } = activityFilters(req.validatedQuery);

      const total = (await db.get(`SELECT COUNT(*) AS n FROM activity_log a ${whereSql}`, ...params)).n;
      const rows = await db.all(
        `SELECT a.id, a.kind, a.detail, a.created_at, u.display_name, u.email
         FROM activity_log a LEFT JOIN users u ON u.id = a.user_id
         ${whereSql}
         ORDER BY a.id DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      );

      res.json({
        entries: rows.map((r) => {
          let detail = r.detail;
          try {
            detail = JSON.parse(r.detail);
          } catch {
            /* not JSON -- return the raw string */
          }
          return {
            id: r.id,
            kind: r.kind,
            detail,
            createdAt: r.created_at,
            actor: r.display_name ? { displayName: r.display_name, email: r.email } : null,
          };
        }),
        total,
        limit,
        offset,
      });
    } catch (err) {
      next(err);
    }
  },
);
