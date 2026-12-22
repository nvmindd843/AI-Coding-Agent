import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceDot,
} from 'recharts';
import CodeEditor from '../CodeEditor.jsx';
import { api } from '../api.js';
import { useExamLockdown } from '../exam.jsx';
import { useProctoring } from '../proctor/useProctoring.jsx';

const VIOLATION_LABEL = {
  tab_hidden: 'Leaving this tab was recorded.',
  window_blur: 'Switching away from this window was recorded.',
  fullscreen_lost: 'Leaving full screen was recorded.',
};
import {
  ExamWatermark, ExamBanner, ExamIdentityCard, ExamAssistantNotice, ProctorGate, EndSessionDialog, ExamEnded,
} from './ExamOverlay.jsx';
import { useAuth } from '../auth.jsx';
import {
  Pill, ErrorBox, Empty, ExplainError, TOPIC_LABEL, STATUS_LABEL, verdictTone,
  fmtScore, fmtMs, fmtMemory, CHART,
} from '../ui.jsx';

const DIFFICULTIES = ['easy', 'medium', 'hard'];

const draftKey = (uid, qid, lang) => `aca.draft.${uid}.${qid}.${lang}`;

export default function Practice({ scope = 'practice' }) {
  const { questionId } = useParams();
  const navigate = useNavigate();

  // `scope` is the section the student came from. Generating from Problems
  // returns to /problems/:id, so the sidebar stays on Problems instead of
  // appearing to throw them into Practice.
  const base = scope === 'problems' ? '/problems' : '/practice';

  return questionId ? (
    <Workspace questionId={questionId} key={questionId} />
  ) : (
    <GeneratePanel onReady={(id) => navigate(`${base}/${id}`)} />
  );
}

/* ------------------------------------------------------------------ */
/* Question generation                                                 */
/* ------------------------------------------------------------------ */

