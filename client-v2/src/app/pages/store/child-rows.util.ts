import { ChildRow } from './item-children-editor.component';
import { GroupMap, GROUP_DEF } from './describe-groups.component';
import { GalleryImage } from '../../core/media/media.types';
import { VariantRow, VariantInput } from '../../core/store/store-item.service';

/** pV2-STORE-SELLMODE-EXTRACT-01 — pure helpers for a child-row list (packages / add-ons /
 *  bundle parts / spaces). One definition shared by item-edit AND the extracted sell-mode
 *  editor, so the add/remove/patch/reorder logic lives in exactly one place (no duplication).
 *  Each returns a NEW list (+ the index to select where selection moves); the caller owns the
 *  signal writes + autosave. */

/** A blank child row with the given unit (everything else default). */
export function blankChildRow(unit = ''): ChildRow {
  return { name: '', description: '', cost: '', qty: '1', lock: false, leadTime: '', groups: {}, unit, serves: '', capacity: '', timeUnit: '', size: '', images: [], color: '' };
}

/** Append a blank row; select the new one. */
export function addChildRow(rows: ChildRow[], unit = '', lock = false): { rows: ChildRow[]; sel: number } {
  const next = [...rows, { ...blankChildRow(unit), lock }];
  return { rows: next, sel: next.length - 1 };
}

/** Remove row `i`; clamp the selection into the new bounds. */
export function removeChildRow(rows: ChildRow[], sel: number, i: number): { rows: ChildRow[]; sel: number } {
  const next = rows.filter((_, x) => x !== i);
  return { rows: next, sel: Math.max(0, Math.min(sel, next.length - 1)) };
}

/** Patch one field of row `i` (lock is coerced from its string form). */
export function patchChildRow(rows: ChildRow[], i: number, key: keyof ChildRow, val: string): ChildRow[] {
  return rows.map((r, x) => (x === i ? { ...r, [key]: key === 'lock' ? val === 'true' : val } : r));
}

/** Replace row `i`'s describe-groups map. */
export function patchChildGroupsRow(rows: ChildRow[], i: number, groups: GroupMap): ChildRow[] {
  return rows.map((r, x) => (x === i ? { ...r, groups } : r));
}

/** Move a row from → to (drag reorder); caller selects `to`. */
export function reorderChildRows(rows: ChildRow[], from: number, to: number): ChildRow[] {
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Replace row `i`'s gallery images. */
export function patchChildImagesRow(rows: ChildRow[], i: number, images: GalleryImage[]): ChildRow[] {
  return rows.map((r, x) => (x === i ? { ...r, images } : r));
}

// ── Child-item hydrate / serialize (shared by item-edit + the quick-view sell-mode editor) ──
// Package/variant option VALUES (Bronze/Silver/Gold …) are stored as child store items, not in
// attributes. These convert between the stored VariantRow and the editable ChildRow, and back to
// the save payload, so both edit surfaces use exactly one copy (pV2-STORE-SELLMODE-EXTRACT-01).

/** Read a child's describe-groups out of its attributes (the 5 keys → label/value arrays). */
export function childGroupsFromAttrs(attrs: VariantRow['attributes']): GroupMap {
  const src = (attrs as Record<string, unknown> | null) ?? {};
  const out: GroupMap = {};
  for (const { key } of GROUP_DEF) {
    const v = src[key];
    out[key] = Array.isArray(v) ? (v as { label?: string; value?: string }[]).map((r) => ({ label: r?.label ?? '', value: r?.value ?? '' })) : [];
  }
  return out;
}

/** The child's groups as FILLED arrays (drop blank rows) — written to its attributes on save. */
export function childFilledGroups(groups: GroupMap): Record<string, { label: string; value: string }[]> {
  const out: Record<string, { label: string; value: string }[]> = {};
  for (const { key } of GROUP_DEF) {
    const rows = (groups[key] ?? []).filter((r) => r.label.trim() !== '' || r.value.trim() !== '');
    if (rows.length) out[key] = rows;
  }
  return out;
}

/** A loaded child row (variant / package) → the editable table row (carries its id). */
export function variantRowToChildRow(v: VariantRow): ChildRow {
  return {
    id: v.id,
    bpin: v.bpin ?? '',
    name: v.name ?? '',
    description: v.description ?? '',
    cost: v.base_price == null ? '' : String(v.base_price),
    qty: v.attributes?.qty == null ? '1' : String(v.attributes.qty),
    lock: v.attributes?.lock === true,
    leadTime: v.lead_time_days == null ? '' : String(v.lead_time_days),
    groups: childGroupsFromAttrs(v.attributes),
    unit: v.unit ?? '',
    serves: v.serves == null ? '' : String(v.serves),
    capacity: v.attributes?.capacity == null ? '' : String(v.attributes.capacity),
    timeUnit: v.time_unit ?? '',
    size: v.attributes?.size ?? '',
    images: Array.isArray(v.images) ? v.images : [],
    color: v.attributes?.color ?? '',
    sourceItemId: v.attributes?.source_item_id ?? undefined,
    variantId: v.attributes?.variant_id ?? undefined,
  };
}

/** The editable rows → the save payload (drops nameless rows; coerces the string fields). */
export function childRowsToPayload(rows: ChildRow[]): VariantInput[] {
  return rows
    .filter((p) => p.name.trim() !== '')
    .map((p) => ({
      id: p.id,
      name: p.name.trim(),
      description: p.description.trim() || null,
      cost: p.cost === '' ? null : Number(p.cost),
      qty: p.qty === '' ? null : Number(p.qty),
      lock: !!p.lock,
      leadTime: p.leadTime === '' ? null : Number(p.leadTime),
      groups: childFilledGroups(p.groups),
      unit: p.unit || null,
      serves: p.serves === '' ? null : Number(p.serves),
      capacity: p.capacity === '' ? null : Number(p.capacity),
      timeUnit: p.timeUnit || null,
      size: p.size || null,
      color: p.color || null,
      images: p.images,
      sourceItemId: p.sourceItemId || null,
      variantId: p.variantId || null,
    }));
}
