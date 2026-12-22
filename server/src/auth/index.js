import { verifyTotp, hashRecoveryCode } from './totp.js';
import { permissionsFor } from './permissions.js';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { db, logActivity } from '../db/index.js';
import { config } from '../config.js';

/**
 * Password hashing uses scrypt from node:crypto — no native dependency, and
 * a per-user random salt. Stored as "<saltHex>:<hashHex>".
 */

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;
const scryptAsync = promisify(crypto.scrypt);

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, KEY_LEN, SCRYPT_PARAMS);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  let actual;
  try {
    actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length, SCRYPT_PARAMS);
  } catch {
    return false;
  }
  // Constant-time comparison; length check first because timingSafeEqual throws
  // on a length mismatch.
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/**
 * Async scrypt for request handlers. The sync versions block the Node event
 * loop for tens of milliseconds per call, so a login flood or a 300-row
 * roster import would freeze every other request; these run on the
 * libuv threadpool instead.
 */
export async function hashPasswordAsync(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LEN, SCRYPT_PARAMS);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function verifyPasswordAsync(password, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  let actual;
  try {
    actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length, SCRYPT_PARAMS);
  } catch {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// Computed once at startup: an unknown email is verified against this, so a
// missing account costs exactly ONE scrypt, the same as a real one, rather
// than hashing a placeholder and then verifying it (two).
const DUMMY_HASH = hashPassword('placeholder-for-unknown-accounts');

export const signToken = (user) =>
  jwt.sign({ sub: String(user.id), email: user.email, tv: user.token_version ?? 0 }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });

/** Whether the platform-wide sign-up approval gate is currently on. */
export async function signupApprovalRequired() {
  const row = await db.get('SELECT require_signup_approval FROM platform_settings WHERE id = 1');
  return Boolean(row?.require_signup_approval);
}

/**
 * @param {object} p
 * @param {boolean} [p.skipApproval] true for accounts an instructor or admin
 *   is vouching for directly (bulk roster import) -- the platform-wide gate
 *   exists to screen OPEN self-registration, not an action an already-
 *   privileged account took on someone else's behalf.
 */
export async function registerUser({ email, password, passwordHash, displayName, skipApproval = false }) {
  const normalised = String(email).trim().toLowerCase();
  const existing = await db.get('SELECT id FROM users WHERE email = ?', normalised);
  if (existing) {
    const err = new Error('An account with that email already exists.');
    err.status = 409;
    throw err;
  }
  const approvalStatus = !skipApproval && (await signupApprovalRequired()) ? 'pending' : 'approved';
  let res;
  try {
    res = await db.run(
      'INSERT INTO users (email, display_name, password_hash, approval_status) VALUES (?, ?, ?, ?) RETURNING *',
      normalised,
      String(displayName).trim(),
      passwordHash ?? hashPassword(password),
      approvalStatus,
    );
  } catch (e) {
    // Two registrations for the same email can both pass the check above; the
    // UNIQUE index stops the second one. Report it as a conflict, not a 500.
    if (e?.code === '23505') {
      const err = new Error('An account with that email already exists.');
      err.status = 409;
      throw err;
    }
    throw e;
  }

  const user = res.rows[0];
  await logActivity(user.id, 'auth.register', { email: normalised, approvalStatus });
  return user;
}

export async function authenticate({ email, password, totpCode }) {
  const normalised = String(email).trim().toLowerCase();
  const user = await db.get('SELECT * FROM users WHERE email = ?', normalised);
  // Always exactly one verification, so a missing account and a wrong password
  // take the same time and don't reveal which emails exist.
  const ok = await verifyPasswordAsync(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    const err = new Error('Incorrect email or password.');
    err.status = 401;
    throw err;
  }
  if (user.approval_status === 'pending') {
    const err = new Error('Your account is awaiting administrator approval.');
    err.status = 403;
    throw err;
  }
  if (user.approval_status === 'rejected') {
    const err = new Error('Your registration was not approved. Contact a platform administrator.');
    err.status = 403;
    throw err;
  }
  if (user.suspended) {
    const err = new Error('This account has been suspended.');
    err.status = 403;
    throw err;
  }
  if (user.totp_enabled) await checkSecondFactor(user, totpCode);
  await db.run('UPDATE users SET last_seen_at = NOW() WHERE id = ?', user.id);
  return user;
}

/**
 * Second factor for accounts that enrolled. The password was already correct
 * by this point, so a missing code is a challenge (the route answers 202,
 * which the login rate limiter does not count), while a WRONG code is a real
 * failure (401, counted).
 */
