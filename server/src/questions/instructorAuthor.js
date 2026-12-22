import crypto from 'node:crypto';
import { generateExamToken } from '../exam/watermark.js';
import { db, transaction, TOPICS, DIFFICULTIES } from '../db/index.js';
import { config } from '../config.js';
import { runProgram } from '../execution/runner.js';
import { languageIds } from '../execution/languages.js';
import { screen } from '../evaluation/evaluate.js';
import { outputsMatch, normaliseOutput } from '../evaluation/compare.js';
import { weightFor } from '../evaluation/scoring.js';
import { CATEGORIES } from './schema.js';
import { fingerprint, similarity, similarityBand } from '../evaluation/similarity.js';
import { calibration } from '../analytics/calibration.js';

/**
 * Instructor-authored problems.
 *
 * The built-in bank and the Anthropic path both require a test GENERATOR —
 * a program that prints a dozen-plus inputs across several categories. That
 * is the right bar for a curated bank, and much too high a bar for a
 * lecturer who wants to turn five worked examples from a lab sheet into a
 * graded problem this afternoon. So here the instructor supplies the test
 * CASES directly, one by one, and everything downstream still goes through
 * the same non-negotiable rule as everywhere else on this platform:
 *
 *   The expected output of every test is whatever the reference solution
 *   actually printed, derived by EXECUTING it — never what the instructor
 *   typed into an "expected output" box, and never a model's claim.
 *
 * Concretely: the instructor writes a title, a statement, and a correct
 * program in any supported language, then supplies a handful of inputs
 * (marking each visible or hidden). The reference runs against every one of
 * them twice; the second run must agree with the first, which is the same
 * determinism check the generated-problem pipeline performs, and which is
 * what makes "the reference decides correctness" a safe thing to say instead
 * of a hopeful one.
 */

const LIMITS = {
  minTests: 2,
  maxTests: 40,
  minVisible: 1,
  // Reuse the generated-problem limits: a 2MB single case and an aggregate
  // cap large enough for a legitimate stress test, small enough that nobody
  // can use "author a problem" as a way to fill the disk.
  maxCaseBytes: 2 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
};

const fail = (reason, detail) => ({ ok: false, reason, detail });
const excerpt = (s, n = 500) => (s ?? '').trim().slice(0, n);

async function validateDraft(draft) {
  if (!TOPICS.some((t) => t.slug === draft.topic)) {
    return fail('bad_topic', `Unknown topic: ${draft.topic}`);
  }
  if (!DIFFICULTIES.includes(draft.difficulty)) {
    return fail('bad_difficulty', `Unknown difficulty: ${draft.difficulty}`);
  }
  if (!languageIds().includes(draft.referenceLanguage)) {
    return fail('bad_language', `Unknown language: ${draft.referenceLanguage}`);
  }

  if (draft.tests.length < LIMITS.minTests) {
    return fail('too_few_tests', `Need at least ${LIMITS.minTests} test cases, got ${draft.tests.length}.`);
  }
  if (draft.tests.length > LIMITS.maxTests) {
    return fail('too_many_tests', `At most ${LIMITS.maxTests} test cases are allowed.`);
  }
  const visibleCount = draft.tests.filter((t) => !t.hidden).length;
  if (visibleCount < LIMITS.minVisible) {
    return fail('no_visible_tests', 'At least one test case must be visible to students, as a worked example.');
  }

  let totalBytes = 0;
  for (const t of draft.tests) {
    if (t.input.length > LIMITS.maxCaseBytes) {
      return fail('case_too_large', `A test input is ${t.input.length} bytes (limit ${LIMITS.maxCaseBytes}).`);
    }
    totalBytes += t.input.length;
  }
  if (totalBytes > LIMITS.maxTotalBytes) {
    return fail('suite_too_large', `Total test data is ${totalBytes} bytes (limit ${LIMITS.maxTotalBytes}).`);
  }

  // Static screening is not waived for an instructor's own reference solution.
  // Nobody is above the sandbox boundary, including the person authoring the
  // problem — a compromised or careless instructor account should not be a
  // path to running arbitrary code on the host.
  const screened = screen(draft.referenceLanguage, draft.referenceCode);
  if (!screened.ok) return fail('reference_screening_failed', screened.reason);

  const cases = draft.tests.map((t) => ({ input: t.input }));
  const common = {
    language: draft.referenceLanguage,
    code: draft.referenceCode,
    cases,
    timeoutMs: config.exec.trustedTimeoutMs,
    memoryMb: Math.max(config.exec.memoryMb, 512),
    maxStdoutBytes: config.exec.trustedMaxStdoutBytes,
  };

  const run1 = await runProgram(common);
  if (!run1.compile.ok) return fail('reference_compile_failed', excerpt(run1.compile.output));

  // Re-run everything rather than only re-running the output we already have,
  // so the determinism check exercises exactly the same code path as grading
  // will — including, for example, any file the program opens in its own
  // working directory, which a per-case rerun of a single case would not.
  const run2 = await runProgram(common);

  const resolved = [];
  for (let i = 0; i < draft.tests.length; i += 1) {
    const r1 = run1.results[i];
    const r2 = run2.results[i];
    if (!r1 || r1.status !== 'ok' || r1.exitCode !== 0) {
      return fail(
        'reference_runtime_error',
        `The reference solution failed on test case ${i + 1}: ${excerpt(r1?.stderr || r1?.status || 'unknown error')}`,
      );
    }
    if (!r2 || !outputsMatch(r1.stdout, r2.stdout)) {
      return fail(
        'nondeterministic',
        `The reference solution produced different output on two runs of test case ${i + 1}. Seed any randomness, or remove it — every expected output must be reproducible.`,
      );
    }
    resolved.push({ ...draft.tests[i], expected: normaliseOutput(r1.stdout) });
  }

  return { ok: true, tests: resolved };
}

