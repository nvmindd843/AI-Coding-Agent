const H = require('./build-srs.cjs');
const { h1, h2, h3, p, b, note, code, pb, table, caption } = H;

module.exports = function (add) {

/* ================= 3. FUNCTIONAL REQUIREMENTS ================= */
add(h1('3. Functional Requirements'));
add(p('This section specifies the behaviour the system shall exhibit. Requirements are grouped by module. Each requirement is atomic and verifiable, and Section 8 maps the requirement identifiers onto the automated test suite that demonstrates them.'));

add(h2('3.1 Account Management (FR-AUTH)'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-AUTH-1', 'The system shall allow a visitor to create an account by supplying an email address, a display name and a password of at least eight characters.', 'Essential', 'TC-01'],
    ['FR-AUTH-2', 'The system shall reject a registration whose email address is already in use, returning a conflict status and an explanatory message.', 'Essential', 'TC-02'],
    ['FR-AUTH-3', 'The system shall store passwords only as a salted scrypt derivation with a per-user random salt. Plaintext passwords shall never be persisted or logged.', 'Essential', 'Code review'],
    ['FR-AUTH-4', 'The system shall issue a signed bearer token on successful authentication, with a configurable expiry defaulting to twelve hours.', 'Essential', 'TC-01'],
    ['FR-AUTH-5', 'The system shall reject any request to a protected resource that lacks a valid, unexpired token, returning an unauthorised status.', 'Essential', 'TC-03'],
    ['FR-AUTH-6', 'The system shall consume comparable processing time whether an authentication attempt fails because the account is absent or because the password is wrong.', 'Expected', 'Code review'],
    ['FR-AUTH-7', 'The system shall allow an authenticated user to change their display name and preferred programming language.', 'Expected', 'Manual'],
  ]));
add(caption('Table 3.1 - Account management requirements'));

add(h2('3.2 Problem Provisioning (FR-PROV)'));
add(p('Problem provisioning has two interchangeable sources. The system selects between them automatically according to whether model credentials are configured, and the candidate-facing behaviour is identical in both cases.'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-PROV-1', 'The system shall provide a problem on request without requiring the candidate to choose a topic or a difficulty.', 'Essential', 'TC-20'],
    ['FR-PROV-2', 'Where no language-model credentials are configured, the system shall serve a problem from the built-in bank of fourteen curated problems spanning twelve topics at three difficulty levels.', 'Essential', 'TC-20, TC-22'],
    ['FR-PROV-3', 'Where credentials are configured, the system shall request a newly authored problem from the model, supplying the topic, the difficulty, the measured proficiency of the candidate and the titles of recently seen problems so that repetition is avoided.', 'Essential', 'Manual'],
    ['FR-PROV-4', 'When selecting from the bank, the system shall prefer an unattempted problem matching both the requested topic and difficulty, then the topic alone, then the difficulty alone, then any unattempted problem, and finally the problem attempted least recently.', 'Expected', 'TC-20'],
    ['FR-PROV-5', 'The system shall allow the candidate to override the adaptive selection by choosing an explicit topic, difficulty or both.', 'Expected', 'Manual'],
    ['FR-PROV-6', 'A stored problem shall carry a unique public identifier, a title, a statement, an input specification, an output specification, constraints, worked examples, a topic, a difficulty and the expected time and space complexity.', 'Essential', 'TC-04'],
    ['FR-PROV-7', 'The system shall load the built-in bank into persistent storage on first start, in the background, without delaying the availability of the service.', 'Expected', 'Startup log'],
  ]));
add(caption('Table 3.2 - Problem provisioning requirements'));

