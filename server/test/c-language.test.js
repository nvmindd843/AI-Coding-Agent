/**
 * C as a fourth language. Registration, dynamic language validation, the
 * static guard's header allowlist + dangerous-call denylist, and toolchain
 * reporting are all tested here, purely as functions -- actually compiling
 * and running a C submission needs gcc, which this host does not have, so
 * that path is exercised only when the toolchain is actually available
 * (skipped otherwise, not silently assumed to work).
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { db, initDb } from '../src/db/index.js';
import { screenSource } from '../src/execution/guard.js';
import { languageIds, getLanguage, toolchainAvailability } from '../src/execution/languages.js';

let base;
let server;
const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

const call = async (p, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const register = async (label) => {
  const email = `clang-${label}-${stamp}@example.com`;
  const r = await call('/api/auth/register', { method: 'POST', body: { email, password: 'test-password-123', displayName: label } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { token: r.body.token, id: r.body.user.id };
};

before(async () => {
  await initDb();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await db.close();
});

describe('registration', () => {
  test('c is a known language with the expected adapter shape', () => {
    assert.ok(languageIds().includes('c'));
    const lang = getLanguage('c');
    assert.equal(lang.label, 'C (GCC)');
    assert.equal(lang.monaco, 'c');
    assert.equal(lang.entryFile, 'main.c');
    assert.match(lang.template, /#include <stdio\.h>/);
    assert.equal(typeof lang.compile().cmd, 'string');
    assert.equal(typeof lang.run().cmd, 'string');
  });

  test('toolchainAvailability reports it like any other language (present or absent, never silently omitted)', () => {
    const avail = toolchainAvailability();
    assert.ok('c' in avail);
    assert.equal(typeof avail.c.available, 'boolean');
  });

  test('GET /api/code/languages lists it (auth required)', async () => {
    const u = await register('languages-list');
    const r = await call('/api/code/languages', { token: u.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.languages.some((l) => l.id === 'c'));
  });
});

describe('static guard: standard-header allowlist', () => {
  test('ordinary stdio/stdlib/math code is accepted', () => {
    const code = `#include <stdio.h>\n#include <stdlib.h>\n#include <math.h>\nint main(void) { int a,b; scanf("%d %d",&a,&b); printf("%d\\n", a+b); return 0; }`;
    assert.deepEqual(screenSource('c', code), { ok: true });
  });

  test('unistd.h is refused (closes fork/exec/pipe/etc. in one move)', () => {
    const r = screenSource('c', '#include <unistd.h>\nint main(void){return 0;}');
    assert.equal(r.ok, false);
    assert.match(r.reason, /unistd\.h/);
  });

  test('a local/quoted header is always refused, even if it looks innocuous', () => {
    const r = screenSource('c', '#include "helper.h"\nint main(void){return 0;}');
    assert.equal(r.ok, false);
    assert.match(r.reason, /helper\.h/);
  });

  test('networking and process headers are refused: sys/socket.h, fcntl.h, pthread.h, windows.h', () => {
    for (const header of ['sys/socket.h', 'fcntl.h', 'pthread.h', 'windows.h', 'dlfcn.h', 'signal.h']) {
      const r = screenSource('c', `#include <${header}>\nint main(void){return 0;}`);
      assert.equal(r.ok, false, `${header} should be refused`);
    }
  });

  test('#include inside a string literal does not confuse the header check (quoted text is not a real directive)', () => {
    // A real #include must start the line (after optional whitespace); one that
    // only appears inside a string should not be mistaken for a directive.
    const code = `#include <stdio.h>\nint main(void){ printf("example: #include \\"unistd.h\\"\\n"); return 0; }`;
    assert.deepEqual(screenSource('c', code), { ok: true });
  });
});

describe('static guard: denylisted calls reachable through allowed headers', () => {
  const cases = [
    ['system(', 'system("rm -rf /");'],
    ['popen(', 'FILE *f = popen("ls", "r");'],
    ['fopen(', 'FILE *f = fopen("x.txt", "r");'],
    ['remove(', 'remove("x.txt");'],
  ];
  for (const [label, line] of cases) {
    test(`${label} is refused even though stdio.h/stdlib.h are allowed headers`, () => {
      const code = `#include <stdio.h>\n#include <stdlib.h>\nint main(void){ ${line} return 0; }`;
      const r = screenSource('c', code);
      assert.equal(r.ok, false, `${label} should be refused`);
    });
  }

  test('inline assembly is refused', () => {
    const r = screenSource('c', '#include <stdio.h>\nint main(void){ __asm__("nop"); return 0; }');
    assert.equal(r.ok, false);
  });

  test('a mention of a disallowed call inside a comment or string does not trip the rule', () => {
    const code = `#include <stdio.h>\n// this does not call system()\nint main(void){ printf("don't call system() here\\n"); return 0; }`;
    assert.deepEqual(screenSource('c', code), { ok: true });
  });
});

describe('submitting C code through the real API', () => {
  const anyBankQuestion = () => db.get("SELECT public_id FROM questions WHERE source = 'bank' LIMIT 1");

  test('is accepted by request validation (schema-level) regardless of whether this host can execute it', async () => {
    const u = await register('submit');
    const q = await anyBankQuestion();
    const r = await call('/api/code/run', {
      method: 'POST', token: u.token,
      body: { questionId: q.public_id, language: 'c', code: '#include <stdio.h>\nint main(void){return 0;}' },
    });
    // Never a 400 (schema rejection) for a recognised language -- either it runs
    // (toolchain present) or the route reports the toolchain missing. A string
    // enum rejection would mean 'c' was not actually wired into validation.
    assert.notEqual(r.status, 400, JSON.stringify(r.body));
  });

  test('a disallowed header is refused before anything is executed (toolchain check or guard, never a successful run)', async () => {
    const u = await register('guard');
    const q = await anyBankQuestion();
    const r = await call('/api/code/run', {
      method: 'POST', token: u.token,
      body: { questionId: q.public_id, language: 'c', code: '#include <unistd.h>\nint main(void){return 0;}' },
    });
    // POST /code/run checks toolchain availability before the static guard, so
    // on a host with no C compiler the request never reaches screenSource() --
    // that logic is proven directly against the pure function above instead.
    // Either way nothing is executed: 409 (toolchain) or 400 (guard), never 2xx.
    assert.ok([400, 409].includes(r.status), JSON.stringify(r.body));
  });
});

describe('end-to-end compile and run', () => {
  const available = toolchainAvailability().c?.available;

  test(
    'a correct C solution compiles, runs and is graded Accepted; a wrong one is not',
    { skip: !available && 'gcc is not installed on this host -- install it to exercise this path' },
    async () => {
      const teacher = await register('e2e-teacher');
      await db.run("UPDATE users SET role = 'instructor' WHERE id = ?", teacher.id);
      const authored = await call('/api/questions/author', {
        method: 'POST', token: teacher.token,
        body: {
          title: `C E2E Sum ${stamp}`,
          statement: 'Given two integers a and b, print their sum. Used to verify the C toolchain end to end.',
          inputFormat: 'Two integers a and b.', outputFormat: 'Print a + b.', constraints: ['-1000 <= a, b <= 1000'],
          topic: 'math', difficulty: 'easy', referenceLanguage: 'python',
          referenceCode: 'a, b = map(int, input().split())\nprint(a + b)\n',
          tests: [{ input: '2 3\n', hidden: false }, { input: '-5 5\n', hidden: true }],
        },
      });
      assert.equal(authored.status, 201, JSON.stringify(authored.body));
      const qid = authored.body.question.id;
      const pub = await call(`/api/questions/${qid}/visibility`, { method: 'PATCH', token: teacher.token, body: { isPublic: true } });
      assert.equal(pub.status, 200, JSON.stringify(pub.body));

      const u = await register('e2e');
      const right = '#include <stdio.h>\nint main(void){long long a,b;scanf("%lld %lld",&a,&b);printf("%lld\\n",a+b);return 0;}';
      const good = await call('/api/code/submit', { method: 'POST', token: u.token, body: { questionId: qid, language: 'c', code: right } });
      assert.equal(good.status, 201, JSON.stringify(good.body));
      assert.equal(good.body.verdict, 'Accepted', JSON.stringify(good.body));

      const wrong = '#include <stdio.h>\nint main(void){printf("0\\n");return 0;}';
      const bad = await call('/api/code/submit', { method: 'POST', token: u.token, body: { questionId: qid, language: 'c', code: wrong } });
      assert.equal(bad.status, 201);
      assert.notEqual(bad.body.verdict, 'Accepted');
    },
  );
});
