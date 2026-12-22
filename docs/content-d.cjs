const H = require('./build-srs.cjs');
const { h1, h2, h3, p, b, note, code, pb, table, caption } = H;

module.exports = function (add) {

/* ================= 7. ARCHITECTURE ================= */
add(h1('7. System Architecture'));

add(h2('7.1 Architectural Style'));
add(p('The system follows a layered client-server architecture with a pipeline at its core. The client is a single-page application; the server is a stateless REST API over an embedded database; and the evaluation path is a strictly ordered pipeline in which each stage consumes the output of its predecessor and none can be bypassed.'));
add(p('Two structural decisions distinguish this architecture from a conventional web application. First, code execution is isolated behind a single runner component, so that no other module can start a process and therefore no execution can escape the limits. Second, generated content and graded outcome occupy separate subsystems that meet only at a validation boundary, where model output is proved correct by execution before it is trusted.'));

add(h2('7.2 Component Architecture'));
add(code([
  '  +---------------------------------------------------------------+',
  '  |  PRESENTATION            React SPA, router, Monaco, charts    |',
  '  +---------------------------------------------------------------+',
  '                    |  JSON over HTTP, bearer token',
  '                    v',
  '  +---------------------------------------------------------------+',
  '  |  API              routing | schema validation | authz | limits |',
  '  +---------------------------------------------------------------+',
  '        |                    |                        |',
  '        v                    v                        v',
  '  +-------------+   +------------------+   +--------------------+',
  '  |  QUESTION   |   |   EVALUATION     |   |     ANALYTICS      |',
  '  |  SERVICE    |   |   ENGINE         |   |     SERVICE        |',
  '  |             |   |                  |   |                    |',
  '  | provision   |   | compare  score   |   | skill profile      |',
  '  | validate    |   | verdict feedback |   | adaptive select    |',
  '  +------+------+   +---------+--------+   +---------+----------+',
  '         |                    |                      |',
  '         |    +---------------+                      |',
  '         v    v                                      |',
  '  +---------------------------+                      |',
  '  |   EXECUTION SANDBOX       |                      |',
  '  |   limits | kill tree      |                      |',
  '  |   temp dir | screening    |                      |',
  '  +---------------------------+                      |',
  '         |                                           |',
  '         v                                           v',
  '  +---------------------------------------------------------------+',
  '  |  PERSISTENCE      SQLite: users, questions, tests, submissions |',
  '  +---------------------------------------------------------------+',
]));
add(caption('Figure 7.1 - Component architecture. The sandbox is the only component permitted to create processes.'));

add(h2('7.3 The Evaluation Pipeline'));
add(p('Submission processing is a fixed sequence of stages. The ordering is significant: screening precedes compilation so that hostile source is never compiled, and compilation precedes execution so that a syntax error is reported as such rather than as a runtime failure on the first test.'));
add(code([
  '   Submitted source',
  '        |',
  '        v',
  '   [1] Static screening ------> rejected (400, nothing executed)',
  '        |',
  '        v',
  '   [2] Compile / syntax check -> Compilation Error (no tests run)',
  '        |',
  '        v',
  '   [3] Sandbox execution, per test case, under limits',
  '        |',
  '        v',
  '   [4] Output normalisation and comparison vs stored expected',
  '        |',
  '        v',
  '   [5] Per-test classification',
  '       passed | wrong_answer | runtime_error | tle | mle',
  '        |',
  '        v',
  '   [6] Weighted score  ->  [7] Verdict  ->  [8] Feedback',
  '        |',
  '        v',
  '   [9] Transactional persistence  -> [10] Skill profile update',
]));
add(caption('Figure 7.2 - Evaluation pipeline. Stages 4 to 7 contain no model involvement of any kind.'));

add(h2('7.4 Question Provisioning Architecture'));
add(p('Provisioning has two sources behind one interface. The route asks for a problem; the service decides where it comes from. Critically, both sources converge on the same validator, so a curated problem receives exactly the same scrutiny as a generated one. This is not merely tidy: during development the validator rejected all fourteen curated problems on their first load and exposed four genuine authoring defects that code review had not caught.'));
add(code([
  '   request',
  '      |',
  '      v',
  '   credentials configured ?',
  '      |                  \\',
  '     yes                  no',
  '      |                    \\',
  '      v                     v',
  '   model authors        select from curated bank',
  '   draft (schema-       (already validated at load)',
  '   constrained)                |',
  '      |                        |',
  '      v                        |',
  '   +---------------------+     |',
  '   |   VALIDATOR         |     |',
  '   | run generator       |     |',
  '   | run reference on    |     |',
  '   |   every test        |     |',
  '   | verify examples     |     |',
  '   | determinism re-run  |     |',
  '   +----------+----------+     |',
  '      pass    |   fail         |',
  '      |       +--> retry (max 3)',
  '      v                        |',
  '   persist with expected       |',
  '   outputs taken from the      |',
  '   reference run <-------------+',
]));
add(caption('Figure 7.3 - Provisioning and validation. Expected outputs always originate from execution.'));

add(h2('7.5 Deployment Architecture'));
add(p('The delivered configuration is single-node. A build step compiles the client to static assets which the API process serves directly, so the entire product is one process on one port with one database file. This removes cross-origin configuration and reverse-proxy setup from the installation procedure.'));
add(code([
  '   Browser ---- http://host:PORT ----> Node.js process',
  '                                          |',
  '                        +-----------------+------------------+',
  '                        |                 |                  |',
  '                   static assets     REST API          child processes',
  '                   (client build)                      (python/node/java)',
  '                                          |                  |',
  '                                          v                  v',
  '                                    data/app.db      OS temp run dirs',
  '                                    (SQLite, WAL)    (created, deleted)',
]));
add(caption('Figure 7.4 - Single-node deployment view'));
add(p('The intended production topology, deferred to a later release, places a TLS-terminating reverse proxy in front of the application, moves each execution into a per-run container with its own filesystem and network namespace, and externalises rate-limit state so that multiple application instances can share it.'));

add(h2('7.6 Security Architecture and Threat Model'));
add(p('The system faces an unusual threat: it is designed to execute code supplied by its own users. The controls are layered so that no single failure is sufficient for compromise.'));
add(table([200, 300, 310],
  ['Threat', 'Control', 'Residual risk'],
  [
    ['Candidate reads hidden tests to hard-code answers', 'Hidden tests never serialised by any route; per-test results carry status and cost only; asserted by automated test', 'Low. Enforcement is server-side and covered by tests.'],
    ['Candidate exfiltrates the reference solution', 'Reference and generator columns excluded from every serialisation path', 'Low.'],
    ['Submitted code reads application secrets', 'Minimal child environment excluding all credentials', 'Low.'],
    ['Submitted code exhausts CPU', 'Wall-clock limit, process-tree termination, early abort after repeated timeouts, overall suite budget', 'Low.'],
    ['Submitted code exhausts memory', 'Runtime memory flags where available plus a sampling monitor that terminates on breach', 'Moderate for Python, which has no runtime flag; a very brief allocation spike can pass between samples.'],
    ['Submitted code fills the disk or floods logs', 'Output byte caps with process termination on breach; throwaway working directory deleted after use', 'Low.'],
    ['Submitted code reads or writes host files', 'Static screening of filesystem APIs; working directory outside the project tree', 'HIGH. Screening is pattern-based and bypassable, and there is no filesystem namespace.'],
    ['Submitted code opens network connections', 'Static screening of network APIs', 'HIGH. There is no network namespace; screening alone is not a boundary.'],
    ['Command injection through submitted code', 'Argument-vector invocation only; no shell string constructed from user data', 'Low.'],
    ['Credential theft from the database', 'Salted scrypt derivation with per-user salt', 'Low.'],
    ['Brute-force authentication', 'Constant-effort comparison; per-user request rate limiting', 'Moderate. Rate-limit state is per process and resets on restart.'],
    ['Denial of service by submission flooding', 'Concurrency semaphore and per-user rate limits', 'Moderate at single-node scale.'],
  ]));
add(caption('Table 7.1 - Threat model with residual risk assessment'));
add(note('The two HIGH residual risks share one cause: the current sandbox provides process-level isolation, not namespace isolation. Submitted code runs as the same operating-system user as the server. This is acceptable under assumption ASM-1, that the host is trusted and single-user, and it is not acceptable for a deployment serving untrusted users. Container-per-execution isolation is the prerequisite for lifting that assumption and is recorded as the principal deferred item in Section 9.'));

add(h2('7.7 Technology Stack'));
add(table([200, 170, 440],
  ['Layer', 'Technology', 'Reason for selection'],
  [
    ['Client framework', 'React 18', 'Component model suited to a data-dense dashboard; mature ecosystem.'],
    ['Client build', 'Vite 5', 'Fast builds and native code splitting, used to defer the editor bundle.'],
    ['Code editor', 'Monaco 0.56', 'The editor component of a mainstream IDE; self-hosted so the workspace works offline.'],
    ['Charting', 'Recharts 2', 'Declarative composition that matches the component model of the client.'],
    ['Server framework', 'Express 4', 'Minimal, well understood, adequate for a modest REST surface.'],
    ['Validation', 'Zod 3', 'Declarative schemas serving both request validation and model output shaping.'],
    ['Persistence', 'SQLite via the Node.js built-in driver', 'Zero-installation embedded storage with full relational integrity.'],
    ['Authentication', 'scrypt and JSON Web Tokens', 'Memory-hard derivation for storage; stateless bearer tokens for the API.'],
    ['Model integration', 'Vendor SDK with schema-constrained output', 'Structured output removes fragile prose parsing from the provisioning path.'],
  ]));
add(caption('Table 7.2 - Technology selections and rationale'));

add(pb());

add(h2('7.8 Data Classification and Custody'));
add(table([170, 210, 430],
  ['Class', 'Examples', 'Handling obligation'],
  [
    ['Secret', 'Model API key, token signing secret', 'Environment configuration only. Never in source control, never in a child environment, never logged.'],
    ['Restricted', 'Hidden tests, reference solutions, generators', 'Server side only. Excluded from every serialisation path by construction.'],
    ['Personal', 'Email address, display name, password derivation', 'Stored locally. Password irrecoverable. Not sent to any third party.'],
    ['Candidate content', 'Submitted source, submission history', 'Owned by the candidate and readable only by that candidate.'],
    ['Public', 'Statements, visible tests, topic vocabulary', 'Served freely to authenticated users.'],
  ]));
add(caption('Table 7.3 - Data classification and handling'));
add(p('Problem records are immutable once validated, so a historical submission remains interpretable against the problem as it stood; a defective problem is superseded rather than edited. Submission records are likewise immutable, with the single exception of the cached narrative review. All durable state resides in one database file, so backup is a file copy and recovery is restoring that file; the configuration file must be backed up alongside it, because the token signing secret determines whether existing sessions survive a restore.'));


};
