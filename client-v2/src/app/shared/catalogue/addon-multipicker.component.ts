import { ChangeDetectionStrategy, Component, computed, effect, input, linkedSignal, model, output, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { VariantChild, unitLabelFor } from './variants.util';
import { WhatsIncludedComponent } from './whats-included.component';
import { QtyInputComponent } from '../../pages/projects/qty-input.component';

/** One chosen add-on line. Maps 1:1 to the `kind='addon'` quote line the cart wiring creates. */
export interface AddedAddon {
  id?: string | null;
  name: string;
  cost: number;
  unit: string | null;
  timeUnit: string | null;
  qty: number;
  /** pV2-STORE-BUNDLE-01 — this line is a BUNDLE PART (type='bundle'): it comes WITH the item,
   *  so it auto-seeds into the cart and can't be removed (dial to 0 to skip). Undefined for a
   *  buyer-picked optional add-on. */
  included?: boolean;
  /** pV2-STORE-BUNDLE-01 — the part's quantity is FIXED (author locked it): no stepper, no skip.
   *  Only meaningful on an included (bundle) line. */
  lock?: boolean;
}

/** pV2-ADDONS-02 — the item's add-on picker + cart. Pick an add-on from the dropdown, click
 *  Add → it joins the EXTRAS list at qty 1; adjust qty per row; each row + the total price the
 *  add-ons alone (the parent is added by the quick-view footer — option b, Liam 2026-11-27).
 *  Self-contained: owns its own list, which resets per item (linkedSignal keyed on `addons`). */
@Component({
  selector: 'app-addon-multipicker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CurrencyPipe, LucideAngularModule, WhatsIncludedComponent, QtyInputComponent],
  template: `
    <div class="bp-addon-pick">
      <!-- Dropdown apparatus only when there are add-on OPTIONS to pick (type='addon'
           children). Related items are staged by the quick-view's plus button straight into
           the shared added list, so a related-only item shows just the order list below. -->
      <!-- pV2-STORE-SPACES-01 — one labelled dropdown PER pick group (Spaces, then Add-ons),
           each feeding the one shared cart. A group drops out when nothing's left to pick. -->
      @for (g of pickGroups(); track g.key) {
        <span class="bp-addon-pick__label">{{ g.label }}</span>
        <div class="bp-addon-pick__row">
          <select class="bp-input-field bp-addon-pick__select" [value]="pickOf(g.key)" (change)="onPickGroup(g.key, $any($event.target).value)">
            <option value="">Choose a {{ g.label.toLowerCase() }}…</option>
            @for (a of g.items; track a.id ?? a.name) {
              <option [value]="a.id ?? a.name">{{ a.name }}@if (a.cost) { — {{ a.cost | currency: 'GBP' : 'symbol' : '1.0-0' }}@if (unitOf(a); as u) {&nbsp;{{ u }}}}</option>
            }
          </select>
          <button type="button" class="bp-btn--secondary bp-addon-pick__add" [disabled]="!pickOf(g.key)" (click)="addGroup(g.key)">
            <lucide-icon name="plus" [size]="15" /> Add
          </button>
        </div>
      }
      @if (pickGroups().length) {
        <!-- Preview the chosen option's "What's included" before adding (its image swaps the
             hero via imageChange) — the SAME component the variant picker uses. -->
        <app-whats-included [descriptions]="pickedDescriptions()" />
      }

      @if (added().length || parentLine()) {
        <!-- The item CART (pV2-ADDONS-02 / pV2-STORE-SPACES-01): a labelled card — the parent (if
             any) + its install, then the cart lines GROUPED by type (Spaces / Included / Add-ons)
             with sub-headers once there's more than one group, then the Total. -->
        <div class="bp-addon-pick__cart">
          <div class="bp-addon-pick__carttitle"><lucide-icon name="shopping-cart" [size]="15" /> Your selection</div>
          <div class="bp-addon-pick__list">
          @if (parentLine(); as p) {
            @if (p.cost > 0) {
              <!-- Priced parent: name + per-unit rate & unit (self-describing, "£1,800 per week"),
                   its own qty stepper + line total (Liam 2026-11-28). -->
              <div class="bp-addon-pick__item">
                <span class="bp-addon-pick__nameblock">
                  <span class="bp-addon-pick__name font-semibold">{{ p.name }}</span>
                  <span class="bp-addon-pick__rate">{{ p.cost | currency: 'GBP' : 'symbol' : '1.0-0' }} {{ unitOf(p) }}</span>
                </span>
                @if (parentIsTime()) {
                  <!-- pV2-STORE-QTY-TIME-01 — the cart row stepper is the DURATION (periods);
                       the COUNT (Qty) lives in the dialog footer. -->
                  <app-qty-input class="bp-addon-pick__qty" [value]="parentPeriods()" [label]="p.name + ' duration'" (qtyCommit)="parentPeriods.set($event)" />
                  <span class="bp-addon-pick__qtyunit">{{ parentPeriodsLabel() }}</span>
                } @else {
                  <app-qty-input class="bp-addon-pick__qty" [value]="parentQty()" [label]="p.name" (qtyCommit)="parentQty.set($event)" />
                  <span class="bp-addon-pick__qtyunit">{{ parentQtyUnit(p) }}</span>
                }
                <span class="bp-addon-pick__price text-accent">{{ parentCartSubtotal() | currency: 'GBP' : 'symbol' : '1.0-0' }}</span>
                <span class="bp-addon-pick__rm-spacer"></span>
              </div>
            } @else {
              <!-- £0 PACKAGE container: no qty / price of its own (the counts live on the add-ons);
                   just a header over its lines (Liam 2026-11-28). A priced-from-parts TIME bundle
                   still needs its duration selector here — the parts total scales with it, so the
                   stepper rides on the header row (Liam 2026-12-10). -->
              @if (parentIsTime()) {
                <div class="bp-addon-pick__item">
                  <span class="bp-addon-pick__nameblock">
                    <span class="bp-addon-pick__name font-semibold">{{ p.name }}</span>
                  </span>
                  <app-qty-input class="bp-addon-pick__qty" [value]="parentPeriods()" [label]="p.name + ' duration'" (qtyCommit)="parentPeriods.set($event)" />
                  <span class="bp-addon-pick__qtyunit">{{ parentPeriodsLabel() }}</span>
                  <span class="bp-addon-pick__rm-spacer"></span>
                </div>
              } @else {
                <div class="bp-addon-pick__pkghead">{{ p.name }}</div>
              }
            }
          }
          <!-- Install is a live % of the PRIMARY, so its row sits directly UNDER the parent (not
               down with the add-ons), and its price is accent-pink to read as part of the primary
               cost (Liam 2026-11-30). -->
          @if (installActive()) {
            <div class="bp-addon-pick__item">
              <span class="bp-addon-pick__nameblock">
                <span class="bp-addon-pick__name">{{ installLabel() }}</span>
              </span>
              <span class="bp-addon-pick__qty"></span>
              <span class="bp-addon-pick__qtyunit"></span>
              <span class="bp-addon-pick__price text-accent">{{ installAmount() | currency: 'GBP' : 'symbol' : '1.0-0' }}</span>
              <span class="bp-addon-pick__rm" title="Optional service — toggle it above"><lucide-icon name="wrench" [size]="14" /></span>
            </div>
          }
          @for (g of groupedAdded(); track g.key) {
            @if (showGroupHeaders()) {
              <div class="bp-addon-pick__label bp-addon-pick__grouphead">{{ g.label }}</div>
            }
            @for (ln of g.lines; track ln.i) {
              @let x = ln.row;
              <div class="bp-addon-pick__item">
                <span class="bp-addon-pick__nameblock">
                  <span class="bp-addon-pick__name">{{ x.name }}</span>
                  <!-- Show the per-unit rate only when the part carries its own price — i.e. it is
                       NOT folded into a priced parent (and isn't a £0 inclusion) (Liam 2026-12-03). -->
                  @if (x.cost && !folded(x)) {
                    <span class="bp-addon-pick__rate">{{ x.cost | currency: 'GBP' : 'symbol' : '1.0-0' }} {{ unitOf(x) }}</span>
                  }
                </span>
                <!-- pV2-STORE-BUNDLE-01 — the bundle's COST is the lock now (Liam 2026-12-10): a
                     folded part (bundle has a fixed price) shows its fixed qty, no stepper; with no
                     fixed price the shopper adjusts quantities (min 0, can't remove — skip by zeroing)
                     and the price totals live. An optional add-on is a normal stepper (min 1) + remove. -->
                @if (folded(x)) {
                  <span class="bp-addon-pick__qtyfixed">{{ x.qty }}</span>
                } @else {
                  <app-qty-input class="bp-addon-pick__qty" [value]="x.qty" [min]="x.included ? 0 : 1" [label]="x.name" (qtyCommit)="setQty(ln.i, $event)" />
                }
                <!-- Included (bundle) parts are a COUNT, not a duration (the bundle owns the unit —
                     e.g. the whole set is "per week", a part is just "× 4"). So no per-part qty-unit
                     for the bundle group; Spaces/Add-ons keep theirs (Liam 2026-12-10). -->
                <span class="bp-addon-pick__qtyunit">{{ g.key === 'bundle' ? '' : qtyUnit(x) }}</span>
                <!-- A part folds into the set price (no price shown) when the parent is priced; a £0
                     inclusion likewise. Per-line totals are lighter than the headline Total (Liam 2026-12-03). -->
                <span class="bp-addon-pick__price bp-addon-pick__price--item">@if (x.cost * x.qty && !folded(x)) { {{ x.cost * x.qty | currency: 'GBP' : 'symbol' : '1.0-0' }} }</span>
                @if (x.included) {
                  <!-- No padlock for the shopper — the fixed qty / "set to 0 to skip" already reads
                       as included; the lock marker was authoring noise (Liam 2026-12-03). -->
                  <span class="bp-addon-pick__rm"></span>
                } @else {
                  <button type="button" class="bp-addon-pick__rm" (click)="removeAt(ln.i)" aria-label="Remove"><lucide-icon name="trash-2" [size]="15" /></button>
                }
              </div>
            }
          }
          <!-- The Total sums once there's an add-on OR the install row; a bare parent (no options
               picked, no install) reads as a single clean row, not "£X … Total £X" (Liam 2026-11-28). -->
          @if (added().length || installActive()) {
            <div class="bp-addon-pick__total">
              <span class="bp-addon-pick__total-label">Total (excluding VAT)</span>
              <span class="bp-addon-pick__price">{{ total() | currency: 'GBP' : 'symbol' : '1.0-0' }}</span>
              <span class="bp-addon-pick__rm-spacer"></span>
            </div>
          }
          </div>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .bp-addon-pick { display: flex; flex-direction: column; gap: 0.6rem; }
      .bp-addon-pick__label {
        font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.05em;
        text-transform: uppercase; color: var(--color-text-secondary);
      }
      .bp-addon-pick__row { display: flex; align-items: stretch; gap: 0.5rem; }
      /* Dropdown chevron with proper breathing room (Liam 2026-11-25). */
      .bp-addon-pick__select {
        flex: 1 1 auto; min-width: 0;
        appearance: none; -webkit-appearance: none;
        padding-right: 2.75rem;
        background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg>");
        background-repeat: no-repeat; background-position: right 1rem center; background-size: 1rem;
      }
      .bp-addon-pick__add { flex: none; white-space: nowrap; display: inline-flex; align-items: center; gap: 0.3rem; }
      /* pV2-STORE-SPACES-01 — the cart as a quiet labelled card, grouped by type. */
      .bp-addon-pick__cart {
        border: 1px solid var(--color-border-hairline);
        border-radius: var(--radius-card, 14px);
        padding: 0.7rem 0.9rem 0.8rem;
      }
      .bp-addon-pick__carttitle {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        font-size: var(--text-sm);
        font-weight: 600;
        color: var(--color-text-strong);
        margin-bottom: 0.5rem;
      }
      .bp-addon-pick__carttitle lucide-icon { color: var(--color-text-secondary); }
      /* Group sub-header — reuses the pick label type, with room above each group. */
      .bp-addon-pick__grouphead { margin-top: 0.7rem; margin-bottom: 0.1rem; }
      .bp-addon-pick__list { display: flex; flex-direction: column; gap: 0.35rem; margin-top: 0.2rem; }
      /* Shared columns across item rows + total so prices line up: name(flex) · qty · qty-unit · price · trash. */
      .bp-addon-pick__item, .bp-addon-pick__total { display: flex; align-items: center; gap: 0.6rem; }
      .bp-addon-pick__name, .bp-addon-pick__total-label { flex: 1 1 auto; min-width: 0; font-size: var(--text-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      /* Name + per-unit rate stacked, so each row shows its unit (Liam 2026-11-28). */
      .bp-addon-pick__nameblock { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 0.05rem; }
      .bp-addon-pick__nameblock .bp-addon-pick__name { flex: none; }
      .bp-addon-pick__rate { font-size: var(--text-xs); color: var(--color-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      /* £0 package container header — a label over its add-on lines, no qty/price columns. */
      .bp-addon-pick__pkghead { font-size: var(--text-sm); font-weight: 600; color: var(--color-text); padding-bottom: 0.1rem; }
      .bp-addon-pick__total-label { font-weight: 600; }
      .bp-addon-pick__unit { color: var(--color-text-secondary); font-size: var(--text-xs); }
      .bp-addon-pick__qty { flex: none; }
      /* Locked part: the authored qty shown as plain text, aligned where the stepper sits. */
      .bp-addon-pick__qtyfixed { text-align: center; min-width: 3rem; font-size: var(--text-sm); font-variant-numeric: tabular-nums; color: var(--color-text); }
      /* Wide enough for a hire window ("1 to 3 days") on one line; smaller + nowrap so it
         never wraps to two rows (Liam 2026-12-10). */
      .bp-addon-pick__qtyunit { flex: none; width: 4.75rem; font-size: var(--text-xs, 0.72rem); line-height: 1.2; white-space: nowrap; color: var(--color-text-secondary); }
      .bp-addon-pick__price { width: 5.5rem; flex: none; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
      /* Per-line extra totals read lighter than the headline Total (Liam 2026-12-03). */
      .bp-addon-pick__price--item { font-weight: 400; }
      .bp-addon-pick__rm, .bp-addon-pick__rm-spacer { width: 1.75rem; flex: none; }
      .bp-addon-pick__rm { display: inline-flex; align-items: center; justify-content: center; color: var(--color-text-muted); cursor: pointer; }
      .bp-addon-pick__rm:hover { color: var(--color-danger, #dc2626); }
      .bp-addon-pick__total { margin-top: 0.2rem; padding-top: 0.5rem; border-top: 1px solid var(--color-border-hairline); }
    `,
  ],
})
export class AddonMultipickerComponent {
  /** OPTIONAL add-ons (type='addon') — the dropdown menu the buyer may pick from. */
  readonly addons = input<VariantChild[]>([]);
  /** pV2-STORE-BUNDLE-01 — BUNDLE PARTS (type='bundle'): the inclusions that come WITH the item.
   *  Every one auto-seeds into the cart at its authored qty; lock fixes that qty. A SEPARATE list
   *  from `addons` (optional extras). Only seeds a fresh open — editing an in-project bundle uses
   *  its saved `initial` set. */
  readonly bundleParts = input<VariantChild[]>([]);
  readonly label = input<string>('Extra');
  /** pV2-STORE-SPACES-01 — SPACES/ROOMS (type='space'): a SECOND pick group with its own
   *  labelled dropdown, feeding the same cart. Separate from add-ons (optional extras). */
  readonly spaces = input<VariantChild[]>([]);
  readonly spacesLabel = input<string>('Space');
  /** The item's CURRENT bundle (pV2-ADDONS-02 full edit) — seeds the staged list when the
   *  quick-view is editing an in-project line. Empty = a fresh add (start with no extras). */
  readonly initial = input<AddedAddon[]>([]);
  /** The PARENT item, shown as the first (non-removable) cart row so the cart reads the full
   *  bundle and its Total reconciles to the one quote row (Liam 2026-11-28). cost = per-unit.
   *  Null = no parent context (plain add-on list). */
  readonly parentLine = input<{ name: string; cost: number; unit?: string | null; timeUnit?: string | null; serves?: number | null } | null>(null);
  /** The parent's qty — two-way so the host (quick-view) owns it for the add/update payload.
   *  Lives in the cart's parent row now (the footer qty stepper moved here). */
  readonly parentQty = model<number>(1);
  /** pV2-STORE-QTY-TIME-01 — a `time` parent gets a second number: HOW LONG (duration/periods),
   *  two-way like parentQty. parentIsTime toggles the extra stepper; the label is pluralised by
   *  the host. The parent subtotal becomes cost × HOW MANY × HOW LONG. */
  readonly parentIsTime = input<boolean>(false);
  readonly parentPeriods = model<number>(1);
  readonly parentPeriodsLabel = input<string>('');
  /** pV2-STORE-HIRE-UNIT-01 — the supplier's hire-window label ("For 5 days", "1 to 3
   *  days") for a STANDARD-HIRE parent. Replaces the qty-unit word on the parent row;
   *  '' when the parent isn't a standard hire. The parent is flat (parentIsTime false). */
  readonly parentHireLabel = input<string>('');
  /** Optional-services install (Liam 2026-11-30): the parent item's install fee + basis, and
   *  whether the buyer opted in. When on, the cart shows a live install ROW. */
  readonly installCost = input<number | null>(null);
  readonly installUnit = input<string | null>(null);
  readonly installOn = input<boolean>(false);
  /** The staged add-on lines — owned here; re-seeds from `initial` whenever the item (its
   *  `addons`) changes, so a previous item's picks never leak into the next (pV2-ADDONS-02). */
  protected readonly added = linkedSignal<AddedAddon[]>(() => {
    const init = this.initial();
    // Editing an in-project bundle → its saved set wins, but re-stamp included/lock from the
    // current bundle parts so saved inclusions stay non-removable (optional extras stay removable).
    if (init.length) {
      const byKey = new Map(this.bundleParts().map((b) => [b.id ?? b.name, b]));
      return init.map((x) => {
        const bp = byKey.get(x.id ?? x.name);
        return bp ? { ...x, included: true, lock: bp.attributes?.lock === true } : { ...x, included: false };
      });
    }
    // pV2-STORE-BUNDLE-01 — fresh open: auto-include every BUNDLE PART at its authored qty. They
    // come WITH the item, so they're non-removable (dial to 0 to skip). lock fixes the qty.
    // OPTIONAL add-ons (type='addon') stay out and are picked from the dropdown — a lock on an
    // add-on only fixes its qty WHEN the shopper picks it; it isn't auto-added (Liam 2026-12-03).
    return this.bundleParts().map((a) => {
      const q = Number(a.attributes?.qty);
      return {
        id: a.id, name: a.name, cost: Number(a.cost) || 0, unit: a.unit ?? null, timeUnit: a.timeUnit ?? null,
        qty: Number.isFinite(q) ? Math.max(0, Math.floor(q)) : 1,
        included: true, lock: a.attributes?.lock === true,
      };
    });
  });
  /** The staged extras, read by the host (quick-view) at add time to build the bundle
   *  payload (pV2-ADDONS-02). Read-only view onto the internally-owned list. */
  readonly extras = this.added.asReadonly();

