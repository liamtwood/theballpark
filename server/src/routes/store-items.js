// pV2-STORE-01 — the supplier-facing item editor. Mounted on the gated v2
// router (/api/store/items), so it inherits authenticate + active-membership;
// here we additionally require the `item.create` permission and scope every
// row to the caller's own org. org_id NEVER comes from the body.
//
//   GET  /api/store/items/:id   → the caller's own item (full row), for editing
//   POST /api/store/items       → create a draft/pending item for the org
//   PUT  /api/store/items/:id   → update the caller's own item
//
// Supplier-set status is restricted to draft|pending (schema); is_active is
// forced false — an item only goes live when a ballpark admin approves it
// (that transition lands on a separate admin-gated route).

const { z } = require('zod');
const router = require('express').Router();
const { requireActiveMembership } = require('../middleware/require-active-membership');
const ItemService = require('../services/item.service');
const BulkService = require('../services/item-bulk.service');
const CatalogueExtract = require('../services/catalogue-extract.service');
const { StoreItemCreateSchema, StoreItemUpdateSchema } = require('../schemas/store-item.schema');
const { OwnerBulkSchema } = require('../schemas/bulk-items.schema');

router.use(requireActiveMembership('item.create'));

// POST /api/store/items/bulk — bulk manage the caller's OWN items (pV2-ITEM-BULK-
// ACTIONS-01). org from the SESSION (never the body). refresh-images starts a
// background job (returns a jobId → poll /bulk/refresh/:jobId); every other action is
// a synchronous own-org write returning { updated, skipped }. MUST precede GET /:id.
router.post('/bulk', async (req, res, next) => {
  try {
    const parsed = OwnerBulkSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request' });
    }
    const { ids, action, categoryId } = parsed.data;
    if (action === 'refresh-images') {
      const job = await CatalogueExtract.startRefreshImages(req.user.org_id, ids, { isAdmin: false, userId: req.user.id });
      return res.status(202).json({ action, ...job });
    }
    if (action === 'reclassify' && !(await BulkService.isValidCategory(categoryId))) {
      return res.status(400).json({ error: 'Unknown category' });
    }
    res.json(await BulkService.ownerBulk({ ids, action, categoryId, orgId: req.user.org_id }));
  } catch (err) {
    if (err.code === 'refresh_in_progress') return res.status(409).json({ error: err.message, jobId: err.jobId });
    next(err);
  }
});

