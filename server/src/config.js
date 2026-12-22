import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Repository root (…/AI Coding Agent). */
export const ROOT = path.resolve(__dirname, '..', '..');

dotenv.config({ path: path.join(ROOT, '.env') });

const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const resolveFromRoot = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

/**
 * In development we fall back to a generated secret so the app boots without
 * setup. In production a real secret is mandatory — we refuse to start
 * otherwise rather than silently signing tokens with a throwaway key.
 */
function resolveJwtSecret() {
  const fromEnv = process.env.JWT_SECRET?.trim();
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set when NODE_ENV=production.');
  }
  const cachePath = path.join(ROOT, 'data', '.dev-jwt-secret');
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  if (fs.existsSync(cachePath)) return fs.readFileSync(cachePath, 'utf8').trim();
  const generated = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(cachePath, generated, { mode: 0o600 });
  return generated;
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: num(process.env.PORT, 4000),
  host: process.env.HOST || '127.0.0.1',

  /**
   * Express "trust proxy" setting. Unset (the default) trusts no proxy, which
   * is right when clients connect directly. Behind a reverse proxy or load
   * balancer, set it (e.g. 1 for one hop) so req.ip -- and therefore every
   * per-IP rate limit -- is the real client, not the proxy.
   */
  trustProxy: (() => {
    const raw = process.env.TRUST_PROXY?.trim();
    if (!raw) return false;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    if (/^\d+$/.test(raw)) return Number(raw);
    return raw; // e.g. "loopback" or a comma-separated list of addresses
  })(),

  jwtSecret: resolveJwtSecret(),

  /**
   * "open" (default): anyone can create an account. "closed": the sign-up
   * endpoint is refused and accounts come only from an instructor's roster
   * import or an admin. Use "closed" for a hosted class pilot.
   */
  registration: process.env.REGISTRATION?.trim().toLowerCase() === 'closed' ? 'closed' : 'open',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',

  // Origin embedded in exam watermark QR codes. Must be reachable from the
  // phone that scans one, so a LAN address or hostname is set via the env.
  publicUrl: process.env.PUBLIC_URL?.trim()
    || `http://${process.env.HOST || '127.0.0.1'}:${num(process.env.PORT, 4000)}`,
  /**
   * Business rules for the coarse skill label. Counted in DISTINCT problems
   * solved, not attempts. Raised from 3/8/15 after review: levelling up after
   * four or five easy problems overstated a student's level.
   */
  skill: {
    intermediate: { solved: num(process.env.SKILL_INTERMEDIATE_SOLVED, 20), avgScore: num(process.env.SKILL_INTERMEDIATE_SCORE, 45) },
    advanced: { solved: num(process.env.SKILL_ADVANCED_SOLVED, 35), avgScore: num(process.env.SKILL_ADVANCED_SCORE, 65) },
    expert: { solved: num(process.env.SKILL_EXPERT_SOLVED, 55), avgScore: num(process.env.SKILL_EXPERT_SCORE, 82) },
  },

  /**
   * Live proctoring (camera + microphone, live viewing, recordings).
   * Video is relayed by a LiveKit media server (LiveKit Cloud or self-hosted);
   * footage is written by LiveKit straight to S3-compatible storage (AWS S3,
   * Cloudflare R2, ...). Neither runs inside this app: serverless functions
   * cannot hold live media connections. With nothing configured, proctoring is
   * simply unavailable and every exam behaves exactly as before.
   */
  proctor: {
    livekitUrl: process.env.LIVEKIT_URL?.trim() || '',         // wss://<project>.livekit.cloud
    apiKey: process.env.LIVEKIT_API_KEY?.trim() || '',
    apiSecret: process.env.LIVEKIT_API_SECRET?.trim() || '',
    // Hard ceiling on students in one exam room at once.
    maxStudents: num(process.env.PROCTOR_MAX_STUDENTS, 200),
    retentionDays: num(process.env.PROCTOR_RETENTION_DAYS, 30),
    // Bump when the consent wording changes: students then consent again.
    consentVersion: 'v1',
    cronSecret: process.env.CRON_SECRET?.trim() || '',
    storage: {
      bucket: process.env.PROCTOR_S3_BUCKET?.trim() || '',
      region: process.env.PROCTOR_S3_REGION?.trim() || 'auto',
      endpoint: process.env.PROCTOR_S3_ENDPOINT?.trim() || '', // blank for AWS; set for R2/MinIO
      accessKey: process.env.PROCTOR_S3_ACCESS_KEY?.trim() || '',
      secret: process.env.PROCTOR_S3_SECRET_KEY?.trim() || '',
      forcePathStyle: process.env.PROCTOR_S3_FORCE_PATH_STYLE?.trim().toLowerCase() === 'true',
      prefix: (process.env.PROCTOR_S3_PREFIX?.trim() || 'proctoring').replace(/^\/+|\/+$/g, ''),
    },
  },

  databaseUrl: process.env.DATABASE_URL?.trim() || '',
  databaseSsl: (() => {
    const raw = process.env.DATABASE_SSL?.trim().toLowerCase();
    if (raw === 'false' || raw === '0') return false;
    if (raw === 'true' || raw === '1') return { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
    const url = process.env.DATABASE_URL?.trim() || '';
    const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/i.test(url);
    if (!url || (isLocal && process.env.NODE_ENV !== 'production' && !/sslmode=require/i.test(url))) {
      return false;
    }
    return { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' };
  })(),
  databasePoolMax: num(process.env.DATABASE_POOL_MAX, 15),
  clientDist: path.join(ROOT, 'client', 'dist'),

  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY?.trim() || '',
    model: process.env.ANTHROPIC_MODEL || 'claude-opus-5',
    maxAttempts: num(process.env.QUESTION_MAX_ATTEMPTS, 3),
  },

  exec: {
    timeoutMs: num(process.env.EXEC_TIMEOUT_MS, 4000),
    compileTimeoutMs: num(process.env.COMPILE_TIMEOUT_MS, 20000),
    memoryMb: num(process.env.EXEC_MEMORY_MB, 256),
    maxStdoutBytes: num(process.env.EXEC_MAX_STDOUT_BYTES, 1024 * 1024),
    maxStderrBytes: num(process.env.EXEC_MAX_STDERR_BYTES, 64 * 1024),
    concurrency: num(process.env.EXEC_CONCURRENCY, 2),
    // Deliberately outside the repository: submitted code runs here, and a
    // working directory nested inside the project would let Node and Python
    // resolve project files as ancestors of the sandbox.
    workRoot: process.env.EXEC_WORK_ROOT
      ? resolveFromRoot(process.env.EXEC_WORK_ROOT)
      : path.join(os.tmpdir(), 'aca-runs'),
    /** Reference solutions and generators get more headroom than user code. */
    trustedTimeoutMs: num(process.env.EXEC_TIMEOUT_MS, 4000) * 3,
    /** Total wall-clock ceiling for evaluating one submission across all tests. */
    suiteBudgetMs: num(process.env.EXEC_SUITE_BUDGET_MS, 90_000),
    /**
     * Output cap for trusted programs (reference solutions, test generators).
     * A generator that emits a 150k-element stress case needs far more headroom
     * than the cap applied to submitted code.
     */
    trustedMaxStdoutBytes: num(process.env.EXEC_TRUSTED_MAX_STDOUT_BYTES, 24 * 1024 * 1024),
    /**
     * Where submitted code runs. "local" spawns the host toolchains (dev and
     * the test suite only: it is NOT a sandbox). "remote" sends code to
     * OnlineCompiler.io, so nothing runs on this server. Remote is chosen
     * automatically once CODE_RUNNER_API_KEY is set, unless EXEC_DRIVER=local.
     * The test suite (node --test) always uses local, so it never spends API runs.
     */
    driver: (() => {
      const raw = process.env.EXEC_DRIVER?.trim().toLowerCase();
      if (raw === 'remote') return 'remote';
      if (raw === 'local' || process.env.NODE_TEST_CONTEXT) return 'local';
      return (process.env.CODE_RUNNER_API_KEY || process.env.ONLINECOMPILER_API_KEY || '').trim() ? 'remote' : 'local';
    })(),
    remote: {
      apiKey: (process.env.CODE_RUNNER_API_KEY || process.env.ONLINECOMPILER_API_KEY || '').trim(),
      baseUrl: process.env.ONLINECOMPILER_BASE_URL?.trim() || 'https://api.onlinecompiler.io',
      // Free plan: 32 tests per request; Starter: 60.
      maxTestsPerRequest: num(process.env.ONLINECOMPILER_MAX_TESTS, 32),
      requestTimeoutMs: num(process.env.ONLINECOMPILER_REQUEST_TIMEOUT_MS, 60_000),
      // Requests in flight at once. The Free plan allows 4 and answers 429
      // straight away past that, so stay one below it by default.
      concurrency: Math.max(1, num(process.env.ONLINECOMPILER_CONCURRENCY, 3)),
      // How many queued Run/Submit jobs may run at once across ALL server
      // instances (see evaluation/gradingQueue.js). Needed on Vercel, where
      // each instance has its own in-memory limit above.
      globalConcurrency: num(
        process.env.ONLINECOMPILER_GLOBAL_CONCURRENCY,
        Math.max(1, num(process.env.ONLINECOMPILER_CONCURRENCY, 3)),
      ),
    },
    /**
     * Where TRUSTED code runs: reference solutions and test generators the
     * platform itself runs while validating the problem bank, quizzes and
     * generated questions. "local" (default) uses this machine's toolchains
     * whenever they are installed, so generator output is not capped by the
     * provider and seeding spends no API runs; it falls back to the remote
     * driver for a language with no local toolchain. "remote" always uses
     * the provider. Student code always follows `driver` above.
     * On a host with no toolchains (e.g. Vercel) everything runs remotely, so
     * seed the bank once from a dev machine pointing at the same database.
     */
    trustedDriver: process.env.EXEC_TRUSTED_DRIVER?.trim().toLowerCase() === 'remote' ? 'remote' : 'local',
  },

  rateLimit: {
    windowMs: num(process.env.RATE_LIMIT_WINDOW_MS, 60_000),
    maxRuns: num(process.env.RATE_LIMIT_MAX_RUNS, 30),
    maxGenerate: num(process.env.RATE_LIMIT_MAX_GENERATE, 10),
    maxLoginFailures: num(process.env.RATE_LIMIT_MAX_LOGIN_FAILURES, 10),
    // 0 disables the per-IP registration cap (the default outside production).
    maxRegister: num(process.env.RATE_LIMIT_MAX_REGISTER, process.env.NODE_ENV === 'production' ? 20 : 0),
  },
};