  /** A LOCKED extra priced in the SAME unit as the parent (e.g. both per-guest) tracks the parent's
   *  qty — raise the guest count and the mandatory wine/tea rise with it (Liam 2026-12-03). Scoped to
   *  optional-add-on lines (not bundle parts) with a matching unit; the guard keeps it loop-free. */
  private readonly _scaleLockedExtras = effect(() => {
    const list = this.added();
    const pUnit = this.parentLine()?.unit ?? null;
    if (!pUnit) return;
    const q = Math.max(1, Math.floor(this.parentQty()) || 1);
    const partKeys = new Set(this.bundleParts().map((b) => b.id ?? b.name));
    let changed = false;
    const next = list.map((x) => {
      const isAddon = !partKeys.has(x.id ?? x.name);
      if (x.lock && isAddon && x.unit === pUnit && x.qty !== q) { changed = true; return { ...x, qty: q }; }
      return x;
    });
    if (changed) this.added.set(next);
  });
  /** The chosen option's cover — the host swaps the hero image to it (as a variant does). */
  readonly imageChange = output<string | null>();

  /** The pickable GROUPS — Spaces, then optional Add-ons — each a labelled dropdown feeding the
   *  ONE cart. Excludes options already in the cart (adjust those with the row stepper); a group
   *  drops out when nothing's left to pick. Bundle parts auto-seed, not picked here. */
  protected readonly pickGroups = computed<{ key: 'space' | 'addon'; label: string; items: VariantChild[] }[]>(() => {
    const inCart = new Set(this.added().map((x) => x.id ?? x.name));
    const groups: { key: 'space' | 'addon'; label: string; items: VariantChild[] }[] = [];
    const sp = this.spaces().filter((a) => !inCart.has(a.id ?? a.name));
    if (sp.length) groups.push({ key: 'space', label: this.spacesLabel(), items: sp });
    const ad = this.addons().filter((a) => !inCart.has(a.id ?? a.name));
    if (ad.length) groups.push({ key: 'addon', label: this.label(), items: ad });
    return groups;
  });
  /** Per-group dropdown selection, keyed by group. */
  protected readonly picks = signal<Record<string, string>>({});
  protected pickOf(key: string): string { return this.picks()[key] ?? ''; }
  private sourceFor(key: string): VariantChild[] { return key === 'space' ? this.spaces() : this.addons(); }
  /** The chosen (not-yet-added) options across groups → the shared "What's included" preview. */
  protected readonly pickedDescriptions = computed<string[]>(() => {
    const out: string[] = [];
    for (const key of ['space', 'addon'] as const) {
      const v = this.picks()[key];
      if (!v) continue;
      const a = this.sourceFor(key).find((x) => (x.id ?? x.name) === v);
      if (a?.description) out.push(String(a.description));
    }
    return out;
  });

