# AI Coding Agent

A local-first coding-assessment platform. It generates programming questions with
an LLM, then grades submissions **deterministically** by executing them against
hidden tests in a sandbox — the model never decides whether an answer is correct.

Phase 1 (local development) is complete. Nothing is deployed or exposed to the
internet.

---

## Quick start

```bash
npm run install:all
```

```bash
cp .env.example .env
```

Then set `DATABASE_URL` in `.env` to a PostgreSQL database (a local Postgres
or a Supabase connection string). The server will not start without one; the
schema is created automatically on first start.

```bash
npm start
```

Open **http://127.0.0.1:4000**.

**No API key is required.** The platform ships with a built-in bank of 33
problems at easy, medium and hard, and Practice serves from
it automatically. Adding `ANTHROPIC_API_KEY` to `.env` is optional and switches
Practice to writing brand-new problems on demand instead.

`npm start` builds the client and serves the whole app — UI and API — from one
origin on one port.

For development with hot reload instead, `npm run dev` runs the API on `:4000`
and the Vite dev server on `:5173`; open `http://127.0.0.1:5173`.

### Useful commands

| Command | What it does |
|---|---|
| `npm start` | Build the client and serve app + API on `:4000` |
| `npm run dev` | API with watch mode + Vite dev server |
| `npm run doctor` | Check toolchains, sandbox limits, and API key |
| `npm test` | Full end-to-end workflow suite (169 tests) |
| `npm --prefix server run seed:fixtures` | Load two fixture questions + a demo account |

The fixtures give you something to grade without spending API calls. They are
test data, not a substitute for the generator, and they go through the identical
validation path. The demo account is `demo@example.com` / `demo-password-123`.

---

## Architecture

```
                            Browser (React + Monaco)
                                      │
                                      ▼
                          Express API  ──  JWT auth, zod validation,
                                            per-user rate limits
                ┌─────────────────────┼─────────────────────┐
                ▼                     ▼                     ▼
        Question Service        Code Service            Analytics
                │                     │                     │
                ▼                     ▼                     ▼
        Anthropic API           Sandbox runner         PostgreSQL
      (generation only)      (per-run temp dir,      (users, questions,
                │             limits, kill tree)      tests, submissions,
                ▼                     │                skill profiles)
        Validation pass               ▼
     (reference solution     Evaluation engine
      executed on every       (output comparison)
      test; examples                  │
      verified)                       ▼
                              Scoring engine
                                      │
                                      ▼
                              Feedback service
```

The separation that matters: **AI-generated content is quarantined from
evaluation.** The model writes the problem, a reference solution, and a test
generator. The backend then *executes* the reference solution to derive every
expected output. Grading is a byte comparison against those outputs.

### Where problems come from

`POST /api/questions/generate` has two sources, and the choice is automatic:

| Credentials | Source | Behaviour |
|---|---|---|
| None | **Built-in bank** (33 problems) | Picks adaptively — an unattempted problem at your target topic and difficulty, widening the search if none is left. |
| `ANTHROPIC_API_KEY` set | **Anthropic API** | Writes a brand-new problem for your measured skill level. |

Both paths produce identical objects: a full statement, visible samples, and a
hidden suite of 14–17 tests. Grading, scoring, feedback and adaptive difficulty
are the same either way — the bank is *content*, not a second grading path.

The bank is loaded into the database on first startup, in the background so it
never blocks the server. Loading takes about 25 seconds because every problem is
run through the validator below. On later starts it is already present and
startup is instant.

### Question validation

Every question — generated *or* from the bank — must survive this before it is
stored:

1. **Structured output** — the response is constrained by a JSON schema
   (`output_config.format`) and re-validated with zod.
2. **The generator runs** — its output is parsed into categorised test inputs.
   Fewer than 12 usable cases, or fewer than 4 distinct categories, is a reject.
3. **The reference solution runs on every input** — a compile error, crash,
   timeout or empty output is a reject.
4. **Worked examples must match** — the outputs printed in the statement are
   compared against what the reference actually produces. Any mismatch is a
   reject, because the question would be internally inconsistent.
5. **Determinism check** — the heaviest case is re-run and must produce
   identical output.

Only then is the question stored, with expected outputs taken from the reference
run rather than from the model. Generation retries up to `QUESTION_MAX_ATTEMPTS`
times before returning an error explaining what failed.

### Scoring

```
score = Σ(weight of passed tests) / Σ(weight of all tests) × 100
```

Weights by category: basic/normal/random = 1, boundary/edge = 2, large/stress = 3.
With equal weights this reduces to `passed / total × 100`.

Per-test statuses are `passed`, `wrong_answer`, `compile_error`, `runtime_error`,
`tle`, `mle`. Verdicts: Accepted, Partially Accepted, Wrong Answer, Compilation
Error, Runtime Error, Time Limit Exceeded, Memory Limit Exceeded.

