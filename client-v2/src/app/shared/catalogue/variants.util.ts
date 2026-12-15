// pV2-STORE-VARIANTS-UPCHARGE-01 — variants carry a per-value PRICE MODE (Liam):
//   none     — free pick (colour); no price effect.
//   upcharge — adds its amount to the running price (Gold +£5).
//   absolute — SETS the running price to its amount (A4 = £68).
//
// Final unit price: start at the item base, then walk the dimensions in order —
// `absolute` sets, `upcharge` adds, `none` skips. So Size(absolute £68) +
// Paper(upcharge +£5) = £73. Volume pricing is a separate mechanism (not combined).
//
// Stored shape (attributes.variants): { dimensions: [{ name, values: [{value, mode, amount}] }] }.
// normalizeVariants also reads the earlier upcharge shape ({value, upcharge}) and the
// legacy combo matrix ({values:[str], combos}), so items saved before each switch keep
// working until re-saved. `price is a guide`, so approximate derivations are fine.

export type VariantMode = 'none' | 'upcharge' | 'absolute';
export interface VariantValue {
  value: string;
  mode: VariantMode;
  amount: number;
  /** pV2-STORE-IMAGE-VARIANTS-01 — an image for this value (e.g. the orange chair),
   *  shown as the hero when the buyer picks it. */
  imageUrl?: string | null;
  /** pV2-STORE-VARIANT-DESC-01 — optional supporting copy for this value, shown
   *  under the choice boxes in Quick View when the buyer picks it. Supports the
   *  MarkdownPipe subset (bold/italic/bullets); rendered via `| md`. */
  description?: string | null;
  /** pV2-STORE-VARIANT-COLOR-01 — optional hex colour for this value's button
   *  (author-set in the variants editor). Tints the chip and drives its selected
   *  border + tick; falls back to the theme accent when unset. */
  color?: string | null;
  /** The per-value unit suffix shown after its price ("week" → "£150 / week"), from the
   *  child's unit + time granularity. '' / null = no suffix. */
  unitLabel?: string | null;
}

/** The full price suffix for a child/item — a human phrase, not a "/ x" (Liam 2026-11-25):
 *  "per week", "per 200 guests", "up to 300 guests", "per item", etc. '' for the default
 *  (each) unit. Shared by the item's "From £…" line and each variant/add-on/space price.
 *  NB: a cross-surface standardisation (one suffix system everywhere, Liam's mapping) is
 *  BACKLOGGED — see Backlog.md "Unit-suffix standardisation". */
export function unitLabelFor(unit?: string | null, timeUnit?: string | null, serves?: number | null, _capacity?: number | null): string {
  switch (unit) {
    case 'time':      return timeUnit === 'standard' ? '' // standard hire → window label (hirePeriodLabel), not "per …"
                           : timeUnit ? `per ${timeUnit.replace(/_/g, ' ')}` : 'per use';
    case 'platter':   return serves != null ? `per ${serves} guests` : 'per platter';
    case 'per_guest': return 'per guest';
    case 'each':      return ''; // the default unit — no suffix
    default:          return unit ? `per ${unit.replace(/_/g, ' ')}` : '';
  }
}
/** The hire-window subtitle for a standard-hire item (unit = time, time_unit = 'standard'):
 *  derived from the supplier's orgs.standard_hire_{min,max}_days. REPLACES the "per …"
 *  suffix on the card. '' when no window is set — fall back to no subtitle (Liam 2026-12-10).
 *    both, equal → "For 5 days"   ·  both, differ → "1 to 3 days"
 *    max only   → "Up to 5 days"  ·  min only    → "5 days"  ·  neither → '' */
export function hirePeriodLabel(minDays?: number | null, maxDays?: number | null): string {
  const min = minDays != null && minDays > 0 ? Math.floor(minDays) : null;
  const max = maxDays != null && maxDays > 0 ? Math.floor(maxDays) : null;
  const d = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  if (min != null && max != null) return min === max ? `For ${d(min)}` : `${min} to ${d(max)}`;
  if (max != null) return `Up to ${d(max)}`;
  if (min != null) return d(min);
  return '';
}

