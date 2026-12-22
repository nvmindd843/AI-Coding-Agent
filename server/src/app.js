import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { config, hasAnthropicKey } from './config.js';
import { authRouter } from './routes/auth.js';
import { questionsRouter } from './routes/questions.js';
import { codeRouter } from './routes/code.js';
import { submissionsRouter } from './routes/submissions.js';
import { analyticsRouter } from './routes/analytics.js';
import { learnRouter } from './routes/learn.js';
import { classesRouter } from './routes/classes.js';
import { classQuizzesRouter } from './routes/classQuizzes.js';
import { adminRouter } from './routes/admin.js';
import { engagementRouter } from './routes/engagement.js';
import { facultyRouter } from './routes/faculty.js';
import { examRouter } from './routes/exam.js';
import { proctorRouter, proctorWebhook } from './routes/proctor.js';
import { bankCount, bankSize, bankTopicCount } from './questions/bankLoader.js';
import { toolchainAvailability } from './execution/languages.js';
import { executionStats } from './execution/runner.js';

export const clientIndexHtml = path.join(config.clientDist, 'index.html');

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  if (config.trustProxy !== false) app.set('trust proxy', config.trustProxy);
  // The media server's webhook is signed over the raw bytes, so it is mounted
  // with a raw body BEFORE the JSON parser rewrites the request.
  app.post('/api/proctor/webhook', express.raw({ type: '*/*', limit: '2mb' }), proctorWebhook);
  app.use(express.json({ limit: '1mb' }));

  // The client is served from this same origin in production; CORS exists only
  // so the Vite dev server on :5173 can talk to the API during development.
  if (config.env !== 'production') {
    app.use(cors({ origin: [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/] }));
  }

  app.get('/api/health', async (req, res, next) => {
    try {
      res.json({
        status: 'ok',
        env: config.env,
        registration: config.registration,
        questionGeneration: hasAnthropicKey()
          ? 'generated on demand'
          : 'built-in problem bank (no API key configured)',
        model: hasAnthropicKey() ? config.anthropic.model : null,
        toolchains: toolchainAvailability(),
        execution: executionStats(),
        // Reported rather than hardcoded in the UI, so the copy cannot go stale
        // when problems are added to the bank.
        bank: { available: await bankCount(), total: bankSize(), topics: await bankTopicCount() },
      });
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/questions', questionsRouter);
  app.use('/api/code', codeRouter);
  app.use('/api/submissions', submissionsRouter);
  app.use('/api/learn', learnRouter);
  app.use('/api/classes', classesRouter);
  app.use('/api', classQuizzesRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/engagement', engagementRouter);
  app.use('/api/faculty', facultyRouter);
  app.use('/api/exam', examRouter);
  app.use('/api/proctor', proctorRouter);
  app.use('/api', analyticsRouter);

  if (fs.existsSync(clientIndexHtml)) {
    app.use(express.static(config.clientDist));
    // SPA fallback for anything that is not an API route.
    app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(clientIndexHtml));
  } else {
    app.get('/', (req, res) => {
      res.status(200).type('html').send(
        `<h1>AI Coding Agent — API</h1>
         <p>The API is running, but the client has not been built yet.</p>
         <p>Run <code>npm run build</code> from the project root, or use
            <code>npm run dev</code> and open the Vite dev server instead.</p>
         <p><a href="/api/health">/api/health</a></p>`,
      );
    });
  }

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    // 503 is our own "code runner busy" answer: expected under load, and its
    // message is written for students, so show it rather than a generic error.
    if (status >= 500 && status !== 503) console.error('[error]', err);
    res.status(status).json({
      error: status >= 500 && status !== 503 && config.env === 'production' ? 'Internal server error.' : err.message,
      code: err.code,
      ...(err.attempts ? { attempts: err.attempts } : {}),
    });
  });

  return app;
}