Output comparison normalises only formatting noise — CRLF, trailing whitespace
per line, trailing blank lines. Token order, casing and internal spacing are
compared exactly.

### Adaptive difficulty

Per-topic proficiency is an exponentially weighted moving average of scores,
scaled by the difficulty attempted (hard ×1.15, easy ×0.85). The next question
follows the specified policy: score ≥ 90 steps difficulty up, 60–89 holds, < 60
steps down and revisits the same concept. With no topic specified, practice
targets your weakest attempted topic, with a 25% chance of exploring a new one.

---

## Security model

### Hidden test cases

Hidden tests live in `test_cases` with `is_hidden = 1`. The only code that reads
them is the evaluation engine and the question validator. No route serialises
them: `/api/questions/:id` returns visible tests only, and submission results
report a hidden test's category, status, time and memory — never its input or
expected output. The reference solution and test generator are equally never
sent to the client. This is asserted by the test suite.

### Code execution sandbox

Every run gets:

- a throwaway working directory outside the project tree, deleted afterwards,
  with `TEMP`/`TMP`/`HOME` pointed at it
- a minimal environment — no inherited secrets, no `ANTHROPIC_API_KEY`
- a wall-clock timeout enforced by killing the whole process tree
- a memory ceiling: runtime flags where available (`-Xmx`, `--max-old-space-size`)
  plus a sampling monitor that kills on breach
- stdout/stderr byte caps, so a print loop cannot exhaust server memory
- argument arrays only — no shell interpolation anywhere
- a global concurrency semaphore
- early abort after 3 consecutive timeouts, and a 90-second ceiling per submission
- static screening before execution: Python uses a module **allowlist**;
  JavaScript and Java are screened against restricted APIs

### Known limitations — stated plainly

1. **This is process-level isolation, not a container.** No separate filesystem
   or network namespace, and no OS privilege drop. Submitted code runs as the
   same user as the server. It is suitable for local single-user development;
   it is **not** sufficient for untrusted users on a shared host. Internet
   deployment needs container or VM isolation per run.
2. **Static screening is bypassable.** Pattern matching on source text loses to
   string concatenation, encoding tricks and reflection. It is defence in depth,
   not the boundary — the runtime limits are.
3. **Memory figures are sampled, not exact.** Windows has no cheap API for
   another process's peak memory (`wmic` is gone from current builds), so the
   monitor polls `tasklist` roughly every 200 ms. A program finishing in under
   ~150 ms is reported as "not measured" rather than as zero. Python has no
   runtime memory flag, so a brief allocation spike can slip past the sampler.
4. **Complexity estimates are conservative.** Process start-up costs 45–90 ms,
   which swamps the real work on small inputs. Samples that do not clear that
   baseline are discarded, and if too few remain the estimate is reported as
   "Not determined" rather than fitted through noise. This is common — it is the
   honest answer, not a bug.
5. **C needs gcc on the host; C++ is not supported.** C is available when
   `gcc` is on the PATH (`npm run doctor` reports it) and is disabled in the UI
   otherwise. Because a C submission is a native binary, the static header
   allowlist carries more weight for it than for the other languages. Adding
   C++ is one more entry in `server/src/execution/languages.js`.
6. **The built-in bank is finite.** 33 problems, so once you have solved them
   all, Practice starts re-serving the ones you attempted least recently. An API
   key removes that ceiling. The LLM path itself has **never been executed** —
   no key was available to test it — so treat the first generated question as
   unproven.
7. **Rate limits are in-memory.** They reset on restart and do not work across
   multiple server processes.

---

## API

| Method | Path | Notes |
|---|---|---|
| `POST` | `/api/auth/register` | → `{ token, user }` |
| `POST` | `/api/auth/login` | → `{ token, user }` |
| `GET` | `/api/auth/me` | Current user |
| `POST` | `/api/questions/generate` | Adaptive when topic/difficulty omitted |
| `GET` | `/api/questions` | Your questions, filterable |
| `GET` | `/api/questions/:id` | Statement + visible tests only |
| `POST` | `/api/code/run` | Visible tests; not scored, not stored |
| `POST` | `/api/code/submit` | Full suite; scored and stored |
| `GET` | `/api/code/languages` | Toolchain availability + limits |
| `GET` | `/api/submissions` | History, paginated and filterable |
| `GET` | `/api/submissions/:id` | Code, feedback, per-test results |
| `POST` | `/api/submissions/:id/review` | Optional AI coaching |
| `GET` | `/api/dashboard` | Summary, charts, recent activity |
| `GET` | `/api/performance` | Deep analytics + skill breakdown |
| `GET` | `/api/profile` · `PATCH` | Profile and preferences |
| `GET` | `/api/meta` | Topics and difficulties |
| `GET` | `/api/health` | Status, toolchains, execution queue |

