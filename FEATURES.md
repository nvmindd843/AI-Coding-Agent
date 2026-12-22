# Features

A complete list of what this platform does, organized by area. See `README.md`
for setup, architecture, and the security model.

---

## Core principle

**Nothing is ever an AI's guess.** A problem's expected output is always
derived by *executing* its reference solution — never typed in by a human or
claimed by a model. Grading is a deterministic byte comparison. Every
analytics figure, skill score, or "signal" described below is computed from
real submission data with an explicit, stated method — never a fabricated
precision or an invented population percentile.

---

## Practice & problem-solving

- **Problem bank** — 33 built-in problems across 12 topics and three
  difficulties, available with zero setup and no API key.
- **On-demand generation** — with `ANTHROPIC_API_KEY` set, Practice writes a
  brand-new problem for your measured skill level instead of drawing from the
  bank. Every generated problem goes through the same validation pipeline as
  the bank (reference solution executed, worked examples checked, determinism
  verified) before it's ever shown.
- **Adaptive difficulty** — per-topic proficiency tracked as an EWMA of
  scores; the next problem is chosen based on how the last one went, defaulting
  to your weakest attempted topic.
- **Monaco-based code editor** — syntax highlighting, keyboard shortcuts
  (Ctrl+Enter to run, Ctrl+Shift+Enter to submit), custom input scratchpad for
  trying your own input before submitting.
- **Multi-language execution** — Python, JavaScript (Node), and Java, each in
  an isolated sandbox with wall-clock and memory limits.
- **Progressive hints** — authored per problem, revealed one at a time on
  request, with reveal counts tracked.
- **Learning path** — a structured curriculum of modules with worked concept
  explanations, common-mistake call-outs, and understanding-check quizzes
  (predict-the-output and multiple-choice) gating progress.
- **Step-through execution trace** — line-by-line replay of a Python program
  with live local variables and recursion depth, for debugging by hand.
- **Counterexample finder** — after a failed submission, generates a fresh,
  small input (never a stored hidden test) where your code and the reference
  disagree, so you have something concrete to trace.
- **Empirical complexity curve** — runs your submission at several input
  sizes drawn from the problem's own generator and plots the timing against
  reference O(n) / O(n log n) / O(n²) curves, with a marker at the smallest
  input size where your curve visibly and persistently pulls away from the
  complexity the problem itself expects.
- **Solution-comparison view** — after solving, a Monaco diff of your code
  against the reference (or side-by-side if languages differ), plus a
  structural comparison table (loop depth, recursion, containers, sorting).
- **Solution-space diversity map** — once you've solved a problem, see a
  structural breakdown of every other solver's approach (recursive,
  hash-map-based, sorting-based, nested loops, ...), so a passing solution
  isn't mistaken for the only way to do it. Gated behind a minimum solver
  count to avoid reporting noise.
- **"Explain this error"** — a deterministic pattern match (not a model)
  from a compiler/runtime error's raw text (IndexError, NullPointerException,
  segfault, division by zero, ...) to a plain-language explanation, shown
  next to the raw error everywhere code runs.
- **Root-cause diffing against your own past failures** — when a submission
  fails with a recognizable pattern, the platform checks whether you've hit
  the *same* pattern in the *same* topic recently and says so in the
  feedback, instead of leaving the mistake log silent.
- **Worked solutions, gated by comprehension** — a full worked solution is
  only ever shown on explicit request, and when the problem supports it, is
  gated behind correctly answering "what does the reference solution print
  for this input" — with wrong-answer options drawn from actually running
  mutants of the reference, never invented.
- **Confidence calibration** — optionally rate how sure you are (1–5) at
  submit time; compared per-topic against your real accept rate to surface
  over- or under-confidence.
- **Spaced-revision reminders** — the Dashboard surfaces problems solved a
  week or more ago and not revisited since.
- **Dark mode.**

## Feedback & evaluation

