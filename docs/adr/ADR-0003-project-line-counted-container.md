# ADR-0003: A project line is a counted container of priced children

**Status:** Proposed — pending Liam sign-off (design worked out with Liam 2026-11-28)
**Implementation analysis + build plan + 3-review triage:** [ADR-0003-build-plan.md](ADR-0003-build-plan.md)
**Date:** 2026-11-28
**Deciders:** Liam
**Related:** [[project_item_child_grid_editor]] (bundle authoring), pV2-ADDONS-02,
pV2-PRICING-SSOT-01, [[project_line_pricing_ssot]], [[project_item_model_unit_driven]]

## Context

Today each `project_items` row carries its **own** `base_price` + `unit`, and
`lineTotal` prices it per-line. The row's `quantity` doubles as *both* "how many of
this item" **and** the unit count.

That conflates two dimensions the moment the unit isn't `each`:

- **Disco Ball** (BPHBQDY4XM) — `time`/day, £50. A line's qty means *days*; there's
  nowhere to say "2 balls."
- **4 Seat Rattan Set Hire** — changed to `time`/week, £89.50. Re-added to a project:
  **qty 2 = 2 weeks** (Ballpark £179), not 2 sets. Confirmed live.
- **Flower Wall** (BPVJTSMSJ9) — `each`, £6500. The only case that works cleanly today
  (count is the only dimension).

Three further problems:
- **Bundles, singles and add-ons are three different shapes** — a `soldAs='bundle'`
  flag drives auto-include; the parent carries a price; add-ons are a separate list.
- The buyer cart fakes a **synthetic parent row** (`parentLine`) to show the base.
- `cloneItemLine` keys on `(project_id, item_id)` and reuses the existing line, so the
  **same catalogue item can't be two project lines**.

## Decision

**A project line is a COUNTED CONTAINER of priced children.**

- The **container** (`project_items` parent) holds: name, description, images, and a
  **count** — always `unit='each'`. It carries **no price and no unit of its own**.
- It has **≥1 child** (`base` / `variant` / `addon`). Each child carries its own
  `base_price` + `unit` + its own qty. The **base** is the mandatory first child,
  **auto-created** from the item at add.
- **Line total = count × Σ(child effective-unit-price × child qty).** Each child prices
  by the *existing* per-line rule (negotiated ?? ref ?? tier ?? base). **Volume tiers key
  off the container count.**

### The model, by case

| Case | Container (each) | Children |
|---|---|---|
| Flower Wall (each) | ×N walls | base: £6500/each |
| Disco Ball (time) | ×2 balls | base: £50/night ×3 nights |
| Rattan Set (time) | ×2 sets | base: £89.50/week ×3 weeks |
| Volume | ×120 (drives tier) | base: £/each + tier table → £6 ×120 |
| Tiers / Sizes / Spaces | ×N | base = the **picked** variant |
| Option Levels | ×N | base + option children that add up |
| Bundle | ×N | base + part children (locked/optional) |
| Add-ons | ×N | base + optional extra children |

The sell-mode tiles collapse to **one data shape** — a counted container of priced
children — differing only in *which / how many children* and *pick-one vs additive*.

## Consequences

**Pricing SSOT change (the core work).** `lineTotal` ([line-pricing.js](../../server/src/services/line-pricing.js))
+ its SQL mirror `lineTotalSql` ([line-total.util.js](../../server/src/services/line-total.util.js))
+ the golden contract test: a **container's** total becomes `count × Σ(children)`, each
child priced by today's per-line rule. The container itself has no price. Change the
rule → change both → the golden test proves parity.

