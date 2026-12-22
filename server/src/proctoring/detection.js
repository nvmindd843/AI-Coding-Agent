import { db, logActivity, transaction } from '../db/index.js';
import { getStorage } from './storage.js';
import { config } from '../config.js';
import { terminateQuizAttempt, reinstateQuizAttempt } from '../routes/classQuizzes.js';
import { ProctorError, addEvent, MAX_FAULTS, APPEAL_WINDOW_MS, RETENTION_DAYS } from './service.js';

/**
 * Automatic detection: the rules the server applies to what the student's
 * browser reports, termination, and the appeal that can undo it.
 *
 * The browser watches the camera and microphone and reports a violation only
 * after it has lasted long enough (see client/src/proctor/detectionEngine.js).
 * The SERVER owns the score: it counts the faults, decides when the exam ends
 * and hands the answers in. A browser that says nothing cannot be punished for
 * it (silence is flagged on the monitor); one that lies in the student's
 * favour is the limit of what a browser-side check can do.
 *
 * Quizzes only for now.
 */

/** Counted faults: each adds one; the MAX_FAULTS-th ends the exam. */
export const COUNTED_FAULTS = ['no_face', 'multiple_faces', 'camera_covered'];
/** Instant: a single one ends the exam. */
export const INSTANT_FAULTS = ['phone', 'speech'];
export const FAULT_KINDS = [...COUNTED_FAULTS, ...INSTANT_FAULTS];

const quizOnly = (scope) => {
  if (scope.kind !== 'quiz') {
    throw new ProctorError(409, 'QUIZ_ONLY', 'Automatic detection is only available for quizzes so far.');
  }
};

const roomFor = (scope) =>
  db.get('SELECT * FROM proctor_rooms WHERE class_id = ? AND scope_kind = ? AND scope_id = ?', scope.classId, scope.kind, scope.scopeId);

const sessionFor = (room, userId) => db.get('SELECT * FROM proctor_sessions WHERE room_id = ? AND user_id = ?', room.id, userId);

/** The detector checks in regularly; silence is shown to faculty as "detector not running". */
export async function detectorHeartbeat({ scope, user }) {
  const room = await roomFor(scope);
  if (!room) return { ok: false };
  await db.run(
    `UPDATE proctor_sessions SET detector_seen_at = NOW() WHERE room_id = ? AND user_id = ? AND status <> 'ended'`,
    room.id, user.id,
  );
  return { ok: true };
}

/**
 * A violation the browser has watched persist. Counts it, and ends the exam
 * when the rules say so. Returns the running count, and the student's final
 * view when this report is the one that ended the exam.
 */
export async function reportFault({ scope, user, kind, detail, answers }) {
  quizOnly(scope);
  if (!FAULT_KINDS.includes(kind)) throw new ProctorError(400, 'BAD_FAULT', 'Unknown fault.');
  const room = await roomFor(scope);
  if (!room || !room.enabled || room.ended_at) throw new ProctorError(404, 'NOT_ENABLED', 'Proctoring is not switched on for this exam.');

  const counted = COUNTED_FAULTS.includes(kind);
  const result = await transaction(async () => {
    const s = await db.get('SELECT * FROM proctor_sessions WHERE room_id = ? AND user_id = ? FOR UPDATE', room.id, user.id);
    if (!s || !s.confirmed_at || s.status === 'ended' || s.terminated_at) return { recorded: false };
    // One long episode is one fault; the browser waits for the problem to clear, but a retry must not double count.
    const dup = await db.get(
      `SELECT 1 AS x FROM proctor_faults WHERE session_id = ? AND kind = ? AND voided_at IS NULL AND occurred_at > NOW() - INTERVAL '2 seconds'`,
      s.id, kind,
    );
    if (dup) return { recorded: false, count: s.fault_count };

    const count = counted ? s.fault_count + 1 : s.fault_count;
    const terminating = !counted || count >= MAX_FAULTS;
    const ins = await db.run(
      `INSERT INTO proctor_faults (session_id, kind, counted, terminating, detail) VALUES (?, ?, ?, ?, ?) RETURNING id`,
      s.id, kind, counted ? 1 : 0, terminating ? 1 : 0, detail ? String(detail).slice(0, 300) : null,
    );
    const faultId = ins.rows[0].id;
    await db.run(
      `UPDATE proctor_sessions SET fault_count = ?, last_seen_at = NOW(),
              terminated_at = ${terminating ? 'NOW()' : 'terminated_at'}, terminated_reason = ${terminating ? '?' : 'terminated_reason'} WHERE id = ?`,
      ...(terminating ? [count, kind, s.id] : [count, s.id]),
    );
    return { recorded: true, faultId, count, terminating, sessionId: s.id };
  });
  if (!result.recorded) return { recorded: false, count: result.count ?? 0, max: MAX_FAULTS, terminated: false };

  await addEvent(result.sessionId, kind, { source: 'client', detail: detail ?? null });
  await logActivity(user.id, 'proctor.fault', { kind, faultId: result.faultId, count: result.count, terminating: result.terminating });

  const out = { recorded: true, faultId: result.faultId, kind, count: result.count, max: MAX_FAULTS, faultsLeft: Math.max(0, MAX_FAULTS - result.count), terminated: false };
  if (!result.terminating) return out;

  const ended = await terminateQuizAttempt({ quizId: scope.scopeId, user, answers, reason: 'proctor_ai' });
  return { ...out, terminated: true, reason: kind, view: ended?.view ?? null };
}

