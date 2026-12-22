/**
 * Environment check. Verifies the toolchains, the sandbox, and the API key
 * before you rely on any of them.
 *
 *   npm run doctor
 */
import { config, hasAnthropicKey } from '../config.js';
import { toolchainAvailability } from '../execution/languages.js';
import { runProgram } from '../execution/runner.js';
import { db, initDb } from '../db/index.js';

const ok = (s) => `  [ok]   ${s}`;
const warn = (s) => `  [warn] ${s}`;
const bad = (s) => `  [FAIL] ${s}`;

const PROBES = {
  python: 'import sys\nprint(sys.stdin.read().strip().upper())\n',
  javascript: "const d=require('fs').readFileSync(0,'utf8');console.log(d.trim().toUpperCase());\n",
  java: `import java.io.*;
public class Main { public static void main(String[] a) throws IOException {
  BufferedReader br=new BufferedReader(new InputStreamReader(System.in));
  System.out.print(br.readLine().trim().toUpperCase()); } }
`,
};

async function main() {
  console.log('\nAI Coding Agent — environment check\n');

  console.log('Configuration');
  console.log(ok(`database: PostgreSQL (${config.databaseSsl ? 'SSL' : 'no SSL'})`));
  console.log(ok(`sandbox work dir: ${config.exec.workRoot}`));
  console.log(
    ok(
      `limits: ${config.exec.timeoutMs}ms wall, ${config.exec.memoryMb}MB memory, concurrency ${config.exec.concurrency}`,
    ),
  );
  console.log(
    hasAnthropicKey()
      ? ok(`ANTHROPIC_API_KEY set — model ${config.anthropic.model}`)
      : warn('ANTHROPIC_API_KEY not set — question generation will return 503'),
  );

  console.log('\nToolchains');
  const chains = toolchainAvailability({ refresh: true });
  for (const c of Object.values(chains)) {
    console.log(c.available ? ok(`${c.id}: ${c.version}`) : warn(`${c.id}: not installed`));
  }

  console.log('\nSandbox round-trip');
  let failures = 0;
  for (const [id, code] of Object.entries(PROBES)) {
    if (!chains[id]?.available) {
      console.log(warn(`${id}: skipped (toolchain missing)`));
      continue;
    }
    const { compile, results } = await runProgram({
      language: id,
      code,
      cases: [{ input: 'hello sandbox\n' }],
    });
    if (!compile.ok) {
      console.log(bad(`${id}: compile failed — ${compile.output.split('\n')[0]}`));
      failures += 1;
      continue;
    }
    const out = results[0].stdout.trim();
    if (out === 'HELLO SANDBOX') {
      const mem = results[0].memorySampled
        ? `peak ~${Math.round(results[0].memoryKb / 1024)}MB`
        : 'memory not sampled (finished too quickly)';
      console.log(ok(`${id}: ran in ${results[0].timeMs}ms, ${mem}`));
    } else {
      console.log(bad(`${id}: unexpected output ${JSON.stringify(out)}`));
      failures += 1;
    }
  }

  console.log('\nSandbox limits');
  if (chains.python?.available) {
    const t0 = Date.now();
    const spin = await runProgram({
      language: 'python',
      code: 'while True:\n    pass\n',
      cases: [{ input: '' }],
    });
    const elapsed = Date.now() - t0;
    const status = spin.results[0]?.status;
    if (status === 'timeout' && elapsed < config.exec.timeoutMs + 4000) {
      console.log(ok(`infinite loop killed after ${elapsed}ms (limit ${config.exec.timeoutMs}ms)`));
    } else {
      console.log(bad(`infinite loop not contained: status=${status}, elapsed=${elapsed}ms`));
      failures += 1;
    }

    const hog = await runProgram({
      language: 'python',
      code: "x = []\nwhile True:\n    x.append('a' * 1000000)\n",
      cases: [{ input: '' }],
    });
    const hogStatus = hog.results[0]?.status;
    if (hogStatus === 'memory' || hogStatus === 'timeout') {
      console.log(ok(`runaway allocation contained (status=${hogStatus})`));
    } else {
      console.log(bad(`runaway allocation not contained: status=${hogStatus}`));
      failures += 1;
    }
  }

  console.log('\nDatabase');
  await initDb();
  const counts = {
    users: (await db.get('SELECT COUNT(*) AS n FROM users')).n,
    questions: (await db.get('SELECT COUNT(*) AS n FROM questions')).n,
    testCases: (await db.get('SELECT COUNT(*) AS n FROM test_cases')).n,
    submissions: (await db.get('SELECT COUNT(*) AS n FROM submissions')).n,
  };
  console.log(ok(JSON.stringify(counts)));
  await db.close();

  console.log(failures === 0 ? '\nAll checks passed.\n' : `\n${failures} check(s) failed.\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
