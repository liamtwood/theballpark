// pV2-SECURITY-RLS-01 §3 (BE-00110) — per-request DB context from the verified JWT.
//
// Seeds AsyncLocalStorage {userId, orgId, isAdmin} from req.user (set by
// `attachUser`, or the hard `authenticate` gate) and PINS one pooled client for
// the request, SET_CONFIG-ing the
// three audit/RLS GUCs on it once. `db/pool.js` prefers this pinned client, so
// EVERY query — reads included — carries app.current_org_id / app.current_user_id
// / app.is_admin (no per-read BEGIN/COMMIT). `RESET ALL` + release on response
// end so no org context leaks to the next request reusing that connection.
//
// NB: DATABASE_URL connects as web_app_user (is_superuser=off, bypassrls=false —
// verified on ballpark-v2-dev 2026-11-16), so these GUCs are LOAD-BEARING: the §1
// RLS policies enforce against them on every query. (This previously said the
// connection was still the schema owner — stale since the v2dev role flip; an owner
// connection bypasses RLS and would make these GUCs cosmetic.) AUD-01: mounted GLOBALLY (index.js) right
// after `attachUser`, so ANY authenticated route — gated or not — carries its org
// GUC. Unauthenticated requests (no req.user) fall straight through.
const { als } = require('../db/request-context');
const pool = require('../db/pool');

// Absolute ceiling on how long ONE request may hold its pinned client. Normally the
// client is released on `res` finish/close; but if a handler never completes its
// response (a hung upstream fetch / AI call leaving `Promise.all` unresolved, say),
// those events never fire and the connection leaks — permanently, since a checked-out
// client is never idle-reaped. Enough of those and the whole pool wedges (reads like
// My Shop then hang on EMAXCONNSESSION). A watchdog force-releases past this deadline
// so any leak is bounded to MAX_PIN_MS, not forever. Must exceed the slowest legit
// request (AI extract ≈ 8s fetch + 45s Haiku); 2 min is comfortably above that.
// (Connection-leak regression, 2026-12-17.)
const MAX_PIN_MS = 120000;

module.exports = function requestContext(req, res, next) {
  if (!req.user) return next(); // unauthenticated path — nothing to pin
  const ctx = { userId: req.user.id, orgId: req.user.org_id, isAdmin: !!req.user.is_admin };
  als.run(ctx, () => {
    pool.connect().then((client) => {
      let released = false;
      let watchdog = null;
      const release = (brokenErr) => {
        if (released) return;
        released = true;
        if (watchdog) { clearTimeout(watchdog); watchdog = null; }
        client.removeListener('error', onClientError);
        // A broken client can't run RESET ALL — destroy it (release(err) evicts it
        // from the pool) rather than returning a dead connection for reuse.
        if (brokenErr) { try { client.release(brokenErr); } catch { /* already gone */ } return; }
        // Session GUCs persist on a pooled connection — clear them before the
        // client returns to the pool, or the next request inherits this org.
        client.query('RESET ALL').catch(() => {}).finally(() => client.release());
      };
      // A pinned client sits idle between queries (slow routes, AI calls). pg hands
      // a checked-out client's 'error' to the caller, so if Supabase drops the
      // connection mid-request the event is UNHANDLED and crashes the process —
      // nodemon then wedges "waiting for file changes", taking the whole API down
      // (the recurring dev-env outage). Catch it: log + destroy the broken client.
      // Removed on release so it doesn't accumulate across this client's re-checkouts.
      const onClientError = (err) => {
        console.error('[request-context] pinned client error (non-fatal):', err.message);
        release(err);
      };
      client.on('error', onClientError);
      // Leak guard: force-release if the request never ends (see MAX_PIN_MS). unref
      // so the timer never keeps the process alive on its own.
      watchdog = setTimeout(() => {
        console.error(
          `[request-context] pinned DB client exceeded ${MAX_PIN_MS}ms (${req.method} ${req.originalUrl || req.url}) — force-releasing to prevent a pool leak`,
        );
        release(new Error('pinned client hold-time exceeded'));
      }, MAX_PIN_MS);
      if (watchdog.unref) watchdog.unref();
      // Session-level (third arg false) so the GUCs live for the whole request,
      // not just one txn — combined into one round-trip.
      client
        .query(
          "SELECT set_config('app.current_org_id',$1,false), set_config('app.current_user_id',$2,false), set_config('app.is_admin',$3,false)",
          [ctx.orgId || null, ctx.userId || null, ctx.isAdmin ? 't' : 'f'],
        )
        .then(() => {
          ctx.client = client; // db/pool.js prefers this for every query
          res.on('finish', release);
          res.on('close', release);
          next();
        })
        .catch((err) => {
          release();
          next(err);
        });
    }).catch(next);
  });
};