add(h2('3.3 Problem Validation (FR-VAL)'));
add(p('No problem reaches a candidate until it has been proved internally consistent. This applies identically to model-authored problems and to the curated bank; both traverse the same validator. The validation pass is the single most important quality gate in the system, because a problem whose stated examples disagree with its own reference solution would make every subsequent grade meaningless.'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-VAL-1', 'The system shall execute the test generator and parse its output into categorised test inputs, rejecting the problem if fewer than eight usable cases or fewer than four distinct categories are produced.', 'Essential', 'Bank load'],
    ['FR-VAL-2', 'The system shall execute the reference solution against every example, every visible test and every generated hidden test, rejecting the problem if any execution fails to compile, crashes, exceeds its time budget or produces empty output.', 'Essential', 'Bank load'],
    ['FR-VAL-3', 'The system shall record the expected output of each test case as the output actually produced by the reference solution, and shall never accept an expected output asserted by the model.', 'Essential', 'Code review'],
    ['FR-VAL-4', 'The system shall compare each worked example printed in the statement against the output the reference solution produces for that example input, rejecting the problem on any mismatch.', 'Essential', 'Bank load'],
    ['FR-VAL-5', 'The system shall re-execute the reference solution on the largest test case and reject the problem if the second run produces different output, thereby excluding non-deterministic references.', 'Essential', 'Bank load'],
    ['FR-VAL-6', 'The system shall reject a problem whose declared topic or difficulty differs from the values requested.', 'Expected', 'Bank load'],
    ['FR-VAL-7', 'The system shall enforce size ceilings of two megabytes per test case and twelve megabytes per suite, and shall retain at most thirty hidden tests.', 'Expected', 'Bank load'],
    ['FR-VAL-8', 'Where a model-authored problem fails validation, the system shall retry up to a configured maximum of three attempts before reporting a descriptive failure to the caller.', 'Expected', 'Code review'],
  ]));
add(caption('Table 3.3 - Problem validation requirements'));

add(h2('3.4 Coding Workspace (FR-WS)'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-WS-1', 'The workspace shall display the problem statement, input and output formats, constraints, worked examples, topic, difficulty and expected complexity.', 'Essential', 'Manual'],
    ['FR-WS-2', 'The workspace shall provide a syntax-highlighting code editor supporting Python, JavaScript and Java.', 'Essential', 'Manual'],
    ['FR-WS-3', 'The workspace shall provide Run, Submit and Reset controls with distinct and clearly labelled semantics.', 'Essential', 'Manual'],
    ['FR-WS-4', 'The workspace shall display the sample tests, including their inputs and expected outputs, before any code is run.', 'Essential', 'TC-04'],
    ['FR-WS-5', 'The workspace shall preserve the candidate draft per problem and per language across page navigation and browser restarts.', 'Expected', 'Manual'],
    ['FR-WS-6', 'The workspace shall disable any language whose toolchain is absent from the host, and shall state the reason rather than failing silently on submission.', 'Expected', 'TC-19'],
    ['FR-WS-7', 'The workspace shall state the applicable time and memory limits before the candidate submits.', 'Desirable', 'Manual'],
    ['FR-WS-8', 'The editor shall be served from the application host so that the workspace functions with no Internet connectivity.', 'Expected', 'Manual'],
  ]));
add(caption('Table 3.4 - Coding workspace requirements'));

add(h2('3.5 Code Execution (FR-EXE)'));
add(p('Execution is the security boundary of the product. Every requirement in this group is a containment obligation rather than a feature.'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-EXE-1', 'The system shall execute each submission in a freshly created working directory outside the application source tree, and shall delete that directory when execution completes.', 'Essential', 'Code review'],
    ['FR-EXE-2', 'The system shall pass a minimal environment to the child process, excluding all application secrets including model credentials.', 'Essential', 'Code review'],
    ['FR-EXE-3', 'The system shall terminate any test case exceeding a wall-clock limit of four seconds, and shall terminate the entire process tree rather than only the direct child.', 'Essential', 'TC-10'],
    ['FR-EXE-4', 'The system shall constrain memory to 256 megabytes, applying runtime flags where the language provides them and a sampling monitor that terminates the process on breach otherwise.', 'Essential', 'TC-11'],
    ['FR-EXE-5', 'The system shall cap captured standard output at one megabyte and standard error at sixty-four kilobytes, terminating a process that exceeds the output cap.', 'Essential', 'Code review'],
    ['FR-EXE-6', 'The system shall invoke every external program with an argument vector and shall never construct a shell command line from candidate-controlled data.', 'Essential', 'Code review'],
    ['FR-EXE-7', 'The system shall bound concurrent executions with a semaphore, defaulting to two, and shall queue further requests.', 'Expected', 'Code review'],
    ['FR-EXE-8', 'The system shall abandon the remainder of a suite after three consecutive timeouts or memory breaches, and shall enforce an overall budget of ninety seconds per submission.', 'Expected', 'TC-10'],
    ['FR-EXE-9', 'The system shall screen submitted source before execution, rejecting Python imports outside an explicit allowlist and rejecting recognised process, filesystem and reflection APIs in JavaScript and Java.', 'Expected', 'TC-17, TC-18'],
    ['FR-EXE-10', 'The system shall remove absolute host paths from any diagnostic text returned to a candidate.', 'Expected', 'Code review'],
  ]));
