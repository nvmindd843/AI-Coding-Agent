import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Exam lockdown for a started timed assignment.
 *
 * Three things happen while it is active:
 *   - the page is taken full screen, so the rest of the desktop is out of view;
 *   - copy, cut, paste, right-click and drag are refused, in the editor and in
 *     the question alike;
 *   - the question is watermarked with the candidate's identity (see
 *     ExamOverlay), so a photograph of it is traceable.
 *
 * Pressing Escape leaves full screen. That is a browser guarantee which no page
 * can override, and it is treated here as the way out of the exam: lockdown is
 * released cleanly and the clipboard works again. The deadline is held by the
 * server, so leaving the screen does not stop the clock.
 *
 * A second, independent signal -- tab-switch / window-blur detection -- reports
 * through `onViolation`. This is DETECTION, not prevention: no web page can stop
 * someone opening a new tab, switching apps, or using Alt+Tab; browsers refuse
 * that on purpose, the same guarantee behind Escape always exiting full screen.
 * What this hook can do is notice it happened and say so, so it is recorded
 * rather than invisible.
 *
 * This is a deterrent, not a sandbox. A determined candidate still has a second
 * device, the devtools and a camera. It raises the effort and makes a leak
 * attributable; it does not make cheating impossible, and should not be
 * described to students or faculty as if it did.
 */

const isFullscreen = () => Boolean(document.fullscreenElement);

/** Keys that would copy, paste, save or print the question. */
const BLOCKED_COMBOS = new Set(['c', 'x', 'v', 's', 'p', 'u']);

export function useExamLockdown({ active, onExit, onViolation }) {
  const onViolationRef = useRef(onViolation);
  onViolationRef.current = onViolation;
  const [fullscreen, setFullscreen] = useState(isFullscreen);
  const [blockedHint, setBlockedHint] = useState(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const hintTimer = useRef(null);

  const flashHint = useCallback((text) => {
    setBlockedHint(text);
    clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setBlockedHint(null), 2200);
  }, []);

  /**
   * Must be called straight from a click: browsers only grant full screen from
   * a user gesture.
   *
   * Best-effort on purpose. Some embedders neither resolve nor reject the
   * request (an unfocused or hidden window, for one), and starting an exam must
   * never hang on it -- a candidate who cannot start is worse than a candidate
   * who sits it in a window. The race below bounds the wait; on timeout the
   * exam proceeds and the banner offers "Return to full screen".
   */
  const enterFullscreen = useCallback(async () => {
    if (isFullscreen()) return true;
    try {
      const granted = await Promise.race([
        document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => true),
        new Promise((resolve) => setTimeout(() => resolve(isFullscreen()), 1500)),
      ]);
      return Boolean(granted);
    } catch {
      // Refused outright (an iframe without the permission, or a policy).
      return false;
    }
  }, []);

  const exitFullscreen = useCallback(async () => {
    try {
      if (isFullscreen()) await document.exitFullscreen();
    } catch { /* already out */ }
  }, []);

  // Clipboard, context menu and drag, blocked at the capture phase so Monaco's
  // own handlers never see the event either.
  useEffect(() => {
    if (!active) return undefined;

    const deny = (message) => (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (message) flashHint(message);
      return false;
    };
    const onCopy = deny('Copying is disabled during the exam.');
    const onPaste = deny('Pasting is disabled during the exam.');
    const onMenu = deny('The right-click menu is disabled during the exam.');
    const onDrag = deny(null);

    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && BLOCKED_COMBOS.has(e.key.toLowerCase())) {
        // Ctrl+A is left alone: selecting your own code is normal editing, and
        // the clipboard is already dead, so selection leads nowhere.
        e.preventDefault();
        e.stopPropagation();
        flashHint('That shortcut is disabled during the exam.');
      }
    };

    document.addEventListener('copy', onCopy, true);
    document.addEventListener('cut', onCopy, true);
    document.addEventListener('paste', onPaste, true);
    document.addEventListener('contextmenu', onMenu, true);
    document.addEventListener('dragstart', onDrag, true);
    document.addEventListener('drop', onDrag, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.body.classList.add('exam-mode');

    return () => {
      document.removeEventListener('copy', onCopy, true);
      document.removeEventListener('cut', onCopy, true);
      document.removeEventListener('paste', onPaste, true);
      document.removeEventListener('contextmenu', onMenu, true);
      document.removeEventListener('dragstart', onDrag, true);
      document.removeEventListener('drop', onDrag, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.classList.remove('exam-mode');
      clearTimeout(hintTimer.current);
    };
  }, [active, flashHint]);

  // Escape (or any other way out of full screen) ends the exam screen.
  useEffect(() => {
    const onChange = () => {
      const now = isFullscreen();
      setFullscreen(now);
      if (!now && active) {
        onViolationRef.current?.('fullscreen_lost');
        onExitRef.current?.('fullscreen-exited');
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [active]);

  // Tab switch / window-blur detection: reported, never prevented (see the
  // module comment above). `visibilitychange` is the primary signal (the tab
  // itself went to the background, e.g. a new tab or Alt-Tab to another app in
  // most browsers); `blur` catches the narrower case where the tab is still the
  // frontmost one but the OS moved keyboard focus elsewhere (a devtools panel
  // docked outside the page, another window). Guarded so the two do not both
  // fire for the same underlying switch and double-count it.
  useEffect(() => {
    if (!active) return undefined;
    const onVisibility = () => {
      if (document.hidden) onViolationRef.current?.('tab_hidden');
    };
    const onBlur = () => {
      if (!document.hidden) onViolationRef.current?.('window_blur');
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
    };
  }, [active]);

  // Never leave the browser in full screen once the exam screen is gone.
  useEffect(() => {
    return () => {
      if (isFullscreen()) document.exitFullscreen().catch(() => {});
    };
  }, []);

  return { fullscreen, enterFullscreen, exitFullscreen, blockedHint };
}