function GeneratePanel({ onReady }) {
  const { user } = useAuth();
  const [meta, setMeta] = useState(null);
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [language, setLanguage] = useState(user?.preferredLanguage ?? 'python');
  const [languages, setLanguages] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [recent, setRecent] = useState([]);
  const [health, setHealth] = useState(null);

  useEffect(() => {
    api('/meta').then(setMeta).catch(() => {});
    api('/code/languages').then((r) => setLanguages(r.languages)).catch(() => {});
    api('/questions?limit=8').then((r) => setRecent(r.questions)).catch(() => {});
    api('/health').then(setHealth).catch(() => {});
  }, []);

  // Two modes: with credentials, problems are written on demand; without them,
  // they come from the built-in bank. Both are fully graded the same way.
  const bankMode = health ? !health.model : false;

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api('/questions/generate', {
        method: 'POST',
        body: {
          ...(topic ? { topic } : {}),
          ...(difficulty ? { difficulty } : {}),
          language,
        },
      });
      onReady(res.question.id);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 880 }}>
      <div className="page-head">
        <h1>Practice</h1>
        <p>
          {bankMode
            ? 'Pick a problem to solve. Leave the fields on “Adaptive” and the platform chooses one from your measured performance.'
            : 'Generate a fresh problem. Leave the fields on “Adaptive” and the platform picks a topic and difficulty from your measured performance.'}
        </p>
      </div>

      <ErrorBox error={error} />

      {bankMode ? (
        <div className="alert" style={{ marginBottom: 14 }}>
          Running from the <strong>built-in problem bank</strong>
          {health?.bank ? ` — ${health.bank.available} problems across ${health.bank.topics} topics at
          easy, medium and hard, starting from first-year fundamentals` : ''}. Everything else is
          unchanged: hidden tests, scoring, feedback and adaptive difficulty all work exactly the same.
          <div style={{ color: 'var(--text-faint)', fontSize: 12.5, marginTop: 6 }}>
            Adding an <code>ANTHROPIC_API_KEY</code> to <code>.env</code> switches this to writing
            brand-new problems on demand. It is optional.
          </div>
        </div>
      ) : null}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="grid cols-3">
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="topic">Topic</label>
            <select id="topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">Adaptive — target my weakest topic</option>
              {meta?.topics.map((t) => (
                <option key={t.slug} value={t.slug}>{t.name}</option>
              ))}
            </select>
          </div>

          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="difficulty">Difficulty</label>
            <select id="difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
              <option value="">Adaptive — based on my last score</option>
              {DIFFICULTIES.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="language">Language</label>
            <select id="language" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {languages.map((l) => (
                <option key={l.id} value={l.id} disabled={!l.available}>
                  {l.label}{l.available ? '' : ' — toolchain not installed'}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="row" style={{ marginTop: 16 }}>
          <button className="primary" onClick={generate} disabled={busy}>
            {busy ? <span className="spin" /> : null}
            {busy ? (bankMode ? 'Selecting…' : 'Generating and validating…') : bankMode ? 'Get a problem' : 'Generate question'}
          </button>
          <span style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>
            {busy && !bankMode
              ? 'The reference solution is executed against every generated test before the question is shown. This takes a moment.'
              : 'Every question is validated before it reaches you: its reference solution must run on all tests and reproduce the worked examples exactly.'}
          </span>
        </div>
      </div>

      {recent.length > 0 ? (
        <div className="card">
          <h3>{recent.some((q) => q.attempts > 0) ? 'Continue a previous problem' : 'Available problems'}</h3>
          <table>
            <thead>
              <tr><th>Problem</th><th>Topic</th><th>Difficulty</th><th>Best score</th><th /></tr>
            </thead>
            <tbody>
              {recent.map((q) => (
                <tr key={q.id}>
                  <td><Link to={`/practice/${q.id}`}>{q.title}</Link></td>
                  <td><Pill>{TOPIC_LABEL(q.topic)}</Pill></td>
                  <td><Pill tone={q.difficulty}>{q.difficulty}</Pill></td>
                  <td>{q.bestScore == null ? '—' : fmtScore(q.bestScore)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <Link className="btn sm" to={`/practice/${q.id}`}>Open</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Coding workspace                                                    */
/* ------------------------------------------------------------------ */

function Workspace({ questionId }) {
  const { user } = useAuth();
  const [question, setQuestion] = useState(null);
  const [languages, setLanguages] = useState([]);
  const [limits, setLimits] = useState(null);
  const [language, setLanguage] = useState(user?.preferredLanguage ?? 'python');
  const [code, setCode] = useState('');
  const [runResult, setRunResult] = useState(null);
  const [submitResult, setSubmitResult] = useState(null);
  const [confidence, setConfidence] = useState(0);
  const [busy, setBusy] = useState(null);
  // Shown on the Submit button while a queued submission waits or grades.
  const [gradingStatus, setGradingStatus] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('tests');
  const [customInput, setCustomInput] = useState('');
  const [customResult, setCustomResult] = useState(null);
  const [complexity, setComplexity] = useState(null);
  const [complexityError, setComplexityError] = useState(null);
  const [traceInput, setTraceInput] = useState('');
  const [trace, setTrace] = useState(null);
  const [traceError, setTraceError] = useState(null);
  const [traceStep, setTraceStep] = useState(0);
  const [hints, setHints] = useState({ total: 0, revealed: 0, texts: [] });
  const [hintBusy, setHintBusy] = useState(false);
  const [stats, setStats] = useState(null);
  const [timedAssignment, setTimedAssignment] = useState(null);
  const [resumedTimer, setResumedTimer] = useState(false);
  const [examSession, setExamSession] = useState(null);
  // How the proctored sitting stands, straight from the server, so a reload
  // mid-exam restores the right screen rather than offering a fresh start.
  const [attempt, setAttempt] = useState(null);
  const [finalResult, setFinalResult] = useState(null);
  const [examError, setExamError] = useState(null);
  // Raised by Escape and by End test; the only way out of a sitting.
  const [endPrompt, setEndPrompt] = useState(false);
  const [endBusy, setEndBusy] = useState(false);
  const [startBusy, setStartBusy] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(null);
  const [liveSession, setLiveSession] = useState(null);
  const [liveSecondsLeft, setLiveSecondsLeft] = useState(null);
  const autoSubmitted = useRef(false);
  const loadedFor = useRef(null);

  useEffect(() => {
    api(`/questions/${questionId}`)
      .then((r) => {
        setQuestion(r.question);
        if (r.hints) setHints(r.hints);
        setStats(r.stats ?? null);
        setTimedAssignment(r.timedAssignment ?? null);
        setAttempt(r.examAttempt ?? null);
        // Opening a problem whose clock is already running = resuming after a refresh or crash.
        setResumedTimer(Boolean(r.timedAssignment?.startedAt && !r.timedAssignment.expired));
        setLiveSession(r.liveSession ?? null);
        autoSubmitted.current = false;
      })
      .catch((e) => setError(e.message));
    api('/code/languages')
      .then((r) => {
        setLanguages(r.languages);
        setLimits(r.limits);
      })
      .catch(() => {});
  }, [questionId]);

  const template = useMemo(
    () => languages.find((l) => l.id === language)?.template ?? '',
    [languages, language],
  );

  // Restore a saved draft for this question+language, else start from the template.
  useEffect(() => {
    if (!languages.length) return;
    const key = draftKey(user.id, questionId, language);
    if (loadedFor.current === key) return;
    loadedFor.current = key;
    setCode(localStorage.getItem(key) ?? template);
  }, [questionId, language, languages.length, template, user.id]);

  // Autosave. The key is captured when the save is SCHEDULED (not when the
  // timer fires), an emptied editor is saved too, and anything pending is
  // flushed when the tab is hidden or closed instead of being dropped.
  const pendingSave = useRef(null);
  useEffect(() => {
    const key = loadedFor.current;
    if (!key) return undefined;
    pendingSave.current = { key, code };
    const id = setTimeout(() => {
      localStorage.setItem(key, code);
      pendingSave.current = null;
    }, 400);
    return () => clearTimeout(id);
  }, [code]);
  useEffect(() => {
    const flush = () => {
      if (pendingSave.current) {
        localStorage.setItem(pendingSave.current.key, pendingSave.current.code);
        pendingSave.current = null;
      }
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      flush();
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, []);

  const currentLang = languages.find((l) => l.id === language);
  const canRun = Boolean(currentLang?.available) && code.trim().length > 0 && !busy;
  const timeExpired = Boolean(timedAssignment?.expired);
  // The exam screen runs only while a started attempt is still live.
  const attemptOver = Boolean(attempt?.over);
  const examActive = Boolean(examSession) && !timeExpired && !attemptOver;
  // Escape drops the browser out of full screen -- that cannot be prevented --
  // so it raises the confirmation instead of ending the sitting outright.
  const askToEnd = useCallback(() => setEndPrompt(true), []);
  // Detection, not prevention: fires best-effort, never blocks the student,
  // and its failure is swallowed -- a violation report is evidence, not
  // something the exam screen should ever depend on to function.
  const [violationNotice, setViolationNotice] = useState(null);
  /**
   * The editor's contents, kept on the server during a sitting.
   *
   * This is what "ends the test with the score so far" is graded from: a
   * candidate whose sitting is closed by proctoring never gets to press
   * Submit, so without this there would be nothing to mark.
   */
  const snapshotRef = useRef({ code, language });
  snapshotRef.current = { code, language };
  const pushSnapshot = useCallback(async () => {
    const { code: c, language: l } = snapshotRef.current;
    if (!c?.trim()) return;
    await api(`/questions/${questionId}/exam-snapshot`, { method: 'POST', body: { language: l, code: c } })
      .catch(() => {});
  }, [questionId]);

  useEffect(() => {
    if (!examActive) return undefined;
    pushSnapshot();
    const id = setInterval(pushSnapshot, 20000);
    return () => clearInterval(id);
  }, [examActive, pushSnapshot]);

  // Detection, not prevention: fires best-effort, never blocks the student,
  // and its failure is swallowed -- a violation report is evidence, not
  // something the exam screen should ever depend on to function. Shown to
  // the student too, as the deterrent half of 'detect and log': they know
  // it was recorded, same as the watermark tells them a photo is traceable.
  const onViolation = useCallback(async (type) => {
    setViolationNotice(VIOLATION_LABEL[type] ?? 'That was recorded.');
    try {
      // Push the editor first, so if this is the one that ends the sitting it
      // is graded on what the candidate had written a moment ago, not on an
      // older autosave.
      await pushSnapshot();
      const r = await api(`/questions/${questionId}/exam-violation`, { method: 'POST', body: { type } });
      if (!r?.recorded) return;
      if (r.terminated) {
        setFinalResult({ score: r.finalScore, verdict: r.finalVerdict, submissionId: r.submissionId });
        setAttempt({ over: true, status: 'terminated', endReason: 'proctor_violations', violations: r.count, max: r.max });
        setExamSession(null);
        setEndPrompt(false);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      } else {
        setViolationNotice(
          r.warningsLeft === 1
            ? 'Final warning: leaving the exam screen again will end this test.'
            : `${VIOLATION_LABEL[type] ?? 'That was recorded.'} ${r.warningsLeft} more will end this test.`,
        );
      }
    } catch {
      // Best-effort: a report that cannot be delivered must never break the
      // screen the candidate is working on.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionId]);
  useEffect(() => {
    if (!violationNotice) return undefined;
    const t = setTimeout(() => setViolationNotice(null), 4000);
    return () => clearTimeout(t);
  }, [violationNotice]);
  const { fullscreen, enterFullscreen, blockedHint } = useExamLockdown({
    active: examActive,
    onExit: askToEnd,
    onViolation,
  });

  /**
   * Proctoring belongs to a TIMED ASSIGNMENT -- a sitting with a clock a
   * faculty member set -- and to nothing else.
   *
   * Ordinary practice, whether reached from the Practice page or by picking a
   * problem out of Problems, is not an examination: no full screen, no
   * watermark, no disabled clipboard and no countdown. Gating every problem a
   * student opened made both pages open the same locked exam screen with a
   * blank clock, which is why this is tied to `timedAssignment`.
   *
   * Faculty and administrators are never proctored: they open a problem to
   * preview it, not to sit it.
   */
  const proctored = user?.role === 'student';
  // Live camera + microphone proctoring, when faculty switched it on for this timed assignment.
  const proctor = useProctoring({ kind: 'assignment', publicId: questionId, enabled: proctored && Boolean(timedAssignment), active: examActive });
  // A timed assignment carries a countdown; ordinary practice is proctored
  // the same way but has no deadline, so it counts up instead.
  const sessionKind = timedAssignment ? 'exam' : 'practice';
  // The statement stays hidden until the clock is started, so it cannot be
  // read -- or photographed -- before the sitting begins.
  const gated = proctored && !examActive && !timeExpired && !attemptOver;
  const canSubmit = canRun && !timeExpired;

  const execute = async (kind) => {
    setBusy(kind);
    setError(null);
    setGradingStatus(null);
    if (kind === 'run') setSubmitResult(null);
    try {
      const send = () => api(`/code/${kind}`, {
        method: 'POST',
        body: {
          questionId, language, code,
          // Run and Submit wait their turn in the server's queue.
          async: true,
          ...(kind === 'submit' && confidence ? { confidence } : {}),
        },
      });
      let res;
      // A 503 means the server could not take the request right now (busy
      // runner or database). Try twice more before showing an error.
      for (let attempt = 0; ; attempt += 1) {
        try {
          res = await send();
          break;
        } catch (e) {
          if (e.status !== 503 || attempt >= 2) throw e;
          setGradingStatus('Runner busy, retrying…');
          await new Promise((r) => setTimeout(r, 3000 + Math.random() * 3000));
        }
      }
      // Queued: poll until done. A poll may itself run jobs from the front
      // of the line, so it can take a while to answer.
      if (res.jobId) {
        const started = Date.now();
        while (res.status === 'queued' || res.status === 'running') {
          setGradingStatus(
            res.status === 'queued' && res.ahead > 0
              ? `Queued: ${res.ahead} ahead of you…`
              : kind === 'submit' ? 'Grading…' : 'Running…',
          );
          if (Date.now() - started > 10 * 60 * 1000) throw new Error('Grading is taking too long. Check your submission history in a few minutes.');
          await new Promise((r) => setTimeout(r, 2000));
          try {
            res = { ...res, ...(await api(`/code/jobs/${res.jobId}`)) };
          } catch (e) {
            // A dropped poll is not a failed submission: keep waiting.
            if (e.status === 401 || e.status === 404) throw e;
          }
        }
        if (res.status === 'error') throw new Error(res.error || 'Something went wrong. Please try again.');
      }
      if (kind === 'run') {
        setRunResult(res);
        setTab('tests');
      } else {
        setSubmitResult(res);
        setRunResult(null);
        setTab('result');
        setConfidence(0);
      }
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy(null);
      setGradingStatus(null);
    }
  };
  const executeRef = useRef(execute);
  executeRef.current = execute;


  /**
   * Begin a proctored sitting -- a timed assignment or proctored practice.
   *
   * Must be called straight from a click: `requestFullscreen` is only granted
   * inside a user gesture, so it is awaited here and never moved into an effect.
   */
  const beginSession = async () => {
    setStartBusy(true);
    setError(null);
    setExamError(null);
    const wentFullscreen = await enterFullscreen();
    try {
      // A timed assignment needs its clock started before a session exists.
      if (timedAssignment && !timedAssignment.startedAt) {
        const r = await api(`/questions/${questionId}/start-timer`, { method: 'POST', body: {} });
        setTimedAssignment(r.timedAssignment);
      }
      setExamSession(await api(`/questions/${questionId}/exam-session`, { method: 'POST', body: {} }));
      if (!wentFullscreen) {
        setExamError('This browser refused full screen, so the session is running in a window. Use "Return to full screen" to retry.');
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setStartBusy(false);
    }
  };

  /** "No, continue": the click is the gesture that lets full screen be re-entered. */
  const continueSession = async () => {
    setEndPrompt(false);
    const ok = await enterFullscreen();
    if (!ok) setExamError('Full screen could not be re-entered. Use "Return to full screen" to try again.');
  };

  /** "Yes, end": close the sitting and hand the student back the normal page. */
  const endSession = async () => {
    setEndBusy(true);
    try {
      if (sessionKind === 'practice') {
        // Practice has no attempt to grade or terminate -- just close the
        // sitting so its watermark code stops being live.
        await api(`/questions/${questionId}/exam-session`, { method: 'DELETE' }).catch(() => {});
      } else {
        await pushSnapshot();
        const r = await api(`/questions/${questionId}/exam-end`, { method: 'POST', body: {} }).catch(() => null);
        if (r?.attempt) setAttempt(r.attempt);
      }
    } finally {
      setEndPrompt(false);
      setEndBusy(false);
      setExamSession(null);
      setExamError(null);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
  };

  /**
   * Practice has no deadline, so its clock counts UP from the moment the
   * sitting opened. Anchored on the arrival of the session payload rather
   * than a stored timestamp: it is a "time on this problem" figure, not
   * something anything is graded against.
   */
  useEffect(() => {
    if (sessionKind !== 'practice' || !examSession) {
      setElapsedSeconds(null);
      return undefined;
    }
    const startedAt = Date.now();
    setElapsedSeconds(0);
    const id = setInterval(() => setElapsedSeconds(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(id);
  }, [sessionKind, examSession]);

  // Ticks the visible countdown once a timed assignment has been started,
  // and submits automatically the moment it reaches zero -- the server is
  // still the one actually enforcing the deadline (see POST /code/submit),
  // this just means a student does not have to watch the clock themselves.
  useEffect(() => {
    if (!timedAssignment?.startedAt || timedAssignment.expired) {
      setSecondsLeft(null);
      return undefined;
    }
    // Anchor on the server's own remaining-seconds figure (taken when this
    // response arrived) rather than the device clock, so a wrong laptop clock
    // cannot shorten or extend the window, and a refresh resumes exactly.
    const deadline = timedAssignment.remainingSeconds != null
      ? Date.now() + timedAssignment.remainingSeconds * 1000
      : new Date(`${timedAssignment.deadline.replace(' ', 'T')}Z`).getTime();
    const tick = async () => {
      const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0 && !autoSubmitted.current) {
        autoSubmitted.current = true;
        try {
          // executeRef always points at the execute() from the LATEST render,
          // so this grades what the student typed, not the editor contents
          // from the moment they clicked Start.
          const ok = await executeRef.current('submit');
          if (ok) setTimedAssignment((t) => (t ? { ...t, expired: true } : t));
          else autoSubmitted.current = false; // retry on the next tick
        } catch {
          autoSubmitted.current = false;
        }
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [timedAssignment?.startedAt, timedAssignment?.deadline, timedAssignment?.expired]);

  // Live classroom mode has no per-student "start" and nothing to auto-
  // submit -- the shared deadline is purely informational here, since the
  // tally on the instructor's side is what actually keeps score.
  useEffect(() => {
    if (!liveSession || liveSession.expired) {
      setLiveSecondsLeft(null);
      return undefined;
    }
    const deadline = new Date(`${liveSession.endsAt.replace(' ', 'T')}Z`).getTime();
    const tick = () => setLiveSecondsLeft(Math.max(0, Math.round((deadline - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [liveSession]);

  // Ctrl/Cmd+Enter runs, Ctrl/Cmd+Shift+Enter submits. Monaco does not
  // swallow these, and binding on the window means they work from the editor,
  // the custom-input box, or anywhere else on the page.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (e.shiftKey) { if (canSubmit) execute('submit'); }
      else if (!canRun) return;
      else if (tab === 'custom') runCustom();
      else execute('run');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const runCustom = async () => {
    setBusy('custom');
    setError(null);
    setCustomResult(null);
    try {
      setCustomResult(await api('/code/run-custom', {
        method: 'POST',
        body: { language, code, input: customInput },
      }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const plotComplexity = async () => {
    setBusy('complexity');
    setComplexityError(null);
    setComplexity(null);
    try {
      setComplexity(await api('/code/complexity', {
        method: 'POST',
        body: { questionId, language, code },
      }));
    } catch (e) {
      setComplexityError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const runTrace = async () => {
    setBusy('trace');
    setTraceError(null);
    setTrace(null);
    setTraceStep(0);
    try {
      setTrace(await api('/code/trace', {
        method: 'POST',
        body: { language: 'python', code, input: traceInput },
      }));
    } catch (e) {
      setTraceError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const duplicateNotice = submitResult?.duplicateOf && submitResult.countedAsNewSubmission === false
    ? `Identical to a submission you already made, so it was not counted again. Showing that result.`
    : null;

  const revealHint = async () => {
    setHintBusy(true);
    try {
      setHints(await api(`/questions/${questionId}/hint`, { method: 'POST', body: {} }));
    } catch (e) {
      setError(e.message);
    } finally {
      setHintBusy(false);
    }
  };

  const reset = () => {
    if (!window.confirm('Discard your code and restore the starter template?')) return;
    localStorage.removeItem(draftKey(user.id, questionId, language));
    setCode(template);
    setRunResult(null);
    setSubmitResult(null);
  };

  if (error && !question) {
    return <div className="page"><ErrorBox error={error} /></div>;
  }
  if (!question) {
    return <div className="page"><div className="skeleton" style={{ height: 300 }} /></div>;
  }

  if (proctored && attemptOver) {
    return (
      <ExamEnded
        attempt={attempt}
        // The live result when the sitting has just closed; otherwise what the
        // server recorded, so a reload shows the same outcome.
        result={finalResult ?? (attempt?.finalVerdict ? { score: attempt.finalScore, verdict: attempt.finalVerdict } : null)}
        questionTitle={question.title}
        timed={timedAssignment}
      />
    );
  }

  if (gated) {
    return (
      <>
        <ProctorGate
          kind={sessionKind}
          timed={timedAssignment}
          busy={startBusy}
          error={error || examError}
          onBegin={() => proctor.guard(beginSession)}
          onRetry={() => proctor.guard(beginSession)}
        />
        {proctor.gate}
      </>
    );
  }

  return (
    <div className={`workspace ${examActive ? 'exam-active' : ''} ${endPrompt ? 'session-ending' : ''}`}>
      {proctor.gate}
      {proctor.badge}
      {examActive ? (
        <>
          <ExamBanner
            session={examSession}
            secondsLeft={secondsLeft}
            elapsedSeconds={elapsedSeconds}
            fullscreen={fullscreen}
            onReenter={enterFullscreen}
            onLeave={() => setEndPrompt(true)}
          />
          <ExamIdentityCard session={examSession} />
          {blockedHint ? <div className="exam-toast" role="status">{blockedHint}</div> : null}
          {violationNotice ? <div className="exam-toast exam-toast-violation" role="status">{violationNotice}</div> : null}
          {endPrompt ? (
            <EndSessionDialog
              kind={examSession?.kind}
              busy={endBusy}
              onCancel={continueSession}
              onConfirm={endSession}
            />
          ) : null}
        </>
      ) : null}

      {/* ---------------- left: the problem ---------------- */}
      <section className="panel">
        <div className="panel-head">
          <Pill tone={question.difficulty}>{question.difficulty}</Pill>
          <Pill>{TOPIC_LABEL(question.topic)}</Pill>
          {stats?.solveRate != null ? (
            <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
              {stats.solveRate}% solve rate over {stats.attempted} student{stats.attempted === 1 ? '' : 's'}
            </span>
          ) : null}
          <span className="spacer" />
          <span className="mono" style={{ color: 'var(--text-faint)', fontSize: 12 }}>{question.id}</span>
        </div>

        <div className="panel-body statement">
          {examActive ? <ExamWatermark session={examSession} /> : null}
          {examActive ? <ExamAssistantNotice session={examSession} /> : null}
          {timedAssignment ? <TimedAssignmentBanner timed={timedAssignment} secondsLeft={secondsLeft} resumed={resumedTimer} examActive={examActive} onOpenExam={() => proctor.guard(beginSession)} examError={examError} /> : null}
          {liveSession && !liveSession.expired ? <LiveSessionBanner secondsLeft={liveSecondsLeft} className={liveSession.className} /> : null}

          <h2>{question.title}</h2>
          <p>{question.statement}</p>

          <h4>Input format</h4>
          <p>{question.inputFormat}</p>

          <h4>Output format</h4>
          <p>{question.outputFormat}</p>

          <h4>Constraints</h4>
          <ul>{question.constraints.map((c, i) => <li key={i} className="mono">{c}</li>)}</ul>

          <h4>Examples</h4>
          {question.examples.map((ex, i) => (
            <div className="example" key={i}>
              <div className="ex-head">Example {i + 1}</div>
              <div className="ex-grid">
                <div className="ex-cell">
                  <div className="k">Input</div>
                  <pre>{ex.input}</pre>
                </div>
                <div className="ex-cell">
                  <div className="k">Output</div>
                  <pre>{ex.output}</pre>
                </div>
              </div>
              {ex.explanation ? <div className="ex-note">{ex.explanation}</div> : null}
            </div>
          ))}

          <h4>Expected complexity</h4>
          <p className="mono">
            Time {question.timeComplexity} · Space {question.spaceComplexity}
          </p>

          {question.hintCount > 0 && hints.lockedForTest ? (
            <>
              <h4>Hints</h4>
              <div className="alert" role="note" style={{ fontSize: 12.5 }}>
                Hints are a practice aid and are not available during a timed assignment. They come
                back once the window closes.
              </div>
            </>
          ) : null}

          {question.hintCount > 0 && !hints.lockedForTest ? (
            <>
              <h4>Hints</h4>
              <div className="hints">
                {hints.texts.map((text, i) => (
                  <div className="hint" key={i}>
                    <span className="hint-n">{i + 1}</span>
                    <span>{text}</span>
                  </div>
                ))}

                {hints.revealed < hints.total ? (
                  <div className="row" style={{ marginTop: hints.revealed ? 10 : 2 }}>
                    <button className="sm" onClick={revealHint} disabled={hintBusy}>
                      {hintBusy ? <span className="spin" /> : null}
                      {hints.revealed === 0 ? 'Show a hint' : 'Show the next hint'}
                    </button>
                    <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
                      {hints.revealed === 0
                        ? `${hints.total} hints available, revealed one at a time. Try it yourself first — the struggle is where the learning happens.`
                        : `${hints.total - hints.revealed} of ${hints.total} still hidden.`}
                    </span>
                  </div>
                ) : (
                  <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 10 }}>
                    All {hints.total} hints shown. If it still will not come out, submit what you
                    have — the feedback names which kind of input you are failing, and a worked
                    solution is available from the submission page.
                  </div>
                )}
              </div>
            </>
          ) : null}

          <h4>Evaluation</h4>
          <p style={{ color: 'var(--text-dim)' }}>
            {question.visibleTests.length} sample tests are shown below and can be run freely.
            Submitting also runs {question.hiddenTestCount} hidden tests covering boundary, edge,
            large and stress inputs. Your score is the weighted share of tests you pass.
          </p>
          {limits ? (
            <p style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>
              Limits per test: {fmtMs(limits.timeoutMs)} wall clock, {limits.memoryMb} MB memory.
            </p>
          ) : null}
        </div>
      </section>

      {/* ---------------- right: editor + results ---------------- */}
      <div className="right-stack">
        <section className="panel">
          <div className="panel-head">
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              style={{ width: 'auto', minWidth: 170 }}
            >
              {languages.map((l) => (
                <option key={l.id} value={l.id} disabled={!l.available}>
                  {l.label}{l.available ? '' : ' — unavailable'}
                </option>
              ))}
            </select>

            <span className="spacer" />

            <button className="sm" onClick={reset} disabled={busy}>Reset</button>
            <button
              className="sm" onClick={() => execute('run')} disabled={!canRun}
              title="Run against the sample tests (Ctrl+Enter)"
            >
              {busy === 'run' ? <span className="spin" /> : null} {busy === 'run' && gradingStatus ? gradingStatus : 'Run'}
              <kbd>Ctrl↵</kbd>
            </button>
            <select
              value={confidence}
              onChange={(e) => setConfidence(Number(e.target.value))}
              style={{ width: 'auto', fontSize: 12.5 }}
              title="Optional: how sure are you this passes? Tracked against the real outcome on your Performance page."
            >
              <option value={0}>Confidence (optional)</option>
              <option value={1}>1 — not sure at all</option>
              <option value={2}>2 — unsure</option>
              <option value={3}>3 — somewhat sure</option>
              <option value={4}>4 — confident</option>
              <option value={5}>5 — certain</option>
            </select>
            <button
              className="sm ok" onClick={() => execute('submit')} disabled={!canSubmit}
              title={timeExpired ? 'Time is up for this timed assignment.' : 'Submit for grading against the full hidden suite (Ctrl+Shift+Enter)'}
            >
              {busy === 'submit' ? <span className="spin" /> : null} {busy === 'submit' && gradingStatus ? gradingStatus : 'Submit'}
              <kbd>Ctrl⇧↵</kbd>
            </button>
          </div>

          {!currentLang?.available ? (
            <div style={{ padding: 12 }}>
              <div className="alert warn">
                {currentLang?.label ?? language} is not available on this server — its toolchain is
                not installed. Pick another language.
              </div>
            </div>
          ) : null}

          <div className="editor-wrap">
            <CodeEditor
              language={currentLang?.monaco ?? 'plaintext'}
              value={code}
              onChange={(v) => setCode(v ?? '')}
              options={examActive ? { contextmenu: false, dragAndDrop: false } : undefined}
            />
          </div>
        </section>

        <section className="panel" style={{ maxHeight: '46vh' }}>
          <div className="panel-head">
            <button className={`tab ${tab === 'tests' ? 'active' : ''}`} onClick={() => setTab('tests')}>
              Sample tests
            </button>
            <button className={`tab ${tab === 'custom' ? 'active' : ''}`} onClick={() => setTab('custom')}>
              My own input
            </button>
            <button className={`tab ${tab === 'complexity' ? 'active' : ''}`} onClick={() => setTab('complexity')}>
              Complexity
            </button>
            <button className={`tab ${tab === 'trace' ? 'active' : ''}`} onClick={() => setTab('trace')}>
              Trace
            </button>
            <button className={`tab ${tab === 'result' ? 'active' : ''}`} onClick={() => setTab('result')}>
              Submission result
            </button>
          </div>

          <div className="panel-body">
            <ErrorBox error={error} />
            {duplicateNotice && tab === 'result' ? (
              <div className="alert" role="status" style={{ fontSize: 12.5 }}>{duplicateNotice}</div>
            ) : null}
            {tab === 'tests' ? (
              <RunPanel result={runResult} question={question} />
            ) : tab === 'custom' ? (
              <CustomPanel
                input={customInput}
                setInput={setCustomInput}
                result={customResult}
                busy={busy === 'custom'}
                onRun={runCustom}
                canRun={canRun}
              />
            ) : tab === 'complexity' ? (
              <ComplexityPanel
                result={complexity}
                error={complexityError}
                busy={busy === 'complexity'}
                onRun={plotComplexity}
                canRun={canRun}
                expected={question.timeComplexity}
              />
            ) : tab === 'trace' ? (
              <TracePanel
                code={code}
                language={language}
                input={traceInput}
                setInput={setTraceInput}
                result={trace}
                error={traceError}
                busy={busy === 'trace'}
                onRun={runTrace}
                canRun={canRun}
                step={traceStep}
                setStep={setTraceStep}
              />
            ) : (
              <SubmitPanel result={submitResult} />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

const OUTCOME = {
  ok: { tone: 'ok', label: 'Ran successfully' },
  runtime_error: { tone: 'bad', label: 'Runtime error' },
  compile_error: { tone: 'bad', label: 'Did not compile' },
  timeout: { tone: 'bad', label: 'Timed out' },
  memory: { tone: 'bad', label: 'Out of memory' },
  output_limit: { tone: 'bad', label: 'Printed too much output' },
};

/**
 * Scratchpad: run the program on input the student types.
 *
 * Nothing here says "correct" or "wrong" — there is no expected output to
 * compare against, and implying otherwise would be a lie. It reports what the
 * program printed and how it ended, which is what you need when the sample
 * tests pass and something else does not.
 */
function CustomPanel({ input, setInput, result, busy, onRun, canRun }) {
  const outcome = result ? (OUTCOME[result.outcome] ?? { tone: 'bad', label: result.outcome }) : null;

  return (
    <div>
      <p style={{ color: 'var(--text-dim)', marginTop: 0 }}>
        Type any input and run your program on it. This is for working things out — nothing is
        compared, scored or recorded. The time and memory limits are the same as the real ones.
      </p>

      <div className="field">
        <label htmlFor="custom-input">Input (sent to your program as stdin)</label>
        <textarea
          id="custom-input"
          className="mono"
          rows={5}
          spellCheck={false}
          value={input}
          placeholder={'6 7'}
          onChange={(e) => setInput(e.target.value)}
        />
      </div>

      <div className="row" style={{ marginBottom: 12 }}>
        <button className="sm primary" onClick={onRun} disabled={!canRun || busy}>
          {busy ? <span className="spin" /> : null}
          Run with this input
        </button>
        {input ? (
          <button className="sm ghost" onClick={() => setInput('')} disabled={busy}>Clear</button>
        ) : null}
      </div>

      {result ? (
        <>
          <div className="row" style={{ marginBottom: 8 }}>
            <Pill tone={outcome.tone}>{outcome.label}</Pill>
            {result.compiled ? (
              <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
                {fmtMs(result.timeMs)}
                {result.memoryKb > 0 ? ` · ${fmtMemory(result.memoryKb)}` : ''}
                {result.exitCode != null ? ` · exit code ${result.exitCode}` : ''}
              </span>
            ) : null}
          </div>

          {result.compileOutput ? (
            <div className="example">
              <div className="ex-head">Compiler message</div>
              <pre>{result.compileOutput}</pre>
            </div>
          ) : null}

          {result.compiled ? (
            <div className="example">
              <div className="ex-head">Your output</div>
              <pre>{result.stdout || '(nothing printed)'}</pre>
            </div>
          ) : null}

          {result.stderr ? (
            <div className="example">
              <div className="ex-head">Error output</div>
              <pre>{result.stderr}</pre>
            </div>
          ) : null}

          <ExplainError e={result.errorExplanation} />

          {result.outcome === 'timeout' ? (
            <div className="alert warn" style={{ marginBottom: 0 }}>
              The program was still running when the time limit was reached. That usually means a
              loop never finishes — check that whatever the loop tests on actually changes inside it.
            </div>
          ) : null}
          {result.truncated ? (
            <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
              Output was cut off because the program printed more than the limit allows.
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Times the student's own code at a ladder of input sizes drawn from the
 * problem's own generator, then plots it against reference O(n), O(n log n)
 * and O(n^2) curves. Says nothing about correctness — only how running
 * time grows.
 */
/**
 * Step through the program's own execution: one line at a time, with the
 * local variables at that point and how deep the call stack is (so a
 * recursive call is visibly a step inward rather than just another line).
 * Python only, and only ever runs the student's own code on their own input
 * -- nothing here is compared, scored, or persisted.
 */
function TracePanel({ code, language, input, setInput, result, error, busy, onRun, canRun, step, setStep }) {
  const steps = result?.steps ?? [];
  const current = steps[step];
  const codeLines = useMemo(() => code.split('\n'), [code]);

  if (language !== 'python') {
    return (
      <div style={{ color: 'var(--text-dim)' }}>
        Tracing is available for Python only, for now. Switch the language above to Python to step
        through your code.
      </div>
    );
  }

  return (
    <div>
      <p style={{ color: 'var(--text-dim)', marginTop: 0 }}>
        Runs your code on an input of your choice and lets you step through it one line at a time,
        with the local variables at each step and how deep the call stack is — useful for seeing
        exactly what a loop or a recursive call is doing.
      </p>

      <div className="field">
        <label htmlFor="trace-input">Input (sent to your program as stdin)</label>
        <textarea
          id="trace-input"
          className="mono"
          rows={3}
          spellCheck={false}
          value={input}
          placeholder={'4'}
          onChange={(e) => setInput(e.target.value)}
        />
      </div>

      <div className="row" style={{ marginBottom: 12 }}>
        <button className="sm primary" onClick={onRun} disabled={!canRun || busy}>
          {busy ? <span className="spin" /> : null}
          {result ? 'Re-run' : 'Trace it'}
        </button>
        <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
          Small inputs work best — tracing stops recording after {400} steps.
        </span>
      </div>

      <ErrorBox error={error} />

      {result ? (
        steps.length === 0 ? (
          <div className="alert" style={{ marginBottom: 0 }}>
            {result.error
              ? `Nothing was traced: ${result.error}`
              : 'The program ran but no line of your code executed — check that it is not empty.'}
          </div>
        ) : (
          <>
            <div className="row between" style={{ marginBottom: 8, alignItems: 'center' }}>
              <div className="row" style={{ gap: 6 }}>
                <button className="sm" disabled={step <= 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>&larr; Prev</button>
                <button className="sm" disabled={step >= steps.length - 1} onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}>Next &rarr;</button>
              </div>
              <span style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>
                Step {step + 1} of {steps.length}
              </span>
            </div>

            <input
              type="range"
              min={0}
              max={steps.length - 1}
              value={step}
              onChange={(e) => setStep(Number(e.target.value))}
              style={{ width: '100%', marginBottom: 10 }}
            />

            <div className="example" style={{ marginBottom: 10 }}>
              <div className="ex-head">Line {current.line}{current.depth > 1 ? ` · call depth ${current.depth}` : ''}</div>
              <pre className="coaching-code" style={{ margin: 0 }}>
                {codeLines[current.line - 1] ?? '(line not found — code may have changed since tracing)'}
              </pre>
            </div>

            <div className="ex-cell">
              <div className="k">Local variables at this step</div>
              {Object.keys(current.locals).length === 0 ? (
                <div style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>none yet</div>
              ) : (
                <table style={{ marginTop: 4 }}>
                  <thead><tr><th>Name</th><th>Value</th></tr></thead>
                  <tbody>
                    {Object.entries(current.locals).map(([k, v]) => (
                      <tr key={k}>
                        <td className="mono">{k}</td>
                        <td className="mono">{JSON.stringify(v)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {result.error ? (
              <div className="alert warn" style={{ marginTop: 10 }}>
                The program stopped with an error after this trace: {result.error}
              </div>
            ) : null}
            {result.truncated ? (
              <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 8 }}>
                Stopped recording at the step limit — the program itself kept running to completion,
                so the printed output above is still correct, but later steps are not shown.
              </div>
            ) : null}

            <div className="ex-cell" style={{ marginTop: 10 }}>
              <div className="k">Full output so far</div>
              <pre>{result.output || '(nothing printed yet)'}</pre>
            </div>
          </>
        )
      ) : null}
    </div>
  );
}

// Maps a problem's stated expected complexity to one of the three reference
// curves ComplexityPanel actually plots. Anything outside that set (O(1),
// O(n³), ...) has no matching curve to compare against, so the divergence
// marker is simply not shown rather than forced onto the wrong line.
const EXPECTED_CURVE_KEY = (label) => {
  const s = String(label ?? '').toLowerCase().replace(/\s/g, '');
  if (s.includes('nlogn')) return 'linearithmic';
  if (s.includes('n2') || s.includes('n²')) return null; // no quadratic reference claimed as "expected" here
  if (s.includes('(n') && !s.includes('log')) return 'linear';
  return null;
};

/** Smallest n where "yours" has pulled meaningfully ahead of the expected
 *  reference curve and does not fall back — the point a student's own line
 *  visibly starts bending away from what they claimed. */
function findDivergence(chartData, key) {
  if (!key) return null;
  const THRESHOLD = 1.75;
  for (let i = 0; i < chartData.length; i += 1) {
    const p = chartData[i];
    const ref = p[key];
    if (!ref) continue;
    if (p.yours / ref < THRESHOLD) continue;
    // Require every later point to also stay above the threshold, so one
    // noisy sample doesn't get reported as "where it went wrong".
    const staysAbove = chartData.slice(i).every((q) => !q[key] || q.yours / q[key] >= THRESHOLD);
    if (staysAbove) return p;
  }
  return null;
}

function ComplexityPanel({ result, error, busy, onRun, canRun, expected }) {
  const chartData = useMemo(() => {
    if (!result?.points?.length) return [];
    // Anchor every reference curve on the LARGEST point, not the smallest.
    // The smallest input is usually dominated by interpreter start-up noise
    // (tens of ms of fixed cost before any real work happens); fitting a
    // quadratic curve through that point and extrapolating out to the
    // largest n explodes to a nonsense scale and swamps the real data. The
    // largest point is the one that actually carries a growth signal, and
    // anchoring there means every reference curve agrees with reality at
    // the high end — exactly where the shapes are supposed to diverge.
    const anchor = result.points[result.points.length - 1];
    const n0 = Math.max(anchor.n, 1);
    const t0 = Math.max(anchor.timeMs, 1);
    const refAt = (n, f) => Math.round(t0 * (f(n) / f(n0)));
    return result.points.map((p) => ({
      n: p.n,
      yours: p.timeMs,
      hitLimit: p.hitLimit,
      linear: refAt(p.n, (x) => x),
      linearithmic: refAt(p.n, (x) => x * Math.log2(Math.max(x, 2))),
      quadratic: refAt(p.n, (x) => x * x),
    }));
  }, [result]);

  const expectedKey = EXPECTED_CURVE_KEY(expected);
  const divergence = useMemo(() => findDivergence(chartData, expectedKey), [chartData, expectedKey]);

  return (
    <div>
      <p style={{ color: 'var(--text-dim)', marginTop: 0 }}>
        Runs your code at several input sizes from this problem and plots how the time grows,
        next to reference lines for O(n), O(n log n) and O(n²) — all fitted through your
        largest point, so what matters is the shape of the curve, not the exact numbers.
      </p>

      <div className="row" style={{ marginBottom: 12 }}>
        <button className="sm primary" onClick={onRun} disabled={!canRun || busy}>
          {busy ? <span className="spin" /> : null}
          {result ? 'Re-run' : 'Plot my time vs input size'}
        </button>
      </div>

      <ErrorBox error={error} />

      {chartData.length > 0 ? (
        <>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={chartData} margin={{ top: 5, right: 12, left: -18, bottom: 0 }}>
              <CartesianGrid {...CHART.gridProps} />
              <XAxis dataKey="n" {...CHART.axisProps} label={{ value: result.label, position: 'insideBottom', offset: -2, fill: CHART.axis, fontSize: 11 }} />
              <YAxis {...CHART.axisProps} label={{ value: 'ms', angle: -90, position: 'insideLeft', fill: CHART.axis, fontSize: 11 }} />
              <Tooltip {...CHART.tooltip} formatter={(v, name) => [`${v} ms`, name]} />
              <Legend wrapperStyle={CHART.legendStyle ?? { fontSize: 11 }} />
              <Line type="monotone" dataKey="yours" name="Your code" stroke={CHART.series[0]} strokeWidth={2.5} dot={{ r: 3 }} />
              <Line type="monotone" dataKey="linear" name="O(n) reference" stroke={CHART.series[2]} strokeDasharray="4 3" strokeWidth={1.5} dot={false} />
              <Line type="monotone" dataKey="linearithmic" name="O(n log n) reference" stroke={CHART.series[1]} strokeDasharray="4 3" strokeWidth={1.5} dot={false} />
              <Line type="monotone" dataKey="quadratic" name="O(n²) reference" stroke={CHART.series[3] ?? CHART.ordinal?.[2]} strokeDasharray="4 3" strokeWidth={1.5} dot={false} />
              {divergence ? (
                <ReferenceDot x={divergence.n} y={divergence.yours} r={6} fill={CHART.bad ?? '#dc2626'} stroke="none" />
              ) : null}
            </LineChart>
          </ResponsiveContainer>
          {chartData.some((p) => p.hitLimit) ? (
            <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>
              A point marked at the ceiling means your code was still running when the time limit for
              this exploration was reached — the real submission limit is longer, but growth that
              steep at these sizes is already informative.
            </div>
          ) : null}
          {divergence ? (
            <div className="alert warn" style={{ marginTop: 10, marginBottom: 0 }}>
              Your time starts pulling well ahead of the expected {expected} curve around{' '}
              <strong>{result.label} ≈ {divergence.n}</strong> — that is roughly where the gap between what
              you wrote and what the problem expects becomes visible, not just measurable.
            </div>
          ) : expectedKey && chartData.length > 0 ? (
            <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 8 }}>
              No clear divergence from the expected {expected} curve across the sizes tried here.
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function RunPanel({ result, question }) {
  if (!result) {
    return (
      <div>
        <p style={{ color: 'var(--text-dim)', marginTop: 0 }}>
          Press <strong>Run</strong> to execute your code against the {question.visibleTests.length} sample
          tests. Running is free and is not recorded.
        </p>
        {question.visibleTests.map((t) => (
          <div className="example" key={t.ordinal}>
            <div className="ex-head">Sample test {t.ordinal}</div>
            <div className="ex-grid">
              <div className="ex-cell"><div className="k">Input</div><pre>{t.input}</pre></div>
              <div className="ex-cell"><div className="k">Expected</div><pre>{t.expectedOutput}</pre></div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (!result.compiled) {
    return (
      <>
        <div className="alert error"><strong>Compilation failed.</strong> No tests were run.</div>
        <pre>{result.compileOutput}</pre>
        <ExplainError e={result.errorExplanation} />
      </>
    );
  }

  return (
    <>
      <div className={`alert ${result.allPassed ? 'ok' : 'error'}`}>
        {result.allPassed
          ? 'All sample tests passed. Submit to run the hidden test suite.'
          : 'Some sample tests failed — see the details below.'}
      </div>

      <ExplainError e={result.errorExplanation} />

      {result.tests.map((t) => (
        <details className="test-result" key={t.ordinal} data-status={t.status} open={t.status !== 'passed'}>
          <summary>
            <Pill tone={t.status === 'passed' ? 'ok' : 'bad'}>{STATUS_LABEL[t.status] ?? t.status}</Pill>
            <strong>Test {t.ordinal}</strong>
            <span className="spacer" />
            <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
              {fmtMs(t.timeMs)} · {fmtMemory(t.memoryKb, t.memoryKb > 0)}
            </span>
          </summary>
          <div className="io">
            <div><div className="k" style={{ color: 'var(--text-faint)', fontSize: 11 }}>INPUT</div><pre>{t.input}</pre></div>
            <div><div className="k" style={{ color: 'var(--text-faint)', fontSize: 11 }}>EXPECTED</div><pre>{t.expected}</pre></div>
            <div><div className="k" style={{ color: 'var(--text-faint)', fontSize: 11 }}>YOUR OUTPUT</div><pre>{t.actual || '(no output)'}</pre></div>
            {t.diff ? (
              <div className="alert warn" style={{ margin: 0 }}>
                First difference on line {t.diff.line}: expected <code>{t.diff.expected}</code>, got{' '}
                <code>{t.diff.actual}</code>.
              </div>
            ) : null}
            {t.stderr ? (
              <div><div className="k" style={{ color: 'var(--text-faint)', fontSize: 11 }}>STDERR</div><pre>{t.stderr}</pre></div>
            ) : null}
          </div>
        </details>
      ))}
    </>
  );
}

function SubmitPanel({ result }) {
  if (!result) {
    return (
      <p style={{ color: 'var(--text-dim)', marginTop: 0 }}>
        Press <strong>Submit</strong> to evaluate against the full suite, including the hidden
        tests. The result is scored and stored in your submission history.
      </p>
    );
  }

  const tone = verdictTone(result.verdict);
  const bannerClass = tone === 'ok' ? 'accepted' : tone === 'warn' ? 'partial' : 'failed';
  const fb = result.feedback;

  return (
    <>
      <div className={`verdict-banner ${bannerClass}`}>
        <div className="row">
          <Pill tone={tone}>{result.verdict}</Pill>
          <span className="headline">{fb.headline}</span>
        </div>
        <div className="score-figures">
          <div><span className="k">Score</span><span className="v">{fmtScore(result.score)}/100</span></div>
          <div><span className="k">Passed</span><span className="v">{result.passed}/{result.total}</span></div>
          <div><span className="k">Failed</span><span className="v">{result.failed}/{result.total}</span></div>
          <div><span className="k">Slowest test</span><span className="v">{fmtMs(result.maxTimeMs)}</span></div>
          <div><span className="k">Peak memory</span><span className="v">{fmtMemory(result.maxMemoryKb)}</span></div>
        </div>
      </div>

      <h4 style={{ fontSize: 12, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Test cases ({result.total})
      </h4>
      <div className="test-dots">
        {result.tests.map((t, i) => (
          <span
            key={i}
            className={`test-dot ${t.status === 'passed' ? 'passed' : ''}`}
            title={`${t.hidden ? 'Hidden' : 'Visible'} · ${t.category} · ${STATUS_LABEL[t.status] ?? t.status} · ${fmtMs(t.timeMs)}`}
          >
            {t.status === 'passed' ? '✓' : '✕'}
          </span>
        ))}
      </div>
      <div style={{ color: 'var(--text-faint)', fontSize: 12, marginBottom: 14 }}>
        Hover any square for its category and result. Hidden test inputs are never shown.
      </div>

      {result.compile.ok === false ? <pre style={{ marginBottom: 14 }}>{result.compile.output}</pre> : null}

      {fb.failedCategories.length > 0 ? (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3>Where it failed</h3>
          {fb.failedCategories.map((c) => (
            <div key={c.category} style={{ marginBottom: 8 }}>
              <strong>{c.summary}</strong>
              {c.hint ? <div style={{ color: 'var(--text-dim)' }}>These cover {c.hint}.</div> : null}
            </div>
          ))}
        </div>
      ) : null}

      {fb.errorExcerpt ? (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3>Error output</h3>
          <pre>{fb.errorExcerpt}</pre>
          <ExplainError e={fb.errorExplanation} />
        </div>
      ) : null}

      <div className="card" style={{ marginBottom: 12 }}>
        <h3>Measured complexity</h3>
        <p style={{ margin: '0 0 6px' }}>
          Estimated <strong>{fb.complexity.time}</strong> time, <strong>{fb.complexity.space}</strong> space
          {' '}(confidence: {fb.complexity.confidence}). Expected for this problem:{' '}
          <span className="mono">{fb.expectedComplexity.time}</span> time,{' '}
          <span className="mono">{fb.expectedComplexity.space}</span> space.
        </p>
        <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>{fb.complexity.note}</div>
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3>Suggestions</h3>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {fb.suggestions.map((s, i) => <li key={i} style={{ marginBottom: 5 }}>{s}</li>)}
        </ul>
      </div>

      <div className="row">
        <Link className="btn" to={`/submissions/${result.publicId}`}>Open full report</Link>
        <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
          {result.skill
            ? `${TOPIC_LABEL(result.skill.topicSlug)} proficiency is now ${fmtScore(result.skill.proficiency)}%. Next question on this topic: ${result.skill.nextDifficulty}.`
            : null}
        </span>
      </div>
    </>
  );
}

/** The countdown shown on a timed assignment whose clock is running. */
function TimedAssignmentBanner({ timed, secondsLeft, resumed, examActive, onOpenExam, examError }) {
  // Before the clock starts, the student sees ProctorGate instead of the page.
  if (!timed.startedAt) return null;

  if (timed.expired) {
    return (
      <div className="alert error" style={{ marginBottom: 14 }}>
        Time is up for this timed assignment. Submissions are no longer accepted, though you can still run your
        code against the sample tests.
      </div>
    );
  }

  const mm = secondsLeft != null ? String(Math.floor(secondsLeft / 60)).padStart(2, '0') : '--';
  const ss = secondsLeft != null ? String(secondsLeft % 60).padStart(2, '0') : '--';
  const low = secondsLeft != null && secondsLeft <= 60;

  return (
    <div className={`alert ${low ? 'error' : 'warn'}`} style={{ marginBottom: 14 }} role="timer" aria-label="Time remaining">
      Timed assignment — <span className="mono" style={{ fontWeight: 700 }}>{mm}:{ss}</span> remaining.
      Your code will be submitted automatically when the clock runs out.
      {resumed ? <div style={{ fontSize: 12.5, marginTop: 4 }}>Timer resumed from the server clock — your saved draft was restored.</div> : null}
      <ErrorBox error={examError} />
      {!examActive ? (
        <div style={{ marginTop: 8 }}>
          <button className="sm primary" onClick={onOpenExam}>Return to the exam screen</button>
          <span style={{ fontSize: 12.5, color: 'var(--text-dim)', marginLeft: 8 }}>
            Full screen, with copy and paste disabled.
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** The shared, live-classroom-quiz countdown — no "start", nothing auto-submits. */
function LiveSessionBanner({ secondsLeft, className }) {
  const mm = secondsLeft != null ? String(Math.floor(secondsLeft / 60)).padStart(2, '0') : '--';
  const ss = secondsLeft != null ? String(secondsLeft % 60).padStart(2, '0') : '--';
  const low = secondsLeft != null && secondsLeft <= 60;

  return (
    <div className={`alert ${low ? 'error' : 'warn'}`} style={{ marginBottom: 14 }}>
      Live classroom quiz{className ? ` — ${className}` : ''} —{' '}
      <span className="mono" style={{ fontWeight: 700 }}>{mm}:{ss}</span> remaining. Your instructor is
      watching the class pass rate live; submissions after time's up simply stop counting toward it.
    </div>
  );
}
