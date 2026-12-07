# pV2-STORE-GENERIC-SELLMODES-01 — Generic sell-modes: strip category-type coupling + Build mode

**Shipped (local, rebuild/org-slice):** 2026-12-07 · **Spec kin:** pV2-STORE-PACKAGES-01, pV2-BUILDUP-03

## Why
After the customer demo, the decision was to make item authoring **fully generic** — the
"How is this sold?" selector offers every mode on every item, no category-specific logic.
`categories.type` drove the old category coupling (sell-profiles, the `»`/Venue collapse,
Set Build gated on `categoryType()==='setbuild'`). All of that is removed. The *capability*
that mattered — Set Build — comes back as a sell mode any item can pick ("Build"), not a
category behaviour.

## The strip
- **client `item-edit.component.ts`** — removed `categoryType`/`canonicalCategoryType`,
  `sellProfiles`/`sellProfile`, `collapsedKeys`/`collapsedHidden`/`visiblePrimaries` (the `»`
  Venue-hide collapse), `applyCategoryPreset`, and the Set-Build `estimate` tab + child-estimate
  drawer in its category-gated form. The sell-mode selector is a flat generic list.
- **client `category-type.ts`** — `canonicalCategoryType` import dropped from item-edit.
  `localizeHireRent`/`isDollarMarket` kept (currency, not category-type).
- **server `marketplace.js`** — dropped `c.type` from `SELECT_CATEGORIES` and the
  `type: row.type ?? null` mapping in `toCategory`. Nothing reads the column now.
- **dev2 DB (`jwerngwvensmmhwrcgul`)** — `ALTER TABLE categories DROP COLUMN type`
  (was NULL on all 226 rows). **Preview (`efqmhtnsxbbgxcfoyftj`) column left in place** — the
  server no longer reads it, so it's harmless; drop it as a follow-up if desired.

## Build sell mode (re-adds Set Build, generically)
New `SellModeCode` `'build'` (sell-modes.ts: vocabulary + `sellModeSeed` → `Scope` picklist,
no package rows). In item-edit, gated on `soldAs()==='build'` (not category):
- **Scope grid** — the bundle-parts grid relabelled "Project scope"; parts are phases/objects
  (Design, Fabrication, Install…), authored in the picklist grid, locked by default.
- **Per-part estimate** — each scope row opens its own cost build-up (`openChildEstimate` →
  chromeless `app-customize-dialog`); on close the grid's Cost column refreshes.