add(caption('Table 3.5 - Code execution requirements'));

add(h2('3.6 Evaluation and Scoring (FR-EVAL)'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-EVAL-1', 'On Run, the system shall execute the submission against visible tests only, shall not score it and shall not persist it.', 'Essential', 'TC-05, TC-06'],
    ['FR-EVAL-2', 'On Submit, the system shall execute the submission against the complete suite of visible and hidden tests, score it and persist the result.', 'Essential', 'TC-07'],
    ['FR-EVAL-3', 'The system shall classify each test case as Passed, Wrong Answer, Compilation Error, Runtime Error, Time Limit Exceeded or Memory Limit Exceeded.', 'Essential', 'TC-07 to TC-12'],
    ['FR-EVAL-4', 'The system shall decide correctness by comparing normalised program output against the stored expected output. Normalisation shall be limited to line-ending form, trailing whitespace on each line and trailing blank lines.', 'Essential', 'TC-09'],
    ['FR-EVAL-5', 'The system shall compute the score as the sum of the weights of passed tests divided by the sum of the weights of all tests, expressed as a percentage.', 'Essential', 'TC-07, TC-09'],
    ['FR-EVAL-6', 'The system shall weight basic, normal and random cases at one, boundary and edge cases at two, and large and stress cases at three.', 'Essential', 'Code review'],
    ['FR-EVAL-7', 'The system shall assign a single verdict per submission, ranking a total failure mode above Wrong Answer and reporting Partially Accepted where some but not all tests pass.', 'Essential', 'TC-07 to TC-12'],
    ['FR-EVAL-8', 'The system shall produce identical scores and verdicts for identical submissions to the same problem.', 'Essential', 'TC-25'],
    ['FR-EVAL-9', 'The system shall record execution time and sampled peak memory for every test case.', 'Expected', 'TC-07'],
    ['FR-EVAL-10', 'Where compilation fails, the system shall run no test cases and shall report the compiler diagnostic.', 'Essential', 'TC-08'],
  ]));
add(caption('Table 3.6 - Evaluation and scoring requirements'));

add(h2('3.7 Feedback Generation (FR-FB)'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-FB-1', 'The system shall report the verdict, the score, the counts of passed and failed tests, the slowest execution time and the peak memory for each submission.', 'Essential', 'TC-07'],
    ['FR-FB-2', 'The system shall describe failures by test category and count only, and shall never disclose a hidden test input or expected output.', 'Essential', 'TC-13, TC-15'],
    ['FR-FB-3', 'The system shall relay compiler and runtime diagnostics produced by the candidate program.', 'Essential', 'TC-12'],
    ['FR-FB-4', 'The system shall estimate the empirical time and space complexity of a submission, and shall report the estimate as undetermined where measurement precision is insufficient rather than inferring a class from noise.', 'Expected', 'Manual'],
    ['FR-FB-5', 'The system shall present the estimated complexity alongside the complexity intended by the problem author.', 'Expected', 'Manual'],
    ['FR-FB-6', 'The system shall generate targeted improvement suggestions derived from the failing categories, the observed error type and the complexity comparison.', 'Expected', 'Manual'],
    ['FR-FB-7', 'The system may offer an optional narrative review from a language model, clearly separated from the grade, and shall not permit that review to alter the grade.', 'Desirable', 'Manual'],
    ['FR-FB-8', 'The system shall not disclose a complete worked solution unless the candidate explicitly requests one.', 'Essential', 'Code review'],
  ]));
add(caption('Table 3.7 - Feedback requirements'));

add(pb());

