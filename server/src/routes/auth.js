import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import {
  registerUser, authenticate, signToken, publicUser, requireAuth, hashPasswordAsync, revokeTokens,
  verifyPasswordAsync, checkSecondFactor,
} from '../auth/index.js';
import { db, logActivity } from '../db/index.js';
import { generateSecret, otpauthUrl, verifyTotp, generateRecoveryCodes, hashRecoveryCode } from '../auth/totp.js';
import { config } from '../config.js';
import { validate } from './validate.js';

export const authRouter = Router();

// Failed logins only (successful ones don't count), keyed by IP + email so one
// attacker can't lock a victim out from everywhere, and guessing a single
// account is capped at a handful of tries per window.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.rateLimit.maxLoginFailures,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email ?? '').toLowerCase()}`,
  message: { error: 'Too many failed sign-in attempts. Please wait a few minutes and try again.' },
});

// Open registration is throttled per IP in production. Elsewhere it is off:
// the test suite registers hundreds of throwaway accounts from one address.
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: config.rateLimit.maxRegister,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.rateLimit.maxRegister === 0,
  message: { error: 'Too many accounts created from this address. Please try again later.' },
});

const credentials = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
  totpCode: z.string().max(20).optional(),
});

authRouter.post(
  '/register',
  registerLimiter,
  validate(credentials.extend({ displayName: z.string().min(1).max(80) })),
  async (req, res, next) => {
   try {
    if (config.registration === 'closed') {
      return res.status(403).json({
        error: 'Sign-up is closed on this server. Ask your instructor to add you to the class.',
      });
    }
    const passwordHash = await hashPasswordAsync(req.body.password);
    const user = await registerUser({ ...req.body, passwordHash });
    if (user.approval_status === 'pending') {
      // No token: the account exists but cannot sign in until an admin
      // approves it from the admin area, so there is nothing to log this
      // caller into yet.
      return res.status(202).json({
        pending: true,
        message: 'Your account has been created and is awaiting administrator approval. You will be able to sign in once it is approved.',
      });
    }
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
   } catch (err) {
    next(err);
   }
  },
);

authRouter.post('/login', loginLimiter, validate(credentials), async (req, res, next) => {
  try {
    const user = await authenticate(req.body);
    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    // Correct password, second factor still needed: not a failure.
    if (err.twoFactorRequired) return res.status(202).json({ twoFactorRequired: true });
    next(err);
  }
});

const STAFF = new Set(['instructor', 'admin']);
const staffOnly = (req, res, next) =>
  STAFF.has(req.user.role) ? next() : res.status(403).json({ error: 'Two-factor sign-in is available to faculty and administrator accounts.' });

authRouter.get('/2fa/status', requireAuth, (req, res) => {
  const left = JSON.parse(req.user.totp_recovery_json || '[]').length;
  res.json({
    eligible: STAFF.has(req.user.role),
    enabled: Boolean(req.user.totp_enabled),
    recoveryCodesLeft: req.user.totp_enabled ? left : 0,
  });
});

/** Begin enrolment: generate a secret to scan; it is inert until confirmed with a code. */
authRouter.post('/2fa/setup', requireAuth, staffOnly, async (req, res, next) => {
  try {
    if (req.user.totp_enabled) return res.status(409).json({ error: 'Two-factor sign-in is already on. Turn it off first to re-enrol.' });
    const secret = generateSecret();
    await db.run('UPDATE users SET totp_secret = ? WHERE id = ?', secret, req.user.id);
    res.json({ secret, otpauthUrl: otpauthUrl({ secret, email: req.user.email }) });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/2fa/enable', requireAuth, staffOnly, validate(z.object({ code: z.string().min(6).max(12) })), async (req, res, next) => {
  try {
    const u = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
    if (u.totp_enabled) return res.status(409).json({ error: 'Two-factor sign-in is already on.' });
    if (!u.totp_secret) return res.status(400).json({ error: 'Start set-up first.' });
    const step = verifyTotp(u.totp_secret, req.body.code);
    if (step === null) return res.status(400).json({ error: 'That code is not valid. Check the authenticator and try again.' });
    const recoveryCodes = generateRecoveryCodes();
    await db.run(
      'UPDATE users SET totp_enabled = 1, totp_last_step = ?, totp_recovery_json = ? WHERE id = ?',
      step,
      JSON.stringify(recoveryCodes.map(hashRecoveryCode)),
      u.id,
    );
    await logActivity(u.id, 'auth.2fa_enabled', null);
    res.json({ enabled: true, recoveryCodes });
  } catch (err) {
    next(err);
  }
});

/** Turning it off needs the password AND a current code, so a stolen session cannot strip it. */
authRouter.post(
  '/2fa/disable',
  requireAuth,
  validate(z.object({ password: z.string().min(1).max(200), code: z.string().min(6).max(12) })),
  async (req, res, next) => {
    try {
      const u = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
      if (!u.totp_enabled) return res.status(409).json({ error: 'Two-factor sign-in is not on.' });
      if (!(await verifyPasswordAsync(req.body.password, u.password_hash))) {
        return res.status(401).json({ error: 'Incorrect password.' });
      }
      try {
        await checkSecondFactor(u, req.body.code);
      } catch (e) {
        return res.status(e.status ?? 401).json({ error: e.message });
      }
      await db.run(
        'UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_recovery_json = NULL, totp_last_step = 0 WHERE id = ?',
        u.id,
      );
      await logActivity(u.id, 'auth.2fa_disabled', null);
      res.json({ enabled: false });
    } catch (err) {
      next(err);
    }
  },
);

/** POST /api/auth/logout-all — end every session for this account, this one included. */
authRouter.post('/logout-all', requireAuth, async (req, res, next) => {
  try {
    await revokeTokens(req.user.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) });
});
