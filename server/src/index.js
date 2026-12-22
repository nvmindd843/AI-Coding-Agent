import fs from 'node:fs';
import { config, hasAnthropicKey } from './config.js';
import { db, initDb } from './db/index.js';
import { createApp, clientIndexHtml } from './app.js';
import { toolchainAvailability } from './execution/languages.js';
import { ensureBankReady, bankIsComplete, bankCount, bankSize, syncHints } from './questions/bankLoader.js';
import { ensureQuizReady } from './learn/quizLoader.js';

await initDb();

const app = createApp();

const server = app.listen(config.port, config.host, async () => {
  const url = `http://${config.host}:${config.port}`;
  const hasClient = fs.existsSync(clientIndexHtml);
  console.log(`\n  AI Coding Agent`);
  console.log(`  ${hasClient ? 'App + API' : 'API only'}: ${url}`);
  console.log(`  Health:   ${url}/api/health`);
  console.log(`  Database: PostgreSQL (${config.databaseSsl ? 'SSL' : 'no SSL'})`);
  console.log(`  Sandbox:  ${config.exec.workRoot}`);
  console.log(
    `  Practice problems: ${
      hasAnthropicKey()
        ? `generated on demand by ${config.anthropic.model}`
        : 'served from the built-in bank (set ANTHROPIC_API_KEY in .env to generate new ones)'
    }`,
  );
  console.log(
    `  Toolchains: ${Object.values(toolchainAvailability())
      .map((c) => `${c.id}=${c.available ? 'ok' : 'missing'}`)
      .join(' ')}`,
  );
  if (!hasClient) {
    console.log(`\n  The client is not built. Run "npm run build" at the project root to serve the UI here.`);
  }

  // Reconcile authored hints with what is stored before reporting readiness.
  const hintsUpdated = await syncHints();
  if (hintsUpdated) console.log(`  Hints: updated on ${hintsUpdated} problem(s)`);

  if (await bankIsComplete()) {
    console.log(`  Problem bank: ${await bankCount()} built-in problems ready`);
    console.log('');
  } else {
    const remaining = bankSize() - (await bankCount());
    console.log(`  Problem bank: loading ${remaining} built-in problems in the background.`);
    console.log(`  Each is validated by running its reference solution against every test, so this`);
    console.log(`  takes a minute the first time only. The app is usable now.\n`);
    // Deliberately not awaited: the server is already listening.
    ensureBankReady({ onProgress: (line) => console.log(line) }).catch((err) =>
      console.error('[bank] seeding failed:', err),
    );
  }

  // Understanding checks: each predict_output snippet is executed to derive
  // its answer, so this is also not awaited.
  ensureQuizReady({ onProgress: (line) => console.log(line) }).catch((err) =>
    console.error('[quiz] seeding failed:', err),
  );
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down.`);
  server.close(async () => {
    try {
      await db.close();
    } catch {
      /* already closed */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