All routes except `/api/health` and `/api/meta` require a bearer token. Bodies
are validated with zod; unknown keys are stripped. Execution and generation are
rate-limited per user.

---

## Configuration

Everything is set in `.env` (see `.env.example`). Nothing is hard-coded: no API
keys, no database passwords, no auth secrets.

`JWT_SECRET` may be left blank in development — a secret is generated once and
cached in `data/.dev-jwt-secret`. In production the server **refuses to start**
without one.

---

### Live video + audio proctoring

Optional. Faculty can require students to connect a camera and microphone for a quiz or timed
assignment, watch the whole class live (up to 200 at once) and review recordings afterwards.
Needs a LiveKit media server and a private S3-compatible bucket: see
[`docs/LIVE-PROCTORING.md`](docs/LIVE-PROCTORING.md).

## Credentials & accounts

**`.env` is never committed** (it's gitignored; see `.env.example` for the
template with every variable documented and no real values filled in). Nobody
cloning this repo gets anyone's secrets, API key, or JWT signing key — each
deployment generates or supplies its own.

| Variable | Required? | Where it comes from |
|---|---|---|
| `JWT_SECRET` | No in dev | Leave blank locally — one is generated once and cached in `data/.dev-jwt-secret`. **Required** in production (`NODE_ENV=production`); generate with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` and set it explicitly so restarts don't invalidate every session. |
| `ANTHROPIC_API_KEY` | No | Only needed to switch Practice from the built-in bank to generating new problems on demand. Get one at https://console.anthropic.com. The platform is fully functional without it. |
| `DATABASE_URL` | Yes | PostgreSQL connection string (local Postgres or Supabase). The database holds real account emails and password hashes once you start using the app, so treat the URL as a secret. |
| `TRUST_PROXY` | No | Only behind a reverse proxy or load balancer: the number of proxy hops to trust (e.g. `1`), so per-IP rate limits see real client addresses. |

### Signing in

- **Self-registration** — anyone can create a student account from the sign-in
  page. No credentials needed to get started.
- **Demo account** — after running `npm --prefix server run seed:fixtures`,
  sign in with `demo@example.com` / `demo-password-123`. This is seed/fixture
  data for trying the app without spending API calls, not a production
  credential — change or remove it before any real deployment.
- **Faculty / Mentor (instructor) role** — cannot be self-granted over HTTP,
  on purpose: an instructor can see every submission from every student in
  their classes, so promotion requires shell access to the machine hosting the
  database:
  ```bash
  npm --prefix server run set-role -- teacher@example.com instructor
  ```
- **Platform administrator** — same reasoning, higher stakes (an admin can
  reset any password and edit any account). The **first** admin can only be
  created this way; once one exists, it can promote further admins from the
  in-app Admin page:
  ```bash
  npm --prefix server run set-role -- admin@example.com admin
  ```
- **Sign-up approval gate** — off by default (self-registration grants
  immediate access, as above). An admin can turn it on from the Admin page's
  "Sign-ups" tab, after which new self-registrations sit as pending until an
  admin approves or rejects them. Bulk-imported class rosters always bypass
  this gate, since an instructor importing them is already vouching for who
  they are.

None of the above ever touches a committed file. Role grants are rows in the
PostgreSQL database (`users.role`, `users.approval_status`), changed by a
script that requires a shell on the host — never by an API call a student
could make.

---

## Testing

`npm test` runs 169 end-to-end tests over HTTP against the real API, covering the
whole specified workflow plus every failure mode:

correct solution · wrong answer · partially correct · compilation error ·
runtime error · infinite loop · memory exhaustion · too-slow solution ·
large input · boundary and edge cases · empty submission · multiple submissions ·
cross-language execution (Python, JavaScript, Java) · hidden-test leakage ·
cross-user access · deterministic re-scoring · dashboard and skill-profile updates

---

## Layout

```
server/src/
  config.js              env-driven configuration
  app.js  index.js       express app / listener
  db/                    schema.sql + connection
  auth/                  scrypt hashing, JWT, middleware
  execution/             sandbox runner, language adapters, static screen, memory
  evaluation/            comparison, scoring, complexity, feedback, pipeline
  questions/             schema, Anthropic client, generator + validator
  analytics/             skill profile and adaptive difficulty
  routes/                auth, questions, code, submissions, analytics
  scripts/               doctor, seedFixtures
client/src/
  pages/                 Dashboard, Practice, Problems, Submissions,
                         SubmissionDetail, Performance, Profile, Settings
  CodeEditor.jsx         lazily-loaded, self-hosted Monaco
  ui.jsx                 shared components + validated chart palette
```
