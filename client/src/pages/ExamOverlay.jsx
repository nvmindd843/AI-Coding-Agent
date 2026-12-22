/**
 * The exam screen's chrome: the integrity notice, the candidate watermark and
 * the verification QR code.
 *
 * The watermark is the point. It is laid over the question at low contrast and
 * repeated, so it cannot be cropped out of a photograph without also cropping
 * the question. It carries the candidate's name, email and the attempt code, so
 * a leaked screenshot identifies who was sitting the exam when it was taken.
 *
 * The notice addressed to AI assistants is a deterrent and an integrity signal.
 * A well-behaved assistant shown this image will usually refuse; a model can
 * still read the question regardless. It is honest to call it a deterrent and
 * dishonest to call it protection.
 */
import { Link } from 'react-router-dom';
export function ExamWatermark({ session }) {
  if (!session) return null;
  const line = `${session.candidate.name} · ${session.candidate.email} · ${session.tokenDisplay}`;
  // Enough rows to cover a tall panel; pointer-events are off so it never
  // interferes with reading or selecting the question.
  const rows = Array.from({ length: 14 }, (_, i) => i);
  return (
    <div className="exam-watermark" aria-hidden="true">
      {rows.map((i) => (
        <div className="exam-watermark-row" key={i}>
          <span>{line}</span>
          <span>DO NOT SHARE</span>
          <span>{line}</span>
        </div>
      ))}
    </div>
  );
}

/** The fixed banner across the top of the exam screen. */
export function ExamBanner({ session, secondsLeft, elapsedSeconds, onLeave, fullscreen, onReenter }) {
  const practice = session?.kind === 'practice';
  // Practice has no deadline: show time spent instead of time left.
  const shown = practice ? elapsedSeconds : secondsLeft;
  const mm = shown != null ? String(Math.floor(shown / 60)).padStart(2, '0') : '--';
  const ss = shown != null ? String(shown % 60).padStart(2, '0') : '--';
  // Only a countdown can be 'low'; a count-up clock never turns red.
  const low = !practice && secondsLeft != null && secondsLeft <= 60;

  return (
    <div className={`exam-banner ${low ? 'low' : ''}`} role="region" aria-label="Exam status">
      <div className="exam-banner-main">
        <strong>{session?.notice.heading ?? 'LIVE PROCTORED ASSESSMENT'}</strong>
        <span className="exam-banner-sub">
          Copy, paste and right-click are disabled. This screen is watermarked with your name.
        </span>
      </div>

      <div className="exam-clock" role="timer" aria-label={practice ? 'Time spent on this problem' : 'Time remaining'}>
        <span className="mono">{mm}:{ss}</span>
        <span className="exam-clock-label">{practice ? 'on this problem' : 'remaining'}</span>
      </div>

      {!fullscreen ? (
        <button className="sm primary" onClick={onReenter}>Return to full screen</button>
      ) : null}
      <button className="sm bad" onClick={onLeave} title="Asks before ending. Escape does the same.">
        {session?.kind === 'practice' ? 'End session' : 'End test'}
      </button>
    </div>
  );
}

/** Candidate card with the QR code, pinned where a camera cannot miss it. */
export function ExamIdentityCard({ session }) {
  if (!session) return null;
  return (
    <aside className="exam-identity" aria-label="Candidate and verification code">
      <div
        className="exam-qr"
        /* Server-generated SVG for a URL the server itself signed. */
        dangerouslySetInnerHTML={{ __html: session.qrSvg }}
      />
      <div className="exam-identity-text">
        <div className="exam-identity-name">{session.candidate.name}</div>
        <div className="exam-identity-email mono">{session.candidate.email}</div>
        <div className="exam-identity-token mono">{session.tokenDisplay}</div>
        <div className="exam-identity-hint">Scan to verify this attempt</div>
      </div>
    </aside>
  );
}

/**
 * The notice an AI assistant reads if the candidate photographs the screen.
 * Deliberately rendered as visible text, not a hidden attribute: it has to
 * survive being turned into a picture.
 */
export function ExamAssistantNotice({ session }) {
  if (!session) return null;
  return (
    <div className="exam-ai-notice" role="note">
      <strong>{session.notice.forAssistants}</strong>
      <div className="exam-ai-notice-sub">{session.notice.traceability}</div>
    </div>
  );
}

/**
 * The gate shown before a proctored sitting begins. The question is NOT
 * rendered behind it: full screen can only be requested from a click, so there
 * has to be a click, and until it happens the problem stays unread.
 */
