import crypto from 'node:crypto';
import { EgressStatus, TrackSource } from 'livekit-server-sdk';
import { db, logActivity, transaction } from '../db/index.js';
import { config, proctoringConfigured } from '../config.js';
import { getProvider } from './livekit.js';
import { getStorage } from './storage.js';

/**
 * Live proctoring: rules and records.
 *
 * Shape of the whole thing:
 *   - A faculty member switches proctoring on for ONE exam (a class quiz or a
 *     timed assignment). That creates a `proctor_rooms` row.
 *   - A student consents, connects, and publishes camera + microphone to that
 *     room. The media server (LiveKit) relays it to faculty and records each
 *     track to private storage. This app never touches the media itself.
 *   - The exam will not start until the media server confirms the camera and
 *     microphone really are publishing (confirmStudent), so "I turned it on"
 *     is never taken on the browser's word.
 *   - Everything that happens is written down: sessions, events, recordings,
 *     and (in activity_log) who watched live or opened a recording.
 *
 * Nothing here decides a student is cheating. Events are flags for a person to
 * review; the only automatic consequence is that the exam will not start
 * without a working camera and microphone.
 */

export class ProctorError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const GRACE_MS = 2 * 60 * 1000; // same grace the quiz routes use for a due time

/** Footage and snapshots are kept only when something was flagged, and only this long after the exam. */
export const RETENTION_DAYS = 10;
/** The third counted fault ends the exam. */
export const MAX_FAULTS = 3;
/** A terminated student has this long to ask for a review. */
export const APPEAL_WINDOW_MS = 5 * 60 * 1000;

export const CLIENT_EVENT_TYPES = [
  'camera_lost',
  'camera_restored',
  'mic_lost',
  'mic_restored',
  'permission_revoked',
  'network_offline',
  'network_online',
  'no_face',
  'multiple_faces',
  'left_exam_page',
  'detector_unavailable',
];

/** Event types that deserve a human's attention (they light up the monitor). */
export const FLAG_TYPES = [
  'camera_lost',
  'camera_off',
  'mic_lost',
  'mic_off',
  'permission_revoked',
  'no_face',
  'multiple_faces',
  'disconnected',
  'recording_failed',
  'detector_unavailable',
];

export const consentText = (room) =>
  [
    'Your camera and microphone will be switched on for the whole of this exam.',
    'Your instructor can watch the live video and hear the audio while you sit it.',
    'Your camera and microphone are analysed automatically on your own computer. A missing face, a second face, a covered camera, a phone in view, or talking is counted as a fault. A phone in view or about 5 seconds of talking ends the exam at once; the third other fault ends it too, and your answers so far are handed in.',
    room.record
      ? `Video is not stored while all is well. When a fault is flagged, the short clip around it and a snapshot are saved, kept for ${RETENTION_DAYS} days after the exam, then deleted. Only your instructor and administrators can open them, and each time one is opened, that is logged.`
      : 'Nothing is recorded.',
    'If the exam is ended automatically you can ask your instructor to review it, within 5 minutes. Earphones and smart glasses are not allowed.',
    'Your screen is not captured. If your camera or microphone stops, or you lose connection, that is noted for your instructor to review.',
    'You can only begin the exam once both are working.',
  ];

const requireConfigured = () => {
  if (!proctoringConfigured()) {
    throw new ProctorError(503, 'NOT_CONFIGURED', 'Live proctoring is not set up on this server.');
  }
};

/* ------------------------------------------------------------------ *
 * Finding the exam a request is about
 * ------------------------------------------------------------------ */

const KINDS = ['quiz', 'assignment'];

async function quizScope(publicId) {
  const q = await db.get(
    `SELECT q.id, q.title, q.status, q.due_at, q.time_limit_minutes,
            c.id AS class_id, c.public_id AS class_public_id, c.name AS class_name, c.instructor_id
       FROM class_quizzes q JOIN classes c ON c.id = q.class_id
      WHERE q.public_id = ?`,
    publicId,
  );
  if (!q) return null;
  const due = q.due_at ? new Date(q.due_at).getTime() : null;
  return {
    kind: 'quiz',
    scopeId: q.id,
    title: q.title,
    classId: q.class_id,
    classPublicId: q.class_public_id,
    className: q.class_name,
    instructorId: q.instructor_id,
    minutes: q.time_limit_minutes ?? null,
    windowOpen: q.status === 'open' && (due === null || Date.now() <= due + GRACE_MS),
  };
}

/** A student's own timed assignment: their (single) class that attached it with a clock. */
async function assignmentScopeForStudent(publicId, userId) {
  const row = await db.get(
    `SELECT qn.id AS question_id, qn.title, cp.timed_minutes,
            c.id AS class_id, c.public_id AS class_public_id, c.name AS class_name, c.instructor_id
       FROM questions qn
       JOIN class_problems cp ON cp.question_id = qn.id AND cp.timed_minutes IS NOT NULL
       JOIN classes c ON c.id = cp.class_id
       JOIN class_members cm ON cm.class_id = c.id AND cm.user_id = ?
      WHERE qn.public_id = ?
      ORDER BY cp.added_at ASC LIMIT 1`,
    userId,
    publicId,
  );
  if (!row) return null;
  return {
    kind: 'assignment',
    scopeId: row.question_id,
    title: row.title,
    classId: row.class_id,
    classPublicId: row.class_public_id,
    className: row.class_name,
    instructorId: row.instructor_id,
    minutes: row.timed_minutes,
    windowOpen: true,
  };
}