// GET /api/store/items/bulk/refresh/:jobId — poll the refresh-images job (own org).
router.get('/bulk/refresh/:jobId', async (req, res, next) => {
  try {
    const job = await CatalogueExtract.getJob(req.params.jobId, req.user.org_id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    res.json(job);
  } catch (err) { next(err); }
});

// GET /api/store/items/counts — status rollup for the caller's org, feeding the
// supplier home "Next steps" (drafts to submit, rejected to fix, approved-but-
// inactive ready to promote). MUST precede GET /:id. org from JWT.
router.get('/counts', async (req, res, next) => {
  try {
    res.json(await ItemService.statusCountsForOrg(req.user.org_id));
  } catch (err) { next(err); }
});

// GET /api/store/items/cart-demand — "Most Added This Month" (pV2-SUPPLIER-CART-
// DEMAND-01). Top items by how many project carts they were added to this calendar
// month, from the owner-run supplier_item_cart_demand view (self-scoped to the
// caller's org). Returns both count and value so the profile card can flip views.
// MUST precede GET /:id. org from JWT, never the body.
router.get('/cart-demand', async (req, res, next) => {
  try {
    res.json(await ItemService.cartDemand(req.user.org_id));
  } catch (err) { next(err); }
});

// pV2-BUILDUP-03 — an item's composition (options/components): child items via
// parent_item_id. Same shape the Customize UI already consumes.
const ItemComponentsSchema = z.object({
  components: z.array(z.object({
    id: z.string().uuid().optional(),
    categoryId: z.string().uuid().nullish(),
    name: z.string().trim().min(1),
    cost: z.number().nonnegative().nullish(),
    quantity: z.number().nonnegative().nullish(),
    unit: z.string().nullish(),
    kind: z.string().max(20).nullish(),
    description: z.string().nullish(),
    image: z.string().max(2_800_000).nullish(),
  })),
  parentName: z.string().trim().min(1).max(200).optional(),
  parentDescription: z.string().max(4000).nullish(),
  parentServices: z.string().max(4000).nullish(),
}).strip();

router.get('/:id/components', async (req, res, next) => {
  try {
    const out = await ItemService.listComponents(req.user.org_id, req.params.id);
    if (out === null) return res.status(404).json({ error: 'Not found' });
    res.json(out);
  } catch (err) { next(err); }
});

router.post('/:id/components', async (req, res, next) => {
  try {
    const parsed = ItemComponentsSchema.safeParse(req.body);
    if (!parsed.success) {
      console.warn('[store.components] 400 id=%s %s', req.params.id, JSON.stringify(z.flattenError(parsed.error).fieldErrors));
      return res.status(400).json({ error: 'Invalid input', details: z.flattenError(parsed.error).fieldErrors });
    }
    const rows = await ItemService.saveComponents(
      req.user.org_id, req.params.id, parsed.data.components,
      parsed.data.parentName, parsed.data.parentDescription, parsed.data.parentServices
    );
    if (rows === null) { console.warn('[store.components] 404 id=%s', req.params.id); return res.status(404).json({ error: 'Not found' }); }
    console.log('[store.components] OK id=%s saved=%s', req.params.id, rows.length);
    res.status(201).json(rows);
  } catch (err) { console.error('[store.components] ERR id=%s %s', req.params.id, err && (err.stack || err.message || err)); next(err); }
});

// pV2-STORE-VARIANT-CHILDREN-01 — variants as real child items (type='variant').
// pV2-STORE-VARIANT-CHILDREN-01 / pV2-ADDONS-01 — one child-row shape; variants and
// add-ons are the same owned child item, just a different `type` (Liam 2026-11-25).
const ChildRowSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1),
  description: z.string().nullish(),
  cost: z.coerce.number().nonnegative().nullish(),
  qty: z.coerce.number().nonnegative().nullish(),
  lock: z.coerce.boolean().nullish(),
  leadTime: z.coerce.number().nonnegative().nullish(),
  groups: z.record(z.string(), z.array(z.object({ label: z.string(), value: z.string() }).strip())).nullish(),
  unit: z.string().nullish(),
  serves: z.coerce.number().nonnegative().nullish(),
  capacity: z.coerce.number().nonnegative().nullish(),
  timeUnit: z.string().max(40).nullish(),
  size: z.string().max(80).nullish(),
  color: z.string().max(20).nullish(),
  images: z.array(z.object({ url: z.string() }).passthrough()).nullish(),
  // pV2-ADDONS-BUNDLE-REF-01 — a bundle PART can reference the catalogue item (+ a specific
  // variant) it was curated from, so the part stays linked to its source (for the colour
  // cascade + price provenance). Snapshot of name/cost still rides the row above; these are
  // the back-links, stored in the child's attributes (no column).
  sourceItemId: z.string().uuid().nullish(),
  variantId: z.string().uuid().nullish(),
});
const ItemVariantsSchema = z.object({ variants: z.array(ChildRowSchema) }).strip();
const ItemAddonsSchema = z.object({ addons: z.array(ChildRowSchema) }).strip();
const ItemBundleSchema = z.object({ parts: z.array(ChildRowSchema) }).strip();
const ItemSpacesSchema = z.object({ spaces: z.array(ChildRowSchema) }).strip();

router.get('/:id/variants', async (req, res, next) => {
  try {
    const out = await ItemService.listVariants(req.user.org_id, req.params.id);
    if (out === null) return res.status(404).json({ error: 'Not found' });
    res.json(out);
  } catch (err) { next(err); }
});

router.post('/:id/variants', async (req, res, next) => {
  try {
    const parsed = ItemVariantsSchema.safeParse(req.body);
    if (!parsed.success) {
      console.warn('[store.variants] 400 id=%s %s', req.params.id, JSON.stringify(z.flattenError(parsed.error).fieldErrors));
      return res.status(400).json({ error: 'Invalid input', details: z.flattenError(parsed.error).fieldErrors });
    }
    const rows = await ItemService.saveVariants(req.user.org_id, req.params.id, parsed.data.variants);
    if (rows === null) return res.status(404).json({ error: 'Not found' });
    console.log('[store.variants] OK id=%s saved=%s', req.params.id, rows.length);
    res.status(201).json(rows);
  } catch (err) { console.error('[store.variants] ERR id=%s %s', req.params.id, err && (err.stack || err.message || err)); next(err); }
});