export interface VariantDimension { name: string; values: VariantValue[]; }
export interface VariantMatrix { dimensions: VariantDimension[]; }

interface LegacyCombo { values: Record<string, string>; price: number; }

/** Coerce any stored `attributes.variants` into the mode shape, or null when there
 *  are no dimensions. Tolerates the upcharge shape and the legacy combo matrix. */
export function normalizeVariants(raw: unknown): VariantMatrix | null {
  if (!raw || typeof raw !== 'object') return null;
  const block = raw as { dimensions?: unknown; combos?: unknown };
  const rawDims = Array.isArray(block.dimensions) ? block.dimensions : [];
  if (!rawDims.length) return null;
  const combos: LegacyCombo[] = Array.isArray(block.combos) ? (block.combos as LegacyCombo[]) : [];
  const globalMin = combos.length ? Math.min(...combos.map((c) => Number(c.price) || 0)) : 0;

  const dimensions: VariantDimension[] = rawDims.map((d) => {
    const dim = d as { name?: unknown; values?: unknown };
    const name = String(dim.name ?? '');
    const rawVals = Array.isArray(dim.values) ? dim.values : [];
    const values: VariantValue[] = rawVals.map((v) => {
      // Current shape: {value, mode, amount, imageUrl?, description?}.
      if (v && typeof v === 'object' && 'mode' in (v as object)) {
        const o = v as { value?: unknown; mode?: unknown; amount?: unknown; imageUrl?: unknown; description?: unknown; color?: unknown };
        const mode = (o.mode === 'absolute' || o.mode === 'upcharge') ? o.mode : 'none';
        return { value: String(o.value ?? ''), mode: mode as VariantMode, amount: Number(o.amount) || 0, imageUrl: o.imageUrl ? String(o.imageUrl) : null, description: o.description ? String(o.description) : null, color: o.color ? String(o.color) : null };
      }
      // Earlier upcharge shape: {value, upcharge}.
      if (v && typeof v === 'object' && 'value' in (v as object)) {
        const o = v as { value?: unknown; upcharge?: unknown };
        const up = Number(o.upcharge) || 0;
        return { value: String(o.value ?? ''), mode: up ? 'upcharge' : 'none', amount: up };
      }
      // Legacy: a bare string value — derive an upcharge from the combos.
      const value = String(v);
      const matching = combos.filter((c) => c.values && c.values[name] === value);
      const up = matching.length ? Math.min(...matching.map((c) => Number(c.price) || 0)) - globalMin : 0;
      const clean = Math.max(0, Math.round(up * 100) / 100);
      return { value, mode: clean ? 'upcharge' : 'none', amount: clean };
    });
    return { name, values };
  });
  return { dimensions };
}

/** pV2-STORE-PACKAGES-01 — packages (Bronze/Silver/Gold) are a single-dimension
 *  "Package" variant for DISPLAY: each row → an absolute-priced value (name + cost +
 *  "what's included"). Lets the existing variant picker render packages identically
 *  (a button with the name, the cost under it, the description on pick). Transitional:
 *  reads attributes.packages; superseded once packages persist as child items. */
export function packagesToMatrix(raw: unknown, label = 'Package'): VariantMatrix | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const values: VariantValue[] = raw
    .map((p) => {
      const o = (p ?? {}) as { name?: unknown; description?: unknown; cost?: unknown; imageUrl?: unknown; images?: unknown; color?: unknown };
      const amount = Number(o.cost) || 0;
      // Cover = the gallery's hero (or first), falling back to the legacy single imageUrl.
      const imgs = Array.isArray(o.images) ? (o.images as { url?: unknown; is_hero?: unknown }[]) : [];
      const cover = imgs.find((i) => i?.is_hero)?.url ?? imgs[0]?.url ?? o.imageUrl ?? null;
      return {
        value: String(o.name ?? ''),
        mode: (amount ? 'absolute' : 'none') as VariantMode,
        amount,
        description: o.description ? String(o.description) : null,
        imageUrl: cover ? String(cover) : null,
        color: o.color ? String(o.color) : null,
      };
    })
    .filter((v) => v.value.trim() !== '');
  return values.length ? { dimensions: [{ name: label, values }] } : null;
}