  /** pV2-STORE-SPACES-01 — the cart lines GROUPED by source (Spaces · Included · Add-ons), so a
   *  venue reads "Spaces / Extras" not one flat list (Liam 2026-12-01). The group is DERIVED from
   *  which input list each line belongs to, so the seed / add / in-project-edit paths all group
   *  identically with no extra state. Each line keeps its ORIGINAL `added()` index for qty/remove. */
  private groupKeyOf(row: AddedAddon): 'space' | 'bundle' | 'addon' {
    const k = row.id ?? row.name;
    if (this.spaces().some((s) => (s.id ?? s.name) === k)) return 'space';
    if (this.bundleParts().some((b) => (b.id ?? b.name) === k)) return 'bundle';
    return 'addon';
  }
  private groupLabelOf(key: string): string {
    return key === 'space' ? this.spacesLabel() : key === 'bundle' ? 'Included' : this.label();
  }
  protected readonly groupedAdded = computed<{ key: string; label: string; lines: { row: AddedAddon; i: number }[] }[]>(() => {
    const RANK: Record<string, number> = { space: 0, bundle: 1, addon: 2 };
    const map = new Map<string, { key: string; label: string; lines: { row: AddedAddon; i: number }[] }>();
    this.added().forEach((row, i) => {
      const key = this.groupKeyOf(row);
      let g = map.get(key);
      if (!g) { g = { key, label: this.groupLabelOf(key), lines: [] }; map.set(key, g); }
      g.lines.push({ row, i });
    });
    return [...map.values()].sort((a, b) => (RANK[a.key] ?? 9) - (RANK[b.key] ?? 9));
  });
  /** Sub-headers earn their keep when the cart has more than one SECTION — the parent item
   *  counts as one (so a Tipi "parent + Add-on" cart labels its extras), plus each added group.
   *  A lone section (just a parent, or a single add-on group) stays flat. */
  protected readonly showGroupHeaders = computed(() => (this.parentLine() ? 1 : 0) + this.groupedAdded().length > 1);
  /** The bundle Total — the parent (cost × its qty) plus every add-on (cost × qty). Reconciles
   *  to the single quote row (pV2-ADDONS-02). */
  /** pV2-STORE-QTY-TIME-01 — the periods multiplier: HOW LONG for a time parent, else 1. */
  protected readonly parentMult = computed(() =>
    this.parentIsTime() ? Math.max(1, Math.floor(this.parentPeriods()) || 1) : 1);
  /** The parent line's own subtotal — cost × HOW MANY × HOW LONG. */
  protected readonly parentCartSubtotal = computed(() => {
    const p = this.parentLine();
    return p ? p.cost * this.parentQty() * this.parentMult() : 0;
  });
  protected readonly total = computed(() => {
    const parentCost = this.parentCartSubtotal();
    const mult = this.parentMult();
    const timed = this.parentIsTime();
    const parts = this.added().reduce((s, x) => {
      if (this.folded(x)) return s;
      const line = x.cost * x.qty;
      // A priced-from-parts time bundle has no fixed-price parent carrying the duration, so the
      // PARTS (the bundle's price) scale with it — "parts total × N weeks" (Liam 2026-12-10).
      return s + (timed && this.groupKeyOf(x) === 'bundle' ? line * mult : line);
    }, 0);
    return parentCost + parts + this.installAmount();
  });
  /** A bundle's price is the PARENT's price if it has one, else the sum of its children (Liam
   *  2026-12-03). So an INCLUDED bundle part folds into the set price — no price shown, £0 to the
   *  total — ONLY when the parent is priced; with no parent price the parts' prices show and sum.
   *  Lock is irrelevant here (it only fixes qty). Optional EXTRAS (included=false) always count. */
  protected folded(x: AddedAddon): boolean { return !!x.included && (this.parentLine()?.cost ?? 0) > 0; }