export async function checkSecondFactor(user, totpCode) {
  if (!totpCode) {
    const err = new Error('Two-factor code required.');
    err.twoFactorRequired = true;
    throw err;
  }
  const fail = () => {
    const err = new Error('That two-factor code is not valid.');
    err.status = 401;
    return err;
  };

  const step = verifyTotp(user.totp_secret, totpCode);
  if (step !== null) {
    // Each code works once: refuse a step at or before the last one accepted.
    if (step <= (user.totp_last_step ?? 0)) throw fail();
    // Consume the step atomically. Two sign-ins racing with the same code
    // both pass the check above; only one can move totp_last_step forward.
    const claimed = await db.run(
      'UPDATE users SET totp_last_step = ? WHERE id = ? AND COALESCE(totp_last_step, 0) < ?',
      step,
      user.id,
      step,
    );
    if (!claimed.changes) throw fail();
    return;
  }

  // Single-use recovery codes, for a lost authenticator.
  const original = user.totp_recovery_json || '[]';
  const hashes = JSON.parse(original);
  const hash = hashRecoveryCode(totpCode);
  const idx = hashes.indexOf(hash);
  if (idx < 0) throw fail();
  hashes.splice(idx, 1);
  // Compare-and-swap on the list that was read, so the same recovery code
  // cannot be spent by two concurrent requests.
  const spent = await db.run(
    'UPDATE users SET totp_recovery_json = ? WHERE id = ? AND COALESCE(totp_recovery_json, ?) = ?',
    JSON.stringify(hashes),
    user.id,
    '[]',
    original,
  );
  if (!spent.changes) throw fail();
}

/** Express middleware: require a valid bearer token. */
export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Authentication required.' });

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
    }

    const user = await db.get('SELECT * FROM users WHERE id = ?', Number(payload.sub));
    if (!user) return res.status(401).json({ error: 'Account no longer exists.' });
    // Checked on every request, not just at login, so suspending an account —
    // or moving it back out of 'approved' — ends an already-open session
    // immediately instead of waiting for its token to expire.
    if (user.suspended) return res.status(403).json({ error: 'This account has been suspended.' });
    if (user.approval_status !== 'approved') {
      return res.status(403).json({ error: 'This account is not approved.' });
    }
    // A password change, admin reset, suspension or "sign out everywhere" bumps
    // token_version, which ends every session issued before it.
    if ((payload.tv ?? 0) !== (user.token_version ?? 0)) {
      return res.status(401).json({ error: 'Your session has ended. Please sign in again.' });
    }

    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

// 'instructor' is the Faculty/Mentor role: the client labels it that way,
// but the stored value is unchanged so every existing route, test and
// CLI invocation that already checks/sets 'instructor' keeps working.
/** Invalidate every token issued so far for this user. */
export async function revokeTokens(userId) {
  await db.run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', userId);
}

export const ROLES = ['student', 'instructor', 'admin'];

/**
 * Express middleware: require the instructor (Faculty/Mentor) role, OR an
 * admin — the platform administrator has every capability any other role
 * has, on top of its own admin-only routes. Must run after requireAuth.
 *
 * The role is read from the database row requireAuth just loaded, not from the
 * token, so granting or revoking it takes effect on the very next request
 * rather than when the token expires.
 */
export function requireInstructor(req, res, next) {
  if (req.user?.role !== 'instructor' && req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'This area is for instructors.' });
  }
  return next();
}

/** Express middleware: require the platform administrator role. */
export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'This area is for platform administrators.' });
  }
  return next();
}

export const publicUser = (user) => ({
  id: user.id,
  email: user.email,
  displayName: user.display_name,
  role: user.role,
  skillLevel: user.skill_level,
  preferredLanguage: user.preferred_language,
  createdAt: user.created_at,
  suspended: Boolean(user.suspended),
  approvalStatus: user.approval_status,
  twoFactorEnabled: Boolean(user.totp_enabled),
  permissions: permissionsFor(user.role),
  leaderboardOptIn: Boolean(user.leaderboard_optin),
  profile: {
    srn: user.srn ?? null,
    rollNo: user.roll_no ?? null,
    mobile: user.mobile ?? null,
    division: user.division ?? null,
    semester: user.semester ?? null,
    course: user.course ?? null,
    department: user.department ?? null,
    designation: user.designation ?? null,
    academicYear: user.academic_year ?? null,
    courseCode: user.course_code ?? null,
    userId: user.external_user_id ?? null,
  },
});
