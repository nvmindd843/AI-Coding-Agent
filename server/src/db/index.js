import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from '../config.js';

const { Pool, types } = pg;

// Normalize Postgres scalar types so analytics and JSON serialization match
// standard JavaScript numbers and UTC ISO-8601 strings.
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10))); // int8 / BIGINT (COUNT, SUM)
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v))); // NUMERIC / DECIMAL (AVG)
types.setTypeParser(1184, (v) => (v === null ? null : new Date(v).toISOString())); // TIMESTAMPTZ
types.setTypeParser(1114, (v) => (v === null ? null : new Date(`${v}Z`).toISOString())); // TIMESTAMP
types.setTypeParser(1082, (v) => v); // DATE -> 'YYYY-MM-DD'

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const txStorage = new AsyncLocalStorage();

let pool = null;
let initPromise = null;

function getPool() {
  if (pool) return pool;
  if (!config.databaseUrl) {
    throw new Error(
      'DATABASE_URL is not set. Add your Supabase / PostgreSQL connection string to .env.',
    );
  }
  pool = new Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl,
    max: config.databasePoolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => {
    console.error('[db] unexpected pool error:', err.message);
  });
  return pool;
}

/**
 * Rewrite positional `?` placeholders to PostgreSQL `$1, $2, ...` while
 * ignoring single-quoted string literals and SQL comments. Queries that
 * already use `$1` pass through unchanged.
 */
function toPgParams(sql) {
  if (!sql.includes('?')) return sql;
  let out = '';
  let idx = 0;
  let inSingle = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        i += 1;
        inBlockComment = false;
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += "'";
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      out += '--';
      i += 1;
      inLineComment = true;
    } else if (ch === '/' && next === '*') {
      out += '/*';
      i += 1;
      inBlockComment = true;
    } else if (ch === "'") {
      out += ch;
      inSingle = true;
    } else if (ch === '?') {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function executor() {
  return txStorage.getStore() ?? getPool();
}

export const db = {
  async query(sql, params = []) {
    return executor().query(toPgParams(sql), params);
  },

  async get(sql, ...params) {
    const res = await executor().query(toPgParams(sql), params);
    return res.rows[0];
  },

  async all(sql, ...params) {
    const res = await executor().query(toPgParams(sql), params);
    return res.rows;
  },

  async run(sql, ...params) {
    const res = await executor().query(toPgParams(sql), params);
    return {
      changes: res.rowCount ?? 0,
      rowCount: res.rowCount ?? 0,
      rows: res.rows,
      lastInsertRowid: res.rows[0]?.id ?? null,
    };
  },

  async exec(sql) {
    await executor().query(sql);
  },

  async close() {
    if (pool) {
      const p = pool;
      pool = null;
      initPromise = null;
      await p.end();
    }
  },
};

/** Canonical topic list. Seeded once; questions reference topics by slug. */
export const TOPICS = [
  { slug: 'arrays', name: 'Arrays' },
  { slug: 'strings', name: 'Strings' },
  { slug: 'searching', name: 'Searching' },
  { slug: 'sorting', name: 'Sorting' },
  { slug: 'hashing', name: 'Hashing' },
  { slug: 'two-pointers', name: 'Two Pointers' },
  { slug: 'stacks-queues', name: 'Stacks & Queues' },
  { slug: 'linked-lists', name: 'Linked Lists' },
  { slug: 'trees', name: 'Trees' },
  { slug: 'graphs', name: 'Graphs' },
  { slug: 'recursion', name: 'Recursion & Backtracking' },
  { slug: 'greedy', name: 'Greedy' },
  { slug: 'dynamic-programming', name: 'Dynamic Programming' },
  { slug: 'math', name: 'Math & Number Theory' },
  { slug: 'bit-manipulation', name: 'Bit Manipulation' },
];

export const DIFFICULTIES = ['easy', 'medium', 'hard'];

export const topicName = (slug) => TOPICS.find((t) => t.slug === slug)?.name ?? slug;

/**
 * Initialise PostgreSQL schema and seed static reference rows (topics, settings).
 * Idempotent and safe to call concurrently across boot/tests.
 */
export async function initDb() {
  if (!initPromise) {
    initPromise = (async () => {
      const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
      await getPool().query(schemaSql);
      for (const t of TOPICS) {
        await db.run(
          'INSERT INTO topics (slug, name) VALUES ($1, $2) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name',
          t.slug,
          t.name,
        );
      }
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

/** Run `fn` inside a PostgreSQL transaction, rolling back on throw. */
export async function transaction(fn) {
  const existingClient = txStorage.getStore();
  if (existingClient) {
    return fn();
  }
  const client = await getPool().connect();
  // A connection that drops mid-transaction emits 'error' on the client. With
  // no listener that is an uncaught exception that kills the whole process;
  // the failing query already rejects, so this only has to swallow the event.
  const onError = (err) => console.error('[db] connection error in transaction:', err.message);
  client.on('error', onError);
  try {
    await client.query('BEGIN');
    const result = await txStorage.run(client, fn);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore rollback error */
    }
    throw err;
  } finally {
    client.off('error', onError);
    client.release();
  }
}

export async function logActivity(userId, kind, detail) {
  await db.run(
    'INSERT INTO activity_log (user_id, kind, detail) VALUES ($1, $2, $3)',
    userId ?? null,
    kind,
    typeof detail === 'string' ? detail : JSON.stringify(detail ?? null),
  );
}
