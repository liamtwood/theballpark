# ADR-0003 — implementation analysis & build plan

Companion to [ADR-0003](ADR-0003-project-line-counted-container.md). Synthesises three
independent read-only reviews (2026-11-28): an **architect** review, a **designer** review, and
a full **blast-radius** map of every consumer. Dev-only build; no preview/prod without Liam's word.

## Verdict

All three agree: **the counted-container model is the right call** and subsumes
bundles/variants/add-ons/time/volume into one shape on the existing freeze+overlay model. But it
is **not** the "two free wins" the ADR claimed — "mechanical mirror" and "inbox zero-code" are
cost line-items — and several load-bearing details are unspecified. **Resolve the decisions below
+ land two preconditions before the first refactor slice.**

Strongest ACCEPT (architect): **the overlay survives.** Each child is just another `project_items`
row; per-child **guide** = the child's frozen `base_price`, per-child **negotiated** =
`project_item_quotes.price_current` on the child. **Reuse the overlay — do NOT add per-child price
columns.**

## Preconditions — land FIRST, as standalone commits (not part of the refactor)

- **P1 — Scope the `cloneItemLine` dedup.** `project-line.service.js:563` looks up an existing line
  by `(project_id, item_id)` with no `parent_id`/`kind` filter. Once the base child *also* carries
  `item_id`, this matches container, base child, and any add-on of the same item → non-deterministic
  reuse. This is a **latent bug today** (an add-on of item X already wrongly matches a top-level add
  of X). Fix: `parent_id IS NULL` for the top-level add path; `parent_id = <container> AND kind='addon'`
  for within-bundle dedup. (architect #11)
- **P2 — Confirm/quarantine the legacy price readers.** These still read `pi.price_ref /
  price_current / flat_total / supplier_org_id` **directly off `project_items`** — columns the rebuild
  schema dropped — so they're a silent extra pricing path the migration won't touch:
  `projects.service.js` lower half (its own `LINE_TOTAL_SQL` + UNIFY-01 block ~L480-960),
  `message-item.service.js` (routed from `routes/messages.js` + `routes/brief.js`), and
  `routes/projectItems.js` + `project-item.service.js` (mounted `index.js:241` behind `v1Gate`).
  Verify they're unreachable on `rebuild/org-slice`; delete or hard-guard. (architect #14, blast §G)

## Resolved design decisions (fold into ADR-0003)

- **D1 — `item_id` lives on BOTH container and base child; add a `kind='base'` discriminator.** The
  priced child needs `item_id` for the tier/install `LEFT JOIN items` (`project-line.service.js:166`,
  `line-total.util.js:33`); but `is_custom = item_id IS NULL` (`0020:35`), so a container *without*
  it reads as custom and breaks `matches`, the inbox `lib_*` join, and supplier attribution. So both
  carry it, and `kind` becomes `base | addon | variant | null`(legacy) so every WHERE is
  unambiguous. (architect #1)
- **D2 — The tier read splits one variable into two.** Today `pi.quantity` picks the volume-tier
  band AND multiplies the unit (`line-total.util.js:36,57`). Under the model: **tier band keyed on the
  container count**, **multiply on `child_qty × container_count`**. Both `lineTotal` and `lineTotalSql`
  grow a new container-reducer shape — a real redesign, not a tweak. (architect #3/#4)
- ~~**D3 — The job discount is an aggregate wrapper…**~~ **SUPERSEDED by D11** (Liam 2026-11-30): no
  discount concept at all. The whole-job adjustment is the existing **"change cost"** flat override
  ([[project_flat_total_pricing]]) applied at the container level — see D11.
- ~~**D4 — Install stays on the child…**~~ **REVISED by D14** (Liam 2026-11-30): install stops being a
  boolean upcharge folded into a line and becomes its **own priced ROW** in the cart — the container
  model's "everything is a child row" applied to the optional service. See D14.
- **D14 — "Optional services" (install) is a CHILD ROW, added when opted in** (Liam 2026-11-30). Ticking
  the Optional-services checkbox **adds a row to the item cart** (not a hidden flag). It persists as a
  child line of the container, shown and priced like an add-on. Replaces the `installed` boolean +
  `install_cost`-folded-into-line-total model. **OPEN FORK (Liam's call, gates the wire):** the install
  amount is either (a) a **fixed child** — snapshot the fee (or compute %×parent once) at add and
  **freeze** it, so it behaves like any add-on child and never re-scales; or (b) a **live %-of-parent
  row** — like the Coverage/contingency rows today (`% of project costs`), recomputed as the parent's
  qty/time/price change. For this Tipi (20% install) the two diverge the moment weeks or config change.
  (a) is simpler and freeze-consistent; (b) matches "a fee on the actual job." Natural home = the
  container slice (the reducer already gains a child-sum; a %-row is the one addition).
  **RESOLVED → (b) live %-of-parent (Liam 2026-11-30), "like contingency."** The install row is a
  DERIVED row = `install_pct × parent-subtotal`, recomputed live — NOT a stored child. Reuses the
  existing `installed` (opt-in) + `install_cost` (%) data, no schema change; the cart decomposes the
  parent's total into **base row (ex-install) + install row** so the sum is unchanged (no
  double-count). The INSTALLED toggle (D13 column / quick-view checkbox) drives whether the row
  shows. A flat-fee install is the same decomposition with a fixed amount.
- **D5 — QTY + TIME must be visually non-twins.** Not two identical steppers. A count stepper
  ("Qty") + a distinct duration control with the unit baked in ("Hire for **3 weeks ▾**", clock/cal
  icon). Separator is a **word, never a middot** (a middot reads as ×: "2 · 3 weeks" → 6). Show the
  reconciliation on expand (`2 sets × 3 weeks × £89.50 = £537`). When children's durations **diverge**,
  the line TIME shows **"Mixed"** (opens the cart), never a fabricated shared value. (designer #1, #2)
- **D6 — A £0 package line KEEPS its count + a "Package" tag.** Never a blank qty cell — today
  `isPackage` blanks qty and hides the rate (`estimate-item-row.ts:88-91`), which reads as a flat Fee
  and contradicts "every line counts." Show `× N` + a bundle tag. (designer #6)
- **D7 — Inline expand on the estimate row** (disclosure triangle) to reveal child lines — the dialog
  is for *editing*, a cheap inline expand is for *seeing*. (designer #7)
- **D8 — The supplier's inbox cart is a READ-ONLY breakdown.** Per-child price editing is deferred
  (ADR #6) and quoting is whole-job in the thread, so the cart there must hide/lock the qty steppers
  and read as "what's being priced," not an editable surface. (designer #5)
- **D9 — Add-from-catalogue lands the BASE item, not a pre-resolved variant; the base is re-pickable
  in BOTH places** (the bundle-author grid AND the project cart). Relaxes the PART B constraint
  ([[project_item_child_grid_editor]]) that forced a specific variant at pick time. Rationale (Liam
  2026-11-30): forcing variant resolution up front is the "perfect" path but brittle; a plain base
  child that either surface can resolve/change is simpler and **defensible** — the freeze exception
  already lets a variant re-pick re-read the variant's current definition, so late/dual resolution
  costs nothing. Picker's `canAdd`/variant-required gate is retired as part of slice 1/3.
- **D10 — The container count IS the priced-unit quantity; `serves` is display-only.** No separate
  guests dimension (Liam 2026-11-30): a **per_guest** item at £27.40/guest → enter 150 for 150 guests
  (`count=150`); a **platter** that serves 50 → enter 3 for 3 platters (`count=3`). The unit's meaning
  is baked into the item; `serves` ("serves 50") never multiplies `count`. The reducer
  `count × Σ(child eff-unit × child_qty)` handles both with no special case — matches today's
  behaviour. Retires the designer's feared collision.
- **D11 — No discount layer; whole-job adjustment is a manual "change cost" flat override at the
  container level.** (Liam 2026-11-30, supersedes D3.) The container stores a nullable
  **flat total** (reuse `flat_total` / `lineTotalSql {flat:true}`, [[project_flat_total_pricing]]).
  When the person uses "change cost" and enters a value, that flat total **wins**; otherwise the
  line is `count × Σ(child eff-unit × child_qty)`. No pct, no supplier-vs-agency split — a
  negotiated whole-job number is entered by hand. Reuses the golden-tested SSOT; adds no new pricing
  concept. (The container reducer's only override branch is this flat total.)
- **D12 — TIME is a persistent COLUMN, valued only when the BASE unit is time** (option a; Liam
  2026-11-30, refines D5). The line layout always lays out a TIME slot for visual consistency, but it
  carries a value **only when the base child's unit is a time unit** — blank for `each` / volume /
  per_guest bases. Keyed off the **base**, never an add-on: a time add-on under an `each` base keeps
  its duration **in the cart**, not on the line. Changing the line TIME still cascades to the base's
  time term (and any time children that follow it); the "Mixed" state (D5) applies only when those
  diverge. So "column present, value conditional" replaces "control sprouts when any child is time."
- **D13 — Estimate columns: `ITEM · QTY · TIME · INSTALLED · COSTED BY · BALLPARK · ACTION`; QUICK
  VIEW removed, INSTALLED promoted to a column.** (Liam 2026-11-30, from the Tipi row.) TIME sits
  right of QTY; INSTALLED right of TIME. **Every column that carries a number stacks it in-cell** —
  the rate moves fully off the name sub-line and renders under *its unit's* column: a time base shows
  `1 Week` / `£1,795 per week` in TIME; a non-time base stacks the rate under QTY (`× 3` / `£6,500
  each`). INSTALLED carries its checkbox on top and `£X install` beneath when ticked (blank when not).
  Rule: rate under whichever column holds its unit (TIME for time bases, QTY otherwise); install fee
  under INSTALLED. QTY/TIME are the explicit multipliers; BALLPARK is the rolled-up total
  (`× 1 · 1 week · £2,290`, "+ includes 1 add-on" under the name — name area = name + status + add-on
  note only). The **item name/thumbnail becomes the open-cart affordance** (replacing the Quick-view
  pill), plus the D7 inline-expand triangle to peek children in place. Touches `estimate-item-row` +
  `project-estimate` (blast §E), the install unit/persistence path (CART-01), and the `isPackage`
  qty-blanking path (D6). Non-time bases render a blank TIME cell (D12).
  **OPEN (defer until it bites):** install sits in the base child's subtotal *before* `× count` (D4);
  when **count > 1** on an install item, decide per-unit (×count) vs flat per-job. Invisible at count
  1 (Tipi). Settle on first real count>1-with-install line.

## Needs Liam's call (edge decision table — designer #3)

1. ~~**When does TIME show on the line?**~~ **RESOLVED → D12** (TIME is a persistent column, valued
   only when the BASE unit is time; keyed off the base, never any add-on).
2. ~~**`per_guest` / `serves` items** — count = platters or guests?~~ **RESOLVED → D10.**
3. ~~**Discount granularity** — one job discount or two layers?~~ **RESOLVED → D11** (no discount;
   manual "change cost" flat override at container level).

## The shared cart is a PREREQUISITE, not emergent (designer #4)

"One cart across four contexts" is today **three** bespoke layouts — the estimate grid
(`estimate-item-row`), the rail (`project-quote-rail`), the quick-view cart (`addon-multipicker`) —
and the **inbox imports none of them** (it quotes via a thread total box). Shipping the model without
first converging these onto ONE component entrenches the drift (and trips CLAUDE.md extract-before-
duplicate). So: **build the single shared cart component as slice 1's deliverable**, as 3 density
modes (grid-row / rail / full), and **mount it in the inbox** to actually prove "inbox inherits."
Also fold in: standardise on `app-qty-input` everywhere (kill the quick-view footer's hand-rolled
stepper, `quick-view-dialog.ts:293` — designer #8); route the add-on picker through the shared
`.bp-select-*` kit and kill the two hardcoded hex values in `addon-multipicker` (designer #9).

## Build slices (sequenced; each lands behind the golden test; dev only)

0. **Preconditions** — P1 (dedup scoping) + P2 (quarantine legacy readers). Standalone commits.
1. **Data model + migration (atomic).** `kind='base'`; `cloneItemLine` → container(`each`, count, no
   price) + auto base child (snapshot price/unit/variant/install); `addItem` variant becomes the base
   child's identity (retire upcharge-on-parent); migration inserts a base child + NULLs the parent's
   price **per line in one txn**, guarded `WHERE NOT EXISTS (base child)`, skips `parent_id IS NOT NULL`
   rows, run across public/preview/master via a one-time guarded script (NOT `migrate-schemas.js` —
   it's DATA, not idempotent DDL). **Must ship in the same release as slice 2.**
2. **Pricing SSOT.** New **container reducer** `count × Σ(child eff-unit × child_qty) − discount` in
   `line-pricing.js` + `line-total.util.js` as a NEW function (don't mutate the per-row fragment);
   split the tier input (D2); fix `cascadeSql:164-165` (`parent_id IS NULL OR kind='addon'`) to include
   **base/variant** children too, or they're dropped from the estimate; rewrite the golden test harness
   for a parent + N children + items join.
3. **Shared cart + line UI.** The one cart component (3 density modes); QTY + TIME (D5); £0-package
   keeps count (D6); inline expand (D7); `app-qty-input` everywhere; token/select cleanup.
4. **Inbox.** Container summation — every inbox query filters `pi.parent_id IS NULL` and reads
   `pi0.base_price AS f_base` (`inbox.service.js:81-146`, +`message-item.service.js`); the container's
   `base_price` is now NULL and children are invisible, so this must learn to sum children. Mount the
   read-only cart (D8).
5. **Documents.** SOW snapshot writer (`sow.service.js:57-131`, filters `parent_id IS NULL`) and the
   client Quote PDF (`quote-document.component.ts`) + `line-editor` retarget to the base child.

## Blast-radius file map (condensed — from the full sweep)

- **(A) Pricing core:** `line-pricing.js` (tierUnitPrice/effectiveUnitPrice/lineTotal),
  `line-total.util.js` (lineTotalSql), `project-line.service.js` (RESOLVED_COLS L105-126, cascadeSql
  L143-170 — **the `L164-165` filter**, QUOTE_LINE_JOIN/toQuoteLine L179-319, getEstimate/
  listBallparkTotals), `inbox.service.js` lineTotals L81-146, `sow.service.js` L57-131.
- **(B) Add/read/clone:** `cloneItemLine` L558-624, `addItem` L634-682, `addCustomItem` L763-826,
  `setLineExtras` L690-749, `updateItem` L833-859, `updateLineDetails` L866-910 (writes base_price/unit
  — retarget to base child), `removeItem` L934-950; routes `projects-v2.js` L148-344; schemas
  `project-line.schema.js`.
- **(C) Schema:** `0020_line_cluster.sql` `project_items` L30-56 (`kind`, self-ref `parent_id` CASCADE,
  no unique `(project_id,item_id)`), `project_item_quotes` L82-119 (overlay + XOR + req-provider uidx),
  `project_item_matches` L137-148 (1:1 — children excluded or get rows); ALTERs 0033/0039; RLS 0023
  provider-read (children need the grant or stay out of provider scope); `migrate-schemas.js` is the
  DDL SSOT.
- **(D) Client types:** `project.types.ts` `QuoteLine` L58-166 (+ child array, container count, job
  discount), `quote-line.util.ts` (the single client pricing adapter — `pricingInput`/`lineCost`),
  `inbox.service.ts` `InboxThreadItem`.
- **(E) Render:** `estimate-item-row`, `project-estimate` (topRows/addonsByParent/lineRollup),
  `project-quote-rail`, `estimate-preview-rail`, `quote-document` (PDF), `sow-document`, `line-editor`,
  `line-preview`, `inbox-project`, `sow-panel`, quick-view + `addon-multipicker` + `item-variant-picker`,
  add-to-project dialogs; shelved-but-live buildup surfaces (agent-rail, customize-dialog, options-picker).
- **(F) Tests:** `line-pricing.golden.test.js` — the only pricing parity guard; harness + CASES need a
  parent+children rewrite.
- **(G) Dormant/legacy (confirm dead):** `projects.service.js` lower half, `message-item.service.js`,
  `routes/projectItems.js` + `project-item.service.js` (v1Gate), all `client-angular` v1.

## Tangle gates (do not ship a half-migrated state)

1. **Slice 1 (migration) and slice 2 (SSOT) ship together.** A parent holding `base_price` while a base
   child exists → the estimate double-counts; flipping the sum rule first → un-migrated rows zero out.
2. **The container reducer is a NEW function**; migrate call sites one at a time behind the golden test;
   never mutate the per-row fragment in place.
3. **Every `parent_id IS NULL` scope** in inbox/SOW is an assumption "the parent carries the price" —
   each must be revisited (they're enumerated in A).
4. **No preview/prod** until dev is green end-to-end and Liam gives the explicit word.
