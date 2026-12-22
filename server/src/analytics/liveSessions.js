import crypto from 'node:crypto';
import { db, logActivity } from '../db/index.js';

/**
 * Live classroom mode.
 *
 * An async timed assignment (see instructorAuthor.js's timedAssignmentFor)
 * gives each student their own clock, starting whenever THEY click Start.
 * A live session is different on purpose: everyone's clock starts at the
 * same instant, the moment the instructor pushes it, which is what an
 * in-class pop quiz actually needs. There is at most one active session
 * per class, so "the live quiz" is unambiguous to anyone looking at the
 * class right now.
 *
 * No submission is ever blocked by a live session ending -- a student can
 * keep practicing the same problem afterwards exactly as before. Only the
 * TALLY is scoped to the session's window (an Accepted submission counts
 * toward "passing" only if it landed between started_at and ends_at), so
 * ending a quiz never permanently changes what a question means to anyone.
 */

const round1 = (n) => Math.round(Number(n) * 10) / 10;

export async function activeSessionForClass(classId) {
  return db.get(
    `SELECT *, (NOW() > ends_at) AS expired FROM live_sessions
     WHERE class_id = ? AND status = 'active' AND NOW() < ends_at
     ORDER BY started_at DESC LIMIT 1`,
    classId,
  );
}

/** The session row (if any), plus whether it has actually timed out yet. */
function withExpiry(row) {
  if (!row) return null;
  const expired = row.expired !== undefined ? Boolean(row.expired) : Date.now() > Date.parse(row.ends_at);
  return { ...row, expired };
}

export async function startLiveSession({ classId, questionId, startedBy, minutes }) {
  const existing = await activeSessionForClass(classId);
  if (existing) {
    const err = new Error('A live session is already running for this class. End it before starting another.');
    err.status = 409;
    throw err;
  }
  const publicId = `LIVE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const res = await db.run(
    `INSERT INTO live_sessions (public_id, class_id, question_id, started_by, ends_at)
     VALUES (?, ?, ?, ?, NOW() + (?::int * INTERVAL '1 minute'))
     RETURNING *, (NOW() > ends_at) AS expired`,
    publicId,
    classId,
    questionId,
    startedBy,
    minutes,
  );
  await logActivity(startedBy, 'class.live_session_started', { classId, questionId, minutes });
  return res.rows[0];
}

export async function endLiveSession({ classId, endedBy }) {
  const session = await activeSessionForClass(classId);
  if (!session) return null;
  const res = await db.run(
    "UPDATE live_sessions SET status = 'ended', ended_at = NOW() WHERE id = ? RETURNING *, (NOW() > ends_at) AS expired",
    session.id,
  );
  await logActivity(endedBy, 'class.live_session_ended', { classId, sessionId: session.public_id });
  return res.rows[0];
}

/**
 * Who has an Accepted submission landing inside the session's window.
 * "Passing" is deliberately scoped to the window -- a submission made
 * before the quiz started, or well after it ended, says nothing about how
 * the class did on THIS pop quiz.
 */
export async function liveSessionTally(session) {
  const rows = await db.all(
    `SELECT u.id, u.display_name, u.email,
            MAX(CASE WHEN s.verdict = 'Accepted'
                      AND s.submitted_at >= ? AND s.submitted_at <= ?
                     THEN 1 ELSE 0 END) AS passed,
            MAX(CASE WHEN s.submitted_at >= ? AND s.submitted_at <= ? THEN 1 ELSE 0 END) AS attempted
     FROM class_members m
     JOIN users u ON u.id = m.user_id
     LEFT JOIN submissions s ON s.user_id = u.id AND s.question_id = ?
     WHERE m.class_id = ?
     GROUP BY u.id
     ORDER BY LOWER(u.display_name)`,
    session.started_at,
    session.ends_at,
    session.started_at,
    session.ends_at,
    session.question_id,
    session.class_id,
  );

  const passing = rows.filter((r) => r.passed).length;
  return {
    total: rows.length,
    passing,
    passRate: rows.length ? round1((passing / rows.length) * 100) : null,
    roster: rows.map((r) => ({
      id: r.id,
      displayName: r.display_name,
      email: r.email,
      passed: Boolean(r.passed),
      attempted: Boolean(r.attempted),
    })),
  };
}

/**
 * Resolve the active live session (if any) that `userId` should see for
 * `questionId` -- i.e. a session in a class they belong to, for exactly
 * this question. Mirrors timedAssignmentFor's shape so the client can
 * treat the two banners similarly.
 */
export async function liveSessionFor(userId, questionId) {
  const row = await db.get(
    `SELECT ls.*, c.public_id AS class_public_id, c.name AS class_name, (NOW() > ls.ends_at) AS expired
     FROM live_sessions ls
     JOIN class_members cm ON cm.class_id = ls.class_id AND cm.user_id = ?
     JOIN classes c ON c.id = ls.class_id
     WHERE ls.question_id = ? AND ls.status = 'active'
     ORDER BY ls.started_at DESC LIMIT 1`,
    userId,
    questionId,
  );
  const withE = withExpiry(row);
  if (!withE) return null;
  return {
    id: withE.public_id,
    classId: withE.class_public_id,
    className: withE.class_name,
    startedAt: withE.started_at,
    endsAt: withE.ends_at,
    expired: withE.expired,
  };
}

/**
 * Public shape for an instructor viewing their own class's session.
 * `questionId` is the question's PUBLIC id -- pass it in rather than
 * looking it up here, since the caller already has the question row in
 * every route that calls this.
 */
export function publicSession(session, questionPublicId) {
  if (!session) return null;
  const withE = withExpiry(session);
  return {
    id: withE.public_id,
    questionId: questionPublicId,
    startedAt: withE.started_at,
    endsAt: withE.ends_at,
    status: withE.status,
    expired: withE.expired,
  };
}