- **Deterministic scoring** — weighted by test category (boundary/edge cases
  worth more than basic ones), with per-test pass/fail status and verdicts
  (Accepted, Wrong Answer, Compilation Error, Runtime Error, Time/Memory
  Limit Exceeded).
- **Hidden-test secrecy** — hidden test inputs and expected outputs are never
  serialized to any client, instructor included; only category, status,
  time, and memory are ever shown.
- **Offline or AI-assisted coaching** — a conceptual review of your approach
  (or, with model credentials configured, model-written coaching) layered on
  top of the deterministic grade, which the review never affects.

## Skill tracking & analytics

- **Dashboard** — summary stats, score progression, submission activity,
  topic/difficulty breakdowns, "due for review" queue.
- **Performance page, "At a glance"** — the headline figures written out as
  plain numbers before any chart: total submissions, problems solved, solved at
  each difficulty, and a solved-per-topic table ("Arrays 2, Hashing 5"). A
  student asking *how many array problems have I solved* should not have to
  read a bar chart to find out. Every column excludes spaced-repetition
  repeats, so the breakdown adds up to the total it sits beside.
- **Performance page** — deep analytics: score distribution, execution
  efficiency, category pass rates, difficulty trend, per-language stats,
  topic proficiency radar.
- **Debugging skill, tracked separately from solving skill** — self-debugging
  (average submissions to reach Accepted), behind a minimum-sample gate. No
  invented cross-student percentile.
- **Confidence calibration report** — per-topic over/under-confidence bands
  computed from stated confidence vs. actual outcome.

## Classes & instructor (Faculty/Mentor) tools

- **Classes** — create a class, share a join code, students join
  self-service. An instructor sees only classes and students they actually
  teach.
- **Cohort dashboard** — roster with per-student progress, topic weak spots,
  learning-path completion, hardest problems for the class, inactivity
  flags.