// pV2-ADDONS-01 — add-ons: same engine, `type='addon'`.
router.get('/:id/addons', async (req, res, next) => {
  try {
    const out = await ItemService.listAddons(req.user.org_id, req.params.id);
    if (out === null) return res.status(404).json({ error: 'Not found' });
    res.json(out);
  } catch (err) { next(err); }
});

router.post('/:id/addons', async (req, res, next) => {
  try {
    const parsed = ItemAddonsSchema.safeParse(req.body);
    if (!parsed.success) {
      console.warn('[store.addons] 400 id=%s %s', req.params.id, JSON.stringify(z.flattenError(parsed.error).fieldErrors));
      return res.status(400).json({ error: 'Invalid input', details: z.flattenError(parsed.error).fieldErrors });
    }
    const rows = await ItemService.saveAddons(req.user.org_id, req.params.id, parsed.data.addons);
    if (rows === null) return res.status(404).json({ error: 'Not found' });
    console.log('[store.addons] OK id=%s saved=%s', req.params.id, rows.length);
    res.status(201).json(rows);
  } catch (err) { console.error('[store.addons] ERR id=%s %s', req.params.id, err && (err.stack || err.message || err)); next(err); }
});

// pV2-STORE-BUNDLE-01 — bundle parts: same engine, `type='bundle'` (client sends { parts }).
router.get('/:id/bundle', async (req, res, next) => {
  try {
    const out = await ItemService.listBundleParts(req.user.org_id, req.params.id);
    if (out === null) return res.status(404).json({ error: 'Not found' });
    res.json(out);
  } catch (err) { next(err); }
});

router.post('/:id/bundle', async (req, res, next) => {
  try {
    const parsed = ItemBundleSchema.safeParse(req.body);
    if (!parsed.success) {
      console.warn('[store.bundle] 400 id=%s %s', req.params.id, JSON.stringify(z.flattenError(parsed.error).fieldErrors));
      return res.status(400).json({ error: 'Invalid input', details: z.flattenError(parsed.error).fieldErrors });
    }
    const rows = await ItemService.saveBundleParts(req.user.org_id, req.params.id, parsed.data.parts);
    if (rows === null) return res.status(404).json({ error: 'Not found' });
    console.log('[store.bundle] OK id=%s saved=%s', req.params.id, rows.length);
    res.status(201).json(rows);
  } catch (err) { console.error('[store.bundle] ERR id=%s %s', req.params.id, err && (err.stack || err.message || err)); next(err); }
});

// pV2-STORE-SPACES-01 — bookable spaces: same engine, `type='space'` (client sends { spaces }).
router.get('/:id/spaces', async (req, res, next) => {
  try {
    const out = await ItemService.listSpaces(req.user.org_id, req.params.id);
    if (out === null) return res.status(404).json({ error: 'Not found' });
    res.json(out);
  } catch (err) { next(err); }
});

