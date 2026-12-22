// Vercel serverless entry point.
//
// Vercel runs this file as one Node function for every /api/* request (see
// vercel.json). It reuses the same Express app as `npm start`, minus the
// things a serverless function cannot do:
//   - no app.listen(): Vercel hands each request to the exported handler;
//   - no problem-bank / quiz seeding at start-up: Vercel has no compilers and
//     a cold start must stay fast. Seed once from a dev machine instead
//     (`npm start` locally with the same DATABASE_URL loads all problems).
import { createApp } from '../server/src/app.js';
import { initDb } from '../server/src/db/index.js';

const app = createApp();

export default async function handler(req, res) {
  try {
    // Idempotent and cached per instance: creates missing tables on the first
    // request after a cold start, then resolves instantly.
    await initDb();
  } catch (err) {
    console.error('[db] initialisation failed:', err);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ error: 'The database is not reachable. Please try again shortly.' }));
    return;
  }
  return app(req, res);
}

export const config = { maxDuration: 120 };
