// pV2-PRICING-SSOT-01 — types for the canonical pricing module (line-pricing.js).
// Consumed by client-v2 via the `@ballpark/line-pricing` path alias; the .js is
// bundled at build time. Keep in step with line-pricing.js.

export interface PriceTierInput {
  min: number | string | null;
  max: number | string | null;
  price: number | string;
}

export interface LinePricingInput {
  /** Guide base price (per unit). */
  basePrice?: number | string | null;
  /** Negotiated per-unit rate (inbox). When set, wins outright — no tier. */
  priceCurrent?: number | string | null;
  /** Briefed per-unit rate ("Original" surface, frozen). When set, wins over
   *  the guide — no tier. */
  priceRef?: number | string | null;
  /** Volume tiers (guide). Only reached when neither priceCurrent nor priceRef
   *  is set. */
  priceTiers?: PriceTierInput[] | null;
  /** Per-unit upcharge from the chosen variant (pV2-STORE-VARIANTS-UPCHARGE-01).
   *  Stacks on the guide (tier/base) per unit; ignored when priceCurrent/priceRef
   *  win. 0/absent when the line has no variant. */
  variantUpcharge?: number | string | null;
  /** HOW MANY — the count (and what the volume tier keys off). */
  quantity?: number | null;
  /** pV2-STORE-QTY-TIME-01 — HOW LONG: the duration (number of time-units) for a
   *  `time` line. null/absent ⇒ 1, so it's a no-op for every non-time unit. The
   *  rental = rate × quantity × periods. */
  periods?: number | null;
  /** null/true = installed; false = install opted out. */
  installed?: boolean | null;
  installCost?: number | string | null;
  /** 'per_order' | 'per_item' | 'percentage' | null (null = per_item). */
  installUnit?: string | null;
  /** A negotiated flat line total that overrides everything when honourFlat. */
  flatTotal?: number | string | null;
  /** Whether this surface honours flat_total (Revised/current/estimate: yes;
   *  "Original"/price_ref: no). */
  honourFlat?: boolean;
}

export function effectiveUnitPrice(input: LinePricingInput): number;
export function lineTotal(input: LinePricingInput): number;
export function tierUnitPrice(
  tiers: PriceTierInput[] | null | undefined,
  quantity: number | null | undefined,
): number | null;