/**
 * Whether the Anthropic SDK will be able to authenticate.
 *
 * An unset ANTHROPIC_API_KEY does not mean there are no credentials: the SDK
 * also resolves ANTHROPIC_AUTH_TOKEN and an OAuth profile written by
 * `ant auth login`. We report "ready" if any of those is present, so a user who
 * signed in with the CLI does not also have to paste a key into .env.
 */
export function hasAnthropicKey() {
  if (config.anthropic.apiKey) return true;
  if (process.env.ANTHROPIC_AUTH_TOKEN?.trim()) return true;
  return hasCliProfile();
}

function hasCliProfile() {
  const dir =
    process.env.ANTHROPIC_CONFIG_DIR ||
    (process.platform === 'win32'
      ? path.join(process.env.APPDATA ?? '', 'Anthropic')
      : path.join(os.homedir(), '.config', 'anthropic'));
  try {
    return fs.readdirSync(path.join(dir, 'credentials')).some((f) => f.endsWith('.json'));
  } catch {
    return false;
  }
}

/** True only when the key came from .env / the environment. */
export const hasExplicitApiKey = () => Boolean(config.anthropic.apiKey);

/** True once a media server and recording storage are both configured. */
export const proctoringConfigured = () => {
  const p = config.proctor;
  return Boolean(p.livekitUrl && p.apiKey && p.apiSecret && p.storage.bucket && p.storage.accessKey && p.storage.secret);
};
