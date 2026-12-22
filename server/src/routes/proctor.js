import crypto from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { db } from '../db/index.js';
import { config, proctoringConfigured } from '../config.js';
import { requireAuth } from '../auth/index.js';
import { requirePermission } from '../auth/permissions.js';
import { validate } from './validate.js';
import { getProvider } from '../proctoring/livekit.js';
import {
  ProctorError,
  CLIENT_EVENT_TYPES,
  scopeForStudent,
  scopeForFaculty,
  studentStatus,
  joinStudent,
  confirmStudent,
  leaveStudent,
  recordClientEvent,
  getRoomConfig,
  setRoomConfig,
  endRoom,
  monitor,
  watchToken,
  sessionDetail,
  recordingLink,
  handleWebhook,
  purgeExpired,
  roomsForClass,
  saveSegment,
} from '../proctoring/service.js';
import {
  FAULT_KINDS,
  detectorHeartbeat,
  reportFault,
  saveSnapshot,
  requestAppeal,
  listAppeals,
  decideAppeal,
} from '../proctoring/detection.js';

/**
 * /api/proctor/*  -- live proctoring.
 *
 * Student routes:  status, join, confirm, event, leave.
 * Faculty routes:  config, monitor, watch, session, end, recordings, rooms.
 * Machine routes:  webhook (media server), cron/purge (scheduler).
 */
export const proctorRouter = Router();

/** Run a handler and turn a ProctorError into a clean JSON answer. */
const wrap = (fn) => async (req, res, next) => {
  try {
    res.json(await fn(req, res));
  } catch (err) {
    if (err instanceof ProctorError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return next(err);
  }
};

const eventLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many proctoring reports. Slow down.' },
});

// Joining is the expensive call (it touches the media server); a student who is
// retrying a flaky connection still has plenty of room under this.
const joinLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => String(req.user?.id ?? req.ip),
  message: { error: 'Too many connection attempts. Wait a moment and try again.' },
});

const student = [requireAuth, requirePermission('practice')];
const faculty = [requireAuth, requirePermission('proctor_live')];

const classOf = (req) => (typeof req.query.class === 'string' ? req.query.class : undefined);

/* ----------------------------- students ----------------------------- */

proctorRouter.get(
  '/status/:kind/:publicId',
  ...student,
  wrap(async (req) => studentStatus({ scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id), userId: req.user.id })),
);

proctorRouter.post(
  '/join/:kind/:publicId',
  ...student,
  joinLimiter,
  validate(z.object({ consent: z.boolean() })),
  wrap(async (req) =>
    joinStudent({
      scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id),
      user: req.user,
      consent: req.body.consent,
      ip: req.ip,
      userAgent: req.get('user-agent'),
    }),
  ),
);

proctorRouter.post(
  '/confirm/:kind/:publicId',
  ...student,
  joinLimiter,
  wrap(async (req) => confirmStudent({ scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id), user: req.user })),
);

proctorRouter.post(
  '/event/:kind/:publicId',
  ...student,
  eventLimiter,
  validate(z.object({ type: z.enum(CLIENT_EVENT_TYPES), detail: z.string().max(300).optional() })),
  wrap(async (req) =>
    recordClientEvent({
      scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id),
      user: req.user,
      type: req.body.type,
      detail: req.body.detail,
    }),
  ),
);

proctorRouter.post(
  '/leave/:kind/:publicId',
  ...student,
  wrap(async (req) => leaveStudent({ scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id), user: req.user })),
);

proctorRouter.post(
  '/segment/:kind/:publicId',
  ...student,
  eventLimiter,
  express.raw({ type: ['video/webm', 'video/mp4'], limit: '4mb' }),
  wrap(async (req) => {
    const q = z.object({
      started: z.coerce.number().int().positive(),
      ms: z.coerce.number().int().min(0).max(120_000),
    }).safeParse(req.query);
    if (!q.success || !Buffer.isBuffer(req.body) || !req.body.length) throw new ProctorError(400, 'BAD_SEGMENT', 'Bad recording segment.');
    return saveSegment({
      scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id),
      user: req.user,
      body: req.body,
      mime: req.get('content-type').split(';')[0],
      startedAt: q.data.started,
      durationMs: q.data.ms,
    });
  }),
);

/* ------------------------------ faculty ----------------------------- */

const facultyScope = (req) => scopeForFaculty(req.params.kind, req.params.publicId, classOf(req), req.user);

/* ---- automatic detection ---- */

const answersSchema = z.union([
  z.array(z.object({ ordinal: z.number().int().min(1), answer: z.string().max(6000) })).max(10),
  z.array(z.string().max(6000)).max(10),
]);

proctorRouter.post(
  '/fault/:kind/:publicId',
  ...student,
  eventLimiter,
  validate(z.object({ kind: z.enum(FAULT_KINDS), detail: z.string().max(300).optional(), answers: answersSchema.optional() })),
  wrap(async (req) =>
    reportFault({
      scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id),
      user: req.user,
      kind: req.body.kind,
      detail: req.body.detail,
      answers: req.body.answers,
    }),
  ),
);

