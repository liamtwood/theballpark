// pV2-STORE-PACKAGES-01 — "How is this sold?" sell modes. A small reusable
// vocabulary; each mode seeds the composition (packages + presentation meta). EVERY
// mode is offered on every item (Liam 2026-11-25): the seven are mostly orthogonal,
// the supplier picks the one that fits, and each hint explains itself — so a caterer
// seeing "Spaces" (for venues with bookable rooms/areas) costs nothing. We dropped the
// earlier category-driven curation: it was a hardcoded name-matched placeholder with a
// deferred "move to category meta" debt, and the filtering wasn't worth its fragility.

export type SellModeCode = 'single' | 'tiers' | 'sizes' | 'colours' | 'shapes' | 'menu' | 'ranks' | 'spaces' | 'custom' | 'volume' | 'levels' | 'bundle' | 'build';

export interface SellModeDef {
  code: SellModeCode;
  label: string;
  hint: string;
}

/** The vocabulary — label + one-line hint, shown as the "How is this sold?" buttons. */
export const SELL_MODES: Record<SellModeCode, SellModeDef> = {
  single: { code: 'single', label: 'Single package', hint: 'One offering at one price' },
  tiers:  { code: 'tiers',  label: 'Bronze, Silver & Gold', hint: 'Good / better / best tiers' },
  sizes:  { code: 'sizes',  label: 'Small, Medium & Large', hint: 'Pick a size' },
  ranks:  { code: 'ranks',  label: 'Level', hint: 'Entry, Associate, Standard, Senior, Lead — price by level' },
  colours:{ code: 'colours', label: 'Colour', hint: 'Pick a colour' },
  shapes: { code: 'shapes', label: 'Shape', hint: 'Pick a shape' },
  menu:   { code: 'menu', label: 'Menu', hint: 'Pick a menu' },
  spaces: { code: 'spaces', label: 'Spaces', hint: 'For venues with multiple rooms or areas to book' },
  custom: { code: 'custom', label: 'Custom options', hint: 'Build your own list' },
  volume: { code: 'volume', label: 'Volume Pricing', hint: 'One price + bulk discount; pick a colour/size' },
  levels: { code: 'levels', label: 'Option Levels', hint: 'Nest options on a base — pick each; price adds up' },
  bundle: { code: 'bundle', label: 'Bundle', hint: 'A base plus its parts, sold as one — authored in a grid' },
  build:  { code: 'build', label: 'Build', hint: 'Scope a project in phases/objects; cost each one up in its own estimate — the total is their sum' },
};

/** Every sell mode, in display order (the "How is this sold?" grid). Offered on every
 *  item regardless of category — the supplier picks the one that fits. */
export const ALL_SELL_MODES: SellModeCode[] = ['single', 'volume', 'tiers', 'sizes', 'ranks', 'colours', 'shapes', 'menu', 'levels', 'spaces', 'bundle', 'build', 'custom'];

/** pV2-STORE-PACKAGES-01 — per-group presentation config (attributes.packages_meta):
 *  what the group is called, and how the buyer picks. Shared by item-edit AND the extracted
 *  sell-mode editor (pV2-STORE-SELLMODE-EXTRACT-01). `select:'multi'` is authored for spaces/
 *  add-ons. */
export interface PackagesMeta {
  label: string;                        // group heading + picker dimension name ("Package" / "Space")
  presentation: 'buttons' | 'picklist'; // buyer sees chips (buttons) or a dropdown (picklist)
  select: 'one' | 'multi';              // pick one (built) or multipick
  soldAs: SellModeCode | '';            // the chosen "How is this sold?" mode ('' = derive from state)
  // How the item/styles are priced — an ORTHOGONAL cost choice, not a sell mode (Liam 2026-12-04):
  // 'uniform' = one price; 'volume' = quantity-break tiers; 'each' = a price per style. Legacy
  // items carry soldAs='volume'; the pricing helper folds that into pricing='volume'.
  pricing?: 'uniform' | 'volume' | 'each';
  // The Bundle sub-mode flag (Liam 2026-12-07): true = Fixed Price (parts locked/"Included").
  bundleLock?: boolean;
}

/** A starter row for a mode — name + an optional default chip colour. */
export interface SellModeRow { name: string; color?: string; }

/** What a mode seeds: the presentation meta + the starter rows (empty otherwise). */
export interface SellModeSeed {
  meta: { label: string; presentation: 'buttons' | 'picklist'; select: 'one' | 'multi' };
  rows: SellModeRow[];
  /** Default unit for seeded rows (spaces → capacity); '' leaves it unset. */
  rowUnit: string;
}

/** pV2-STORE-SELLMODE-EXTRACT-01 — the current mode: stored (packagesMeta.soldAs), else derived.
 *  A legacy item with a variants matrix (no stored soldAs, no child rows) → `levels`; packages
 *  present → `custom`; else `single`. One definition shared by item-edit + the sell-mode editor. */
export function deriveSoldAs(meta: PackagesMeta, packagesLen: number, variantDims: number): SellModeCode {
  if (meta.soldAs) return meta.soldAs;
  if (variantDims > 0) return 'levels';
  return packagesLen ? 'custom' : 'single';
}