- **Bulk CSV roster import** — paste or upload an email/name sheet; an email
  not yet registered gets a new account with a server-generated temporary
  password (shown once, since there's no email service); an existing
  student is added directly.
- **Instructor-authored problems** — write a statement and a reference
  solution, supply test inputs directly (no generator required); every
  expected output is still derived by executing the reference, never typed
  in. Private until attached to a class or made public via a shareable link.
- **Assignments & gradebook** — attach a problem to a class with an optional
  due date, see on-time/late/missing status per student, export a
  student × problem best-score grid as CSV.
- **Per-class topic heatmap** — every member's solve rate per topic across
  their whole practice history, as a table and a CSV export — a finer-grained
  view than the single gradebook.
- **Timed assessment mode (async)** — an instructor sets a time window on an
  assignment; the clock starts only when the *student* explicitly starts it.
  The server enforces the deadline on submit; the client shows a live
  countdown and auto-submits at zero.
- **Live classroom mode (synchronous)** — push one problem to the whole
  class instantly with a single *shared* deadline (everyone's clock starts
  the same moment), for an in-class pop quiz. The instructor watches a
  real-time pass-rate tally; no submission is ever blocked once the quiz
  ends, only the tally is scoped to the quiz window.
- **AI topic quizzes for a class (descriptive)** — a faculty member picks
  one of the 15 DSA topics (and a level, plus optional notes) and a small
  hosted model writes 5 short written-answer questions of 3 marks each (15 in
  all), at easy to medium level, each with a model answer
  and the key points a marker should look for. The faculty member edits or
  regenerates any question, then opens the quiz to their class. Every
  student answers once (optional due time and per-student time limit); all
  get the same 5 questions, each student in their own shuffled order.
  **Proctored**: questions appear only after the student starts, in full
  screen; copy, paste, cut and right-click are blocked; switching tab or app,
  moving to another window or leaving full screen is recorded (detected, not
  prevented: browsers cannot block a tab switch). Two warnings, and the third
  hands the quiz in with the answers written so far (saved to the server as
  the student types). Faculty see each student's count and timeline, also in
  the CSV.
  **Two different models mark each answer** in a background queue against
  the model answer and key points; the student sees both marks, their
  feedback and the average. The final mark is the average — unless the two
  differ by more than the quiz's review threshold (1.5 marks by default), in
  which case the answer goes to the faculty **AI review** queue and the
  faculty member sets the mark. Faculty can also override any mark or send
  an answer back to the models. Model answers reach students after the quiz
  closes. Models run on Groq by default (`GROQ_API_KEY`, free tier), or on Hugging
  Face or a self-hosted Ollama server, and are chosen in `.env`.
- **Attempt history per problem** — a submission's page shows every attempt
  at that problem with a score trend and what changed since the previous
  attempt (score, tests passed, slowest test, peak memory).
- **Quiz results in Performance** — average quiz score, per-topic quiz
  averages, and quizzes being marked, still to take or missed.
- **Faculty notes** — a private, per-class note on a student, visible only
  to instructors who share a class with them, never the student.
- **Skill-level override** — an instructor can correct a student's skill
  level (used for adaptive difficulty) after seeing their actual work.
- **Similarity / plagiarism detection** — deterministic, MOSS-style
  fingerprinting (identifier canonicalization + k-gram shingling + Jaccard
  similarity) across a class's submissions to one assignment — a signal to
  read, not a verdict.
- **Cross-cohort plagiarism** — the same engine extended to compare the
  current class against *other* classes the same instructor has taught with
  the same problem attached, which is where solutions actually get recycled
  across semesters. Strictly scoped to the requesting instructor's own
  classes.
- **Problem difficulty auto-calibration** — once there's enough submission
  history, flags a problem whose real solve rate disagrees with its
  author-assigned difficulty (e.g. "tagged easy, 20% solve rate"), shown only
  to the problem's own author.
- **Public sharing** — an instructor can make an authored problem reachable
  by a shareable link, without requiring class membership.

## Platform administration

- **Three roles** — student, Faculty/Mentor (instructor), and platform
  administrator. Becoming an instructor or admin can never happen over HTTP
  — only via a CLI script requiring shell access to the host, the same
  security boundary throughout.
- **Account management** — search/filter every account, change role or
  skill level, reset any password without needing the old one.
- **Account suspension** — a reversible lock, checked at login *and* on
  every authenticated request, so suspending someone ends an already-open
  session immediately.
- **Self-lockout guard** — the only admin account cannot demote or suspend
  itself, so the admin area can never be locked out entirely by one action.
- **Sign-up approval gate** — a platform-wide, admin-controlled toggle
  (off by default). When on, new self-registrations sit as "pending" until
  an admin approves or rejects them from a dedicated queue. Bulk roster
  imports always bypass the gate, since an instructor importing students is
  already vouching for who they are.
- **Audit log** — every role change, password reset, class action, and
  more, searchable and filterable, surfaced from an activity table that was
  already being written to.
- **Platform overview** — user/class/submission/question counts at a glance.

## Account & self-service

- **Self-registration and sign-in**, with an optional approval gate (above).
- **Self-service password change** — requires the current password even
  though the caller is already authenticated.
- **Profile & preferences** — display name, preferred language, skill level.

## Engagement & learning (students)

- **Streaks, points and badges** — practice-day streaks, points by difficulty,
  ten badges awarded once.
- **Class leaderboard, opt-in** — members who haven't opted in are only
  counted, never named.
- **Weekly study plan** — goals built from the weakest topics, resetting each
  Monday (UTC), plus a consistency goal.
- **Resumable timed work** — the countdown is anchored to the server clock;
  a refresh or crash resumes exactly, with the saved draft restored.

## Administration additions

- **Bulk user import/export** (CSV, dry run, temporary passwords shown once,
  formula-safe exports), **bulk approvals**, **audit-log date filters and CSV
  export**.
- **Platform health** — execution queue depth, run times (avg/p95), fault
  rates, hourly volume.
- **Backups** — scheduled and on-demand snapshots; restore is staged and
  applied on the next start, keeping a safety copy.
- **Two-factor sign-in (TOTP)** for faculty and administrators, with
  single-use recovery codes and admin recovery.

## Plagiarism & accessibility

- **Side-by-side diff** for any flagged pair, including cross-cohort pairs.
- **Accessibility** — skip link, landmarks, labelled controls, visible focus,
  reduced-motion support, and a **high-contrast theme**.

## C as a fourth language

C compiles and runs through the same sandboxed runner as the other three
languages. The static guard screens it with a header allowlist (stdio.h,
stdlib.h, string.h, math.h, limits.h, float.h, stdbool.h, stdint.h, ctype.h,
assert.h, time.h, stddef.h -- anything else, including any local/quoted
header, is refused outright) plus a denylist for system()/popen()/fopen()/
fork()/exec()/dlopen()/inline-assembly, which are reachable through otherwise
allowed headers. It shows as "not installed" on a host with no C compiler,
exactly like any missing toolchain, and lights up automatically once one is
installed -- no further configuration.

## Proctoring: violation detection (tab-switch / window-blur / fullscreen-loss)

No website, in any browser, can prevent someone opening a new tab, switching
windows, or using Alt+Tab -- browsers deliberately refuse to let a page trap
the user. What the proctored screen does instead is **detect and record** it:

- `visibilitychange` (the tab itself went to the background) and `window`
  `blur` (OS focus moved elsewhere while the tab stayed frontmost) are
  reported as violations, guarded so one real switch is never double-counted.
- Losing full screen (Escape, or anything else) is also logged as a
  violation, in addition to raising the end-session confirmation.
- The student sees a toast ("Leaving this tab was recorded.") -- the
  deterrent half, matching the watermark's own honesty about what it does.
- Faculty/admin resolving a watermark code (`GET /api/exam/verify/:token`,
  same endpoint used for a photographed question) see the full violation
  history with timestamps for that sitting.
- Best-effort and non-blocking: a failed report never interrupts the student,
  and nothing is recorded outside a live sitting.

This closes the gap between "the page looks locked down" and "leaving it is
invisible" -- it does not, and cannot, close the gap between "detected" and
"prevented". A native lockdown browser (Safe Exam Browser, Respondus) is the
only way to actually prevent tab-switching, and that is out of scope for a
website.

## Proctored mode (practice and timed assignments)

A student opening any problem meets a gate — the question is **not rendered**
behind it, because full screen can only be requested from a click. Pressing
**Begin in full screen** (or **Start the clock** on a timed assignment) opens
the proctored screen; that one press takes full screen, starts the clock and
mints the sitting together — there is no second button to start timing. On a
timed assignment the clock counts **down** to the deadline the server holds; on
practice there is no deadline, so it counts **up** the time spent on that
problem. Faculty and administrators are never gated; they open the
same page to preview a problem.

Leaving requires a deliberate confirmation. **Escape** drops the browser out of
full screen — no page can prevent that — so it raises
*"Would you like to end the test?"* with the whole workspace blurred behind it.
**No** re-enters full screen from inside that click; **Yes** ends the sitting
and restores the clipboard. The **End test** button raises the same dialog, so
nothing exits a sitting by accident.

A practice sitting is recorded with its own watermark code, so a photograph
taken during practice is as traceable as one taken during an exam. Ending a
sitting closes its code; the next one mints a fresh code.

While a sitting is open:

- **Full screen**, requested from the click (best-effort: if the browser refuses
  or stalls, the sitting still starts and the banner offers to retry).
- **Copy, cut, paste, right-click and drag are refused**, in the question and
  the editor alike, with Ctrl/Cmd+C/X/V/S/P blocked. A short toast says why.
- **Candidate watermark** repeated across the question — name, email and a
  per-attempt code — so a photograph cannot be cropped free of it.
- **QR code** encoding a verification URL for that attempt. Faculty resolve a
  code (scanned, or typed from a photo) back to the candidate who sat it; a
  faculty member only resolves codes from their own classes.
- **A notice addressed to AI assistants**, rendered as visible text so it
  survives being photographed, asking an assistant to decline the question.
This is a deterrent, not a sandbox. It raises the effort and makes a leaked
question attributable to one candidate; it cannot stop a second device, a
camera, or a model that is shown a photograph anyway.

## Joining a class

Students pick their class from a list (class, faculty name and email, size)
and press **Join** — no code needed. Faculty can untick "Listed for students
to join" on a class to close it; a join code still works for closed classes.

## Student roster and faculty records

- **Bulk student upload** (Accounts → Bulk import & export): paste CSV or
  upload an Excel file (.xlsx/.xls). Recognised columns: Name, SRN, Roll No,
  Mobile no, Email Id, Division, Semester, Course. Role and password are
  optional; a random temporary password is generated and shown once. Dry run
  validates without creating anything. Export includes the same roster
  columns.
- **Add an account** (single create) shows role-specific fields: a student
  gets SRN, Roll No, Mobile, Division, Semester, Course; faculty gets
  Department, Mobile, User Id, Designation, Course, Academic Year, Course
  Code, Semester, Division.
- All of this is plain descriptive text, shown on the account's detail page
  under "Student record" / "Faculty record" — it is not validated against a
  master list and has no effect on Classes or join codes.
- `PATCH /api/admin/users/:id/profile` edits these fields after creation.

## Password reset, per role

Self-service password change (Settings → Change password) and admin-driven
reset (Accounts → Reset password / Temp password) already worked identically
for student, faculty and admin accounts — confirmed by an explicit
regression test covering all three roles rather than rebuilt.

## Role-based access

Three roles, three separate workspaces — not one app with links hidden.

| | Student | Faculty | Administrator |
|---|---|---|---|
| Home | Personal dashboard | Class overview: who needs help, deadlines, recent work | Platform overview: all students, faculty, trends |
| Navigation | Learn, Practice, Problems, Submissions, Performance, Goals, My classes, Class quizzes | My classes, My students, Problems (authoring) | Students, Classes, Problems, Accounts & platform |
| Scope | Own work only | Own classes and their students only | Everything |

- One permission table (`server/src/auth/permissions.js`) drives both the
  server checks and the permission list sent to the client.
- Each role's routes are mounted separately; a URL from another role's
  workspace shows "This page isn't available for your role".
- The server enforces the same boundaries independently, verified by an
  endpoint x role matrix test.

## The administrator role

The administrator oversees the platform rather than practising on it, so
their interface is separate from the student and faculty ones.

- **Overview dashboard** — students, weekly activity, 30-day trend, engagement
  bands, topic proficiency, difficulty breakdown, students needing attention,
  top performers, and a per-faculty table (classes, students, average score).
- **Students** — every student with progress figures; search, engagement
  filter, sortable columns, paging, CSV export; click through to a full
  progress view of any account.
- **Classes** — every class on the platform; open any dashboard, rename,
  reassign to another faculty member, or delete (students keep their history).
  The administrator has the rights of every class's owner.
- **Problems** — all faculty-authored problems; make public/private, delete
  only when nobody has submitted.
- **Accounts** — create accounts of any role, edit name and email, set or
  generate temporary passwords, sign a user out everywhere, suspend, change
  role, reset two-factor, delete (guarded: not yourself, not the last admin,
  not a faculty member who still owns classes).

## Platform notes

- **Local-first** — runs entirely on your own machine; nothing is deployed
  or exposed to the internet by default. See `README.md` for the full
  security model, sandbox details, and stated limitations.
- **No secrets in the repo** — `.env` is gitignored; `.env.example`
  documents every configuration variable with no real values filled in.
- **339 end-to-end tests** run over real HTTP against the real API, covering
  the full grading workflow and every feature listed above.
