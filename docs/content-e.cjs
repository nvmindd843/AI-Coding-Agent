const H = require('./build-srs.cjs');
const { h1, h2, h3, p, b, note, code, pb, table, caption } = H;

module.exports = function (add) {

/* ================= 9. VERIFICATION ================= */
add(h1('8. Verification and Validation'));

add(h2('8.1 Verification Strategy'));
add(p('Verification is performed by an executable suite of thirty-two tests exercising the running system over HTTP rather than by invoking internal functions. This choice is deliberate: it verifies routing, authentication, validation and serialisation on the same path a real client takes, and it means a test asserting that hidden data is absent is asserting it about the actual response body.'));
add(p('The suite covers the complete workflow and, importantly, every classification the evaluation engine can produce. A grading system that has only been tested with correct submissions is not tested at all, because its entire purpose is to distinguish the failure modes.'));

add(h2('8.2 Test Coverage'));
add(p('The suite is organised into seven coverage areas. Authentication and access control cover registration, duplicate rejection, token issue, unauthenticated refusal and cross-user denial. Disclosure control asserts that no response body contains hidden test data, a reference solution or generator source. Verdict classification exercises correct, wrong, partially correct, compilation error, runtime error, timeout, memory breach and too-slow submissions. Containment demonstrates that an infinite loop and a runaway allocation are both stopped while the service stays responsive. Screening and language coverage confirm that filesystem and process APIs are refused, that the standard library is permitted, and that all three supported languages grade correctly. Provisioning and validation confirm that the bank serves and grades with no credentials and that all fourteen problems load. Analytics and determinism confirm that stored history, the dashboard and the skill profile reflect real submissions and that an identical resubmission scores identically.'));

add(h2('8.3 Validation Results'));
add(p('At the time of writing all thirty-two cases pass. The environment diagnostic separately confirms sandbox containment by demonstrating that a non-terminating program is terminated within the configured allowance and that a runaway allocation is classified as a memory breach rather than being allowed to consume host memory.'));
add(p('Two defects worth recording were found by verification rather than by review, and both illustrate why the executable suite exists. The first was the empirical complexity estimator reporting a linear solution as sub-linear, because it fitted a curve through measurements dominated by interpreter start-up. The second was a class of authoring defects in the curated problems, exposed when the validator rejected all fourteen on first load; among them were problems whose declared metadata had been stripped before validation and test generators whose output exceeded the pipe capacity intended for candidate programs rather than for trusted generators.'));

/* ================= 10. LIMITATIONS ================= */
add(h1('9. Known Limitations and Future Work'));

add(h2('9.1 Known Limitations'));
add(p('The following limitations are properties of the delivered system. They are stated here so that no reader infers a capability the system does not have.'));
add(table([60, 330, 420],
  ['No.', 'Limitation', 'Consequence and mitigation'],
  [
    ['L1', 'The sandbox provides process-level isolation rather than namespace or virtual-machine isolation.', 'Submitted code runs as the server user with no filesystem or network namespace. Acceptable for trusted single-user hosting; a blocking prerequisite for public deployment. Mitigation: container-per-execution.'],
    ['L2', 'Static screening of submitted source is pattern-based.', 'It can be circumvented by string construction, encoding or reflection. It is defence in depth, not the security boundary; the runtime limits are.'],
    ['L3', 'Memory figures are sampled rather than exact.', 'Windows offers no inexpensive interface for another process peak memory, so a monitor polls at intervals. A program completing in under roughly 150 milliseconds is reported as not measured rather than as zero.'],
    ['L5', 'C and C++ are not supported.', 'No compiler is present in the target environment. The adapter layer is structured so that support is one configuration entry once a toolchain exists.'],
    ['L7', 'On-demand problem authoring has not been executed against the live service.', 'No credentials were available during development. The request shape and schema conversion were verified statically, but the first live generation should be treated as unproven.'],
  ]));
add(caption('Table 9.1 - Known limitations of the delivered system'));

add(h2('9.2 Planned Enhancements'));
add(table([80, 300, 200, 230],
  ['Ref', 'Enhancement', 'Priority', 'Dependency'],
  [
    ['E1', 'Container-per-execution isolation with filesystem and network namespaces', 'Essential before public deployment', 'Container runtime on the host'],
    ['E2', 'Transport security and reverse proxy termination', 'Essential before public deployment', 'Certificate provisioning'],
    ['E3', 'Externalised rate limiting and execution queue', 'Expected for multi-instance operation', 'Shared cache or queue service'],
    ['E4', 'C and C++ language support', 'Expected', 'Compiler toolchain'],
    ['E5', 'Instructor role with cohort-level reporting', 'Desirable', 'Role model extension'],
  ]));
add(caption('Table 9.2 - Planned enhancements'));

add(p('End of document.'));

};
