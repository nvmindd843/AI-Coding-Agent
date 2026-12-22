-- ---------------------------------------------------------------------------
-- AI Coding Agent — PostgreSQL (Supabase) relational schema
--
-- Security note: hidden test cases live in `test_cases` with is_hidden = 1 and
-- are NEVER selected by any route that serializes to the client. The only code
-- paths that read them are the evaluation engine and the question validator.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
  id                  SERIAL PRIMARY KEY,
  email               TEXT    NOT NULL UNIQUE,
  display_name        TEXT    NOT NULL,
  password_hash       TEXT    NOT NULL,   -- scrypt: <saltHex>:<hashHex>
  role                TEXT    NOT NULL DEFAULT 'student',
  skill_level         TEXT    NOT NULL DEFAULT 'beginner',
  preferred_language  TEXT    NOT NULL DEFAULT 'python',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at        TIMESTAMPTZ,
  suspended           INTEGER NOT NULL DEFAULT 0,
  token_version       INTEGER NOT NULL DEFAULT 0,
  skill_level_override INTEGER NOT NULL DEFAULT 0,
  leaderboard_optin   INTEGER NOT NULL DEFAULT 0,
  srn                 TEXT,
  roll_no             TEXT,
  mobile              TEXT,
  division            TEXT,
  semester            TEXT,
  course              TEXT,
  department          TEXT,
  designation         TEXT,
  academic_year       TEXT,
  course_code         TEXT,
  external_user_id    TEXT,
  totp_secret         TEXT,
  totp_enabled        INTEGER NOT NULL DEFAULT 0,
  totp_last_step      INTEGER NOT NULL DEFAULT 0,
  totp_recovery_json  TEXT,
  approval_status     TEXT    NOT NULL DEFAULT 'approved'
);

