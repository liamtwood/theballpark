# pV2-STORE-LEVEL-STYLE-01 — Package "Level" style + bundle price hint

**Shipped (preview):** 2026-12-08 · **Release:** v0.12.2 / build v2.1311 · **Spec kin:** pV2-STORE-GENERIC-SELLMODES-01, pV2-STORE-BUNDLE-01

Client-only; no server/DB change. QC'd on localhost (:4202) by Liam.

## Why
The package *styles* (Tier / Size / Colour / Shape / Menu) double as teaching examples — they show a supplier how packages work. Liam adds good examples as he comes across them; **Level** is a seniority/experience ladder for pricing an offering by level (staffing, consulting, services).

## Changes
**`store/sell-modes.ts`** — new `'ranks'` sell mode, label **"Level"**:
- `SellModeCode` union, `SELL_MODES` entry (hint "Entry, Associate, Standard, Senior, Lead — price by level"), `ALL_SELL_MODES` (after `sizes`).
- `sellModeSeed('ranks')` → pick-one `buttons`, group label "Level", seed rows **Entry · Associate · Standard · Senior · Lead** (editable/extendable).

**`store/item-edit.component.ts`** — wired `'ranks'` everywhere a package style is enumerated:
- `sellPrimaries` → Package sub `{ code: 'ranks', label: 'Level' }` (after Size).
- `usesPackageStyle`, `PRIMARY_CODES.package`, `activePrimary` package-derivation, and `pricingTabLabel` named-style case (so a Level item titles its tab by its group label).

**Bundle price hint (copy only, no logic):** "Enter the fixed price for the Bundle." → **"Optionally enter the fixed price for the Bundle — if you leave it empty, we'll calculate it."**

## Version history (hard gate)
`environment.staging.ts` → v0.12.2 / build v2.1311 / chip "Preview v0.12.2" (build corrected to the real per-commit counter, which the pre-commit hook revealed as ~1310–1311 — the earlier v2.1308 chip was a low estimate). `changelog.json` preview[0] = v0.12.2.

## Promote
Push `rebuild/org-slice` (backup) + `rebuild/org-slice:preview` (Vercel + Railway branch-watch).