proctorRouter.post(
  '/snapshot/:kind/:publicId',
  ...student,
  eventLimiter,
  express.raw({ type: 'image/jpeg', limit: '600kb' }),
  wrap(async (req) => {
    const faultId = Number(req.query.fault);
    if (!Number.isInteger(faultId) || !Buffer.isBuffer(req.body) || !req.body.length) throw new ProctorError(400, 'BAD_SNAPSHOT', 'Bad snapshot.');
    return saveSnapshot({ scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id), user: req.user, faultId, body: req.body });
  }),
);

proctorRouter.post(
  '/detector/:kind/:publicId',
  ...student,
  eventLimiter,
  wrap(async (req) => detectorHeartbeat({ scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id), user: req.user })),
);

proctorRouter.post(
  '/appeal/:kind/:publicId',
  ...student,
  validate(z.object({ message: z.string().max(500).optional() })),
  wrap(async (req) => requestAppeal({ scope: await scopeForStudent(req.params.kind, req.params.publicId, req.user.id), user: req.user, message: req.body.message })),
);

proctorRouter.get('/appeals/:kind/:publicId', ...faculty, wrap(async (req) => listAppeals({ scope: await facultyScope(req) })));

proctorRouter.post(
  '/appeals/:kind/:publicId/:appealId/decide',
  ...faculty,
  validate(z.object({ approve: z.boolean(), note: z.string().max(500).optional() })),
  wrap(async (req) =>
    decideAppeal({ scope: await facultyScope(req), user: req.user, appealId: Number(req.params.appealId) || 0, approve: req.body.approve, note: req.body.note }),
  ),
);

proctorRouter.get('/config/:kind/:publicId', ...faculty, wrap(async (req) => getRoomConfig(await facultyScope(req))));

proctorRouter.put(
  '/config/:kind/:publicId',
  ...faculty,
  validate(
    z.object({
      enabled: z.boolean(),
      record: z.boolean().optional(),
      retentionDays: z.number().int().min(1).max(365).optional(),
      maxStudents: z.number().int().min(1).max(config.proctor.maxStudents).optional(),
    }),
  ),
  wrap(async (req) => setRoomConfig({ scope: await facultyScope(req), user: req.user, ...req.body })),
);

proctorRouter.get('/monitor/:kind/:publicId', ...faculty, wrap(async (req) => monitor({ scope: await facultyScope(req) })));

proctorRouter.post('/watch/:kind/:publicId', ...faculty, wrap(async (req) => watchToken({ scope: await facultyScope(req), user: req.user })));

proctorRouter.get(
  '/session/:kind/:publicId/:sessionId',
  ...faculty,
  wrap(async (req) => sessionDetail({ scope: await facultyScope(req), sessionId: Number(req.params.sessionId) || 0 })),
);

proctorRouter.post('/end/:kind/:publicId', ...faculty, wrap(async (req) => endRoom({ scope: await facultyScope(req), user: req.user })));

proctorRouter.get('/recordings/:id/link', ...faculty, wrap(async (req) => recordingLink({ recordingId: Number(req.params.id) || 0, user: req.user })));

proctorRouter.get(
  '/rooms',
  ...faculty,
  wrap(async (req) => {
    const cls = await db.get('SELECT id, instructor_id FROM classes WHERE public_id = ?', classOf(req) ?? '');
    if (!cls || (req.user.role !== 'admin' && cls.instructor_id !== req.user.id)) {
      throw new ProctorError(404, 'NOT_FOUND', 'Class not found.');
    }
    return { configured: proctoringConfigured(), rooms: await roomsForClass({ classId: cls.id }) };
  }),
);

/* --------------------------- machine routes ------------------------- */

const same = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/**
 * Retention sweep. A scheduler (Vercel Cron sends `Authorization: Bearer
 * $CRON_SECRET`) calls this daily; with no CRON_SECRET set the route is off.
 */
proctorRouter.all('/cron/purge', async (req, res, next) => {
  try {
    const secret = config.proctor.cronSecret;
    if (!secret) return res.status(503).json({ error: 'CRON_SECRET is not set.' });
    const given = (req.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, secret)) return res.status(401).json({ error: 'Not authorised.' });
    if (!proctoringConfigured()) return res.json({ due: 0, deleted: 0, failed: 0, note: 'proctoring is not configured' });
    return res.json(await purgeExpired());
  } catch (err) {
    return next(err);
  }
});

/**
 * LiveKit webhook. Mounted in app.js BEFORE the JSON parser with a raw body,
 * because the signature covers the exact bytes LiveKit sent.
 *   401 -> bad signature (never retried usefully)
 *   500 -> our fault; LiveKit retries, and event ids make a repeat harmless.
 */
export async function proctorWebhook(req, res) {
  if (!proctoringConfigured()) return res.status(503).end();
  let event;
  try {
    const body = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body ?? '');
    event = await getProvider().receiveWebhook(body, req.get('authorization'));
  } catch {
    return res.status(401).json({ error: 'Bad webhook signature.' });
  }
  try {
    await handleWebhook(event);
    return res.status(200).end();
  } catch (err) {
    console.error('[proctor] webhook failed:', event?.event, err);
    return res.status(500).end();
  }
}