add(h2('3.8 Adaptive Difficulty (FR-ADAPT)'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-ADAPT-1', 'The system shall maintain a proficiency value from 0 to 100 for each topic a candidate has attempted.', 'Essential', 'TC-24'],
    ['FR-ADAPT-2', 'The system shall update proficiency as an exponentially weighted moving average with a smoothing factor of 0.4, so that recent results dominate without discarding history.', 'Essential', 'Code review'],
    ['FR-ADAPT-3', 'The system shall scale each contribution by difficulty, applying factors of 0.85 for easy, 1.0 for medium and 1.15 for hard, so that equal scores on unequal problems are not treated as equal evidence.', 'Essential', 'Code review'],
    ['FR-ADAPT-4', 'The system shall raise the difficulty of the next problem on the same topic when a score of 90 or above is achieved, hold it between 60 and 89, and lower it below 60.', 'Essential', 'TC-24'],
    ['FR-ADAPT-5', 'When no topic is requested, the system shall target the weakest attempted topic, while exploring an unattempted topic with approximately one-quarter probability so that coverage broadens.', 'Expected', 'Code review'],
    ['FR-ADAPT-6', 'The system shall derive an overall skill level of beginner, intermediate, advanced or expert from the mean proficiency and the number of attempts.', 'Expected', 'TC-24'],
    ['FR-ADAPT-7', 'The system shall explain to the candidate why a given topic and difficulty were selected.', 'Desirable', 'Manual'],
  ]));
add(caption('Table 3.8 - Adaptive difficulty requirements'));

add(h2('3.9 Submission History (FR-HIST)'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-HIST-1', 'The system shall persist for every submission the user, the problem, the problem title, the topic, the difficulty, the language, the complete source code, the timestamp, the counts of passed and failed tests, the score, the execution time, the memory usage and the verdict.', 'Essential', 'TC-13'],
    ['FR-HIST-2', 'The system shall provide a paginated history filterable by verdict and by topic.', 'Expected', 'TC-13'],
    ['FR-HIST-3', 'The system shall provide a detail view containing the submitted source, the per-test outcomes and the stored feedback.', 'Essential', 'TC-14'],
    ['FR-HIST-4', 'The system shall deny a user access to a submission belonging to another user, responding as though the resource does not exist.', 'Essential', 'TC-16'],
    ['FR-HIST-5', 'The system shall retain the denormalised problem title so that history remains readable if the problem record changes.', 'Desirable', 'Code review'],
  ]));
add(caption('Table 3.9 - Submission history requirements'));

add(h2('3.10 Analytics and Reporting (FR-ANLY)'));
add(table([95, 500, 105, 110],
  ['ID', 'Requirement', 'Priority', 'Verified by'],
  [
    ['FR-ANLY-1', 'The dashboard shall report problems attempted, problems solved, average score, best score, current streak, total submissions, accuracy, success rate, average execution time and average memory.', 'Essential', 'TC-23'],
    ['FR-ANLY-2', 'The dashboard shall visualise score progression, submission activity over time, topic-wise performance and difficulty-wise performance.', 'Essential', 'TC-23'],
    ['FR-ANLY-3', 'The performance view shall classify topics into strong, average and requiring improvement bands, and shall list topics not yet attempted.', 'Expected', 'TC-24'],
    ['FR-ANLY-4', 'The performance view shall break results down by language, by verdict and by failing test category.', 'Expected', 'Manual'],
    ['FR-ANLY-5', 'Every reported figure shall be computed from stored submissions. The system shall not display estimated, sampled or placeholder values.', 'Essential', 'TC-23'],
    ['FR-ANLY-6', 'Where a candidate has no submissions, the system shall present an explicit empty state rather than zero-valued charts that could be mistaken for data.', 'Expected', 'Manual'],
  ]));
add(caption('Table 3.10 - Analytics requirements'));

add(h2('3.11 Use Case Specification'));
add(p('The principal use case, Solve a Problem, is specified below. It exercises the majority of the functional requirements and is the transaction the whole system exists to support.'));
add(table([160, 650],
  ['Field', 'Content'],
  [
    ['Identifier', 'UC-01 Solve a Problem'],
    ['Primary actor', 'Candidate'],
    ['Preconditions', 'The candidate is authenticated. At least one validated problem is available.'],
    ['Trigger', 'The candidate requests a problem from the Practice view.'],
    ['Main flow', '1. The system selects a topic and difficulty from the skill profile. 2. The system provides a validated problem and displays it with its sample tests. 3. The candidate writes a solution in the editor. 4. The candidate invokes Run; the system executes against visible tests and reports each outcome. 5. The candidate invokes Submit. 6. The system screens, compiles and executes the submission against the full suite. 7. The system compares outputs, classifies each case and computes a weighted score. 8. The system derives a verdict and generates feedback. 9. The system persists the submission and updates the skill profile. 10. The system displays the result and the dashboard reflects it.'],
    ['Alternative flow A', 'Compilation fails at step 6. No test is executed, the verdict is Compilation Error, the score is zero and the compiler diagnostic is displayed.'],
    ['Alternative flow B', 'The static screen rejects the source at step 6. The submission is refused with an explanation and nothing is executed or persisted.'],
    ['Alternative flow C', 'Three consecutive test cases exceed their limits. The remainder are marked with the same status without execution and the submission is scored on that basis.'],
    ['Postconditions', 'A submission record and its per-test results are stored. The topic proficiency and the next difficulty are updated.'],
    ['Exceptions', 'No toolchain for the selected language: the submission is refused before execution with an explanatory message.'],
  ]));
