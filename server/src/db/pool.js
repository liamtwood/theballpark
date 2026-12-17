/**
 * PostgreSQL connection pool
 * 
 * Schema is driven by the APP_SCHEMA environment variable:
 *   public   → dev  (default, local development)
 *   preview  → QA / stakeholder demos
 *   master   → production
 * 
 * Set in Railway environment variables per deployment.
 */

const { Pool } = require('pg');
require('dotenv').config({
  path: require('path').join(__dirname, '../../../.env'),
  override: true
});

const schema = process.env.APP_SCHEMA || 'public';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  // Set search_path so all queries target the correct schema
  // without needing to prefix every table name
  options: `-c search_path=${schema},public`,
  // Supabase is remote: a fresh connect costs TCP+TLS+auth round trips that
  // users experience as a 1-3s "slow page". The pg default dropped idle
  // clients after 10s, so the FIRST request after any idle gap paid that
  // cost (Liam's "profile loading is very slow, several times", 2026-06-12).
  // Keep clients for 10 minutes and TCP-keepalive them instead.
  idleTimeoutMillis: 600000,
  keepAlive: true,
  // Hold at least 2 warm clients: the pool starts EMPTY and grows on
  // demand, so the first time two requests overlap (a debounced search
  // firing next to anything else — Liam's "search is very slow the first
  // time", 2026-06-12) the second one paid a cold TCP+TLS connect.
  min: 2,
  // request-context pins ONE client per request for its whole duration, so a
  // burst of slow requests (e.g. AI calls) can check out several at once. FAIL
  // FAST when the pool is momentarily exhausted instead of hanging pool.connect()
  // forever (BE: "create sits at loading" — a wedged connect in request-context
  // never reaches the route, so the request hangs with nothing logged).
  //
  // CAP BELOW the Supabase session pooler's limit (pool_size 15). At max:20 a burst
  // made node-pg open a 16th+ connection, which Supavisor rejected with
  // EMAXCONNSESSION — surfacing as failed/hung reads (e.g. My Shop stuck on a
  // skeleton) rather than graceful internal queuing. 12 leaves headroom for
  // migrations / MCP / one-off scripts sharing the same 15-slot session pool.
  // (Connection-leak regression, 2026-12-17 — see request-context.js watchdog.)
  max: 12,
  connectionTimeoutMillis: 10000,
});

// Pre-establish the warm pair at boot — `min` only prevents reaping; it
// doesn't connect eagerly. Fire-and-forget: a failed warm-up just means
// the first requests pay the connect like before.
Promise.all([pool.query('SELECT 1'), pool.query('SELECT 1')]).catch((err) =>
  console.warn('[DB] pool warm-up failed (non-fatal):', err.message)
);

pool.on('connect', (client) => {
  client.query(`SET search_path TO ${schema}, public`);
});

pool.on('error', (err) => {
  console.error('Unexpected pool error:', err);
});

console.log(`[DB] Connected — schema: ${schema}`);

// ── Audit attribution (Item 1) ───────────────────────────────────────────────
// Wrap pool.query so that WRITES, when a request has a resolved user in context,
// run inside a one-statement transaction that `SET LOCAL`s app.current_user_id.
// The audit stamp trigger reads it via current_user_id(); SET LOCAL is txn-local
// so it auto-clears on COMMIT (no leak across pooled connections, no connection
// held across slow routes). Reads, and writes with no user in context, go direct.
//
// Not covered (attribute via app-supplied value / NULL — acceptable):
//   • explicit pool.connect() transactions (balls/taxonomy manage their own client)
//   • write CTEs (`WITH ... INSERT`) — the fallback regex below now matches these.
//
// pV2-SECURITY-RLS-01 §3 (BE-00110): when a request has PINNED a client
// (middleware/request-context.js), every query — reads included — runs on that
// client, which already carries app.current_org_id / app.current_user_id /
// app.is_admin set once per request. That is the primary path for request-scoped
// work; the per-write txn wrapper below is the FALLBACK for code paths with a
// user in ALS but no pinned client (e.g. outside the middleware).
const { als } = require('./request-context');
const origQuery = pool.query.bind(pool);
// Broadened (BE-00110): match insert/update/delete ANYWHERE so a CTE write
// (`WITH x AS (UPDATE …)`) or multi-statement write still gets attribution.
const WRITE_RE = /\b(insert|update|delete)\b/i;

pool.query = function (text, values, cb) {
  const ctx = als.getStore();
  // Prefer the request-pinned client — GUCs already set, single round-trip.
  if (ctx && ctx.client) return ctx.client.query(text, values, cb);

  const sql = typeof text === 'string' ? text : (text && text.text);
  const isWrite =
    ctx && ctx.userId &&
    typeof cb !== 'function' && typeof values !== 'function' &&  // promise form only
    sql && WRITE_RE.test(sql);

  if (!isWrite) return origQuery(text, values, cb);

  return (async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [ctx.userId]);
      const result = await client.query(text, values);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
      throw err;
    } finally {
      client.release();
    }
  })();
};

module.exports = pool;