async function assignmentScopeForClass(publicId, classPublicId) {
  const row = await db.get(
    `SELECT qn.id AS question_id, qn.title, cp.timed_minutes,
            c.id AS class_id, c.public_id AS class_public_id, c.name AS class_name, c.instructor_id
       FROM questions qn
       JOIN class_problems cp ON cp.question_id = qn.id AND cp.timed_minutes IS NOT NULL
       JOIN classes c ON c.id = cp.class_id
      WHERE qn.public_id = ? AND c.public_id = ?`,
    publicId,
    classPublicId,
  );
  if (!row) return null;
  return {
    kind: 'assignment',
    scopeId: row.question_id,
    title: row.title,
    classId: row.class_id,
    classPublicId: row.class_public_id,
    className: row.class_name,
    instructorId: row.instructor_id,
    minutes: row.timed_minutes,
    windowOpen: true,
  };
}

/** The exam as a STUDENT reaches it. Anything they are not part of is "not found". */
export async function scopeForStudent(kind, publicId, userId) {
  if (!KINDS.includes(kind)) throw new ProctorError(404, 'NOT_FOUND', 'Exam not found.');
  const scope = kind === 'quiz' ? await quizScope(publicId) : await assignmentScopeForStudent(publicId, userId);
  if (!scope) throw new ProctorError(404, 'NOT_FOUND', 'Exam not found.');
  const member = await db.get('SELECT 1 AS x FROM class_members WHERE class_id = ? AND user_id = ?', scope.classId, userId);
  if (!member) throw new ProctorError(404, 'NOT_FOUND', 'Exam not found.');
  return scope;
}

/** The exam as FACULTY reach it: the instructor of that class, or an admin. */
export async function scopeForFaculty(kind, publicId, classPublicId, user) {
  if (!KINDS.includes(kind)) throw new ProctorError(404, 'NOT_FOUND', 'Exam not found.');
  let scope;
  if (kind === 'quiz') scope = await quizScope(publicId);
  else {
    if (!classPublicId) throw new ProctorError(400, 'CLASS_REQUIRED', 'Say which class this assignment is in.');
    scope = await assignmentScopeForClass(publicId, classPublicId);
  }
  // Same answer for "does not exist" and "not yours": no probing other classes.
  if (!scope || (user.role !== 'admin' && scope.instructorId !== user.id)) {
    throw new ProctorError(404, 'NOT_FOUND', 'Exam not found.');
  }
  return scope;
}

const findRoom = (scope) =>
  db.get('SELECT * FROM proctor_rooms WHERE class_id = ? AND scope_kind = ? AND scope_id = ?', scope.classId, scope.kind, scope.scopeId);

const roomPublic = (r) => ({
  id: r.public_id,
  enabled: Boolean(r.enabled),
  record: Boolean(r.record),
  maxStudents: r.max_students,
  retentionDays: RETENTION_DAYS,
  endedAt: r.ended_at,
});

/* ------------------------------------------------------------------ *
 * Faculty: switch it on, off, or close it
 * ------------------------------------------------------------------ */

export async function getRoomConfig(scope) {
  const room = await findRoom(scope);
  return {
    configured: proctoringConfigured(),
    maxStudentsLimit: config.proctor.maxStudents,
    defaults: { record: true, retentionDays: RETENTION_DAYS, maxStudents: config.proctor.maxStudents },
    room: room ? roomPublic(room) : null,
  };
}

