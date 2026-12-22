const H = require('./build-srs.cjs');
const { h1, h2, h3, p, b, note, code, pb, table, caption } = H;

module.exports = function (add) {

/* ================= 5. NON-FUNCTIONAL REQUIREMENTS ================= */
add(h1('5. Non-Functional Requirements'));
add(p('The requirements in this section constrain how well the system performs the behaviour specified in Section 3. Each is stated with a measurable acceptance criterion so that conformance can be demonstrated rather than asserted.'));

add(h2('5.1 Performance Requirements'));
add(table([100, 430, 280],
  ['ID', 'Requirement', 'Acceptance criterion'],
  [
    ['NFR-PERF-1', 'A single test case shall be terminated if it exceeds its wall-clock allowance.', 'Termination within four seconds plus a grace period not exceeding 1.5 seconds.'],
    ['NFR-PERF-2', 'A complete submission shall be evaluated within a bounded time even when the code does not terminate.', 'A non-terminating submission returns a verdict in under twenty seconds, not the naive product of limit and test count.'],
    ['NFR-PERF-3', 'A correct submission on a typical problem shall be graded promptly.', 'Under five seconds for a twenty-test suite in Python on the reference hardware.'],
    ['NFR-PERF-4', 'Interactive views shall render without perceptible delay.', 'Dashboard and history respond within 500 milliseconds for a candidate with fewer than one thousand submissions.'],
    ['NFR-PERF-5', 'The initial client payload shall not include the code editor.', 'Editor loaded as a separate chunk on demand; initial bundle under 700 kilobytes uncompressed.'],
    ['NFR-PERF-6', 'The system shall bound total execution load.', 'No more than the configured number of concurrent child processes; excess requests queue rather than oversubscribe the host.'],
  ]));
add(caption('Table 5.1 - Performance requirements'));

add(h2('5.2 Security Requirements'));
add(table([100, 430, 280],
  ['ID', 'Requirement', 'Acceptance criterion'],
  [
    ['NFR-SEC-1', 'Hidden test data shall never be transmitted to a client.', 'No response body from any endpoint contains a hidden test input or expected output. Asserted by automated test.'],
    ['NFR-SEC-2', 'Reference solutions and test generators shall never be transmitted to a client.', 'Serialised problem payloads contain neither. Asserted by automated test.'],
    ['NFR-SEC-3', 'Passwords shall be irrecoverable from the database.', 'Only a salted scrypt derivation is stored, with a distinct random salt per user.'],
    ['NFR-SEC-4', 'A user shall not read another user data.', 'Cross-user access to a submission returns not found. Asserted by automated test.'],
    ['NFR-SEC-5', 'Submitted code shall not read application secrets.', 'The child environment excludes all credentials; verified by inspection of the environment construction.'],
    ['NFR-SEC-6', 'Submitted code shall not exhaust host resources.', 'Time, memory, output and concurrency limits enforced; infinite loop and runaway allocation both contained. Asserted by automated test.'],
    ['NFR-SEC-7', 'Command construction shall not be injectable.', 'All process invocation uses argument vectors; no shell string is built from user data.'],
    ['NFR-SEC-8', 'Request rates shall be bounded per user.', 'Thirty executions and ten provisioning requests per minute by default.'],
    ['NFR-SEC-9', 'Diagnostics shall not disclose host topology.', 'Absolute paths are rewritten before any message reaches a client.'],
    ['NFR-SEC-10', 'Secrets shall not appear in source control.', 'Configuration is read from an environment file excluded from version control; the server refuses to start in production without an explicit signing secret.'],
  ]));
add(caption('Table 5.2 - Security requirements'));

add(h2('5.3 Reliability and Availability'));
add(table([100, 430, 280],
  ['ID', 'Requirement', 'Acceptance criterion'],
  [
    ['NFR-REL-1', 'A misbehaving submission shall not affect service availability.', 'The service answers a health request normally while an infinite-loop submission is being evaluated. Asserted by automated test.'],
    ['NFR-REL-2', 'Persistence shall be atomic across related records.', 'A submission and all of its per-test results are written in a single transaction; a failure leaves no partial record.'],
    ['NFR-REL-3', 'Grading shall be reproducible.', 'Identical source resubmitted to the same problem yields an identical score and verdict. Asserted by automated test.'],
    ['NFR-REL-4', 'Temporary artefacts shall not accumulate.', 'Each run directory is deleted after use; failure to delete is tolerated without aborting the evaluation.'],
    ['NFR-REL-5', 'A failure in the optional external service shall not prevent core use.', 'Provisioning falls back to the internal bank; grading and analytics are unaffected.'],
    ['NFR-REL-6', 'Shutdown shall be orderly.', 'Termination signals close the listener and the database before the process exits.'],
  ]));
add(caption('Table 5.3 - Reliability requirements'));

add(h2('5.4 Usability and Accessibility'));
add(table([100, 430, 280],
  ['ID', 'Requirement', 'Acceptance criterion'],
  [
    ['NFR-USE-1', 'Text shall meet contrast guidance.', 'All body, caption and axis text meets or exceeds a 4.5 to 1 contrast ratio against its surface. Measured values are 16.3, 6.4 and 4.6 to 1 for the three text tokens.'],
    ['NFR-USE-2', 'Information shall not be conveyed by colour alone.', 'Every status colour is accompanied by a text label or an icon.'],
    ['NFR-USE-3', 'Charts shall be distinguishable under colour-vision deficiency.', 'The categorical palette passes adjacent-pair separation checks for protanopia, deuteranopia and tritanopia, and each series is also labelled.'],
    ['NFR-USE-4', 'Failure messages shall be actionable.', 'Each rejection states the cause and the corrective action rather than a status code alone.'],
    ['NFR-USE-5', 'Absent data shall be distinguishable from zero.', 'Unmeasured memory is reported as not measured; an undetermined complexity is reported as such rather than guessed.'],
    ['NFR-USE-6', 'The interface shall be usable on a laptop display.', 'Layout reflows below 1000 pixels width without horizontal scrolling.'],
  ]));
add(caption('Table 5.4 - Usability and accessibility requirements'));

add(h2('5.5 Maintainability and Portability'));
add(table([100, 430, 280],
  ['ID', 'Requirement', 'Acceptance criterion'],
  [
    ['NFR-MNT-1', 'Adding a language shall be a localised change.', 'A new language requires one adapter entry declaring the probe, compile and run commands.'],
    ['NFR-MNT-2', 'Operational limits shall be configurable without code change.', 'All limits are read from environment configuration with documented defaults.'],
    ['NFR-MNT-3', 'The system shall be verifiable automatically.', 'An executable suite covers the full workflow and every failure classification.'],
    ['NFR-MNT-4', 'The system shall run on the three major desktop operating systems.', 'Platform-specific behaviour is confined to process termination and memory sampling, each with an implementation per family.'],
    ['NFR-MNT-5', 'Installation shall not require a database server.', 'Persistence is embedded; installation is dependency installation plus a single start command.'],
    ['NFR-MNT-6', 'Presentation tokens shall be centralised.', 'Colour and chart styling are defined once and referenced, not repeated at call sites.'],
  ]));
add(caption('Table 5.5 - Maintainability and portability requirements'));

add(h2('5.6 Scalability Considerations'));
add(p('The present release is designed for single-node operation and its scalability envelope should be understood in those terms. Read traffic is inexpensive: analytics are aggregate queries over indexed columns in an embedded database, and a candidate with thousands of submissions is served without difficulty. Write traffic is dominated by code execution, which is deliberately bounded by the concurrency semaphore.'));
add(p('The binding constraint is therefore executions per second rather than requests per second. With a default concurrency of two and a typical twenty-test Python suite completing in approximately two seconds, the sustained ceiling is on the order of one submission per second. Raising the semaphore raises throughput linearly until host cores are saturated, at which point per-test timings inflate and the time limit becomes unfair. Any deployment that increases concurrency must therefore also verify that measured execution times remain stable, because the fairness of the time limit depends on it.'));
add(note('Scalability beyond a single node requires externalising three pieces of state that are currently in process: the execution queue, the rate-limit counters and the embedded database. This work is deferred and is recorded in Section 9.'));

/* ================= 6. SYSTEM DESIGN ================= */
add(h1('6. System Design'));

add(h2('6.1 Design Goals and Rationale'));
add(p('Four goals shaped the design, and where they conflicted the earlier goal prevailed.'));
add(b('Determinism above all. A score must be reproducible and explicable. This is why the model never judges correctness and why non-deterministic reference solutions are rejected at validation.'));
add(b('Containment by construction. Submitted code is hostile until proved otherwise. Limits are applied by the runner to every execution rather than being the responsibility of each call site.'));
add(b('Honest reporting. Where the system cannot measure something it says so. This is why memory can be reported as not measured and complexity as undetermined.'));
add(b('Graceful degradation. A missing toolchain disables one language; a missing credential switches provisioning to the internal bank. Neither takes the system down.'));

add(h2('6.2 Logical Decomposition'));
add(p('The server is decomposed into seven modules with acyclic dependencies. The route layer performs no domain logic; it validates input, delegates and serialises. The execution module has no knowledge of scoring, and the scoring module has no knowledge of process management, which is what allows each to be tested in isolation.'));
add(table([180, 300, 330],
  ['Module', 'Responsibility', 'Depends upon'],
  [
    ['routes', 'HTTP surface, validation, authorisation, serialisation', 'auth, questions, evaluation, analytics'],
    ['auth', 'Password derivation, token issue and verification, middleware', 'db, config'],
    ['questions', 'Provisioning, model client, validation, persistence, bank loading', 'execution, evaluation, db'],
    ['execution', 'Sandbox runner, language adapters, static screening, memory sampling', 'config'],
    ['evaluation', 'Output comparison, status classification, scoring, complexity, feedback', 'execution, analytics, db'],
    ['analytics', 'Skill profile, adaptive difficulty, aggregate reporting', 'db'],
    ['db', 'Schema, connection, transactions, topic vocabulary', 'config'],
  ]));
add(caption('Table 6.1 - Module responsibilities and dependencies'));

add(h2('6.3 Database Design'));
add(p('Eight tables provide persistence. Referential integrity is enforced by foreign keys, and cascading deletes ensure that removing a user removes the dependent submission and profile records without orphans.'));
add(code([
  '   users 1----* submissions *----1 questions 1----* test_cases',
  '     |               |                                  ^',
  '     |               |                                  |',
  '     |               *                                  |',
  '     |        evaluation_results *----------------------+',
  '     |',
  '     *----* skill_profiles          topics (vocabulary)',
  '     |',
  '     *----* activity_log',
]));
add(caption('Figure 6.1 - Entity relationships. Cardinality is shown as 1 to many.'));
add(table([170, 230, 410],
  ['Table', 'Key columns', 'Purpose and notable constraints'],
  [
    ['users', 'id, email (unique)', 'Account, scrypt password derivation, skill level, preferred language.'],
    ['topics', 'id, slug (unique)', 'Controlled vocabulary of fifteen topics referenced by slug.'],
    ['questions', 'id, public_id (unique)', 'Statement, formats, constraints, examples, difficulty, topic, complexity, reference solution, generator, validation record. Reference and generator columns are never serialised to a client.'],
    ['test_cases', 'id, question_id, is_hidden', 'Input, expected output, category and weight. The is_hidden flag is the single point of enforcement for disclosure.'],
    ['submissions', 'id, public_id (unique), user_id, question_id', 'Source code, verdict, score, counts, timings and feedback. Title, topic and difficulty are denormalised so history survives problem edits.'],
    ['evaluation_results', 'id, submission_id, test_case_id', 'Per-test status, weight, time and memory. Deliberately excludes input and expected output.'],
    ['skill_profiles', 'user_id + topic_slug (composite key)', 'Proficiency, attempts, solved count, last score and next difficulty.'],
    ['activity_log', 'id, user_id', 'Append-only audit trail of registrations, provisioning and submissions.'],
  ]));
add(caption('Table 6.2 - Database schema summary'));
add(p('Indexes are defined on the submission columns filtered in the analytics queries, on test cases by question and hidden flag, and on evaluation results by submission. Write-ahead logging is enabled so that read queries are not blocked by an in-progress evaluation write.'));

add(h2('6.4 Algorithm Design'));

add(h3('6.4.1 Output Comparison'));
add(p('A test passes if and only if the normalised program output equals the normalised expected output. Normalisation folds carriage returns to line feeds, strips trailing whitespace from each line and removes trailing blank lines. Everything else is compared exactly, including token order, letter case, internal spacing and numeric formatting. This deliberately narrow normalisation removes only differences that no reasonable problem statement would consider meaningful, while ensuring that a candidate cannot pass by producing approximately correct output.'));

add(h3('6.4.2 Weighted Scoring'));
add(code([
  '  score = ( sum of weights of passed tests )',
  '          -------------------------------------  x  100',
  '          (  sum of weights of all tests    )',
  '',
  '  weights:  basic = 1   normal = 1   random = 1',
  '            boundary = 2   edge = 2',
  '            large = 3      stress = 3',
]));
add(p('Weighting expresses the judgement that a solution failing only on the largest inputs has demonstrated more than one failing on the simplest, but that neither should score full marks. Where all weights are equal the formula reduces exactly to the proportion of tests passed, so the simple and weighted definitions are consistent.'));

add(h3('6.4.3 Verdict Derivation'));
add(p('A submission receives one headline verdict. If compilation failed the verdict is Compilation Error. If every test passed it is Accepted. If some passed it is Partially Accepted. If none passed the verdict names the most fundamental failure observed, preferring Runtime Error, then Time Limit Exceeded, then Memory Limit Exceeded, and defaulting to Wrong Answer. Ranking failure modes in this way ensures the headline reflects the underlying defect rather than whichever test happened to be evaluated first.'));

add(h3('6.4.4 Proficiency Update'));
add(code([
  '  weighted        = clamp( score x difficultyFactor , 0 , 100 )',
  '  proficiency_new = proficiency_old x (1 - alpha) + weighted x alpha',
  '',
  '  alpha = 0.4        easy = 0.85   medium = 1.00   hard = 1.15',
]));
add(p('The smoothing factor of 0.4 was chosen so that a single result moves the estimate substantially without erasing history: three consecutive strong results raise a mid-range profile close to the new level, while one unlucky attempt does not discard prior evidence.'));

add(h3('6.4.5 Empirical Complexity Estimation'));
add(p('The system times a submission across test cases of differing input size and fits an exponent k such that time is proportional to size raised to k, then snaps k to the nearest common complexity class. The difficulty is knowing when not to report a result. Process start-up costs between 45 and 90 milliseconds depending on the runtime, which entirely swamps the real work on small inputs; fitting a curve through those points produces confident nonsense, and an early implementation reported a linear solution as sub-linear for exactly this reason.'));
add(p('The delivered algorithm therefore discards any sample whose runtime does not clear the start-up baseline by at least thirty milliseconds, requires at least two surviving samples spanning a fourfold range of input sizes, and reports the estimate as undetermined when those conditions are not met. Reporting undetermined is a common outcome and is the correct one; a fabricated complexity class would be worse than no answer.'));

add(h2('6.5 User Interface Design'));
add(p('The workspace uses a two-pane layout: the problem statement occupies a fixed left column and the editor with its results panel occupies the remainder. This mirrors the established convention of competitive-programming platforms and means a candidate never has to scroll away from the statement to see their code.'));
add(p('Test outcomes are presented at two levels of detail. A compact grid of one square per test gives the shape of the result at a glance, each square carrying its category and status as a tooltip. Beneath it, failing cases expand by default while passing cases stay collapsed, so attention falls on what needs attention. For hidden tests the expansion shows category, status, time and memory but never the underlying data, which is enforced on the server rather than by the client omitting to render it.'));


};