/** pV2-STORE-VARIANT-CHILDREN-01 — a variant CHILD item row, projected onto the
 *  marketplace item (real `items` row: id/bpin, cost, images, attributes). */
export interface VariantChild {
  id?: string;
  bpin?: string | null;
  name: string;
  description?: string | null;
  cost?: number | null;
  unit?: string | null;
  serves?: number | null;
  /** The time granularity (hour/day/week) when unit = 'time'. */
  timeUnit?: string | null;
  attributes?: { color?: string | null; capacity?: number | null; size?: string | null;
    // pV2-ADDONS-02 — a bundle part's authored default qty + lock (buyer can't change a locked part).
    qty?: number | string | null; lock?: boolean | null } | null;
  images?: { url?: string; is_hero?: boolean }[] | null;
  /** pV2 child-item unification — the one `children` list carries the type; display
   *  surfaces filter by it (variant / addon / component are identical rows). */
  type?: string | null;
}

/** Filter the unified `children` list to one type (variant / addon / component). */
export function childrenOfType(children: unknown, type: string): VariantChild[] {
  return (Array.isArray(children) ? (children as VariantChild[]) : []).filter((c) => c?.type === type);
}

/** Build the single-dimension matrix from variant CHILD rows (the real items).
 *  Mirrors packagesToMatrix but reads the child rows instead of the JSON. */
export interface UnitBasis { unit?: string | null; timeUnit?: string | null; serves?: number | null }
export function childrenToMatrix(variants: unknown, label = 'Package', parent?: UnitBasis): VariantMatrix | null {
  if (!Array.isArray(variants) || !variants.length) return null;
  const values: VariantValue[] = (variants as VariantChild[])
    .map((v) => {
      const amount = Number(v?.cost) || 0;
      const imgs = Array.isArray(v?.images) ? v.images : [];
      const cover = imgs.find((i) => i?.is_hero)?.url ?? imgs[0]?.url ?? null;
      // A child with no unit of its own INHERITS the parent's (unit + its serves/timeUnit) — the
      // default "same unit as the parent" rule; advanced edit can set a child's own unit to diverge
      // (Liam 2026-12-15). Whoever owns the unit owns its serves/timeUnit, so they travel together.
      const unitLabel = v?.unit
        ? unitLabelFor(v.unit, v.timeUnit, v.serves, v?.attributes?.capacity)
        : unitLabelFor(parent?.unit, parent?.timeUnit, parent?.serves, v?.attributes?.capacity);
      return {
        value: String(v?.name ?? ''),
        mode: (amount ? 'absolute' : 'none') as VariantMode,
        amount,
        description: v?.description ? String(v.description) : null,
        imageUrl: cover ? String(cover) : null,
        color: v?.attributes?.color ? String(v.attributes.color) : null,
        unitLabel,
      };
    })
    .filter((v) => v.value.trim() !== '');
  return values.length ? { dimensions: [{ name: label, values }] } : null;
}

/** The display matrix for an item. Order of precedence: Option Levels (the
 *  attributes.variants multi-dim matrix) → real variant CHILD rows → legacy
 *  attributes.packages JSON (until the item is migrated). One source for every price
 *  surface (pV2-STORE-VARIANT-CHILDREN-01). */