/** A still frame saved at the instant of a fault. Small, so it arrives even if the tab is closed. */
export async function saveSnapshot({ scope, user, faultId, body }) {
  quizOnly(scope);
  const room = await roomFor(scope);
  if (!room || !room.record) throw new ProctorError(409, 'NOT_RECORDING', 'Nothing is kept for this exam.');
  const f = await db.get(
    `SELECT f.id, f.session_id, f.created_at FROM proctor_faults f JOIN proctor_sessions s ON s.id = f.session_id
      WHERE f.id = ? AND s.room_id = ? AND s.user_id = ?`,
    faultId, room.id, user.id,
  );
  if (!f || Date.now() - new Date(f.created_at).getTime() > APPEAL_WINDOW_MS) {
    throw new ProctorError(404, 'NOT_FOUND', 'No such fault.');
  }
  const key = `${config.proctor.storage.prefix}/snapshots/${f.session_id}/${f.id}.jpg`;
  await getStorage().put(key, body, 'image/jpeg');
  await db.run(
    `INSERT INTO proctor_recordings (session_id, egress_id, track_kind, storage_key, status, started_at, ended_at, duration_ms, size_bytes, delete_after)
     VALUES (?, ?, 'snapshot', ?, 'complete', ?, ?, 0, ?, ?) ON CONFLICT (egress_id) DO NOTHING`,
    f.session_id, `snap-${f.id}`, key, f.created_at, f.created_at, body.length, new Date(Date.now() + RETENTION_DAYS * 86_400_000),
  );
  return { saved: true };
}

/* ------------------------------------------------------------------ *
 * Appeals
 * ------------------------------------------------------------------ */

/** The student asks faculty to review an automatic termination. One per exam, within 5 minutes. */
export async function requestAppeal({ scope, user, message }) {
  quizOnly(scope);
  const room = await roomFor(scope);
  const s = room && (await sessionFor(room, user.id));
  if (!s?.terminated_at) throw new ProctorError(409, 'NOT_TERMINATED', 'This exam was not ended automatically.');
  if (Date.now() > new Date(s.terminated_at).getTime() + APPEAL_WINDOW_MS) {
    throw new ProctorError(410, 'WINDOW_CLOSED', 'The 5 minutes to ask for a review have passed.');
  }
  const fault = await db.get('SELECT id FROM proctor_faults WHERE session_id = ? AND terminating = 1 AND voided_at IS NULL ORDER BY id DESC LIMIT 1', s.id);
  const ins = await db.run(
    `INSERT INTO proctor_appeals (session_id, fault_id, message) VALUES (?, ?, ?) ON CONFLICT (session_id) DO NOTHING RETURNING id`,
    s.id, fault?.id ?? null, message ? String(message).slice(0, 500) : null,
  );
  if (!ins.rows[0]) throw new ProctorError(409, 'ALREADY_APPEALED', 'You have already asked for a review of this exam.');
  await addEvent(s.id, 'appeal_requested', { source: 'client' });
  await logActivity(user.id, 'proctor.appeal_requested', { sessionId: s.id });
  return { requested: true };
}

