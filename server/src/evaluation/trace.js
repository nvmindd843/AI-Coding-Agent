import { config } from '../config.js';
import { runProgram } from '../execution/runner.js';

/**
 * Step-through execution trace (Python only, for now).
 *
 * Loops and recursion are exactly where "what is my program actually doing"
 * breaks down for a beginner, and nothing else on this platform shows that —
 * every other tool here talks about the INPUT (counterexamples, mutants) or
 * the OUTPUT (diffs, feedback), never the sequence of states in between.
 *
 * The approach: compile the student's own source as its own code object
 * under a distinct synthetic filename, install sys.settrace before running
 * it, and record a snapshot of local variables at every line actually
 * executed in THAT code object — filtering by filename excludes the harness
 * itself and anything from the standard library, so only the student's lines
 * show up, numbered exactly as they appear in their own editor.
 *
 * Two bounds keep this safe and fast: a hard cap on recorded steps (after
 * which tracing is switched off but the program is left to finish normally,
 * so output is still correct), and the ordinary sandbox limits applied to
 * everything else. This is a debugging aid on the student's OWN code and
 * input — it is never used for grading and nothing here is persisted.
 */

const MAX_STEPS = 400;
const TRACE_TIMEOUT_MS = Math.min(config.exec.timeoutMs, 6000);
const MAX_STDOUT = 4 * 1024 * 1024;

/**
 * Builds the Python harness. The student's source is embedded as base64 so
 * no quoting or escaping decision in their code can break out of the
 * surrounding string — this is the same trick the counterexample engine
 * uses to reseed a generator's RNG without editing its source.
 */
function buildHarness(userCode) {
  const b64 = Buffer.from(userCode, 'utf8').toString('base64');
  return `import sys, json, io, base64

__MAX_STEPS__ = ${MAX_STEPS}
__steps__ = []
__truncated__ = [False]

def __safe__(v, depth=0):
    try:
        if v is None or isinstance(v, (bool, int, float)):
            return v
        if isinstance(v, str):
            return v if len(v) <= 80 else v[:80] + '\\u2026'
        if isinstance(v, (list, tuple, set, frozenset)):
            if depth >= 2:
                return '<' + type(v).__name__ + ' len=' + str(len(v)) + '>'
            items = list(v)[:20]
            out = [__safe__(x, depth + 1) for x in items]
            if len(v) > 20:
                out.append('\\u2026')
            return out
        if isinstance(v, dict):
            if depth >= 2:
                return '<dict len=' + str(len(v)) + '>'
            out = {}
            for i, (k, val) in enumerate(v.items()):
                if i >= 20:
                    out['\\u2026'] = '\\u2026'
                    break
                out[str(k)] = __safe__(val, depth + 1)
            return out
        return '<' + type(v).__name__ + '>'
    except Exception:
        return '<unrepresentable>'

def __tracer__(frame, event, arg):
    if frame.f_code.co_filename != '<student>':
        return __tracer__
    if event != 'line':
        return __tracer__
    if len(__steps__) >= __MAX_STEPS__:
        __truncated__[0] = True
        sys.settrace(None)
        return None
    depth = 0
    f = frame
    while f is not None:
        if f.f_code.co_filename == '<student>':
            depth += 1
        f = f.f_back
    snapshot = {}
    for k, v in list(frame.f_locals.items()):
        if k.startswith('__') or '.' in k:
            continue
        snapshot[k] = __safe__(v)
    __steps__.append({'line': frame.f_lineno, 'depth': depth, 'locals': snapshot})
    return __tracer__

__source__ = base64.b64decode('${b64}').decode('utf-8')
__buf__ = io.StringIO()
__real_stdout__ = sys.stdout
__error__ = None
try:
    __code__ = compile(__source__, '<student>', 'exec')
except SyntaxError as e:
    __code__ = None
    __error__ = 'SyntaxError: ' + str(e)

if __code__ is not None:
    sys.stdout = __buf__
    sys.settrace(__tracer__)
    try:
        exec(__code__, {'__name__': '__main__'})
    except BaseException as e:
        __error__ = type(e).__name__ + ': ' + str(e)
    finally:
        sys.settrace(None)
        sys.stdout = __real_stdout__

print(json.dumps({
    'output': __buf__.getvalue(),
    'steps': __steps__,
    'error': __error__,
    'truncated': __truncated__[0],
}))
`;
}

/**
 * @returns {Promise<{ok: true, output: string, steps: Array<{line:number, depth:number, locals:object}>, error: string|null, truncated: boolean} | {ok: false, reason: string}>}
 */
export async function traceExecution({ code, input }) {
  const harness = buildHarness(code);

  const run = await runProgram({
    language: 'python',
    code: harness,
    cases: [{ input: input ?? '' }],
    timeoutMs: TRACE_TIMEOUT_MS,
    maxStdoutBytes: MAX_STDOUT,
  });

  if (!run.compile.ok) {
    return { ok: false, reason: 'harness_compile_failed' };
  }
  const r = run.results[0];
  if (r.status === 'timeout') {
    return { ok: false, reason: 'timeout', detail: 'Your code did not finish in time. If it used to work, check for an infinite loop -- the step limit alone does not stop a loop that never ends, only the time limit does.' };
  }
  if (r.status !== 'ok' || r.exitCode !== 0) {
    return { ok: false, reason: 'harness_failed', detail: (r.stderr ?? '').slice(0, 600) };
  }

  let parsed;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    return { ok: false, reason: 'bad_output' };
  }

  return {
    ok: true,
    output: parsed.output,
    steps: parsed.steps,
    error: parsed.error,
    truncated: parsed.truncated,
  };
}