- **Total = sum of parts** — `estimateTotal()` sums the scope parts for Build (vs the item's own
  component build-up for every other mode). Shown inline on the Listing tab's Cost row with a
  "use the estimate" button that copies it into Ballpark Cost. The item-level component build-up
  button is hidden for Build (it's priced from its parts).
- Selector: `Single · Package · Bundle · Build · Venue · Many Options`.

## Verify
- Client build green (esbuild watch, item-edit chunk ~528 kB).
- `/api/marketplace/categories` reaches auth (401, not 500) and the SELECT runs clean against
  dev2 after the column drop.
- QC on localhost :4202 (Liam): pick **Build** on an item → Project scope grid, add phases,
  cost each in its own estimate, confirm the total sums and copies into Ballpark Cost.

## QC iteration (2026-12-07)
- Removed the verbose Build cost-note line; it falls through to the generic "Set this up on the
  Build tab." (Liam).
- Build/bundle/levels cost cell spans the free grid column when there's no Pricing dropdown, so
  "Ballpark Cost (£)" no longer wraps and the use-estimate button has room (Liam — formatting).

## Marketplace card UX pass (2026-12-07, same promote bundle)
- Item card price label **From → Cost**; unit drops to its OWN line below the price, and always
  shows (falls back to "each" card-locally — the shared `unitLabelFor` still returns '' for each
  so quick-view/estimate stay clean).
- Category chip replaced by the **first 2 lines of the description** (`line-clamp-2`); supplier
  line dropped from the card.
- **"Quick view"** restyled as an eye-icon pill (`.bp-qv-pill`; `.bp-qv-link` kept for the
  estimate line).
- Grid **4-up → 3-up** (`CARD_GRID_DENSE`, steps 2 then 1 on narrow) so cards read larger.
- Quick-view dialog price label **From → Cost** (card + dialog consistent). NB preview rail +
  variant picker still say "From".
- Inbox empty/loading/error messages aligned into the centered working column
  (`max-w-[var(--workspace-max)]`), both supplier and agency sides.

## Promote to preview (2026-12-07)
Required DB change on preview (efqmhtnsxbbgxcfoyftj) — widen `items.type` CHECK to add
`bundle`/`space` (dev2 already has it; preview had only variant/addon/component). Additive, no
data migration; existing items all pass. Columns on items/project_items were already identical to
dev2. No `categories.type` on preview — the strip is what makes the org-slice server compatible.

## Preview item-editing slowness — diagnosed + fixed (2026-12-07)
Liam reported slow item editing on preview. Trace (Railway MCP http-response-time / get-logs,
Supabase get_project):
- HTTP floor ~200–300ms on **every** DB request incl. trivial ones (codelists 265ms, categories
  220ms), p99 ~1023ms; OPTIONS preflights (no DB) 2–5ms; CPU idle ~0.4%, mem 0.12GB (not
  resource-starved); OTel tracing not enabled (list-traces empty).
- **Root cause: cross-region.** api-preview was Railway `us-west2` (Oregon); Supabase preview DB
  is `us-east-1` (Virginia) — ~130ms coast-to-coast RTT × (connection + set_config GUC + query)
  per request, compounded by the editor firing ~15 sequential calls per item load.
- **Fix (low risk, no data touched):** moved the stateless API to Railway `us-east4` (Virginia) to
  co-locate with the DB — `update-service regions {us-east4:{numReplicas:1}}` + redeploy. Deploy
  5917fd8c SUCCESS, booted clean ([DB] Connected, listening 3001). The DB was NOT moved (Supabase
  can't change region in place; that would risk the ~1000 items). The us-west2 teardown surfaced a
  transient "deploy crashed" notification — not a real outage; the east replica was healthy first.
- Secondary lever NOT done (optional, additive): fold the editor's per-item child fetches into one
  `GET /api/store/items/:id/full` + batch codelists to cut ~15 serial calls → ~2–3.
- Noted for later: pre-existing pg `client.query() while already executing` DeprecationWarning on
  boot (unrelated to the move).

## QC iteration 2 (2026-12-07, same promote track)
- **Card description block** — always reserve the 2-line teaser (`min-h-[2lh]`) even when empty,
  so every card is the same height (QC'd good).
- **Item-edit "Serves" label** — dropped the "(guests per unit)" parenthetical (layout bug: it
  wrapped the field label).
- **Pricing dropdown labels shortened to fit** (`pricingOptions`, item-edit) — "All Different" →
  "Different", "Volume Pricing" → "Volume"; "All Same"/"One Cost" unchanged. DISPLAY TEXT ONLY —
  the option values (`uniform`/`each`/`volume`) are untouched, no functional change.
- **Quick View "Edit → Back" reopens the Quick View it came from** (My Shop/supplier-detail +
  marketplace management). Root cause: the dialog was driven by a throwaway local `quickItem`
  signal, lost on navigation to the editor; Back then landed on a bare page. Fix: reconnect both
  hosts to the MarketplaceStore's EXISTING `?item` URL-state (`selectedItem()` / `selectItem()`),
  the design the local signal had bypassed (the grid already highlighted `store.itemId()`). The
  editor's hero Back is history-based and `merge` pushes a history entry, so Back pops to the
  `?item` URL and the store re-derives the open item. Matches the BE-00150 note already in
  quick-view-dialog. Client-only; no server/DB change.

## Safety net
- `return/consolidated-green-2026-12-07` (pre-Build green) remains a fallback.
- `snapshot/2026-12-07-setbuild` @ 30b52bfa holds the old category-driven Set Build if needed.
- Region rollback: `update-service regions {us-west2:{numReplicas:1}}` + redeploy (reverts the move).