export async function setRoomConfig({ scope, user, enabled, record, retentionDays, maxStudents }) {
  requireConfigured();
  const existing = await findRoom(scope);
  if (existing?.ended_at) {
    throw new ProctorError(409, 'CLOSED', 'Proctoring for this exam was closed and cannot be changed.');
  }
  const cap = Math.min(maxStudents ?? config.proctor.maxStudents, config.proctor.maxStudents);

  if (!existing) {
    await db.run(
      `INSERT INTO proctor_rooms (public_id, class_id, class_name, scope_kind, scope_id, scope_title, room_name,
                                  enabled, record, max_students, retention_days, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (class_id, scope_kind, scope_id) DO NOTHING`,
      `PR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      scope.classId,
      scope.className,
      scope.kind,
      scope.scopeId,
      scope.title,
      // Unguessable: the room name is the address of the exam, not a label.
      `exam-${crypto.randomBytes(9).toString('hex')}`,
      enabled ? 1 : 0,
      (record ?? true) ? 1 : 0,
      cap,
      RETENTION_DAYS,
      user.id,
    );
  } else {
    // `record` is fixed when the media room is created (first student in), so it
    // cannot be flipped once anyone has joined.
    const anyone = await db.get('SELECT 1 AS x FROM proctor_sessions WHERE room_id = ? LIMIT 1', existing.id);
    if (anyone && record !== undefined && Boolean(record) !== Boolean(existing.record)) {
      throw new ProctorError(409, 'ALREADY_STARTED', 'Students have already joined, so recording cannot be switched now.');
    }
    await db.run(
      `UPDATE proctor_rooms SET enabled = ?, record = ?, max_students = ?, retention_days = ?, updated_at = NOW() WHERE id = ?`,
      enabled === undefined ? existing.enabled : enabled ? 1 : 0,
      record === undefined ? existing.record : record ? 1 : 0,
      maxStudents === undefined ? existing.max_students : cap,
      RETENTION_DAYS,
      existing.id,
    );
  }
  await logActivity(user.id, 'proctor.configured', { kind: scope.kind, scopeId: scope.scopeId, classId: scope.classId, enabled, record, retentionDays });
  return getRoomConfig(scope);
}

/** Close proctoring for good: everyone is disconnected and the media server finalises the files. */
export async function endRoom({ scope, user }) {
  const room = await findRoom(scope);
  if (!room) throw new ProctorError(404, 'NOT_FOUND', 'Proctoring is not set up for this exam.');
  if (room.ended_at) return { ended: true, already: true };
  await transaction(async () => {
    await db.run('UPDATE proctor_rooms SET ended_at = NOW(), updated_at = NOW() WHERE id = ?', room.id);
    await db.run(
      `UPDATE proctor_sessions SET status = 'ended', ended_at = NOW() WHERE room_id = ? AND ended_at IS NULL`,
      room.id,
    );
  });
  try {
    await getProvider().net.deleteRoom(room.room_name);
  } catch (err) {
    // The record says it is over either way; a room that never opened has nothing to delete.
    console.warn('[proctor] deleteRoom:', err.message);
  }
  await logActivity(user.id, 'proctor.room_ended', { roomId: room.public_id });
  return { ended: true };
}

/* ------------------------------------------------------------------ *
 * Student: consent, connect, confirm, leave
 * ------------------------------------------------------------------ */

export async function studentStatus({ scope, userId }) {
  if (!proctoringConfigured()) return { required: false, configured: false };
  const room = await findRoom(scope);
  if (!room || !room.enabled || room.ended_at) return { required: false, configured: true };
  const s = await db.get('SELECT status, confirmed_at FROM proctor_sessions WHERE room_id = ? AND user_id = ?', room.id, userId);
  return {
    required: true,
    configured: true,
    record: Boolean(room.record),
    retentionDays: RETENTION_DAYS,
    detection: true,
    consentVersion: config.proctor.consentVersion,
    consent: consentText(room),
    confirmed: Boolean(s?.confirmed_at) && s.status !== 'ended',
    finished: s?.status === 'ended',
    termination: await terminationFor(room, userId),
  };
}

const ttlFor = (scope) => Math.min(6 * 3600, ((scope.minutes ?? 180) + 15) * 60);

export async function joinStudent({ scope, user, consent, ip, userAgent }) {
  requireConfigured();
  const room = await findRoom(scope);
  if (!room || !room.enabled) throw new ProctorError(404, 'NOT_ENABLED', 'Proctoring is not switched on for this exam.');
  if (room.ended_at) throw new ProctorError(409, 'CLOSED', 'Proctoring for this exam has been closed.');
  if (!scope.windowOpen) throw new ProctorError(409, 'NOT_OPEN', 'This exam is not open.');
  if (consent !== true) throw new ProctorError(400, 'CONSENT_REQUIRED', 'You need to agree before your camera and microphone are used.');

  const identity = `s-${user.id}`;
  const cap = Math.min(room.max_students, config.proctor.maxStudents);

  const session = await transaction(async () => {
    // Serialise joins to one room so two students cannot both take the last seat.
    await db.get('SELECT id FROM proctor_rooms WHERE id = ? FOR UPDATE', room.id);
    const existing = await db.get('SELECT * FROM proctor_sessions WHERE room_id = ? AND user_id = ?', room.id, user.id);
    if (existing?.status === 'ended') {
      throw new ProctorError(409, 'FINISHED', 'You have already finished this exam.');
    }
    if (!existing) {
      // A seat is held by anyone who has not finished, except a connection
      // that was never completed (token issued, never joined, >10 min ago).
      const { n } = await db.get(
        `SELECT COUNT(*) AS n FROM proctor_sessions
          WHERE room_id = ? AND ended_at IS NULL
            AND NOT (status = 'pending' AND token_issued_at < NOW() - INTERVAL '10 minutes')`,
        room.id,
      );
      if (n >= cap) {
        throw new ProctorError(503, 'ROOM_FULL', `This exam room is full (${cap} students). Tell your instructor.`);
      }
    }
    const res = await db.run(
      `INSERT INTO proctor_sessions (room_id, user_id, candidate_name, candidate_email, identity, consent_version,
                                     token_issued_at, join_count, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, NOW(), 1, ?, ?)
       ON CONFLICT (room_id, user_id) DO UPDATE SET
         token_issued_at = NOW(), join_count = proctor_sessions.join_count + 1,
         consent_at = NOW(), consent_version = EXCLUDED.consent_version,
         candidate_name = EXCLUDED.candidate_name, candidate_email = EXCLUDED.candidate_email,
         ip = EXCLUDED.ip, user_agent = EXCLUDED.user_agent
       RETURNING *`,
      room.id,
      user.id,
      user.display_name ?? '',
      user.email ?? '',
      identity,
      config.proctor.consentVersion,
      ip ?? null,
      (userAgent ?? '').slice(0, 300),
    );
    return res.rows[0];
  });

  const provider = getProvider();
  try {
    // 40 spare seats for the faculty watching; the real cap is enforced above.
    await provider.net.createRoom({ roomName: room.room_name, record: Boolean(room.record), maxParticipants: cap + 40 });
  } catch (err) {
    console.error('[proctor] createRoom failed:', err.message);
    throw new ProctorError(502, 'MEDIA_UNAVAILABLE', 'The proctoring service is not reachable right now. Please try again.');
  }
  const token = await provider.studentToken({
    roomName: room.room_name,
    identity,
    // LiveKit shows everyone in a room who else is in it, even to a participant who can't
    // receive their media. Classmates therefore get a generic label, never a real name;
    // the faculty roster maps identities to names from the database, not from LiveKit.
    name: 'Student',
    ttlSeconds: ttlFor(scope),
  });
  return { url: provider.url, token, roomName: room.room_name, identity, sessionId: session.id, record: Boolean(room.record) };
}

/**
 * The step that makes proctoring real: ask the media server -- not the
 * browser -- whether this student is connected with camera AND microphone live.
 */
export async function confirmStudent({ scope, user }) {
  requireConfigured();
  const room = await findRoom(scope);
  if (!room || !room.enabled || room.ended_at) throw new ProctorError(404, 'NOT_ENABLED', 'Proctoring is not switched on for this exam.');
  const session = await db.get('SELECT * FROM proctor_sessions WHERE room_id = ? AND user_id = ?', room.id, user.id);
  if (!session) throw new ProctorError(409, 'NOT_JOINED', 'Connect your camera first.');

  let state;
  try {
    state = await getProvider().net.participantState(room.room_name, session.identity);
  } catch (err) {
    console.error('[proctor] participantState failed:', err.message);
    throw new ProctorError(502, 'MEDIA_UNAVAILABLE', 'The proctoring service is not reachable right now. Please try again.');
  }
  const missing = [];
  if (!state.connected) missing.push('connection');
  else {
    if (!state.camera) missing.push('camera');
    if (!state.microphone) missing.push('microphone');
  }
  if (missing.length) {
    throw new ProctorError(409, 'NOT_READY', `We cannot see your ${missing.join(' and ')} yet.`);
  }
  const firstTime = !session.confirmed_at;
  await db.run(
    `UPDATE proctor_sessions SET confirmed_at = COALESCE(confirmed_at, NOW()), status = 'live', last_seen_at = NOW(),
            first_joined_at = COALESCE(first_joined_at, NOW()) WHERE id = ?`,
    session.id,
  );
  if (firstTime) await addEvent(session.id, 'confirmed', { source: 'server' });
  return { confirmed: true };
}

/**
 * Used by the exam start routes. Returns null when the exam may begin, or the
 * error to send. With no proctoring switched on for the exam it is always null,
 * so exams that do not use proctoring behave exactly as they always did.
 */
export async function proctorRequirement({ kind, scopeId, classId, userId }) {
  const room = await db.get(
    'SELECT * FROM proctor_rooms WHERE class_id = ? AND scope_kind = ? AND scope_id = ?',
    classId,
    kind,
    scopeId,
  );
  if (!room || !room.enabled || room.ended_at) return null;
  const s = await db.get('SELECT status, confirmed_at FROM proctor_sessions WHERE room_id = ? AND user_id = ?', room.id, userId);
  if (s?.status === 'ended') return null; // already finished: nothing left to gate
  if (s?.confirmed_at) return null;
  return {
    status: 409,
    code: 'PROCTOR_REQUIRED',
    message: 'Turn on your camera and microphone to begin this exam.',
  };
}

/**
 * A student finished (submitted, ran out of time, or was ended by the exam's own
 * lockdown): close their proctoring session and disconnect them so they stop
 * being recorded. Called by the exam routes themselves, so it does not depend
 * on the browser remembering to say goodbye. It never throws: finishing an
 * exam must not fail because the media server is having a bad moment.
 */
export async function finishProctoring({ kind, scopeId, userId }) {
  try {
    const open = await db.all(
      `SELECT s.id, s.identity, r.room_name
         FROM proctor_sessions s JOIN proctor_rooms r ON r.id = s.room_id
        WHERE r.scope_kind = ? AND r.scope_id = ? AND s.user_id = ? AND s.status <> 'ended'`,
      kind,
      scopeId,
      userId,
    );
    for (const s of open) {
      await db.run(`UPDATE proctor_sessions SET status = 'ended', ended_at = NOW(), left_at = NOW() WHERE id = ?`, s.id);
      await addEvent(s.id, 'exam_finished', { source: 'server' });
      // Footage is kept RETENTION_DAYS after the exam ends, not after it was recorded.
      await db.run(
        `UPDATE proctor_recordings SET delete_after = NOW() + (? || ' days')::interval WHERE session_id = ? AND deleted_at IS NULL`,
        String(RETENTION_DAYS), s.id,
      );
      if (proctoringConfigured()) {
        getProvider().net.removeParticipant(s.room_name, s.identity).catch(() => {
          /* already gone */
        });
      }
    }
    return open.length;
  } catch (err) {
    console.error('[proctor] finishProctoring failed:', err.message);
    return 0;
  }
}

/** The student's own "I'm done" call (the exam routes also do this themselves). */
export async function leaveStudent({ scope, user }) {
  const room = await findRoom(scope);
  if (!room) return { ended: false };
  const n = await finishProctoring({ kind: scope.kind, scopeId: scope.scopeId, userId: user.id });
  return { ended: n > 0 || Boolean(await db.get(`SELECT 1 AS x FROM proctor_sessions WHERE room_id = ? AND user_id = ? AND status = 'ended'`, room.id, user.id)) };
}

/** Same gate as proctorRequirement, for a timed assignment, found from the question and student alone. */
export async function proctorRequirementForAssignment({ questionId, userId }) {
  const row = await db.get(
    `SELECT cp.class_id FROM class_problems cp
       JOIN class_members cm ON cm.class_id = cp.class_id AND cm.user_id = ?
      WHERE cp.question_id = ? AND cp.timed_minutes IS NOT NULL
      ORDER BY cp.added_at ASC LIMIT 1`,
    userId,
    questionId,
  );
  if (!row) return null;
  return proctorRequirement({ kind: 'assignment', scopeId: questionId, classId: row.class_id, userId });
}

/* ------------------------------------------------------------------ *
 * Events
 * ------------------------------------------------------------------ */

export async function addEvent(sessionId, type, { source = 'client', detail = null, webhookId = null } = {}) {
  const res = await db.run(
    `INSERT INTO proctor_events (session_id, type, source, detail, webhook_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (webhook_id) DO NOTHING RETURNING id`,
    sessionId,
    type,
    source,
    detail == null ? null : typeof detail === 'string' ? detail : JSON.stringify(detail),
    webhookId,
  );
  return res.rows[0]?.id ?? null; // null: a webhook retry we had already recorded
}

export async function recordClientEvent({ scope, user, type, detail }) {
  const room = await findRoom(scope);
  if (!room) throw new ProctorError(404, 'NOT_ENABLED', 'Proctoring is not switched on for this exam.');
  const session = await db.get('SELECT id, status FROM proctor_sessions WHERE room_id = ? AND user_id = ?', room.id, user.id);
  if (!session || session.status === 'ended') return { recorded: false };
  // The same signal repeating within a few seconds is one event.
  const dup = await db.get(
    `SELECT 1 AS x FROM proctor_events WHERE session_id = ? AND type = ? AND source = 'client' AND created_at > NOW() - INTERVAL '3 seconds'`,
    session.id,
    type,
  );
  if (dup) return { recorded: false };
  await addEvent(session.id, type, { detail: detail ? String(detail).slice(0, 300) : null });
  return { recorded: true };
}

/* ------------------------------------------------------------------ *
 * Faculty: the live view and the evidence
 * ------------------------------------------------------------------ */

export async function monitor({ scope }) {
  const room = await findRoom(scope);
  if (!room) return { room: null, students: [], counts: null };

  const students = await db.all(
    `SELECT u.id AS user_id, u.display_name, u.email,
            s.id AS session_id, s.status, s.identity, s.confirmed_at, s.first_joined_at, s.last_seen_at, s.join_count,
            (SELECT COUNT(*) FROM proctor_events e WHERE e.session_id = s.id AND e.type = ANY(?)) AS flags,
            (SELECT e.type FROM proctor_events e WHERE e.session_id = s.id AND e.type = ANY(?) ORDER BY e.id DESC LIMIT 1) AS last_flag,
            s.fault_count, s.detector_seen_at, s.terminated_at, s.terminated_reason,
            (SELECT a.status FROM proctor_appeals a WHERE a.session_id = s.id) AS appeal_status
       FROM class_members cm
       JOIN users u ON u.id = cm.user_id
       LEFT JOIN proctor_sessions s ON s.room_id = ? AND s.user_id = u.id
      WHERE cm.class_id = ?
      ORDER BY u.display_name`,
    FLAG_TYPES,
    FLAG_TYPES,
    room.id,
    scope.classId,
  );

  // The lockdown violations the exam already records, alongside the camera's.
  const lockdown = new Map();
  if (scope.kind === 'quiz') {
    for (const r of await db.all('SELECT user_id, violations FROM class_quiz_attempts WHERE quiz_id = ?', scope.scopeId)) {
      lockdown.set(r.user_id, r.violations ?? 0);
    }
  } else {
    for (const r of await db.all(
      `SELECT aa.user_id, (SELECT COUNT(*) FROM exam_violations ev WHERE ev.exam_token = aa.exam_token) AS n
         FROM assignment_attempts aa WHERE aa.question_id = ?`,
      scope.scopeId,
    )) {
      lockdown.set(r.user_id, r.n ?? 0);
    }
  }

  const rows = students.map((s) => ({
    userId: s.user_id,
    name: s.display_name,
    email: s.email,
    sessionId: s.session_id ?? null,
    identity: s.identity ?? `s-${s.user_id}`,
    status: s.status ?? 'not_joined',
    confirmed: Boolean(s.confirmed_at),
    firstJoinedAt: s.first_joined_at ?? null,
    lastSeenAt: s.last_seen_at ?? null,
    joins: s.join_count ?? 0,
    flags: s.flags ?? 0,
    lastFlag: s.last_flag ?? null,
    lockdownViolations: lockdown.get(s.user_id) ?? 0,
    faults: s.fault_count ?? 0,
    terminated: Boolean(s.terminated_at),
    terminatedReason: s.terminated_reason ?? null,
    appealStatus: s.appeal_status ?? null,
    // Detection runs in the student's browser and checks in often; silence is flagged, never punished.
    detectorSilent: s.status === 'live' && Boolean(s.confirmed_at)
      && (!s.detector_seen_at ? Date.now() - new Date(s.confirmed_at).getTime() > 45_000 : Date.now() - new Date(s.detector_seen_at).getTime() > 45_000),
  }));
  const count = (st) => rows.filter((r) => r.status === st).length;
  return {
    room: roomPublic(room),
    exam: { kind: scope.kind, title: scope.title, className: scope.className },
    students: rows,
    counts: {
      enrolled: rows.length,
      live: count('live'),
      disconnected: count('disconnected'),
      notJoined: count('not_joined'),
      pending: count('pending'),
      finished: count('ended'),
      flagged: rows.filter((r) => r.flags > 0 || r.lockdownViolations > 0 || r.faults > 0).length,
      terminated: rows.filter((r) => r.terminated).length,
      appealsPending: rows.filter((r) => r.appealStatus === 'pending').length,
    },
    // Recordings running right now versus students who should be recorded.
    recording: {
      expected: room.record ? count('live') : 0,
      active: Number((await db.get(
        `SELECT COUNT(DISTINCT rec.session_id) AS n FROM proctor_recordings rec
           JOIN proctor_sessions s ON s.id = rec.session_id
          WHERE s.room_id = ? AND s.status = 'live' AND rec.egress_id LIKE 'browser-%' AND rec.ended_at > NOW() - INTERVAL '150 seconds'`,
        room.id,
      )).n),
    },
  };
}

/** A hidden, subscribe-only token for watching. Issuing one is logged. */
export async function watchToken({ scope, user }) {
  requireConfigured();
  const room = await findRoom(scope);
  // Watching stays possible while the camera requirement is paused: students who
  // are already connected are still there, and still being recorded.
  if (!room) throw new ProctorError(404, 'NOT_ENABLED', 'Proctoring is not switched on for this exam.');
  if (room.ended_at) throw new ProctorError(409, 'CLOSED', 'Proctoring for this exam has been closed.');
  const provider = getProvider();
  try {
    await provider.net.createRoom({
      roomName: room.room_name,
      record: Boolean(room.record),
      maxParticipants: Math.min(room.max_students, config.proctor.maxStudents) + 40,
    });
  } catch (err) {
    console.error('[proctor] createRoom failed:', err.message);
    throw new ProctorError(502, 'MEDIA_UNAVAILABLE', 'The proctoring service is not reachable right now.');
  }
  const identity = `p-${user.id}-${crypto.randomBytes(3).toString('hex')}`;
  const token = await provider.proctorToken({ roomName: room.room_name, identity, name: user.display_name || identity, ttlSeconds: 6 * 3600 });
  await logActivity(user.id, 'proctor.watch_started', { roomId: room.public_id, classId: scope.classId });
  return { url: provider.url, token, roomName: room.room_name };
}

export async function sessionDetail({ scope, sessionId }) {
  const room = await findRoom(scope);
  if (!room) throw new ProctorError(404, 'NOT_FOUND', 'Session not found.');
  const s = await db.get('SELECT * FROM proctor_sessions WHERE id = ? AND room_id = ?', sessionId, room.id);
  if (!s) throw new ProctorError(404, 'NOT_FOUND', 'Session not found.');
  const events = await db.all(
    'SELECT type, source, detail, created_at AS "at" FROM proctor_events WHERE session_id = ? ORDER BY id',
    s.id,
  );
  const faults = await db.all(
    `SELECT id, kind, counted, terminating, detail, occurred_at AS "at", voided_at AS "voidedAt" FROM proctor_faults WHERE session_id = ? ORDER BY occurred_at, id`,
    s.id,
  );
  const recordings = await db.all(
    `SELECT id, track_kind AS "kind", status, started_at AS "startedAt", ended_at AS "endedAt",
            duration_ms AS "durationMs", size_bytes AS "sizeBytes", delete_after AS "deleteAfter", deleted_at AS "deletedAt"
       FROM proctor_recordings WHERE session_id = ? ORDER BY started_at, id`,
    s.id,
  );
  return {
    session: {
      id: s.id,
      name: s.candidate_name,
      email: s.candidate_email,
      status: s.status,
      consentAt: s.consent_at,
      consentVersion: s.consent_version,
      firstJoinedAt: s.first_joined_at,
      lastSeenAt: s.last_seen_at,
      joins: s.join_count,
      ip: s.ip,
    },
    events: events.map((e) => ({ ...e, flagged: FLAG_TYPES.includes(e.type) })),
    faults,
    recordings,
  };
}

/**
 * A short-lived link to one recording. Access is checked against the class the
 * footage belongs to, and every link issued is written to the audit log.
 */
export async function recordingLink({ recordingId, user }) {
  const rec = await db.get(
    `SELECT rec.*, s.user_id AS candidate_id, s.candidate_name, r.public_id AS room_public_id, c.instructor_id
       FROM proctor_recordings rec
       JOIN proctor_sessions s ON s.id = rec.session_id
       JOIN proctor_rooms r ON r.id = s.room_id
       LEFT JOIN classes c ON c.id = r.class_id
      WHERE rec.id = ?`,
    recordingId,
  );
  // Footage whose class was deleted has no owner left: administrators only.
  const allowed = rec && (user.role === 'admin' || (rec.instructor_id != null && rec.instructor_id === user.id));
  if (!allowed) throw new ProctorError(404, 'NOT_FOUND', 'Recording not found.');
  if (rec.deleted_at) throw new ProctorError(410, 'DELETED', 'This recording passed its retention period and was deleted.');
  if (rec.status !== 'complete') throw new ProctorError(409, 'UNAVAILABLE', 'This recording did not finish, so there is nothing to play.');

  const ext = rec.storage_key.match(/\.[a-z0-9]+$/i)?.[0] ?? '';
  const url = await getStorage().signedUrl(rec.storage_key, {
    ttlSeconds: 300,
    filename: `${rec.candidate_name || 'candidate'}-${rec.track_kind}${ext}`.replace(/[^\w.\- ]/g, '_'),
  });
  await logActivity(user.id, 'proctor.recording_viewed', {
    recordingId: rec.id,
    sessionId: rec.session_id,
    room: rec.room_public_id,
    candidateUserId: rec.candidate_id,
  });
  return { url, expiresInSeconds: 300, kind: rec.track_kind };
}

/* ------------------------------------------------------------------ *
 * Media server webhooks
 * ------------------------------------------------------------------ */

const nsToMs = (v) => (v == null ? null : Math.round(Number(v) / 1e6));
const secToDate = (v) => (v ? new Date(Number(v) * 1000) : new Date());

async function sessionForIdentity(roomName, identity) {
  if (!roomName || !identity || !identity.startsWith('s-')) return null; // proctors have no session
  return db.get(
    `SELECT s.*, r.retention_days FROM proctor_sessions s JOIN proctor_rooms r ON r.id = s.room_id
      WHERE r.room_name = ? AND s.identity = ?`,
    roomName,
    identity,
  );
}

/** Work out which candidate and which kind of track a finished recording file belongs to. */
export function parseRecordingPath(filename = '') {
  const identity = filename.match(/\/(s-\d+)\//)?.[1] ?? null;
  const lower = filename.toLowerCase();
  const isAudio = /(microphone|audio|mic)/.test(lower.split('/').pop() ?? '') || /\.(ogg|opus|mp3|m4a|wav)$/.test(lower);
  return { identity, kind: isAudio ? 'audio' : 'video' };
}

export async function handleWebhook(event) {
  const roomName = event.room?.name ?? event.egressInfo?.roomName;
  const identity = event.participant?.identity;

  switch (event.event) {
    case 'participant_joined': {
      const s = await sessionForIdentity(roomName, identity);
      if (!s || s.status === 'ended') return;
      await db.run(
        `UPDATE proctor_sessions SET status = 'live', first_joined_at = COALESCE(first_joined_at, NOW()), last_seen_at = NOW(), left_at = NULL WHERE id = ?`,
        s.id,
      );
      await addEvent(s.id, 'connected', { source: 'server', webhookId: event.id });
      return;
    }
    case 'participant_left': {
      const s = await sessionForIdentity(roomName, identity);
      if (!s || s.status === 'ended') return; // finished or closed on purpose: not a drop
      await db.run(`UPDATE proctor_sessions SET status = 'disconnected', left_at = NOW(), last_seen_at = NOW() WHERE id = ?`, s.id);
      await addEvent(s.id, 'disconnected', { source: 'server', webhookId: event.id });
      return;
    }
    case 'track_published':
    case 'track_unpublished': {
      const s = await sessionForIdentity(roomName, identity);
      if (!s || s.status === 'ended') return;
      const src = event.track?.source;
      const name = src === TrackSource.CAMERA ? 'camera' : src === TrackSource.MICROPHONE ? 'mic' : null;
      if (!name) return;
      await db.run('UPDATE proctor_sessions SET last_seen_at = NOW() WHERE id = ?', s.id);
      // Only the unpublish after the exam began is notable; initial publishes are noise on a timeline.
      if (event.event === 'track_unpublished' && s.confirmed_at && s.status !== 'disconnected') {
        await addEvent(s.id, `${name}_off`, { source: 'server', webhookId: event.id });
      } else if (event.event === 'track_published' && s.confirmed_at) {
        await addEvent(s.id, `${name}_on`, { source: 'server', webhookId: event.id });
      }
      return;
    }
    case 'egress_ended': {
      await recordEgress(event.egressInfo);
      return;
    }
    default:
  }
}

async function recordEgress(info) {
  if (!info) return;
  const files = info.fileResults?.length ? info.fileResults : info.result?.case === 'file' ? [info.result.value] : [];
  const ok = info.status === EgressStatus.EGRESS_COMPLETE;
  const requestPath = info.request?.value?.output?.value?.filepath ?? info.request?.value?.filepath ?? '';
  const filename = files[0]?.filename || requestPath;
  const { identity, kind } = parseRecordingPath(filename);
  const s = await sessionForIdentity(info.roomName, identity);
  if (!s) {
    console.error('[proctor] egress finished but no candidate matches', info.egressId, filename);
    return;
  }
  const startedMs = nsToMs(info.startedAt);
  const endedMs = nsToMs(info.endedAt);
  const days = s.retention_days ?? config.proctor.retentionDays;
  const ended = endedMs ? new Date(endedMs) : new Date();

  if (!ok || !files[0]?.filename) {
    await db.run(
      `INSERT INTO proctor_recordings (session_id, egress_id, track_kind, storage_key, status, started_at, ended_at, error, delete_after)
       VALUES (?, ?, ?, ?, 'failed', ?, ?, ?, ?)
       ON CONFLICT (egress_id) DO NOTHING`,
      s.id,
      info.egressId,
      kind,
      filename || '',
      startedMs ? new Date(startedMs) : null,
      ended,
      String(info.error || `egress ended with status ${info.status}`).slice(0, 500),
      new Date(ended.getTime() + days * 86_400_000),
    );
    await addEvent(s.id, 'recording_failed', { source: 'server', detail: info.error || null });
    return;
  }
  const f = files[0];
  await db.run(
    `INSERT INTO proctor_recordings (session_id, egress_id, track_kind, storage_key, status, started_at, ended_at, duration_ms, size_bytes, delete_after)
     VALUES (?, ?, ?, ?, 'complete', ?, ?, ?, ?, ?)
     ON CONFLICT (egress_id) DO UPDATE SET status = 'complete', storage_key = EXCLUDED.storage_key, ended_at = EXCLUDED.ended_at,
       duration_ms = EXCLUDED.duration_ms, size_bytes = EXCLUDED.size_bytes`,
    s.id,
    info.egressId,
    kind,
    f.filename,
    startedMs ? new Date(startedMs) : null,
    ended,
    nsToMs(f.duration),
    f.size == null ? null : Number(f.size),
    new Date(ended.getTime() + days * 86_400_000),
  );
}

/* ------------------------------------------------------------------ *
 * Retention
 * ------------------------------------------------------------------ */

/**
 * Delete footage past its retention date. The row stays (so the record shows
 * the footage existed and when it was removed); the file does not. A file that
 * fails to delete is left for the next run.
 */
export async function purgeExpired({ limit = 500 } = {}) {
  const due = await db.all(
    `SELECT id, storage_key FROM proctor_recordings r
      WHERE deleted_at IS NULL AND delete_after < NOW()
        AND NOT EXISTS (SELECT 1 FROM proctor_appeals a WHERE a.session_id = r.session_id AND a.status = 'pending')
      ORDER BY delete_after LIMIT ?`,
    limit,
  );
  let deleted = 0;
  let failed = 0;
  const storage = getStorage();
  for (const r of due) {
    try {
      if (r.storage_key) await storage.remove(r.storage_key);
      await db.run(`UPDATE proctor_recordings SET deleted_at = NOW(), status = 'deleted' WHERE id = ?`, r.id);
      deleted += 1;
    } catch (err) {
      failed += 1;
      console.error('[proctor] purge failed for recording', r.id, err.message);
    }
  }
  if (due.length) await logActivity(null, 'proctor.purge', { deleted, failed });
  return { due: due.length, deleted, failed };
}

/** Rooms of a class, newest first, for the faculty overview. */
export async function roomsForClass({ classId }) {
  return db.all(
    `SELECT r.public_id AS id, r.scope_kind AS kind, r.scope_title AS title, r.enabled, r.record, r.ended_at AS "endedAt",
            r.created_at AS "createdAt",
            (SELECT COUNT(*) FROM proctor_sessions s WHERE s.room_id = r.id) AS students,
            (SELECT COUNT(*) FROM proctor_recordings rc JOIN proctor_sessions s ON s.id = rc.session_id
              WHERE s.room_id = r.id AND rc.deleted_at IS NULL AND rc.status = 'complete') AS recordings
       FROM proctor_rooms r WHERE r.class_id = ? ORDER BY r.created_at DESC`,
    classId,
  );
}

/** Store one self-contained recording segment sent by the student's browser. */
export async function saveSegment({ scope, user, body, mime, durationMs, startedAt }) {
  const s = await db.get(
    `SELECT s.id, s.confirmed_at, s.ended_at, r.record, r.retention_days
       FROM proctor_sessions s JOIN proctor_rooms r ON r.id = s.room_id
      WHERE r.class_id = ? AND r.scope_kind = ? AND r.scope_id = ? AND s.user_id = ?`,
    scope.classId, scope.kind, scope.scopeId, user.id,
  );
  // The last segment arrives just after the exam ends.
  if (!s?.record || !s.confirmed_at || (s.ended_at && Date.now() - new Date(s.ended_at).getTime() > 5 * 60_000)) {
    throw new ProctorError(409, 'NOT_RECORDING', 'Nothing is being recorded for this exam.');
  }
  const { n } = await db.get('SELECT COUNT(*) AS n FROM proctor_recordings WHERE session_id = ?', s.id);
  if (Number(n) >= 600) throw new ProctorError(409, 'LIMIT', 'Recording limit reached.');
  // Only footage around a flagged moment is kept. The browser holds a rolling buffer and uploads
  // it when something is flagged; a client that uploads anything else is turned away here.
  if (!(await isFlaggedWindow(s.id, startedAt, durationMs))) {
    throw new ProctorError(409, 'NOT_FLAGGED', 'Nothing was flagged around this clip, so it is not kept.');
  }
  const id = `browser-${s.id}-${startedAt}`;
  const ext = mime === 'video/mp4' ? 'mp4' : 'webm';
  const key = `${config.proctor.storage.prefix}/browser/${s.id}/${startedAt}.${ext}`;
  await getStorage().put(key, body, mime);
  await db.run(
    `INSERT INTO proctor_recordings (session_id, egress_id, track_kind, storage_key, status, started_at, ended_at, duration_ms, size_bytes, delete_after)
     VALUES (?, ?, 'video', ?, 'complete', ?, ?, ?, ?, ?)
     ON CONFLICT (egress_id) DO NOTHING`,
    s.id, id, key, new Date(startedAt), new Date(startedAt + durationMs), durationMs, body.length,
    new Date(Date.now() + RETENTION_DAYS * 86_400_000),
  );
  return { saved: true };
}

/** Is there a counted fault, instant violation or flagged event within 45 s of this clip? */
export async function isFlaggedWindow(sessionId, startedAtMs, durationMs) {
  const from = new Date(startedAtMs - 45_000);
  const to = new Date(startedAtMs + durationMs + 45_000);
  const fault = await db.get(
    'SELECT 1 AS x FROM proctor_faults WHERE session_id = ? AND voided_at IS NULL AND occurred_at BETWEEN ? AND ? LIMIT 1',
    sessionId, from, to,
  );
  if (fault) return true;
  const ev = await db.get(
    'SELECT 1 AS x FROM proctor_events WHERE session_id = ? AND type = ANY(?) AND created_at BETWEEN ? AND ? LIMIT 1',
    sessionId, FLAG_TYPES, from, to,
  );
  return Boolean(ev);
}

/** How a terminated sitting stands for the student: why, and whether an appeal can still be filed. */
export async function terminationFor(room, userId) {
  const s = await db.get(
    `SELECT s.id, s.terminated_at, s.terminated_reason FROM proctor_sessions s WHERE s.room_id = ? AND s.user_id = ?`,
    room.id, userId,
  );
  if (!s?.terminated_at) return null;
  const appeal = await db.get('SELECT status, decision_note AS "note", requested_at AS "requestedAt" FROM proctor_appeals WHERE session_id = ?', s.id);
  const expiresAt = new Date(new Date(s.terminated_at).getTime() + APPEAL_WINDOW_MS);
  return {
    at: s.terminated_at,
    reason: s.terminated_reason,
    appealExpiresAt: expiresAt.toISOString(),
    canAppeal: !appeal && Date.now() <= expiresAt.getTime(),
    appeal: appeal ?? null,
  };
}