/**
 * @returns {Promise<object>} the persisted question row (server-side shape —
 *   pass it through `publicQuestion` before it ever reaches a client).
 */
export async function authorInstructorQuestion({ draft, instructorId }) {
  const check = await validateDraft(draft);
  if (!check.ok) {
    const err = new Error(`Problem failed validation: ${check.reason} — ${check.detail}`);
    err.status = 422;
    throw err;
  }
  return persist({ draft, resolved: check.tests, instructorId });
}

async function persist({ draft, resolved, instructorId }) {
  const publicId = `Q-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

  return transaction(async () => {
    const visible = resolved.filter((t) => !t.hidden);
    // "Examples" (the big worked blocks under the statement) are derived from
    // the visible tests rather than authored twice — the instructor already
    // wrote the input and an optional explanation once.
    const examples = visible.slice(0, 4).map((t) => ({
      input: t.input,
      output: t.expected,
      explanation: t.explanation?.trim() || 'A sample test for this problem.',
    }));

    const info = await db.run(
      `INSERT INTO questions
       (public_id, title, statement, input_format, output_format, constraints_json, examples_json,
        difficulty, topic_slug, time_complexity, space_complexity,
        reference_language, reference_code, generator_code, source, model, created_by, validation_json,
        hints_json, tier)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       RETURNING *`,
      publicId,
      draft.title,
      draft.statement,
      draft.inputFormat,
      draft.outputFormat,
      JSON.stringify(draft.constraints),
      JSON.stringify(examples),
      draft.difficulty,
      draft.topic,
      draft.timeComplexity,
      draft.spaceComplexity,
      draft.referenceLanguage,
      draft.referenceCode,
      null, // no generator — the instructor supplied cases directly
      'instructor',
      null,
      instructorId,
      JSON.stringify({ testCount: resolved.length, authoredAt: new Date().toISOString() }),
      null,
      null,
    );

    const question = info.rows[0];
    const questionId = question.id;

    for (let i = 0; i < resolved.length; i += 1) {
      const t = resolved[i];
      const category = CATEGORIES.includes(t.category) ? t.category : t.hidden ? 'normal' : 'basic';
      await db.run(
        `INSERT INTO test_cases (question_id, ordinal, category, is_hidden, weight, input, expected_output, explanation)
         VALUES (?,?,?,?,?,?,?,?)`,
        questionId,
        i + 1,
        category,
        t.hidden ? 1 : 0,
        weightFor(category),
        t.input,
        t.expected,
        t.hidden ? null : (t.explanation?.trim() || null),
      );
    }

    return question;
  });
}

/**
 * Attach an already-authored question to a class, optionally as an
 * assignment with a due date. Idempotent: attaching again updates the due
 * date (including clearing it) rather than erroring.
 */
export async function attachToClass({ classId, questionId, dueAt = null }) {
  await db.run(
    `INSERT INTO class_problems (class_id, question_id, due_at) VALUES (?, ?, ?)
     ON CONFLICT(class_id, question_id) DO UPDATE SET due_at = EXCLUDED.due_at`,
    classId,
    questionId,
    dueAt,
  );
}

/** Change (or clear, with null) the due date of an existing assignment. */
export async function setAssignmentDueDate({ classId, questionId, dueAt }) {
  return (
    (await db.run('UPDATE class_problems SET due_at = ? WHERE class_id = ? AND question_id = ?', dueAt, classId, questionId))
      .changes > 0
  );
}

export async function detachFromClass({ classId, questionId }) {
  return (
    (await db.run('DELETE FROM class_problems WHERE class_id = ? AND question_id = ?', classId, questionId)).changes > 0
  );
}

/** Problems authored by this instructor, with which classes each is attached to. */
export async function problemsByInstructor(instructorId) {
  const rows = await db.all(
    `SELECT q.id, q.public_id, q.title, q.topic_slug, q.difficulty, q.created_at, q.is_public,
            (SELECT COUNT(*) FROM test_cases tc WHERE tc.question_id = q.id) AS test_count,
            (SELECT COUNT(*) FROM test_cases tc WHERE tc.question_id = q.id AND tc.is_hidden = 0) AS visible_count
     FROM questions q
     WHERE q.source = 'instructor' AND q.created_by = ?
     ORDER BY q.created_at DESC`,
    instructorId,
  );

  const classRows = await db.all(
    `SELECT cp.question_id, c.public_id AS class_public_id, c.name AS class_name, cp.due_at, cp.timed_minutes
     FROM class_problems cp JOIN classes c ON c.id = cp.class_id
     WHERE c.instructor_id = ?`,
    instructorId,
  );

  const classesByQuestion = new Map();
  for (const r of classRows) {
    if (!classesByQuestion.has(r.question_id)) classesByQuestion.set(r.question_id, []);
    classesByQuestion.get(r.question_id).push({
      id: r.class_public_id, name: r.class_name, dueAt: r.due_at, timedMinutes: r.timed_minutes,
    });
  }

  return Promise.all(
    rows.map(async (r) => ({
      id: r.public_id,
      title: r.title,
      topic: r.topic_slug,
      difficulty: r.difficulty,
      createdAt: r.created_at,
      testCount: r.test_count,
      visibleCount: r.visible_count,
      isPublic: Boolean(r.is_public),
      // Measured against the difficulty the instructor assigned -- only once
      // there is enough real attempt data to say anything (see calibration.js).
      calibration: await calibration(r.id, r.difficulty),
      classes: classesByQuestion.get(r.id) ?? [],
    })),
  );
}

/** Questions (any source) attached to a given class, newest first. */
export async function problemsForClass(classId) {
  const now = new Date().toISOString();
  return (
    await db.all(
      `SELECT q.public_id, q.title, q.topic_slug, q.difficulty, q.source, cp.added_at, cp.due_at, cp.timed_minutes
       FROM class_problems cp JOIN questions q ON q.id = cp.question_id
       WHERE cp.class_id = ?
       ORDER BY cp.due_at ASC NULLS LAST, cp.added_at DESC`,
      classId,
    )
  ).map((r) => ({
    id: r.public_id,
    title: r.title,
    topic: r.topic_slug,
    difficulty: r.difficulty,
    source: r.source,
    addedAt: r.added_at,
    dueAt: r.due_at,
    overdue: Boolean(r.due_at) && r.due_at < now,
    timedMinutes: r.timed_minutes,
  }));
}

/**
 * Everything assigned to one student, across every class they are in.
 *
 * The data has always existed (class_problems is readable by any member), but
 * nothing ever showed it to the student -- they were told a quiz existed in
 * class and then had to guess which problem it was. This is that list, with
 * their own progress on each so a finished assignment stops nagging them.
 */
export async function assignmentsForStudent(userId) {
  const now = new Date().toISOString();
  return (
    await db.all(
      `SELECT q.public_id, q.title, q.topic_slug, q.difficulty,
              cp.added_at, cp.due_at, cp.timed_minutes,
              c.public_id AS class_public_id, c.name AS class_name,
              f.display_name AS instructor,
              (SELECT MAX(s.score) FROM submissions s
                WHERE s.user_id = ? AND s.question_id = cp.question_id) AS best_score,
              (SELECT COUNT(*) FROM submissions s
                WHERE s.user_id = ? AND s.question_id = cp.question_id AND s.verdict = 'Accepted') AS accepted
       FROM class_problems cp
       JOIN class_members m ON m.class_id = cp.class_id AND m.user_id = ?
       JOIN classes c ON c.id = cp.class_id
       JOIN users f ON f.id = c.instructor_id
       JOIN questions q ON q.id = cp.question_id
       ORDER BY cp.due_at ASC NULLS LAST, cp.added_at DESC`,
      userId,
      userId,
      userId,
    )
  ).map((r) => ({
    id: r.public_id,
    title: r.title,
    topic: r.topic_slug,
    difficulty: r.difficulty,
    className: r.class_name,
    classId: r.class_public_id,
    instructor: r.instructor,
    assignedAt: r.added_at,
    dueAt: r.due_at,
    overdue: Boolean(r.due_at) && r.due_at < now && !r.accepted,
    timedMinutes: r.timed_minutes,
    solved: r.accepted > 0,
    bestScore: r.best_score,
  }));
}

/**
 * Per-student completion status for one assignment (a class_problems row).
 * "on_time" / "late" compare the FIRST Accepted submission's timestamp
 * against the due date -- a student who nails it before the deadline and
 * keeps polishing afterwards is still on time, which is what an instructor
 * actually wants to know.
 */
export async function assignmentStatus({ classId, questionId }) {
  const cp = await db.get('SELECT due_at FROM class_problems WHERE class_id = ? AND question_id = ?', classId, questionId);
  if (!cp) return null;

  const members = await db.all(
    `SELECT u.id, u.display_name, u.email
     FROM class_members m JOIN users u ON u.id = m.user_id
     WHERE m.class_id = ? ORDER BY LOWER(u.display_name)`,
    classId,
  );

  const firstAccepted = new Map(
    (
      await db.all(
        `SELECT s.user_id, MIN(s.submitted_at) AS first_accepted_at, MAX(s.score) AS best_score
         FROM submissions s
         WHERE s.question_id = ? AND s.verdict = 'Accepted'
           AND s.user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
         GROUP BY s.user_id`,
        questionId,
        classId,
      )
    ).map((r) => [r.user_id, r]),
  );

  const roster = members.map((m) => {
    const solved = firstAccepted.get(m.id);
    let status = 'missing';
    if (solved) {
      const solvedMs = Date.parse(solved.first_accepted_at);
      const dueMs = cp.due_at ? Date.parse(cp.due_at) : NaN;
      status = Number.isFinite(dueMs) && solvedMs > dueMs ? 'late' : 'on_time';
    }
    return {
      userId: m.id,
      name: m.display_name,
      email: m.email,
      status,
      submittedAt: solved?.first_accepted_at ?? null,
      bestScore: solved?.best_score ?? null,
    };
  });

  return {
    dueAt: cp.due_at,
    total: roster.length,
    onTime: roster.filter((r) => r.status === 'on_time').length,
    late: roster.filter((r) => r.status === 'late').length,
    missing: roster.filter((r) => r.status === 'missing').length,
    roster,
  };
}

/**
 * Resolve whether `questionId` is a TIMED assignment for `userId` right now
 * -- i.e. attached, with a timed window, to a class the user is a member
 * of -- and if so, whether and when they started it.
 *
 * Scoped to (user, question) rather than (class, question): a submission is
 * graded against the question, not against any one class, so that is the
 * natural key for "has this student's clock started". A student who is a
 * member of two different classes that both time the SAME question is an
 * edge case this does not attempt to disambiguate -- whichever class
 * attached it first wins.
 */
export async function timedAssignmentFor(userId, questionId) {
  const row = await db.get(
    `SELECT cp.timed_minutes AS timed_minutes,
            aa.started_at AS started_at,
            CASE WHEN aa.started_at IS NOT NULL
                 THEN aa.started_at + (cp.timed_minutes * INTERVAL '1 minute')
            END AS deadline,
            CASE WHEN aa.started_at IS NOT NULL
                 THEN NOW() > (aa.started_at + (cp.timed_minutes * INTERVAL '1 minute'))
            END AS expired,
            CASE WHEN aa.started_at IS NOT NULL
                 THEN NOW() > (aa.started_at + (cp.timed_minutes * INTERVAL '1 minute') + INTERVAL '10 seconds')
            END AS hard_expired,
            NOW() AS server_now,
            CASE WHEN aa.started_at IS NOT NULL
                 THEN CAST(ROUND(EXTRACT(EPOCH FROM ((aa.started_at + (cp.timed_minutes * INTERVAL '1 minute')) - NOW()))) AS INTEGER)
            END AS remaining_seconds
     FROM class_problems cp
     JOIN class_members cm ON cm.class_id = cp.class_id AND cm.user_id = ?
     LEFT JOIN assignment_attempts aa ON aa.user_id = ? AND aa.question_id = cp.question_id
     WHERE cp.question_id = ? AND cp.timed_minutes IS NOT NULL
     ORDER BY cp.added_at ASC LIMIT 1`,
    userId,
    userId,
    questionId,
  );
  if (!row) return null;

  return {
    timedMinutes: row.timed_minutes,
    startedAt: row.started_at,
    deadline: row.deadline,
    expired: Boolean(row.expired),
    // Expired beyond a 10 s grace for network latency of the auto-submit.
    hardExpired: Boolean(row.hard_expired),
    // The server's clock, so the countdown is immune to a wrong device clock
    // and resumes correctly after a refresh or crash.
    serverNow: row.server_now,
    remainingSeconds: row.remaining_seconds === null ? null : Math.max(0, row.remaining_seconds),
  };
}

/**
 * Start the clock on a timed assignment. Idempotent: starting twice does
 * not push the deadline back, which is the whole point of persisting
 * `started_at` server-side instead of trusting a client-held timer.
 */
export async function startTimedAttempt(userId, questionId) {
  const timed = await timedAssignmentFor(userId, questionId);
  if (!timed) return null;
  await db.run(
    'INSERT INTO assignment_attempts (user_id, question_id, exam_token) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    userId,
    questionId,
    generateExamToken(),
  );
  // An attempt started before watermarking existed has no code yet.
  await db.run(
    'UPDATE assignment_attempts SET exam_token = ? WHERE user_id = ? AND question_id = ? AND exam_token IS NULL',
    generateExamToken(),
    userId,
    questionId,
  );
  return timedAssignmentFor(userId, questionId);
}

/**
 * Pairwise similarity across a class's submissions to one assigned problem.
 *
 * Each student is represented by their single BEST-scoring submission (ties
 * broken by the most recent) -- the one that would actually stand as their
 * answer, not every attempt they made while debugging. A pair is reported
 * only when BOTH sides are long enough to compare meaningfully; most of a
 * trivial problem's solution space is boilerplate every honest submission
 * shares, and flagging that would just be noise.
 *
 * This produces a SIGNAL for a person to read, not a verdict: two students
 * can converge on near-identical code with no copying involved, especially
 * on a short, simple problem. The result says so explicitly.
 */
export async function plagiarismReport({ classId, questionId }) {
  const cp = await db.get('SELECT 1 FROM class_problems WHERE class_id = ? AND question_id = ?', classId, questionId);
  if (!cp) return null;

  const best = await db.all(
    `SELECT user_id, code, language FROM (
       SELECT s.user_id, s.code, s.language,
              ROW_NUMBER() OVER (PARTITION BY s.user_id ORDER BY s.score DESC, s.submitted_at DESC) AS rn
       FROM submissions s
       WHERE s.question_id = ? AND s.user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
     ) sub WHERE rn = 1`,
    questionId,
    classId,
  );

  const members = await db.all(
    `SELECT u.id, u.display_name, u.email
     FROM class_members m JOIN users u ON u.id = m.user_id
     WHERE m.class_id = ?`,
    classId,
  );
  const nameById = new Map(members.map((m) => [m.id, { name: m.display_name, email: m.email }]));

  const fingerprints = best
    .map((s) => ({ userId: s.user_id, fp: fingerprint(s.code, s.language) }))
    .filter((s) => s.fp); // drop anyone whose submission was too short to compare

  const pairs = [];
  for (let i = 0; i < fingerprints.length; i += 1) {
    for (let j = i + 1; j < fingerprints.length; j += 1) {
      const score = similarity(fingerprints[i].fp, fingerprints[j].fp);
      if (score === null) continue;
      pairs.push({
        a: { userId: fingerprints[i].userId, ...nameById.get(fingerprints[i].userId) },
        b: { userId: fingerprints[j].userId, ...nameById.get(fingerprints[j].userId) },
        score,
        band: similarityBand(score),
      });
    }
  }
  pairs.sort((x, y) => y.score - x.score);

  return {
    comparable: fingerprints.length,
    total: members.length,
    // Two distinct reasons a member is excluded, kept separate rather than
    // merged into one count -- "never submitted" and "submitted something
    // too short to fingerprint" call for different follow-up from a teacher.
    noSubmission: members.length - best.length,
    tooShortToCompare: best.length - fingerprints.length,
    pairs,
  };
}

const CROSS_COHORT_LIMIT = 50;

/**
 * Cross-cohort plagiarism: the same similarity engine as plagiarismReport,
 * but comparing the CURRENT class's submissions against submissions from
 * PAST offerings of the same problem -- other classes, owned by this same
 * instructor, that also had this question attached. That is where real
 * recycling actually happens (a solution passed down from a previous
 * semester), and the current-roster-only check above cannot see it by
 * construction.
 *
 * Scoped strictly to classes THIS instructor owns: an instructor already
 * has full access to every submission in every class they teach, so
 * comparing across their own past and present classes reveals nothing they
 * could not already see one class at a time. It never reaches into another
 * instructor's classes.
 */
export async function crossCohortMatches({ classId, questionId, instructorId }) {
  const otherClasses = await db.all(
    `SELECT DISTINCT c.id, c.public_id, c.name
     FROM classes c JOIN class_problems cp ON cp.class_id = c.id
     WHERE c.instructor_id = ? AND cp.question_id = ? AND c.id != ?`,
    instructorId,
    questionId,
    classId,
  );

  if (otherClasses.length === 0) return { available: false, pastClasses: [] };

  const classNameById = new Map(otherClasses.map((c) => [c.id, c.name]));
  const otherClassIds = otherClasses.map((c) => c.id);
  const placeholders = otherClassIds.map(() => '?').join(',');

  // One row per (past student, the first of those past classes they were a
  // member of) -- a student who took the course twice is attributed to
  // just one of those classes for display, which is enough to say "this
  // looks like a submission from a previous offering."
  const pastMembers = await db.all(
    `SELECT user_id, MIN(class_id) AS class_id
     FROM class_members WHERE class_id IN (${placeholders})
     GROUP BY user_id`,
    ...otherClassIds,
  );

  const currentMemberIds = new Set(
    (await db.all('SELECT user_id FROM class_members WHERE class_id = ?', classId)).map((r) => r.user_id),
  );

  let pastBest = [];
  let pastUsers = [];
  if (pastMembers.length > 0) {
    const pastIds = pastMembers.map((m) => m.user_id);
    const pastPlaceholders = pastIds.map(() => '?').join(',');
    pastBest = await db.all(
      `SELECT user_id, code, language FROM (
         SELECT s.user_id, s.code, s.language,
                ROW_NUMBER() OVER (PARTITION BY s.user_id ORDER BY s.score DESC, s.submitted_at DESC) AS rn
         FROM submissions s
         WHERE s.question_id = ? AND s.user_id IN (${pastPlaceholders})
       ) sub WHERE rn = 1`,
      questionId,
      ...pastIds,
    );
    pastUsers = await db.all(
      `SELECT id, display_name, email FROM users WHERE id IN (${pastPlaceholders})`,
      ...pastIds,
    );
  }
  const pastNameById = new Map(pastUsers.map((u) => [u.id, { name: u.display_name, email: u.email }]));
  const pastClassByUser = new Map(pastMembers.map((m) => [m.user_id, classNameById.get(m.class_id)]));

  const pastFingerprints = pastBest
    .map((s) => ({ userId: s.user_id, fp: fingerprint(s.code, s.language) }))
    .filter((s) => s.fp && !currentMemberIds.has(s.userId)); // exclude anyone also in the current roster

  const currentBest = await db.all(
    `SELECT user_id, code, language FROM (
       SELECT s.user_id, s.code, s.language,
              ROW_NUMBER() OVER (PARTITION BY s.user_id ORDER BY s.score DESC, s.submitted_at DESC) AS rn
       FROM submissions s
       WHERE s.question_id = ? AND s.user_id IN (SELECT user_id FROM class_members WHERE class_id = ?)
     ) sub WHERE rn = 1`,
    questionId,
    classId,
  );
  const currentMembers = await db.all(
    'SELECT u.id, u.display_name, u.email FROM class_members m JOIN users u ON u.id = m.user_id WHERE m.class_id = ?',
    classId,
  );
  const currentNameById = new Map(currentMembers.map((m) => [m.id, { name: m.display_name, email: m.email }]));
  const currentFingerprints = currentBest
    .map((s) => ({ userId: s.user_id, fp: fingerprint(s.code, s.language) }))
    .filter((s) => s.fp);

  const pairs = [];
  for (const cur of currentFingerprints) {
    for (const past of pastFingerprints) {
      const score = similarity(cur.fp, past.fp);
      if (score === null) continue;
      pairs.push({
        current: { userId: cur.userId, ...currentNameById.get(cur.userId) },
        past: {
          userId: past.userId,
          ...pastNameById.get(past.userId),
          className: pastClassByUser.get(past.userId),
        },
        score,
        band: similarityBand(score),
      });
    }
  }
  pairs.sort((x, y) => y.score - x.score);

  return {
    available: true,
    pastClasses: otherClasses.map((c) => ({ id: c.public_id, name: c.name })),
    comparablePastStudents: pastFingerprints.length,
    pairs: pairs.slice(0, CROSS_COHORT_LIMIT),
  };
}

/**
 * Whether `userId` may interact with `question` at all — view its statement,
 * run code against it, submit to it.
 *
 * Bank and AI-generated questions keep their existing (open) visibility; this
 * only narrows things for source === 'instructor', where misuse has a real
 * consequence an instructor practice problem does not: a problem attached to
 * a class can be exam content, and a student outside that class — or before
 * the problem has been assigned anywhere — must not be able to read it, let
 * alone submit to it and have that graded.
 */
export async function canAccessQuestion(question, userId) {
  if (question.source !== 'instructor') return true;
  return canAccessInstructorQuestion(question.id, userId);
}

/**
 * Whether `userId` may see an instructor-authored question: its author, a
 * member of a class it is attached to, or anyone at all if the author has
 * explicitly made it public (a shareable link outside any roster).
 */
export async function canAccessInstructorQuestion(questionId, userId) {
  const row = await db.get('SELECT created_by, is_public FROM questions WHERE id = ?', questionId);
  if (!row) return false;
  if (row.created_by === userId) return true;
  if (await db.get("SELECT 1 FROM users WHERE id = ? AND role = 'admin'", userId)) return true;
  if (row.is_public) return true;
  return Boolean(
    await db.get(
      `SELECT 1 FROM class_problems cp
       JOIN class_members m ON m.class_id = cp.class_id
       WHERE cp.question_id = ? AND m.user_id = ?`,
      questionId,
      userId,
    ),
  );
}

/** Toggle whether an instructor-authored question is reachable without class membership. Author-only. */
export async function setQuestionPublic({ questionId, instructorId, isPublic }) {
  return (
    (
      await db.run(
        "UPDATE questions SET is_public = ? WHERE id = ? AND created_by = ? AND source = 'instructor'",
        isPublic ? 1 : 0,
        questionId,
        instructorId,
      )
    ).changes > 0
  );
}
