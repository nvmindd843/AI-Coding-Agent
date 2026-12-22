const H = require('./build-srs.cjs');
const { h1, h2, h3, p, b, note, code, pb, table, caption } = H;

module.exports = function (add) {

/* ================= 1. INTRODUCTION ================= */
add(h1('1. Introduction'));

add(h2('1.1 Purpose'));
add(p('This Software Requirements Specification (SRS) defines the functional and non-functional requirements, the internal design and the system architecture of the AI Coding Agent, an automated programming-assessment platform. The document establishes an agreed baseline between the stakeholders who commissioned the system and the engineers who build and maintain it.'));
add(p('The platform delivers programming problems to a candidate, executes the submitted source code inside a resource-constrained sandbox against a suite of visible and hidden test cases, awards a deterministic score, produces diagnostic feedback, and adapts the difficulty of subsequent problems to the measured proficiency of the candidate. This specification covers the complete locally deployed system as implemented and verified. Requirements relating to public Internet deployment are identified explicitly as deferred.'));

add(h2('1.2 Scope'));
add(p('The product is named AI Coding Agent. It is a self-contained web application comprising a single-page browser client, a REST API server, an embedded relational database and a code-execution subsystem. The system is intended for individual learners preparing for technical interviews, for instructors running practical programming coursework, and for evaluators who require reproducible, evidence-backed assessment of programming ability.'));
add(p('The defining architectural principle of the product is the strict separation of generated content from graded outcome. A large language model may author a problem statement, a reference solution and a test-input generator, but it plays no part whatsoever in deciding whether a candidate submission is correct. Expected outputs are obtained by executing the reference solution, and grading is a deterministic comparison against those outputs. This separation is what makes every score reproducible and defensible.'));
add(p('Within scope: user registration and authentication, problem provisioning from both a curated internal bank and an external language-model service, question validation, a browser-based coding workspace, sandboxed multi-language execution, deterministic evaluation and scoring, diagnostic feedback generation, adaptive difficulty selection, persistent submission history, and performance analytics.'));
add(p('Out of scope for the present release: public multi-tenant hosting, proctoring and identity verification, plagiarism detection, live collaborative editing, and any payment or licensing function.'));

add(h2('1.3 Definitions, Acronyms and Abbreviations'));
add(table([170, 640],
  ['Term', 'Definition'],
  [
    ['Verdict', 'The single headline outcome of a submission, for example Accepted or Time Limit Exceeded.'],
    ['Visible test', 'A sample test case whose input and expected output are displayed to the candidate.'],
    ['Hidden test', 'A test case used only by the evaluation engine. Neither its input nor its expected output is ever transmitted to the client.'],
    ['Reference solution', 'A known-correct program supplied with each question. Executing it defines the expected output for every test case.'],
    ['Test generator', 'A deterministic program that emits hidden test inputs, categorised by kind. It never emits expected outputs.'],
    ['Proficiency', 'A per-topic score from 0 to 100 maintained as an exponentially weighted moving average of results.'],
    ['Sandbox', 'The constrained execution context in which submitted code is run.'],
    ['TLE and MLE', 'Time Limit Exceeded and Memory Limit Exceeded respectively.'],
    ['JWT', 'JSON Web Token, the bearer credential used for API authentication.'],
  ]));
add(caption('Table 1.1 - Glossary of terms used throughout this specification'));

add(h2('1.4 Document Conventions'));
add(p('Requirements are uniquely identified using the pattern FR-MODULE-NUMBER for functional requirements and NFR-CATEGORY-NUMBER for non-functional requirements. Each requirement carries a priority of Essential, Expected or Desirable. The keyword shall denotes a mandatory obligation, should denotes a recommendation whose omission requires justification, and may denotes an optional capability.'));
add(p('Every requirement in this document describes behaviour that exists in the delivered system unless it is explicitly marked Deferred. Numerical limits quoted in the text are the configured defaults; every one of them is supplied through the environment configuration file and can be changed without modifying code.'));

add(h2('1.5 Intended Audience'));
add(p('The document serves the project sponsor, who needs scope and limitations; the engineering team, who need Sections 3 to 7; the test engineer, who needs the verifiable criteria in Sections 3 and 5 and the strategy in Section 8; and the security reviewer, for whom Sections 5.2 and 7.6 are the relevant material.'));

add(h2('1.6 References'));
add(b('IEEE Std 830-1998, Recommended Practice for Software Requirements Specifications.'));
add(b('ISO/IEC 25010:2011, Systems and software engineering, quality models.'));
add(b('Web Content Accessibility Guidelines (WCAG) 2.1, conformance Level AA.'));
add(b('RFC 7519, JSON Web Token, and RFC 7914, the scrypt password-based key derivation function.'));
add(b('Project source repository and README file, AI Coding Agent, current release.'));

/* ================= 2. OVERALL DESCRIPTION ================= */
add(h1('2. Overall Description'));

add(h2('2.1 Product Perspective'));
add(p('The AI Coding Agent is a new, self-contained product rather than a component of a larger system. It has no mandatory dependency on any external service. With no credentials configured it operates entirely offline against its internal problem bank. An optional integration with a language-model API extends problem provisioning from a fixed curated set to unlimited problems authored on demand.'));
add(p('The system replaces the manual workflow in which an instructor writes a problem, collects source files, runs them by hand against test data and records marks in a spreadsheet. It automates authoring, execution, grading, feedback and record keeping, while retaining the property that a grade is produced by running code rather than by human judgement.'));

add(code([
  '                        +---------------------------+',
  '                        |         Candidate         |',
  '                        +-------------+-------------+',
  '                                      |  HTTP / HTTPS',
  '                                      v',
  '   +-----------------------------------------------------------------+',
  '   |               AI CODING AGENT  (system boundary)                |',
  '   |                                                                 |',
  '   |    Browser SPA  <-->  REST API  <-->  Evaluation and Sandbox    |',
  '   |                           |                                     |',
  '   |                           v                                     |',
  '   |                    Embedded database                            |',
  '   +-----------------------------------+-----------------------------+',
  '                                       |  optional, outbound only',
  '                                       v',
  '                        +---------------------------+',
  '                        |  Language model service   |',
  '                        +---------------------------+',
]));
add(caption('Figure 2.1 - System context diagram. The external model service is optional and outbound only.'));

add(h2('2.2 Product Functions'));
add(p('At the highest level of abstraction the system performs nine functions. Each is elaborated as a requirement group in Section 3.'));
add(table([70, 240, 500],
  ['Ref', 'Function', 'Summary'],
  [
    ['F1', 'Account management', 'Register a candidate, authenticate the session, and maintain preferences.'],
    ['F2', 'Problem provisioning', 'Select or author a problem matched to the measured skill of the candidate.'],
    ['F3', 'Problem validation', 'Prove that a problem is internally consistent before it is shown to anyone.'],
    ['F4', 'Coding workspace', 'Present the problem and accept a solution through an integrated code editor.'],
    ['F5', 'Sandboxed execution', 'Run submitted code under enforced time, memory, output and process limits.'],
    ['F6', 'Deterministic evaluation', 'Classify each test case and compute a weighted score from the outcomes.'],
    ['F7', 'Diagnostic feedback', 'Explain failures without disclosing any hidden test data.'],
    ['F8', 'Adaptive selection', 'Adjust topic and difficulty according to measured proficiency.'],
    ['F9', 'History and analytics', 'Persist every submission and visualise progress over time.'],
  ]));
add(caption('Table 2.1 - Principal product functions'));

add(h2('2.3 User Classes and Characteristics'));
add(table([150, 165, 250, 245],
  ['User class', 'Frequency of use', 'Technical expertise', 'Principal functions used'],
  [
    ['Candidate', 'Daily to weekly', 'Novice to advanced programmer. No system administration skill is assumed.', 'F1, F2, F4, F5, F6, F7, F9'],
    ['Instructor or evaluator', 'Weekly', 'Competent programmer, comfortable reading detailed evaluation reports.', 'F9 and review of candidate submissions'],
    ['System administrator', 'At installation, then rarely', 'Able to edit configuration files and manage a Node.js process.', 'Configuration, backup, toolchain provisioning'],
  ]));
add(caption('Table 2.2 - User classes and characteristics'));
add(p('The candidate is the primary user class and the interface is optimised for that class. The administrator role is not a distinct in-application role. Administration is performed through configuration files and the command line rather than through a privileged user interface, which keeps the attack surface of the running application smaller.'));

add(h2('2.4 Operating Environment'));
add(table([220, 590],
  ['Element', 'Requirement'],
  [
    ['Server runtime', 'Node.js 22.5 or later. The embedded SQLite binding introduced in that version is required.'],
    ['Server operating system', 'Windows 10 or 11, Linux, or macOS.'],
    ['Database', 'SQLite, embedded, accessed through the Node.js built-in driver. No separate database server is installed.'],
    ['Client', 'Any modern browser supporting ES2020 modules and Web Workers.'],
    ['Python toolchain', 'Python 3.9 or later. Required for Python submissions and for all reference solutions.'],
    ['Java toolchain', 'JDK 17 or later. Required only for Java submissions.'],
    ['JavaScript toolchain', 'Provided by the server Node.js runtime. No additional installation.'],
    ['Network', 'None required for core operation. Outbound HTTPS only if model integration is enabled.'],
  ]));
add(caption('Table 2.3 - Operating environment'));

add(h2('2.5 Design and Implementation Constraints'));
add(b('CON-1: The correctness decision shall be produced by executing code. No language-model output may influence a verdict or a score.'));
add(b('CON-2: Hidden test inputs and expected outputs shall never leave the server process.'));
add(b('CON-3: Submitted code shall never be executed without enforced time, memory and output limits.'));
add(b('CON-4: The system shall remain fully functional for execution, grading and analytics with no external network access.'));
add(b('CON-5: Persistence shall use an embedded database requiring no separate server installation, so the product can be installed with a single command.'));
add(b('CON-6: No secret shall be embedded in source code. All credentials shall be supplied through environment configuration.'));
add(b('CON-7: The present release targets single-node deployment. Horizontally scaled operation is deferred.'));

add(h2('2.6 Assumptions and Dependencies'));
add(b('ASM-1: The host machine is trusted and is not shared with untrusted users. This assumption is load-bearing for the current sandbox design and is revisited in Section 7.6.'));
add(b('ASM-2: Language toolchains are installed by the administrator. The system detects their presence and degrades gracefully rather than failing.'));
add(b('ASM-3: A candidate solves problems using standard input and standard output, which is the interface every problem statement specifies.'));
add(b('DEP-1: Correct operation of Python submissions and of all question validation depends on a working Python interpreter.'));
add(b('DEP-2: On-demand problem authoring depends on the availability of, and valid credentials for, the external model service.'));


};