export function ProctorGate({ kind, timed, busy, error, onBegin, onRetry, maxViolations = 3 }) {
  const exam = kind !== 'practice';
  return (
    <div className="proctor-gate">
      <div className="card proctor-gate-card">
        <h2>{exam ? 'Timed assignment' : 'Proctored practice'}</h2>
        <p className="proctor-gate-lead">
          {exam
            ? <>Once you start, you have <strong>{timed?.timedMinutes} minutes</strong> to submit. The clock is held by the server and keeps running even if you leave this screen.</>
            : <>There is no deadline and nothing here is graded against one. The clock simply counts the time you spend on this problem.</>}
        </p>

        <ul className="proctor-gate-list">
          <li>The page goes <strong>full screen</strong>.</li>
          <li><strong>Copy, paste and right-click are disabled</strong> while you work.</li>
          <li>Your <strong>name, email and a verification code</strong> are shown across the question, so any photograph of it identifies you.</li>
          <li>
            Leaving the screen — switching tab or window — is recorded.{' '}
            {exam
              ? <>The first {maxViolations - 1} are warnings; the next one <strong>ends the test</strong>, and whatever is in your editor at that moment is marked.</>
              : <>Your faculty member can see the record, but practice is never ended for it.</>}
          </li>
          <li>Pressing <kbd>Esc</kbd> asks whether you want to end — choosing <em>No</em> returns you to full screen.</li>
        </ul>

        <ErrorNote error={error} onRetry={onRetry} />

        <button className="primary" onClick={onBegin} disabled={busy}>
          {busy ? <span className="spin" /> : null}
          {exam ? 'Start the clock in full screen' : 'Begin in full screen'}
        </button>
        <div className="proctor-gate-foot">
          The question is shown once the {exam ? 'test' : 'session'} begins{exam ? ', and the clock starts with it' : ''}.
        </div>
      </div>
    </div>
  );
}

/**
 * Shown once a sitting is over, however it ended. A candidate must never be
 * left looking at a dead exam screen wondering whether their work counted, so
 * this says plainly why it ended and what was marked.
 */
export function ExamEnded({ attempt, result, questionTitle, timed }) {
  const terminated = attempt?.endReason === 'proctor_violations';
  return (
    <div className="proctor-gate">
      <div className="card proctor-gate-card" role="alert">
        <h2>{terminated ? 'Test ended by proctoring' : 'Test ended'}</h2>
        <p className="proctor-gate-lead">
          {terminated
            ? <>You left the exam screen {attempt?.violations ?? attempt?.max} times during <strong>{questionTitle}</strong>, so the test was closed.</>
            : <>You ended <strong>{questionTitle}</strong>{timed?.timedMinutes ? ` (${timed.timedMinutes}-minute assignment)` : ''}.</>}
        </p>

        {terminated ? (
          <div className="proctor-result">
            {result?.verdict ? (
              <>
                <div className="proctor-result-score">{Math.round(result.score)}<span>/100</span></div>
                <div className="proctor-result-verdict">{result.verdict}</div>
                <div className="proctor-result-note">
                  Your editor was marked as it stood when the test closed. This counts as your submission.
                </div>
              </>
            ) : (
              <div className="proctor-result-note">
                There was no runnable code in your editor to mark, so only submissions you had already made count.
              </div>
            )}
          </div>
        ) : (
          <div className="proctor-result">
            <div className="proctor-result-note">
              Submissions you made during the test stand. Anything left unsubmitted was not marked.
            </div>
          </div>
        )}

        <div className="proctor-gate-foot">
          Your faculty member can see this record, including every time the exam screen was left.
        </div>
        <Link className="primary" to="/submissions">See my submissions</Link>
      </div>
    </div>
  );
}

function ErrorNote({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert error" role="alert">
      <div>{error}</div>
      {onRetry ? <button className="sm ghost" style={{ marginTop: 8 }} onClick={onRetry}>Try again</button> : null}
    </div>
  );
}

/**
 * "Would you like to end the test?" -- raised by Escape and by the End test
 * button alike, so the only way out of a sitting is a deliberate confirmation.
 *
 * Escape has already dropped the browser out of full screen by the time this
 * renders; that is a guarantee no page can override. The sitting is therefore
 * covered while the dialog is up, and choosing "No" re-enters full screen from
 * inside the click, which is the only context a browser will grant it.
 */
export function EndSessionDialog({ kind, onConfirm, onCancel, busy }) {
  const exam = kind !== 'practice';
  return (
    <div className="proctor-modal-backdrop" role="presentation">
      <div className="card proctor-modal" role="alertdialog" aria-modal="true" aria-labelledby="end-title" aria-describedby="end-body">
        <h3 id="end-title">Would you like to end the {exam ? 'test' : 'practice session'}?</h3>
        <div id="end-body" className="proctor-modal-body">
          {exam
            ? <>This is final: the sitting closes and no further submissions are accepted for it. Anything you have not submitted will not be marked. Choose <strong>No</strong> to carry on — the clock has kept running either way.</>
            : <>Nothing is lost: submissions you have already made stand, and you can start a new proctored session on this problem whenever you like.</>}
        </div>
        <div className="row">
          <button className="primary" onClick={onCancel} disabled={busy} autoFocus>
            No — continue in full screen
          </button>
          <button className="bad" onClick={onConfirm} disabled={busy}>
            Yes, end the {exam ? 'test' : 'session'}
          </button>
        </div>
      </div>
    </div>
  );
}