/** Faculty: every appeal for this exam, each with the moment that ended it and the clip that covers it. */
export async function listAppeals({ scope }) {
  quizOnly(scope);
  const room = await roomFor(scope);
  if (!room) return { appeals: [] };
  const rows = await db.all(
    `SELECT a.id, a.status, a.message, a.requested_at AS "requestedAt", a.decided_at AS "decidedAt", a.decision_note AS "note",
            s.id AS "sessionId", s.candidate_name AS "name", s.candidate_email AS "email", s.fault_count AS "faultCount",
            f.id AS "faultId", f.kind AS "faultKind", f.occurred_at AS "faultAt"
       FROM proctor_appeals a
       JOIN proctor_sessions s ON s.id = a.session_id
       LEFT JOIN proctor_faults f ON f.id = a.fault_id
      WHERE s.room_id = ? ORDER BY (a.status = 'pending') DESC, a.requested_at DESC`,
    room.id,
  );
  const appeals = [];
  for (const a of rows) {
    const faults = await db.all(
      `SELECT id, kind, counted, terminating, occurred_at AS "at", voided_at AS "voidedAt" FROM proctor_faults WHERE session_id = ? ORDER BY occurred_at, id`,
      a.sessionId,
    );
    const recs = await db.all(
      `SELECT id, track_kind AS "kind", started_at AS "startedAt", ended_at AS "endedAt", deleted_at AS "deletedAt"
         FROM proctor_recordings WHERE session_id = ? AND status = 'complete' ORDER BY started_at, id`,
      a.sessionId,
    );
    const at = a.faultAt ? new Date(a.faultAt).getTime() : null;
    const video = recs.filter((r) => r.kind === 'video' && !r.deletedAt);
    // The clip that holds the moment, opened 10 seconds before it.
    const cover = at && video.find((r) => new Date(r.startedAt).getTime() <= at && at <= new Date(r.endedAt).getTime() + 1000);
    const clip = cover ? { recordingId: cover.id, startSeconds: Math.max(0, Math.round((at - new Date(cover.startedAt).getTime()) / 1000) - 10) } : null;
    appeals.push({
      ...a,
      faults,
      clip,
      snapshots: recs.filter((r) => r.kind === 'snapshot' && !r.deletedAt).map((r) => r.id),
      videos: video.map((r) => r.id),
    });
  }
  return { appeals };
}

/**
 * Faculty decide. Approving puts the student back exactly where they were:
 * answers on screen, the time that was left, the wrongful fault removed.
 * Declining leaves the termination as it was. Either way it is final.
 */
export async function decideAppeal({ scope, user, appealId, approve, note }) {
  quizOnly(scope);
  const room = await roomFor(scope);
  const a = room && (await db.get(
    `SELECT a.*, s.user_id AS candidate_id FROM proctor_appeals a JOIN proctor_sessions s ON s.id = a.session_id WHERE a.id = ? AND s.room_id = ?`,
    appealId, room.id,
  ));
  if (!a) throw new ProctorError(404, 'NOT_FOUND', 'Appeal not found.');
  if (a.status !== 'pending') throw new ProctorError(409, 'DECIDED', 'This appeal has already been decided.');

  await transaction(async () => {
    if (approve) {
      const back = await reinstateQuizAttempt({ quizId: scope.scopeId, userId: a.candidate_id });
      if (!back) throw new ProctorError(409, 'CANNOT_REINSTATE', 'This attempt can no longer be reopened.');
      const f = a.fault_id && (await db.get('SELECT id, counted FROM proctor_faults WHERE id = ?', a.fault_id));
      if (f) {
        await db.run('UPDATE proctor_faults SET voided_at = NOW(), voided_by = ? WHERE id = ?', user.id, f.id);
      }
      // Back to "not connected": the student reconnects their camera and carries on.
      await db.run(
        `UPDATE proctor_sessions SET fault_count = GREATEST(0, fault_count - ?), terminated_at = NULL, terminated_reason = NULL,
                status = 'disconnected', ended_at = NULL, left_at = NOW(), confirmed_at = NULL WHERE id = ?`,
        f?.counted ? 1 : 0, a.session_id,
      );
    }
    await db.run(
      `UPDATE proctor_appeals SET status = ?, decided_by = ?, decided_at = NOW(), decision_note = ? WHERE id = ?`,
      approve ? 'approved' : 'declined', user.id, note ? String(note).slice(0, 500) : null, a.id,
    );
  });
  await addEvent(a.session_id, approve ? 'appeal_approved' : 'appeal_declined', { source: 'server', detail: note ?? null });
  await logActivity(user.id, approve ? 'proctor.appeal_approved' : 'proctor.appeal_declined', { appealId: a.id, sessionId: a.session_id });
  return { decided: true, status: approve ? 'approved' : 'declined' };
}
