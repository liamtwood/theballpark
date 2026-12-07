// pV2-STORE — categories.type helpers. "Rent" (US) and "Hire" (UK) are the SAME
// type (Liam 2026-12-03): we store ONE canonical value ('hire') and fold the synonym
// here, so every type check agrees no matter which word a category was tagged with.

/** The canonical category types that drive editor presets (categories.type). */
export type CategoryType = 'hire' | 'buy' | 'service' | 'staffing' | 'setbuild' | 'internal' | 'venue' | 'catering';

/** Fold a raw categories.type (any case; the 'rent' synonym) to its canonical value.
 *  'rent' → 'hire'; a known type passes through; anything else (incl. null/'') → null. */
export function canonicalCategoryType(type: string | null | undefined): CategoryType | null {
  const t = (type ?? '').trim().toLowerCase();
  if (t === 'rent' || t === 'hire') return 'hire';
  if (t === 'buy' || t === 'service' || t === 'staffing' || t === 'setbuild' || t === 'internal' || t === 'venue' || t === 'catering') return t;
  return null;
}

/** Are two raw types the same thing once folded? (Rent === Hire.) */
export function sameCategoryType(a: string | null | undefined, b: string | null | undefined): boolean {
  const ca = canonicalCategoryType(a);
  return ca !== null && ca === canonicalCategoryType(b);
}

/** Base display label for a canonical type (UK wording — the catalogue is GBP/UK). */
export const CATEGORY_TYPE_LABEL: Record<CategoryType, string> = {
  hire: 'Hire',
  buy: 'Buy',
  service: 'Service',
  staffing: 'Staffing',
  setbuild: 'Set Build',
  internal: 'Internal',
  venue: 'Venue',
  catering: 'Catering',
};

/** A $ market (USD / '$')? Hire reads as "Rent" there, "Hire" in £ markets (Liam 2026-12-03). */
export function isDollarMarket(currency: string | null | undefined): boolean {
  const c = (currency ?? '').trim().toUpperCase();
  return c === '$' || c === 'USD';
}

/** Type label, market-aware: the Hire type reads as "Rent" in $ markets. */
export function categoryTypeLabel(type: CategoryType | null | undefined, currency?: string | null): string {
  if (type === 'hire') return isDollarMarket(currency) ? 'Rent' : 'Hire';
  return type ? CATEGORY_TYPE_LABEL[type] : '';
}

/** Localize the Hire/Rent wording inside any label by market (e.g. the "… - Hire" category
 *  names): "Hire" → "Rent" in $ markets, case-preserving + word-bounded. No-op in £ markets. */
export function localizeHireRent(text: string, currency: string | null | undefined): string {
  if (!isDollarMarket(currency)) return text;
  return text.replace(/\bHire\b/g, 'Rent').replace(/\bhire\b/g, 'rent');
}