router.post('/:id/spaces', async (req, res, next) => {
  try {
    const parsed = ItemSpacesSchema.safeParse(req.body);
    if (!parsed.success) {
      console.warn('[store.spaces] 400 id=%s %s', req.params.id, JSON.stringify(z.flattenError(parsed.error).fieldErrors));
      return res.status(400).json({ error: 'Invalid input', details: z.flattenError(parsed.error).fieldErrors });
    }
    const rows = await ItemService.saveSpaces(req.user.org_id, req.params.id, parsed.data.spaces);
    if (rows === null) return res.status(404).json({ error: 'Not found' });
    console.log('[store.spaces] OK id=%s saved=%s', req.params.id, rows.length);
    res.status(201).json(rows);
  } catch (err) { console.error('[store.spaces] ERR id=%s %s', req.params.id, err && (err.stack || err.message || err)); next(err); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const item = await ItemService.getById(req.params.id);
    // 404 (not 403) on a cross-org id — no existence oracle (ENGINEERING Rule 10).
    if (!item || item.deleted_at || item.org_id !== req.user.org_id) {
      return res.status(404).json({ error: 'Not found' });
    }
    res.json(item);
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const parsed = StoreItemCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid item' });
    }
    // org_id is SESSION-ONLY here (never the body); the shared write-policy +
    // auto-classify live in item.service.createForOrg (one definition).
    const item = await ItemService.createForOrg({
      data: parsed.data,
      orgId: req.user.org_id,
      defaultStatus: 'draft',
    });
    res.status(201).json(item);
  } catch (err) { itemSaveError(err, res, next); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const existing = await ItemService.getById(req.params.id);
    // 404 (not 403) on a cross-org id — no existence oracle (ENGINEERING Rule 10).
    if (!existing || existing.deleted_at || existing.org_id !== req.user.org_id) {
      return res.status(404).json({ error: 'Not found' });
    }
    const parsed = StoreItemUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid item' });
    }
    // Shared edit policy (approved-lock vs re-enter draft/pending) in one place.
    const item = await ItemService.applyEdit(existing, parsed.data, { defaultStatus: 'draft' });
    res.json(item);
  } catch (err) { itemSaveError(err, res, next); }
});

/** Map a duplicate top-level-name violation (items_org_name_uidx) to a clean 409 the client
 *  can name ("That name is already taken"), instead of a generic 500. Any other error passes
 *  through to the global handler. */
function itemSaveError(err, res, next) {
  const idx = `${err?.constraint || ''} ${err?.detail || ''}`;
  if (err?.code === '23505' && /items_org_name_uidx/.test(idx)) {
    return res.status(409).json({ error: 'name_taken' });
  }
  return next(err);
}

/** Resolve the caller's OWN, non-deleted item, else send 404 and return null.
 *  Cross-org ids 404 (not 403) — no existence oracle (ENGINEERING Rule 10). */
async function ownItemOr(res, id, orgId) {
  const item = await ItemService.getById(id);
  if (!item || item.deleted_at || item.org_id !== orgId) {
    res.status(404).json({ error: 'Not found' });
    return null;
  }
  return item;
}

// PATCH /api/store/items/:id/active — publish/hide toggle. Maps to the `status`
// axis (active ⇄ retired); approval_status untouched, unlike the edit PUT which
// re-enters review. Request body stays { is_active: boolean } (client contract).
router.patch('/:id/active', async (req, res, next) => {
  try {
    if (typeof req.body?.is_active !== 'boolean') {
      return res.status(400).json({ error: 'is_active (boolean) is required' });
    }
    const existing = await ownItemOr(res, req.params.id, req.user.org_id);
    if (!existing) return;
    // Only an APPROVED item may go live — a draft/pending/rejected item can't be
    // made available for purchase. (Deactivating is always allowed.)
    if (req.body.is_active === true && existing.approval_status !== 'approved') {
      return res.status(409).json({ error: 'Only approved items can be activated' });
    }
    // Use the RESOLVED UUID — req.params.id may be a BPIN (pV2-BPIN-01); the mutation
    // helpers key on items.id and would uuid-cast-fail on a BPIN.
    const item = await ItemService.update(existing.id, { status: req.body.is_active ? 'active' : 'retired' });
    res.json(item);
  } catch (err) { next(err); }
});

// POST /api/store/items/:id/duplicate — clone the item (lands draft + hidden).
router.post('/:id/duplicate', async (req, res, next) => {
  try {
    const existing = await ownItemOr(res, req.params.id, req.user.org_id);
    if (!existing) return;
    const copy = await ItemService.duplicate(existing.id); // resolved UUID, not a BPIN
    if (!copy) return res.status(404).json({ error: 'Not found' });
    res.status(201).json(copy);
  } catch (err) { next(err); }
});

// DELETE /api/store/items/:id — soft delete (deleted_at; hard delete is
// trigger-forbidden). Recoverable in the DB.
router.delete('/:id', async (req, res, next) => {
  try {
    const existing = await ownItemOr(res, req.params.id, req.user.org_id);
    if (!existing) return;
    await ItemService.softDelete(existing.id); // resolved UUID, not a BPIN
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
