const { AsyncLocalStorage } = require('node:async_hooks');
const { Pool } = require('pg');

const context = new AsyncLocalStorage();
let pool;

function dbError(message, status) {
  return Object.assign(new Error(message), { status });
}

function requireDatabase() {
  const scoped = context.getStore();
  if (scoped) return scoped;
  if (!process.env.DATABASE_URL && !process.env.PGDATABASE) {
    throw dbError('共享工作台尚未配置数据库', 503);
  }
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL || undefined,
      max: 4,
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 4_000,
      statement_timeout: 8_000
    });
    pool.on('error', (error) => console.error('Idle PostgreSQL connection failed', { code: error.code }));
  }
  return pool;
}

function withDatabase(database, fn) {
  return context.run(database, fn);
}

async function transaction(fn) {
  const db = requireDatabase();
  // PGlite uses its own transaction API in integration tests; the deployed driver uses a checked-out connection.
  if (typeof db.transaction === 'function') return db.transaction(fn);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* keep original error */ }
    throw error;
  } finally {
    client.release();
  }
}

async function rows(db, sql, values) {
  return (await db.query(sql, values)).rows;
}

async function one(db, sql, values) {
  return (await rows(db, sql, values))[0] || null;
}

module.exports = { requireDatabase, withDatabase, transaction, rows, one, dbError };