CREATE TABLE IF NOT EXISTS topics (
  id    SERIAL PRIMARY KEY,
  slug  TEXT NOT NULL UNIQUE,
  name  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS questions (
  id                 SERIAL PRIMARY KEY,
  public_id          TEXT    NOT NULL UNIQUE,       -- e.g. Q-8FA31C
  title              TEXT    NOT NULL,
  statement          TEXT    NOT NULL,
  input_format       TEXT    NOT NULL,
  output_format      TEXT    NOT NULL,
  constraints_json   TEXT    NOT NULL,              -- JSON array of strings
  examples_json      TEXT    NOT NULL,              -- JSON array {input,output,explanation}
  difficulty         TEXT    NOT NULL,              -- easy | medium | hard
  topic_slug         TEXT    NOT NULL,
  time_complexity    TEXT    NOT NULL,
  space_complexity   TEXT    NOT NULL,
  -- Reference implementation. Used to derive expected outputs and to answer an
  -- explicit user request for a solution. Never exposed by list/detail routes.
  reference_language TEXT    NOT NULL,
  reference_code     TEXT    NOT NULL,
  generator_code     TEXT,                          -- python test-input generator
  source             TEXT    NOT NULL DEFAULT 'anthropic',
  model              TEXT,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  validation_json    TEXT,                          -- record of the validation pass
  hints_json         TEXT,
  tier               TEXT,
  is_public          INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_questions_topic ON questions(topic_slug, difficulty);

CREATE TABLE IF NOT EXISTS test_cases (
  id              SERIAL PRIMARY KEY,
  question_id     INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  ordinal         INTEGER NOT NULL,
  category        TEXT    NOT NULL,   -- basic|normal|boundary|edge|large|stress|random
  is_hidden       INTEGER NOT NULL,   -- 0 = shown to user, 1 = evaluation only
  weight          DOUBLE PRECISION NOT NULL DEFAULT 1,
  input           TEXT    NOT NULL,
  expected_output TEXT    NOT NULL,   -- produced by executing the reference solution
  explanation     TEXT
);

CREATE INDEX IF NOT EXISTS idx_test_cases_question ON test_cases(question_id, is_hidden);

CREATE TABLE IF NOT EXISTS submissions (
  id              SERIAL PRIMARY KEY,
  public_id       TEXT    NOT NULL UNIQUE,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id     INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  question_title  TEXT    NOT NULL,   -- denormalised so history survives edits
  topic_slug      TEXT    NOT NULL,
  difficulty      TEXT    NOT NULL,
  language        TEXT    NOT NULL,
  code            TEXT    NOT NULL,
  submitted_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verdict         TEXT    NOT NULL,
  score           DOUBLE PRECISION NOT NULL,
  passed_count    INTEGER NOT NULL,
  failed_count    INTEGER NOT NULL,
  total_count     INTEGER NOT NULL,
  max_time_ms     INTEGER NOT NULL DEFAULT 0,
  total_time_ms   INTEGER NOT NULL DEFAULT 0,
  max_memory_kb   INTEGER NOT NULL DEFAULT 0,
  compile_output  TEXT,
  feedback_json   TEXT,
  confidence      INTEGER,
  is_repeat       INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_submissions_user ON submissions(user_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_submissions_question ON submissions(user_id, question_id);

-- Per-test outcome. `input`/`expected_output` are deliberately NOT duplicated
-- here: results for hidden tests must never leak the data behind them.
CREATE TABLE IF NOT EXISTS evaluation_results (
  id             SERIAL PRIMARY KEY,
  submission_id  INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  test_case_id   INTEGER NOT NULL REFERENCES test_cases(id) ON DELETE CASCADE,
  ordinal        INTEGER NOT NULL,
  category       TEXT    NOT NULL,
  is_hidden      INTEGER NOT NULL,
  status         TEXT    NOT NULL,  -- passed|wrong_answer|runtime_error|tle|mle|compile_error
  weight         DOUBLE PRECISION NOT NULL,
  time_ms        INTEGER NOT NULL DEFAULT 0,
  memory_kb      INTEGER NOT NULL DEFAULT 0,
  error_excerpt  TEXT
);

CREATE INDEX IF NOT EXISTS idx_eval_submission ON evaluation_results(submission_id);

CREATE TABLE IF NOT EXISTS skill_profiles (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic_slug      TEXT    NOT NULL,
  proficiency     DOUBLE PRECISION NOT NULL DEFAULT 50,
  attempts        INTEGER NOT NULL DEFAULT 0,
  solved          INTEGER NOT NULL DEFAULT 0,
  last_score      DOUBLE PRECISION,
  last_difficulty TEXT,
  next_difficulty TEXT    NOT NULL DEFAULT 'easy',
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, topic_slug)
);

-- Append-only audit trail.
CREATE TABLE IF NOT EXISTS activity_log (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind       TEXT NOT NULL,
  detail     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hint_reveals (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  revealed    INTEGER NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS quiz_items (
  id           SERIAL PRIMARY KEY,
  public_id    TEXT    NOT NULL UNIQUE,
  module_id    TEXT    NOT NULL,
  ordinal      INTEGER NOT NULL,
  kind         TEXT    NOT NULL,          -- predict_output | mcq
  prompt       TEXT    NOT NULL,
  language     TEXT,
  snippet      TEXT,
  options_json TEXT,
  answer       TEXT    NOT NULL,
  explanation  TEXT    NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quiz_module ON quiz_items(module_id, ordinal);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id      INTEGER NOT NULL REFERENCES quiz_items(id) ON DELETE CASCADE,
  answer_given TEXT    NOT NULL,
  correct      INTEGER NOT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quiz_attempts ON quiz_attempts(user_id, item_id);

CREATE TABLE IF NOT EXISTS classes (
  id              SERIAL PRIMARY KEY,
  public_id       TEXT    NOT NULL UNIQUE,
  name            TEXT    NOT NULL,
  instructor_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  join_code       TEXT    NOT NULL UNIQUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  open_enrollment INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_classes_instructor ON classes(instructor_id);

CREATE TABLE IF NOT EXISTS class_members (
  class_id  INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  note      TEXT,
  PRIMARY KEY (class_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_class_members_user ON class_members(user_id);

CREATE TABLE IF NOT EXISTS class_problems (
  class_id      INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  question_id   INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  added_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  due_at        TIMESTAMPTZ,
  timed_minutes INTEGER,
  PRIMARY KEY (class_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_class_problems_question ON class_problems(question_id);

-- Mutation challenges were removed; their tables (never used) go with them.
DROP TABLE IF EXISTS mutation_attempts;
DROP TABLE IF EXISTS mutation_challenges;

CREATE TABLE IF NOT EXISTS help_requests (
  id          SERIAL PRIMARY KEY,
  public_id   TEXT    NOT NULL UNIQUE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  note        TEXT,
  status      TEXT    NOT NULL DEFAULT 'open',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_help_requests_status ON help_requests(status, user_id);

CREATE TABLE IF NOT EXISTS mistake_log (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  topic_slug    TEXT    NOT NULL,
  tag           TEXT    NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mistake_log_user ON mistake_log(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS assignment_attempts (
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id       INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  started_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  exam_token        TEXT,
  status            TEXT    NOT NULL DEFAULT 'in_progress',
  ended_at          TIMESTAMPTZ,
  end_reason        TEXT,
  snapshot_code     TEXT,
  snapshot_language TEXT,
  snapshot_at       TIMESTAMPTZ,
  final_score       DOUBLE PRECISION,
  final_verdict     TEXT,
  PRIMARY KEY (user_id, question_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_attempts_exam_token ON assignment_attempts(exam_token);

CREATE TABLE IF NOT EXISTS practice_sessions (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  exam_token  TEXT    NOT NULL UNIQUE,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_practice_sessions_open ON practice_sessions(user_id, question_id, ended_at);

CREATE TABLE IF NOT EXISTS exam_violations (
  id         SERIAL PRIMARY KEY,
  exam_token TEXT NOT NULL,
  type       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exam_violations_token ON exam_violations(exam_token, created_at);

CREATE TABLE IF NOT EXISTS user_badges (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  badge      TEXT    NOT NULL,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, badge)
);

-- Peer review was removed; its table (never used) goes with it.
DROP TABLE IF EXISTS peer_reviews;

CREATE TABLE IF NOT EXISTS platform_settings (
  id                      INTEGER PRIMARY KEY CHECK (id = 1),
  require_signup_approval INTEGER NOT NULL DEFAULT 0
);

INSERT INTO platform_settings (id, require_signup_approval) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS live_sessions (
  id          SERIAL PRIMARY KEY,
  public_id   TEXT    NOT NULL UNIQUE,
  class_id    INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  started_by  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at     TIMESTAMPTZ NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'active',
  ended_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_live_sessions_class ON live_sessions(class_id, status);

-- Left over from the first version of the run limit; the queue replaced it.
DROP TABLE IF EXISTS exec_slots;

-- The first-come, first-served line for Run and Submit (see
-- evaluation/gradingQueue.js). A click adds a row and answers at once; at
-- most a few rows are 'running' across all server instances.
CREATE TABLE IF NOT EXISTS grading_jobs (
  id                 SERIAL PRIMARY KEY,
  public_id          TEXT    NOT NULL UNIQUE,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_public_id TEXT    NOT NULL,
  language           TEXT    NOT NULL,
  code               TEXT    NOT NULL,
  confidence         INTEGER,
  status             TEXT    NOT NULL DEFAULT 'queued', -- queued | running | done | error
  attempts           INTEGER NOT NULL DEFAULT 0,
  lease_until        TIMESTAMPTZ,
  result_json        TEXT,
  error              TEXT,
  error_status       INTEGER,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at         TIMESTAMPTZ,
  finished_at        TIMESTAMPTZ
);

ALTER TABLE grading_jobs ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'submit'; -- run | submit

CREATE INDEX IF NOT EXISTS idx_grading_jobs_status ON grading_jobs(status, id);
CREATE INDEX IF NOT EXISTS idx_grading_jobs_user ON grading_jobs(user_id, id);

-- ---------------------------------------------------------------------------
-- Class quizzes: descriptive (written-answer) questions on one DSA topic.
-- A model writes the questions (faculty review and edit them before opening
-- the quiz); every member of the class answers once; two different models
-- mark each answer independently. The final mark of an answer is the average
-- of the two, unless they differ by more than the quiz's review_threshold,
-- in which case a faculty member sets it.
-- status: draft (faculty only) | open | closed.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS class_quizzes (
  id                 SERIAL PRIMARY KEY,
  public_id          TEXT    NOT NULL UNIQUE,
  class_id           INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
  topic_slug         TEXT    NOT NULL,
  title              TEXT    NOT NULL,
  description        TEXT    NOT NULL DEFAULT '',
  status             TEXT    NOT NULL DEFAULT 'draft',
  due_at             TIMESTAMPTZ,
  time_limit_minutes INTEGER,
  review_threshold   DOUBLE PRECISION NOT NULL DEFAULT 1.5,
  generator_model    TEXT,
  created_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_class_quizzes_class ON class_quizzes(class_id, topic_slug);

CREATE TABLE IF NOT EXISTS class_quiz_questions (
  id              SERIAL PRIMARY KEY,
  quiz_id         INTEGER NOT NULL REFERENCES class_quizzes(id) ON DELETE CASCADE,
  ordinal         INTEGER NOT NULL,
  prompt          TEXT    NOT NULL,
  model_answer    TEXT    NOT NULL DEFAULT '',
  key_points_json TEXT    NOT NULL DEFAULT '[]',
  points          DOUBLE PRECISION NOT NULL DEFAULT 10   -- maximum marks
);

CREATE INDEX IF NOT EXISTS idx_class_quiz_questions_quiz ON class_quiz_questions(quiz_id, ordinal);

CREATE TABLE IF NOT EXISTS class_quiz_attempts (
  id             SERIAL PRIMARY KEY,
  quiz_id        INTEGER NOT NULL REFERENCES class_quizzes(id) ON DELETE CASCADE,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  started_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at   TIMESTAMPTZ,
  answers_json   TEXT,                       -- JSON array of answer texts
  score          DOUBLE PRECISION,           -- sum of final marks, once every answer has one
  max_score      DOUBLE PRECISION,
  grading_status TEXT,                       -- grading | needs_review | graded
  UNIQUE (quiz_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_class_quiz_attempts_user ON class_quiz_attempts(user_id);

-- Proctoring: times the student left the quiz screen, the answers saved while
-- they wrote (handed in if proctoring ends the attempt), and why it ended.
ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS violations INTEGER NOT NULL DEFAULT 0;
ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS violation_log_json TEXT;
ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS last_violation_at TIMESTAMPTZ;
ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS draft_json TEXT;
ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS ended_reason TEXT;

-- One row per answer: both model marks, and the final mark.
-- status: queued | grading | graded | needs_review | reviewed | error
CREATE TABLE IF NOT EXISTS class_quiz_answers (
  id                SERIAL PRIMARY KEY,
  attempt_id        INTEGER NOT NULL REFERENCES class_quiz_attempts(id) ON DELETE CASCADE,
  question_id       INTEGER NOT NULL REFERENCES class_quiz_questions(id) ON DELETE CASCADE,
  ordinal           INTEGER NOT NULL,
  answer            TEXT    NOT NULL DEFAULT '',
  max_marks         DOUBLE PRECISION NOT NULL,
  grader_a_model    TEXT,
  grader_a_score    DOUBLE PRECISION,
  grader_a_feedback TEXT,
  grader_b_model    TEXT,
  grader_b_score    DOUBLE PRECISION,
  grader_b_feedback TEXT,
  average_score     DOUBLE PRECISION,
  final_score       DOUBLE PRECISION,
  status            TEXT    NOT NULL DEFAULT 'queued',
  review_comment    TEXT,
  reviewed_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at       TIMESTAMPTZ,
  grade_attempts    INTEGER NOT NULL DEFAULT 0,
  lease_until       TIMESTAMPTZ,
  last_error        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  graded_at         TIMESTAMPTZ,
  UNIQUE (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_class_quiz_answers_status ON class_quiz_answers(status, id);

-- Databases created while quizzes were multiple-choice: move them to the
-- descriptive shape above. No-ops once applied.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'class_quiz_questions' AND column_name = 'options_json') THEN
    ALTER TABLE class_quizzes ADD COLUMN IF NOT EXISTS review_threshold DOUBLE PRECISION NOT NULL DEFAULT 1.5;
    ALTER TABLE class_quizzes ADD COLUMN IF NOT EXISTS generator_model TEXT;
    ALTER TABLE class_quiz_questions DROP COLUMN IF EXISTS code_snippet;
    ALTER TABLE class_quiz_questions DROP COLUMN IF EXISTS options_json;
    ALTER TABLE class_quiz_questions DROP COLUMN IF EXISTS correct_index;
    ALTER TABLE class_quiz_questions DROP COLUMN IF EXISTS explanation;
    ALTER TABLE class_quiz_questions ADD COLUMN IF NOT EXISTS model_answer TEXT NOT NULL DEFAULT '';
    ALTER TABLE class_quiz_questions ADD COLUMN IF NOT EXISTS key_points_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS grading_status TEXT;
  END IF;
END $$;
DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_name = 'class_quiz_questions' AND column_name = 'points') <> 'double precision' THEN
    ALTER TABLE class_quiz_questions ALTER COLUMN points TYPE DOUBLE PRECISION;
    ALTER TABLE class_quiz_questions ALTER COLUMN points SET DEFAULT 10;
  END IF;
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_name = 'class_quiz_attempts' AND column_name = 'score') <> 'double precision' THEN
    ALTER TABLE class_quiz_attempts ALTER COLUMN score TYPE DOUBLE PRECISION;
    ALTER TABLE class_quiz_attempts ALTER COLUMN max_score TYPE DOUBLE PRECISION;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Live proctoring (camera + microphone, live viewing, recordings).
--
-- One room per (class, exam). The exam is a class quiz or a timed assignment;
-- scope_id is class_quizzes.id or questions.id. Evidence outlives the things it
-- describes: deleting a class or an account keeps the proctoring record (class
-- and candidate names are copied in) until the retention period removes it.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS proctor_rooms (
  id               SERIAL PRIMARY KEY,
  public_id        TEXT    NOT NULL UNIQUE,
  class_id         INTEGER REFERENCES classes(id) ON DELETE SET NULL,
  class_name       TEXT    NOT NULL DEFAULT '',
  scope_kind       TEXT    NOT NULL CHECK (scope_kind IN ('quiz', 'assignment')),
  scope_id         INTEGER NOT NULL,
  scope_title      TEXT    NOT NULL DEFAULT '',
  room_name        TEXT    NOT NULL UNIQUE,
  enabled          INTEGER NOT NULL DEFAULT 1,
  record           INTEGER NOT NULL DEFAULT 1,
  max_students     INTEGER NOT NULL DEFAULT 200,
  retention_days   INTEGER NOT NULL DEFAULT 30,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at         TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_proctor_rooms_scope ON proctor_rooms(class_id, scope_kind, scope_id);

CREATE TABLE IF NOT EXISTS proctor_sessions (
  id               SERIAL PRIMARY KEY,
  room_id          INTEGER NOT NULL REFERENCES proctor_rooms(id) ON DELETE CASCADE,
  user_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  candidate_name   TEXT    NOT NULL DEFAULT '',
  candidate_email  TEXT    NOT NULL DEFAULT '',
  identity         TEXT    NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'pending',  -- pending | live | disconnected | ended
  consent_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  consent_version  TEXT    NOT NULL,
  token_issued_at  TIMESTAMPTZ,
  confirmed_at     TIMESTAMPTZ,                          -- server verified camera + mic are publishing
  first_joined_at  TIMESTAMPTZ,
  last_seen_at     TIMESTAMPTZ,
  left_at          TIMESTAMPTZ,
  ended_at         TIMESTAMPTZ,
  join_count       INTEGER NOT NULL DEFAULT 0,
  ip               TEXT,
  user_agent       TEXT,
  UNIQUE (room_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_proctor_sessions_room ON proctor_sessions(room_id, status);
CREATE INDEX IF NOT EXISTS idx_proctor_sessions_identity ON proctor_sessions(identity);

CREATE TABLE IF NOT EXISTS proctor_events (
  id          SERIAL PRIMARY KEY,
  session_id  INTEGER NOT NULL REFERENCES proctor_sessions(id) ON DELETE CASCADE,
  type        TEXT    NOT NULL,
  source      TEXT    NOT NULL DEFAULT 'client',   -- client | server
  detail      TEXT,
  webhook_id  TEXT UNIQUE,                         -- makes webhook retries harmless
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proctor_events_session ON proctor_events(session_id, created_at);

-- One row per recorded track file (a student who reconnects has several).
CREATE TABLE IF NOT EXISTS proctor_recordings (
  id            SERIAL PRIMARY KEY,
  session_id    INTEGER NOT NULL REFERENCES proctor_sessions(id) ON DELETE CASCADE,
  egress_id     TEXT    NOT NULL UNIQUE,
  track_kind    TEXT    NOT NULL DEFAULT 'video',  -- video | audio
  storage_key   TEXT    NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'complete', -- complete | failed | deleted
  started_at    TIMESTAMPTZ,
  ended_at      TIMESTAMPTZ,
  duration_ms   BIGINT,
  size_bytes    BIGINT,
  error         TEXT,
  delete_after  TIMESTAMPTZ NOT NULL,
  deleted_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_proctor_recordings_session ON proctor_recordings(session_id, started_at);
CREATE INDEX IF NOT EXISTS idx_proctor_recordings_expiry ON proctor_recordings(delete_after) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- Automatic detection, termination and appeals (quizzes).
--   * proctor_faults: every confirmed violation the detector reports. `counted`
--     faults add up to the limit; instant ones (phone, speech) end the exam.
--   * Footage is kept only around flagged moments (see proctoring/service.js).
--   * proctor_appeals: one per terminated sitting, filed within 5 minutes.
-- ---------------------------------------------------------------------------
ALTER TABLE proctor_sessions ADD COLUMN IF NOT EXISTS fault_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE proctor_sessions ADD COLUMN IF NOT EXISTS detector_seen_at TIMESTAMPTZ;
ALTER TABLE proctor_sessions ADD COLUMN IF NOT EXISTS terminated_at TIMESTAMPTZ;
ALTER TABLE proctor_sessions ADD COLUMN IF NOT EXISTS terminated_reason TEXT;
ALTER TABLE proctor_rooms ALTER COLUMN retention_days SET DEFAULT 10;

CREATE TABLE IF NOT EXISTS proctor_faults (
  id           SERIAL PRIMARY KEY,
  session_id   INTEGER NOT NULL REFERENCES proctor_sessions(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL,                  -- no_face | multiple_faces | camera_covered | phone | speech
  counted      INTEGER NOT NULL DEFAULT 1,        -- 1 = adds to the fault total
  terminating  INTEGER NOT NULL DEFAULT 0,        -- 1 = this one ended the exam
  detail       TEXT,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  voided_at    TIMESTAMPTZ,
  voided_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_proctor_faults_session ON proctor_faults(session_id, occurred_at);

CREATE TABLE IF NOT EXISTS proctor_appeals (
  id            SERIAL PRIMARY KEY,
  session_id    INTEGER NOT NULL UNIQUE REFERENCES proctor_sessions(id) ON DELETE CASCADE,
  fault_id      INTEGER REFERENCES proctor_faults(id) ON DELETE SET NULL,
  status        TEXT    NOT NULL DEFAULT 'pending',   -- pending | approved | declined
  message       TEXT,
  requested_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at    TIMESTAMPTZ,
  decision_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_proctor_appeals_status ON proctor_appeals(status);

ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS terminated_at TIMESTAMPTZ;
ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS time_left_ms BIGINT;
ALTER TABLE class_quiz_attempts ADD COLUMN IF NOT EXISTS deadline_override TIMESTAMPTZ;