export function variantMatrixFor(attributes: Record<string, unknown> | null, variants?: unknown, parent?: UnitBasis): VariantMatrix | null {
  const a = attributes ?? {};
  const meta = (a['packages_meta'] ?? {}) as { label?: unknown };
  const label = typeof meta.label === 'string' && meta.label.trim() ? meta.label.trim() : 'Package';
  const m = normalizeVariants(a['variants']) ?? childrenToMatrix(variants, label, parent) ?? packagesToMatrix(a['packages'], label);
  // Children inherit the parent's unit basis for DISPLAY: a value with no unit of its own shows the
  // parent's label (e.g. a "per day" item → each colour reads "£11 per day") (Liam 2026-12-15). The
  // variants-shape path (normalizeVariants) carries no per-value unit, so fill it here uniformly.
  if (m && parent) {
    const parentLabel = unitLabelFor(parent.unit, parent.timeUnit, parent.serves);
    if (parentLabel) for (const d of m.dimensions) for (const v of d.values) { if (!v.unitLabel) v.unitLabel = parentLabel; }
  }
  return m;
}

/** Final unit price for a selection: base, then per dimension in order — absolute
 *  sets, upcharge adds, none skips. Unselected dimensions are ignored. */
export function computeUnitPrice(base: number | null, m: VariantMatrix | null, selected: Record<string, string>): number {
  let unit = base ?? 0;
  if (!m) return unit;
  for (const d of m.dimensions) {
    const hit = d.values.find((x) => x.value === selected[d.name]);
    if (!hit) continue;
    if (hit.mode === 'absolute') unit = hit.amount;
    else if (hit.mode === 'upcharge') unit += hit.amount;
  }
  return unit;
}

/** The lowest achievable unit price — greedy per dimension in order (each dimension
 *  picks the value that minimises the running price). Exact for single dimensions;
 *  an honest "From" guide across several. */
export function minUnitPrice(base: number | null, m: VariantMatrix | null): number {
  let unit = base ?? 0;
  if (!m) return unit;
  for (const d of m.dimensions) {
    if (!d.values.length) continue;
    let best: number | null = null;
    for (const v of d.values) {
      const u = v.mode === 'absolute' ? v.amount : v.mode === 'upcharge' ? unit + v.amount : unit;
      if (best === null || u < best) best = u;
    }
    if (best !== null) unit = best;
  }
  return unit;
}

/** Does any value affect the price? (false = every value is a free pick.) */
export function hasPricing(m: VariantMatrix | null): boolean {
  return !!m && m.dimensions.some((d) => d.values.some((v) => v.mode !== 'none'));
}

/** The image to show for a selection — the last selected value (most specific
 *  dimension) that carries an imageUrl, or null. Powers the hero-swap. */
export function selectedImage(m: VariantMatrix | null, selected: Record<string, string>): string | null {
  if (!m) return null;
  let img: string | null = null;
  for (const d of m.dimensions) {
    const hit = d.values.find((x) => x.value === selected[d.name]);
    if (hit?.imageUrl) img = hit.imageUrl;
  }
  return img;
}

/** pV2-STORE-VARIANT-DESC-01 — the descriptions of the currently SELECTED values
 *  (one per dimension that has a chosen value carrying copy), in dimension order.
 *  Mirrors `selectedImage`: reveals on pick, so Quick View shows the context for the
 *  buyer's choice under the choice boxes. The `value` label is returned alongside so a
 *  multi-dimension item can disambiguate which choice each note belongs to. */
export function selectedDescriptions(
  m: VariantMatrix | null,
  selected: Record<string, string>,
): { value: string; description: string }[] {
  if (!m) return [];
  const out: { value: string; description: string }[] = [];
  for (const d of m.dimensions) {
    const hit = d.values.find((x) => x.value === selected[d.name]);
    if (hit?.description && hit.description.trim()) out.push({ value: hit.value, description: hit.description });
  }
  return out;
}

/** Any value in the matrix carries an image? (drives whether hero-swap is possible.) */
export function hasVariantImages(m: VariantMatrix | null): boolean {
  return !!m && m.dimensions.some((d) => d.values.some((v) => !!v.imageUrl));
}

/** Every distinct variant-value image, in dimension/value order (for the carousel). */
export function allVariantImages(m: VariantMatrix | null): string[] {
  if (!m) return [];
  const out: string[] = [];
  for (const d of m.dimensions) for (const v of d.values) {
    if (v.imageUrl && !out.includes(v.imageUrl)) out.push(v.imageUrl);
  }
  return out;
}
