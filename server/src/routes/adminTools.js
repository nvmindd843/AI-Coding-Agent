import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db, logActivity } from '../db/index.js';
import { hashPasswordAsync, ROLES, revokeTokens } from '../auth/index.js';
import { executionStats } from '../execution/runner.js';
import { validate, validateQuery } from './validate.js';
import { parseCsv, toCsv } from '../util/csv.js';
import { xlsxToRows } from '../util/xlsxImport.js';

/**
 * Admin-only tooling that sits beside the core account routes in admin.js:
 * bulk import/export, approval queue actions, audit-log export, platform
 * health, and database backups. Mounted under requireAuth + requireAdmin.
 */
export const adminToolsRouter = Router();

/* ------------------------------------------------------------------ users */

const userFilters = (q) => {
  const where = [];
  const params = [];
  if (q.role) { where.push('role = ?'); params.push(q.role); }
  if (q.approvalStatus) { where.push('approval_status = ?'); params.push(q.approvalStatus); }
  if (q.q) { where.push('(email ILIKE ? OR display_name ILIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
  return { whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
};

const csvResponse = (res, filename, body) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(body);
};

/** GET /api/admin/users/export.csv — the account list (never password hashes or 2FA secrets). */
adminToolsRouter.get(
  '/users/export.csv',
  validateQuery(z.object({
    q: z.string().trim().max(200).optional(),
    role: z.enum(ROLES).optional(),
    approvalStatus: z.enum(['pending', 'approved', 'rejected']).optional(),
  })),
  async (req, res, next) => {
    try {
      const { whereSql, params } = userFilters(req.validatedQuery);
      const rows = await db.all(
        `SELECT id, email, display_name, role, skill_level, approval_status, suspended, totp_enabled, created_at, last_seen_at FROM users ${whereSql} ORDER BY id`,
        ...params,
      );
      await logActivity(req.user.id, 'admin.users_exported', { count: rows.length });
      csvResponse(res, 'users.csv', toCsv(
        ['id', 'email', 'name', 'role', 'skill_level', 'approval', 'suspended', 'two_factor', 'created_at', 'last_seen_at'],
        rows.map((u) => [u.id, u.email, u.display_name, u.role, u.skill_level, u.approval_status, u.suspended ? 'yes' : 'no', u.totp_enabled ? 'yes' : 'no', u.created_at, u.last_seen_at]),
      ));
    } catch (err) {
      next(err);
    }
  },
);

const MAX_IMPORT_ROWS = 500;
const IMPORT_ROLES = new Set(['student', 'instructor']); // admins are promoted deliberately, not in bulk
const emailOk = z.string().email().max(200);

const tempPassword = () => crypto.randomBytes(9).toString('base64url');

const MAX_XLSX_BYTES = 8 * 1024 * 1024;

/**
 * POST /api/admin/users/import — create accounts from pasted CSV or an
 * uploaded spreadsheet (.xlsx/.xls), typically a student roster.
 *
 * Recognised columns (header row required, matched case-insensitively, order
 * does not matter): email, name, role (optional), password (optional -- a
 * random temporary one is generated and returned ONCE when omitted), and the
 * roster fields srn, roll no, mobile no, division, semester, course. The
 * roster fields are stored as plain descriptive text -- they are not
 * validated against any master list and have no effect on Classes.
 *
 * `dryRun` validates without creating anything.
 */
adminToolsRouter.post(
  '/users/import',
  validate(
    z.object({
      csv: z.string().min(1).max(500_000).optional(),
      xlsxBase64: z.string().min(1).max(Math.ceil((MAX_XLSX_BYTES * 4) / 3) + 16).optional(),
      dryRun: z.boolean().default(false),
      defaultRole: z.enum(['student', 'instructor']).default('student'),
    }).refine((b) => Boolean(b.csv) !== Boolean(b.xlsxBase64), {
      message: 'Provide exactly one of csv or xlsxBase64.',
    }),
  ),
  async (req, res, next) => {
    try {
      let rows;
      if (req.body.xlsxBase64) {
        let buf;
        try {
          buf = Buffer.from(req.body.xlsxBase64, 'base64');
        } catch {
          return res.status(400).json({ error: 'The uploaded file could not be decoded.' });
        }
        if (buf.length > MAX_XLSX_BYTES) return res.status(400).json({ error: 'The spreadsheet is too large (8 MB max).' });
        try {
          rows = xlsxToRows(buf);
        } catch {
          return res.status(400).json({ error: 'That does not look like a valid .xlsx/.xls spreadsheet.' });
        }
      } else {
        rows = parseCsv(req.body.csv);
      }
      if (rows.length < 2) return res.status(400).json({ error: 'The file needs a header row and at least one account.' });

      const header = rows[0].map((h) => h.trim().toLowerCase());
      const col = (...names) => header.findIndex((h) => names.includes(h));
      const iEmail = col('email', 'email id', 'emailid');
      const iName = col('name', 'displayname', 'display_name', 'full name');
      const iRole = col('role');
      const iPass = col('password');
      const iSrn = col('srn');
      const iRoll = col('rollno', 'roll no', 'roll_no', 'roll number');
      const iMobile = col('mobile', 'mobile no', 'mobile_no', 'mobile number', 'phone');
      const iDivision = col('division');
      const iSemester = col('semester');
      const iCourse = col('course');
      if (iEmail < 0 || iName < 0) return res.status(400).json({ error: 'The header row must include "Name" and "Email Id" columns.' });
      if (rows.length - 1 > MAX_IMPORT_ROWS) return res.status(400).json({ error: `At most ${MAX_IMPORT_ROWS} accounts per import.` });

      const needsApproval = (await db.get('SELECT require_signup_approval AS r FROM platform_settings WHERE id = 1')).r;

      const created = [];
      const skipped = [];
      const seen = new Set();
      const cell = (cells, i) => (i >= 0 ? String(cells[i] ?? '').trim() : '');

      for (let r = 1; r < rows.length; r += 1) {
        const line = r + 1; // 1-based, counting the header
        const cells = rows[r];
        const email = cell(cells, iEmail).toLowerCase();
        const name = cell(cells, iName);
        const role = (cell(cells, iRole) || req.body.defaultRole).toLowerCase();
        const given = cell(cells, iPass);
        const srn = cell(cells, iSrn) || null;
        const rollNo = cell(cells, iRoll) || null;
        const mobile = cell(cells, iMobile) || null;
        const division = cell(cells, iDivision) || null;
        const semester = cell(cells, iSemester) || null;
        const course = cell(cells, iCourse) || null;

        const bad = (reason) => skipped.push({ line, email, reason });
        if (!emailOk.safeParse(email).success) { bad('Invalid email address.'); continue; }
        if (!name || name.length > 80) { bad('Name is required (80 characters max).'); continue; }
        if (!IMPORT_ROLES.has(role)) { bad('Role must be student or instructor.'); continue; }
        if (given && given.length < 8) { bad('Password must be at least 8 characters.'); continue; }
        if (mobile && !/^[0-9+()\-\s]{6,20}$/.test(mobile)) { bad('Mobile number looks invalid.'); continue; }
        if (seen.has(email)) { bad('Duplicate of an earlier row in this file.'); continue; }
        seen.add(email);
        if (await db.get('SELECT 1 FROM users WHERE email = ?', email)) { bad('An account with this email already exists.'); continue; }

        const password = given || tempPassword();
        if (!req.body.dryRun) {
          await db.run(
            `INSERT INTO users
               (email, password_hash, display_name, role, approval_status, srn, roll_no, mobile, division, semester, course)
             VALUES (?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, ?)`,
            email,
            await hashPasswordAsync(password),
            name,
            role,
            srn,
            rollNo,
            mobile,
            division,
            semester,
            course,
          );
        }
        created.push({
          line, email, name, role,
          ...(srn ? { srn } : {}), ...(rollNo ? { rollNo } : {}),
          ...(given ? {} : { temporaryPassword: password }),
        });
      }

      if (!req.body.dryRun) {
        await logActivity(req.user.id, 'admin.users_imported', { created: created.length, skipped: skipped.length });
      }
      // Imported accounts are created pre-approved by an administrator, so the
      // sign-up approval gate (for self-registration) does not apply to them.
      res.status(req.body.dryRun ? 200 : 201).json({ dryRun: req.body.dryRun, created, skipped, signupApprovalOn: Boolean(needsApproval) });
    } catch (err) {
      next(err);
    }
  },
);

/** POST /api/admin/users/bulk-approval — decide many pending sign-ups at once. */
adminToolsRouter.post(
  '/users/bulk-approval',
  validate(z.object({ ids: z.array(z.number().int().positive()).min(1).max(500), status: z.enum(['approved', 'rejected']) })),
  async (req, res, next) => {
    try {
      let updated = 0;
      for (const id of new Set(req.body.ids)) {
        const u = await db.get("SELECT id, email FROM users WHERE id = ? AND approval_status = 'pending'", id);
        if (!u) continue;
        await db.run('UPDATE users SET approval_status = ? WHERE id = ?', req.body.status, id);
        await logActivity(req.user.id, `admin.signup_${req.body.status}`, { target: u.email, bulk: true });
        updated += 1;
      }
      res.json({ updated, requested: req.body.ids.length });
    } catch (err) {
      next(err);
    }
  },
);

/** DELETE /api/admin/users/:id/2fa — recover a faculty/admin account that lost its authenticator. */
adminToolsRouter.delete('/users/:id/2fa', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const u = await db.get('SELECT id, email, totp_enabled FROM users WHERE id = ?', id);
    if (!u) return res.status(404).json({ error: 'No such user.' });
    if (!u.totp_enabled) return res.status(409).json({ error: 'Two-factor sign-in is not on for this account.' });
    await db.run(
      'UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_recovery_json = NULL, totp_last_step = 0 WHERE id = ?',
      id,
    );
    await revokeTokens(id);
    await logActivity(req.user.id, 'admin.2fa_reset', { target: u.email });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------- audit log */

export const activityFilters = (q) => {
  const where = [];
  const params = [];
  if (q.kind) { where.push('a.kind ILIKE ?'); params.push(`%${q.kind}%`); }
  if (q.userId) { where.push('a.user_id = ?'); params.push(q.userId); }
  if (q.from) { where.push('a.created_at >= ?'); params.push(`${q.from}T00:00:00.000Z`); }
  if (q.to) { where.push('a.created_at <= ?'); params.push(`${q.to}T23:59:59.999Z`); }
  return { whereSql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
};

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');

export const activityQuerySchema = z.object({
  kind: z.string().trim().max(100).optional(),
  userId: z.coerce.number().int().positive().optional(),
  from: ymd.optional(),
  to: ymd.optional(),
});

/** GET /api/admin/activity/export.csv — the audit trail, same filters as the on-screen log. */
adminToolsRouter.get('/activity/export.csv', validateQuery(activityQuerySchema), async (req, res, next) => {
  try {
    const { whereSql, params } = activityFilters(req.validatedQuery);
    const rows = await db.all(
      `SELECT a.id, a.created_at, a.kind, a.detail, u.display_name, u.email
       FROM activity_log a LEFT JOIN users u ON u.id = a.user_id ${whereSql} ORDER BY a.id DESC LIMIT 50000`,
      ...params,
    );
    await logActivity(req.user.id, 'admin.audit_exported', { count: rows.length, ...req.validatedQuery });
    csvResponse(res, 'audit-log.csv', toCsv(
      ['id', 'time_utc', 'event', 'actor_name', 'actor_email', 'detail'],
      rows.map((r) => [r.id, r.created_at, r.kind, r.display_name ?? '', r.email ?? '', r.detail ?? '']),
    ));
  } catch (err) {
    next(err);
  }
});

/* ---------------------------------------------------------------- health */

const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
const FAULTS = new Set(['Runtime Error', 'Time Limit Exceeded', 'Memory Limit Exceeded', 'Compilation Error']);

/** GET /api/admin/health — execution queue, run times and error rates. */
adminToolsRouter.get('/health', async (req, res, next) => {
  try {
    const [rows, sizeRow, userCountRow] = await Promise.all([
      db.all(
        `SELECT verdict, total_time_ms, to_char(submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:00') AS hour
         FROM submissions WHERE submitted_at >= NOW() - INTERVAL '24 hours'`,
      ),
      db.get('SELECT pg_database_size(current_database()) AS size_bytes'),
      db.get('SELECT COUNT(*) AS n FROM users'),
    ]);

    const times = rows.map((r) => r.total_time_ms).sort((a, b) => a - b);
    const verdicts = {};
    const hourly = new Map();
    for (const r of rows) {
      verdicts[r.verdict] = (verdicts[r.verdict] ?? 0) + 1;
      const h = hourly.get(r.hour) ?? { hour: r.hour, runs: 0, faults: 0 };
      h.runs += 1;
      if (FAULTS.has(r.verdict)) h.faults += 1;
      hourly.set(r.hour, h);
    }
    const faults = rows.filter((r) => FAULTS.has(r.verdict)).length;
    const queue = executionStats();

    res.json({
      generatedAt: new Date().toISOString(),
      queue: { active: queue.active, queued: queue.queued, limit: queue.limit, saturation: queue.limit ? queue.active / queue.limit : 0 },
      last24h: {
        submissions: rows.length,
        avgMs: rows.length ? Math.round(times.reduce((a, b) => a + b, 0) / rows.length) : 0,
        p95Ms: percentile(times, 0.95),
        faultRate: rows.length ? faults / rows.length : 0,
        verdicts,
        hourly: [...hourly.values()].sort((a, b) => a.hour.localeCompare(b.hour)),
      },
      process: { uptimeSeconds: Math.round(process.uptime()), rssMb: Math.round(process.memoryUsage().rss / 1048576), node: process.version },
      database: { sizeBytes: sizeRow.size_bytes ?? 0, users: userCountRow.n, provider: 'PostgreSQL' },
      backups: { managed: true, provider: 'Supabase / PostgreSQL', count: 0, latest: null },
    });
  } catch (err) {
    next(err);
  }
});

/* --------------------------------------------------------------- backups */

const MANAGED_BACKUP_MESSAGE =
  'Database backups and point-in-time recovery are managed by Supabase / PostgreSQL rather than local SQLite file snapshots.';

adminToolsRouter.get('/backups', (req, res) => {
  res.json({
    managed: true,
    provider: 'Supabase / PostgreSQL',
    message: MANAGED_BACKUP_MESSAGE,
    backups: [],
    pendingRestore: null,
    schedule: null,
  });
});

adminToolsRouter.post('/backups', (req, res) => {
  res.status(501).json({ error: MANAGED_BACKUP_MESSAGE, managed: true });
});

adminToolsRouter.delete('/backups/restore-pending', (req, res) => {
  res.status(501).json({ error: MANAGED_BACKUP_MESSAGE, managed: true });
});

adminToolsRouter.delete('/backups/:name', (req, res) => {
  res.status(501).json({ error: MANAGED_BACKUP_MESSAGE, managed: true });
});

adminToolsRouter.post('/backups/:name/restore', (req, res) => {
  res.status(501).json({ error: MANAGED_BACKUP_MESSAGE, managed: true });
});