/** The package-STYLE modes (a chosen style dimension: Colour/Size/Tier/Shape/Menu/Custom). */
export function usesPackageStyle(soldAs: SellModeCode): boolean {
  return ['tiers', 'sizes', 'ranks', 'colours', 'shapes', 'menu', 'custom'].includes(soldAs);
}

/** The effective pricing (an explicit packagesMeta.pricing wins; legacy soldAs='volume' folds;
 *  else default by shape: a style → per-style 'each', a plain item → 'uniform'). */
export function derivePricingMode(meta: PackagesMeta, soldAs: SellModeCode): 'uniform' | 'volume' | 'each' {
  const p = meta.pricing;
  if (p) return p;
  if (soldAs === 'volume') return 'volume';
  return usesPackageStyle(soldAs) ? 'each' : 'uniform';
}

export function sellModeSeed(code: SellModeCode): SellModeSeed {
  switch (code) {
    case 'tiers':
      return {
        meta: { label: 'Package', presentation: 'buttons', select: 'one' },
        rows: [{ name: 'Bronze', color: '#CD7F32' }, { name: 'Silver', color: '#C0C0C0' }, { name: 'Gold', color: '#D4AF37' }],
        rowUnit: '',
      };
    case 'sizes':
      return { meta: { label: 'Size', presentation: 'buttons', select: 'one' }, rows: [{ name: 'Small' }, { name: 'Medium' }, { name: 'Large' }], rowUnit: '' };
    case 'ranks':
      // Seniority/experience levels — a pick-one package style (price by level). Starter ladder
      // the supplier edits/extends (Liam 2026-12-08: styles are teaching examples for packages).
      return { meta: { label: 'Level', presentation: 'buttons', select: 'one' }, rows: [{ name: 'Entry' }, { name: 'Associate' }, { name: 'Standard' }, { name: 'Senior' }, { name: 'Lead' }], rowUnit: '' };
    case 'colours':
      // Pick-one colour variants, each seeded with its swatch (the row's `color`).
      return {
        meta: { label: 'Colour', presentation: 'buttons', select: 'one' },
        rows: [
          { name: 'Red', color: '#E53935' }, { name: 'Green', color: '#43A047' },
          { name: 'Blue', color: '#1E88E5' }, { name: 'Black', color: '#1F2937' },
          { name: 'Yellow', color: '#FDD835' }, { name: 'Orange', color: '#FB8C00' },
          { name: 'Purple', color: '#8E24AA' }, { name: 'Pink', color: '#EC407A' },
        ],
        rowUnit: '',
      };
    case 'shapes':
      return { meta: { label: 'Shape', presentation: 'buttons', select: 'one' }, rows: [{ name: 'Rectangle' }, { name: 'Square' }, { name: 'Circle' }, { name: 'Oval' }], rowUnit: '' };
    case 'menu':
      // Pick-one menu options — a starter set the supplier edits/extends.
      return { meta: { label: 'Menu', presentation: 'buttons', select: 'one' }, rows: [{ name: 'Chicken' }, { name: 'Vegan' }, { name: 'BBQ' }, { name: 'Street Food' }, { name: 'Gourmet' }], rowUnit: '' };
    case 'spaces':
      // pV2-STORE-SPACES-01 — rooms/areas are a multi-pick CART group (type='space'), so a
      // buyer can book several; authored in their own grid, not the variant/packages one.
      return { meta: { label: 'Space', presentation: 'picklist', select: 'multi' }, rows: [], rowUnit: 'capacity' };
    case 'volume':
      // One price + volume up top; free-pick options (no per-option cost).
      return { meta: { label: 'Option', presentation: 'buttons', select: 'one' }, rows: [], rowUnit: '' };
    case 'levels':
      // Multi-dimension configurator — uses the Variants matrix (base + upcharges),
      // not the single-dim chips; no package rows.
      return { meta: { label: 'Option', presentation: 'buttons', select: 'one' }, rows: [], rowUnit: '' };
    case 'custom':
      // Build-your-own: two starter options so Custom always shows an editable list below the
      // selector (Liam 2026-12-03). Only used when there are no rows to carry forward (see
      // applySellMode) — picking Custom from another style keeps that style's options instead.
      return { meta: { label: 'Option', presentation: 'buttons', select: 'one' }, rows: [{ name: 'Option 1' }, { name: 'Option 2' }], rowUnit: '' };
    case 'bundle':
      // A bundle is this item (the base) + its PARTS, authored as add-on child rows
      // in the Add Ons grid (count → Ballpark, time → cart; £0 part = "Included").
      // No package-level options — the item itself is the one offering; applySellMode
      // flips the add-ons presentation to the picklist grid so parts are authored there.
      return { meta: { label: 'Package', presentation: 'buttons', select: 'one' }, rows: [], rowUnit: '' };
    case 'build':
      // A Build is a project scope: its PARTS are phases/objects (Design, Fabrication, Install…),
      // authored as child rows in the parts grid, each costed up in its own estimate. The item
      // total is the sum of the parts' estimates. No package-level options — the scope is the offering.
      return { meta: { label: 'Scope', presentation: 'picklist', select: 'one' }, rows: [], rowUnit: '' };
    case 'single':
    default:
      return { meta: { label: 'Package', presentation: 'buttons', select: 'one' }, rows: [], rowUnit: '' };
  }
}