add(caption('Table 3.11 - Use case UC-01, Solve a Problem'));

/* ================= 4. EXTERNAL INTERFACES ================= */
add(h1('4. External Interface Requirements'));

add(h2('4.1 User Interfaces'));
add(p('The client is a single-page application presenting seven views behind a persistent navigation rail. The visual treatment is a light professional theme: a soft neutral page behind white elevated surfaces, a single blue accent, and reserved status colours for pass, warning and failure states.'));
add(p('Seven views are presented: a Dashboard of ten summary metrics and four charts; a Practice view for provisioning; the two-pane Workspace with the statement beside the editor; a filterable Problems catalogue; a paginated Submissions history; a Submission detail report with read-only source and per-test outcomes; and Performance, Profile and Settings views covering analytics, the skill profile and server status.'));

add(h2('4.2 Application Programming Interface'));
add(p('All application functionality is exposed through a JSON REST API under the /api prefix. Every endpoint except the health and metadata endpoints requires a bearer token. Request bodies are validated against declarative schemas and unknown properties are discarded rather than forwarded.'));
add(table([90, 250, 470],
  ['Method', 'Path', 'Purpose'],
  [
    ['POST', '/api/auth/register', 'Create an account and return a token.'],
    ['POST', '/api/auth/login', 'Authenticate and return a token.'],
    ['GET', '/api/auth/me', 'Return the authenticated account.'],
    ['POST', '/api/questions/generate', 'Provide a problem, adaptively when unspecified.'],
    ['GET', '/api/questions', 'List problems available to the candidate.'],
    ['GET', '/api/questions/:id', 'Return a problem with visible tests only.'],
    ['POST', '/api/code/run', 'Execute against visible tests. Not scored, not stored.'],
    ['POST', '/api/code/submit', 'Execute against the full suite. Scored and stored.'],
    ['GET', '/api/code/languages', 'Report toolchain availability and execution limits.'],
    ['GET', '/api/submissions', 'Return paginated, filterable history.'],
    ['GET', '/api/submissions/:id', 'Return full detail for one submission.'],
    ['POST', '/api/submissions/:id/review', 'Request an optional narrative review.'],
    ['GET', '/api/dashboard', 'Return summary metrics and chart series.'],
    ['GET', '/api/performance', 'Return detailed analytics and the skill profile.'],
    ['GET', '/api/profile', 'Return profile and skill data.'],
    ['PATCH', '/api/profile', 'Update display name and preferred language.'],
    ['GET', '/api/meta', 'Return the topic and difficulty vocabulary.'],
    ['GET', '/api/health', 'Report status, toolchains and execution queue depth.'],
  ]));
add(caption('Table 4.2 - REST API surface'));

add(h2('4.3 Software Interfaces'));
add(table([200, 190, 420],
  ['Interface', 'Version', 'Nature of dependency'],
  [
    ['Node.js runtime', '22.5 or later', 'Hosts the server and provides the embedded database driver.'],
    ['SQLite', 'Embedded in Node.js', 'Relational persistence through a synchronous in-process driver.'],
    ['Python interpreter', '3.9 or later', 'Executes Python submissions, all reference solutions and all test generators.'],
    ['Java Development Kit', '17 or later', 'Compiles and executes Java submissions.'],
    ['Language model API', 'Current', 'Optional. Authors problems and produces narrative reviews. Outbound HTTPS only.'],
  ]));
add(caption('Table 4.3 - Software interfaces'));

add(h2('4.4 Hardware Interfaces'));
add(p('The system requires no special-purpose hardware. It interacts with the host only through the operating system process, filesystem and network abstractions. A dual-core processor and four gigabytes of memory are sufficient for the default concurrency of two simultaneous executions; each concurrent execution should be provisioned with one core and the configured memory ceiling plus interpreter overhead.'));


};