**`cloneItemLine` change.** Adding an item creates `container (each, count, no price)` +
an auto-created **base child** (snapshot of the item's price+unit). Add-ons/parts become
further children. **Identity = the container**, so the same item can appear in multiple
containers — the "can't add twice" limitation dissolves (dedup still applies *within* a
container, e.g. picking a part already in the bundle bumps its qty).

**Migration.** Existing `project_items` rows that hold `base_price`+`unit` on the top row
migrate: the price/unit move **down into an auto-created base child**; the top row becomes
`each`/count/no-price. Rows already `kind='addon'` stay children.

**Retired.** The `soldAs==='bundle'` auto-include lever and the synthetic `parentLine`
both go away — auto-add falls out of "a container always renders its children."

### Line UI — QTY + TIME on the project line (decided, Liam 2026-11-28)

The count/duration split is surfaced **explicitly and obviously** on the project line,
not hidden in a child the user has to open:

- **QTY** (always) = the container count (`each`) — "how many" (2 sets).
- **TIME** (only when the line has time-based children) = the shared duration, shown
  **next to QTY**. Changing it **cascades to every time child** in the container (sets them
  all to N weeks/nights). Per-child term overrides still live in the cart.

So the Rattan line reads **"2 sets · 3 weeks · £537"** on the line itself — the problem is
solved where the user first sees it. Liam's call: *obvious beats hidden* — explicit QTY +
TIME is simpler for the user than burying the duration.

This is the strong candidate for the **first build slice** (proves count×time end to end on
the surface it was first noticed).

### UI invariants — "the architecture is implementation, never vocabulary"

1. A single **`each`** item renders as **one line, QTY only** — the base child is hidden.
2. A **time** line shows **QTY + TIME** (above); the duration is explicit, not hidden.
3. Multiple children (bundle / add-ons) → open the cart for per-child detail; QTY + TIME
   still drive the common case from the line.
4. **Never** show the words container / parent / base child. The base child is
   system-managed; the user edits "the item."
5. A single-child container **always collapses to one row.**

## Resolved decisions (Liam 2026-11-28)

1. **Freeze:** once placed in the project cart a child is **static / disconnected** — a
   frozen snapshot; catalogue edits don't touch it. **Exception:** switching to a different
   **variant** re-reads that variant's **current** definition (a deliberate re-pick).
2. **Guide vs negotiated (three layers):** the container stores **no price** — its cost is
   always `count × Σ(children)`. Each child carries a **guide price** (snapshot from the
   catalogue at add — present day one, so there's an immediate Ballpark) and a **negotiated
   price** (starts null, populates when the supplier quotes/accepts — wins over the guide).
3. **Volume tier** keys off the **container count** (the "how many").
4. **Whole-job override = manual "change cost" flat total (no discount concept).** (Revised Liam
   2026-11-30 — see build-plan D11, supersedes the earlier pct/flat discount idea.) Suppliers and
   the director adjust a **whole job**, not individual items ("Tipi + extras, call it £10k"). They
   do it by hand via **"change cost"** — enter any value — which sets a **container-level flat total**
   (reuse `flat_total` / `lineTotalSql {flat:true}`). When set it **wins**; otherwise the line is
   `count × Σ children`. No percentage, no supplier-vs-agency layers. Per-item price editing is NOT
   the model.
5. **Inbox inherits — no inbox-specific changes.** The inbox already operates at the
   project-item level and **Accept Cost accepts the container + all children** in one action
   (today's flow). Once `lineTotal` sums children, the inbox total rolls up automatically;
   the card opens the **same cart** for the breakdown; the thread negotiates the whole job.
   Rail = one row per container; children never get their own rail rows.
6. **Deferred until asked:** letting a supplier edit individual child prices/lines in the
   cart. Build only on real demand — whole-job discounting covers the common case.

## The one UI

The **cart is the single surface** across item editor (author children), marketplace
quick-view (configure — QTY + TIME), project estimate (the line opens the cart), and inbox
(supplier opens the same cart to quote). The **only** thing that differs is which **price
layer** is populated — guide → requested → negotiated → accepted. Build the cart once; every
surface reuses it. (The design's strongest signal: the inbox, estimate and quick-view all
collapse onto one container+cart, and the inbox needs zero new code.)

## Why this, not the alternatives

- **Conditional split** (only split when needed) keeps two pricing paths — "parent never
  has a price" wouldn't actually be true, and the SSOT stays branchy. The universal
  container is one rule everywhere; a plain `each` item's spare base child is cheap and
  hidden.
- **A `soldAs`/mode flag** (today) can't express "2 sets for 3 weeks" at all, and keeps
  bundles/singles/add-ons as separate shapes. The container subsumes every mode.
