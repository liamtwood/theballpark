// pV2-PROJECTS-02 (cards-audit F-8 extraction) — the org's marketplace
// favourites, split out of marketplace.js to keep that file under the
// 300-line route alarm before the projects arc grows it. Mounted on the
// GATED v2 router at /api/marketplace/favourites (BEFORE the /marketplace
// mount so the more-specific path matches first). org_id ALWAYS from JWT.

const router = require('express').Router();
const { z } = require('zod');
const pool = require('../db/pool');
const { FavouriteToggleSchema } = require('../schemas/marketplace-suppliers.schema');
const { withTransaction } = require('../db/with-transaction');

/** GET / — the active org's favourite ids, split by type.
 *  Reads `org_favourites` (the rebuild table; soft-delete via deleted_at — there is no is_active
 *  column). A live favourite is simply a row with deleted_at IS NULL. */
router.get('/', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT type, ref_id FROM org_favourites
        WHERE org_id = $1 AND deleted_at IS NULL`,
      [req.user.org_id]
    );
    res.json({
      items: r.rows.filter((x) => x.type === 'item').map((x) => x.ref_id),
      suppliers: r.rows.filter((x) => x.type === 'supplier').map((x) => x.ref_id),
    });
  } catch (err) { next(err); }
});

/** POST / — TOGGLE for the active org against `org_favourites`. One transaction: the partial
 *  unique index allows a single LIVE row per (org,type,ref), so prefer the live row (un-favourite
 *  = soft delete), else revive the most-recent soft-deleted row (re-favourite), else insert.
 *  `created_by` is NOT NULL on org_favourites, so stamp it from the caller. Returns { favourited }. */
router.post('/', async (req, res, next) => {
  try {
    const parsed = FavouriteToggleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid input',
        details: z.flattenError(parsed.error).fieldErrors,
      });
    }
    const { type, refId } = parsed.data;
    const orgId = req.user.org_id;
    const userId = req.user.id;
    const favourited = await withTransaction(async (client) => {
      const existing = await client.query(
        `SELECT id, deleted_at FROM org_favourites
          WHERE org_id = $1 AND type = $2 AND ref_id = $3
          ORDER BY deleted_at NULLS FIRST
          LIMIT 1 FOR UPDATE`,
        [orgId, type, refId]
      );
      if (existing.rows.length) {
        const row = existing.rows[0];
        if (row.deleted_at === null) {
          // currently favourited → un-favourite (soft delete)
          await client.query(
            `UPDATE org_favourites SET deleted_at = NOW(), deleted_by = $2 WHERE id = $1`,
            [row.id, userId]
          );
          return false;
        }
        // soft-deleted → revive
        await client.query(
          `UPDATE org_favourites SET deleted_at = NULL, deleted_by = NULL WHERE id = $1`,
          [row.id]
        );
        return true;
      }
      await client.query(
        `INSERT INTO org_favourites (org_id, type, ref_id, created_by) VALUES ($1, $2, $3, $4)`,
        [orgId, type, refId, userId]
      );
      return true;
    });
    res.json({ favourited });
  } catch (err) { next(err); }
});

module.exports = router;