  /** Is the install row showing? Opted in AND the item has an install fee. */
  protected readonly installActive = computed(() => this.installOn() && (this.installCost() ?? 0) > 0);
  /** The live install amount (Liam 2026-11-30). A PERCENTAGE install is a live % of the PARENT
   *  subtotal (variant-resolved cost × its qty) — recomputed as qty/variant change, like the
   *  contingency row; it does NOT include the add-ons. A fixed fee is flat per order, else × the
   *  parent qty. 0 when not opted in. */
  protected readonly installAmount = computed(() => {
    if (!this.installActive()) return 0;
    const cost = this.installCost() ?? 0;
    const p = this.parentLine();
    const parentSubtotal = p ? p.cost * this.parentQty() : 0;
    if (this.installUnit() === 'percentage') return (parentSubtotal * cost) / 100;
    if (this.installUnit() === 'per_order') return cost;
    return cost * this.parentQty();
  });
  /** The install row's label — a percentage shows its rate ("Installation · 20%"). */
  protected installLabel(): string {
    return this.installUnit() === 'percentage' ? `Installation · ${this.installCost()}%` : 'Installation';
  }

  protected unitOf(a: { unit?: string | null; timeUnit?: string | null; serves?: number | null; attributes?: { capacity?: number | null } | null }): string {
    return unitLabelFor(a?.unit, a?.timeUnit, a?.serves, a?.attributes?.capacity);
  }
  /** The count-unit shown after the qty for a time-based line ("3 Weeks"); '' otherwise. */
  protected qtyUnit(a: { unit?: string | null; timeUnit?: string | null }): string {
    if (a?.unit !== 'time' || !a?.timeUnit) return '';
    // pV2-STORE-HIRE-UNIT-01 — 'standard' is a flat hire, not a countable period: its
    // window shows via parentHireLabel, so no "Standards" count word here (Liam 2026-12-10).
    if (a.timeUnit === 'standard') return '';
    const w = String(a.timeUnit).replace(/_/g, ' ');
    const plural = /s$/i.test(w) ? w : w + 's';
    return plural.charAt(0).toUpperCase() + plural.slice(1);
  }
  /** The parent row's unit word: a standard hire shows its window ("1 to 3 days"), or
   *  "hire"/"hires" when the supplier set none; every other unit uses qtyUnit. */
  protected parentQtyUnit(a: { unit?: string | null; timeUnit?: string | null }): string {
    if (a?.unit === 'time' && a?.timeUnit === 'standard') {
      return this.parentHireLabel() || (this.parentQty() === 1 ? 'hire' : 'hires');
    }
    return this.qtyUnit(a);
  }
  /** Dropdown selection for a group — swap the hero to the chosen option's cover (parity with variants). */
  protected onPickGroup(key: string, val: string): void {
    this.picks.update((m) => ({ ...m, [key]: val }));
    const a = this.sourceFor(key).find((x) => (x.id ?? x.name) === val) ?? null;
    this.imageChange.emit(this.cover(a));
  }
  private cover(a: VariantChild | null): string | null {
    const imgs = Array.isArray(a?.images) ? a!.images : [];
    return (imgs.find((i) => i?.is_hero)?.url ?? imgs[0]?.url) ?? null;
  }
  /** Add a group's pick. If already in the cart, bump its qty (+1) instead of stacking a
   *  duplicate — standard cart behaviour, shared across every pick group (Liam 2026-11-28). */
  protected addGroup(key: string): void {
    const val = this.pickOf(key);
    const a = this.sourceFor(key).find((x) => (x.id ?? x.name) === val);
    if (!a) return;
    const k = a.id ?? a.name;
    const i = this.added().findIndex((x) => !x.included && (x.id ?? x.name) === k);
    if (i >= 0) {
      // A locked extra is fixed at its authored qty — re-picking it doesn't bump (Liam 2026-12-03).
      if (!this.added()[i].lock) {
        this.added.update((list) => list.map((x, idx) => (idx === i ? { ...x, qty: x.qty + 1 } : x)));
      }
    } else {
      // Seed the quantity (Liam 2026-12-03): a PER-GUEST extra matches the guest count (parentQty)
      // so it scales with the party — pick Wine Pairing on a dinner-for-30 and it lands at 30, then
      // the shopper can adjust. Otherwise the supplier's authored Qty. Lock fixes it either way.
      const locked = a.attributes?.lock === true;
      const authored = Number(a.attributes?.qty);
      const seedQty = !locked && a.unit === 'per_guest'
        ? Math.max(1, Math.floor(this.parentQty()) || 1)
        : (Number.isFinite(authored) && authored > 0 ? Math.floor(authored) : 1);
      this.added.update((list) => [
        ...list,
        {
          id: a.id, name: a.name, cost: Number(a.cost) || 0, unit: a.unit ?? null, timeUnit: a.timeUnit ?? null,
          qty: seedQty,
          lock: locked,
        },
      ]);
    }
    this.picks.update((m) => ({ ...m, [key]: '' }));
  }
  protected setQty(i: number, q: number): void {
    const row = this.added()[i];
    if (!row || this.folded(row)) return; // folded = bundle has a fixed price → qty is fixed (Liam 2026-12-10)
    // Included (bundle) parts dial to 0 (can't remove, but can be skipped); optional add-ons ≥ 1.
    const floor = row.included ? 0 : 1;
    const n = Math.max(floor, Math.floor(Number(q)) || 0);
    this.added.update((list) => list.map((x, idx) => (idx === i ? { ...x, qty: n } : x)));
  }
  protected removeAt(i: number): void {
    if (this.added()[i]?.included) return; // bundle part — can't be removed (dial to 0 to skip)
    this.added.update((list) => list.filter((_, x) => x !== i));
  }
}
