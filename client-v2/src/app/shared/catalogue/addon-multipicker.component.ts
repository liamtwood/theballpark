import { ChangeDetectionStrategy, Component, computed, input, linkedSignal, model, output, signal } from '@angular/core';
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
  /** pV2-ADDONS-02 — a bundle part auto-included at its authored qty; locked = the buyer can't
   *  change its qty or remove it (it comes with the bundle). Undefined for a buyer-picked extra. */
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
      @if (pickableAddons().length) {
        <span class="bp-addon-pick__label">{{ label() }}</span>
        <div class="bp-addon-pick__row">
          <select class="bp-input-field bp-addon-pick__select" [value]="pick()" (change)="onPick($any($event.target).value)">
            <option value="">Choose a {{ labelLower() }}…</option>
            @for (a of pickableAddons(); track a.id ?? a.name) {
              <option [value]="a.id ?? a.name">{{ a.name }}@if (a.cost) { — {{ a.cost | currency: 'GBP' : 'symbol' : '1.0-0' }}@if (unitOf(a); as u) {&nbsp;{{ u }}}}</option>
            }
          </select>
          <button type="button" class="bp-btn--secondary bp-addon-pick__add" [disabled]="!pick()" (click)="add()">
            <lucide-icon name="plus" [size]="15" /> Add
          </button>
        </div>

        <!-- Preview the chosen option's "What's included" before adding (its image swaps the
             hero via imageChange) — the SAME component the variant picker uses. -->
        <app-whats-included [descriptions]="pickedDescriptions()" />
      }

      @if (added().length || parentLine()) {
        <!-- The item CART (pV2-ADDONS-02, Liam 2026-11-28): the PARENT item is the first row —
             its own qty stepper (the package qty) + accent price — then the add-ons, then the
             bundle Total. Opening an in-project item seeds the add-ons from its current bundle
             (the initial input). Parent isn't removable (close to not add); add-ons are. -->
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
                <app-qty-input class="bp-addon-pick__qty" [value]="parentQty()" [label]="p.name" (qtyCommit)="parentQty.set($event)" />
                <span class="bp-addon-pick__qtyunit">{{ qtyUnit(p) }}</span>
                <span class="bp-addon-pick__price text-accent">{{ p.cost * parentQty() | currency: 'GBP' : 'symbol' : '1.0-0' }}</span>
                <span class="bp-addon-pick__rm-spacer"></span>
              </div>
            } @else {
              <!-- £0 PACKAGE container: no qty / price of its own (the counts live on the add-ons);
                   just a header over its lines (Liam 2026-11-28). -->
              <div class="bp-addon-pick__pkghead">{{ p.name }}</div>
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
          @for (x of added(); track $index) {
            <div class="bp-addon-pick__item">
              <span class="bp-addon-pick__nameblock">
                <span class="bp-addon-pick__name">{{ x.name }}</span>
                <!-- Show the per-unit rate when the part is priced (so an open bundle reads
                     "£95 each"); a £0 inclusion under a fixed package price shows no rate. -->
                @if (x.cost) {
                  <span class="bp-addon-pick__rate">{{ x.cost | currency: 'GBP' : 'symbol' : '1.0-0' }} {{ unitOf(x) }}</span>
                }
              </span>
              <!-- Included (locked) parts can't be removed but dial to 0 (min 0); optional
                   add-ons are a normal stepper (min 1) + remove (Liam 2026-11-30). -->
              <app-qty-input class="bp-addon-pick__qty" [value]="x.qty" [min]="x.lock ? 0 : 1" [label]="x.name" (qtyCommit)="setQty($index, $event)" />
              <span class="bp-addon-pick__qtyunit">{{ qtyUnit(x) }}</span>
              <span class="bp-addon-pick__price">{{ x.cost * x.qty | currency: 'GBP' : 'symbol' : '1.0-0' }}</span>
              @if (x.lock) {
                <span class="bp-addon-pick__rm" aria-label="Included — can't remove; set to 0 to skip" title="Included — can't remove; set to 0 to skip"><lucide-icon name="lock" [size]="14" /></span>
              } @else {
                <button type="button" class="bp-addon-pick__rm" (click)="removeAt($index)" aria-label="Remove"><lucide-icon name="trash-2" [size]="15" /></button>
              }
            </div>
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
      .bp-addon-pick__qtyunit { flex: none; width: 3.25rem; font-size: var(--text-sm); color: var(--color-text-secondary); }
      .bp-addon-pick__price { width: 5.5rem; flex: none; text-align: right; font-weight: 600; font-variant-numeric: tabular-nums; }
      .bp-addon-pick__rm, .bp-addon-pick__rm-spacer { width: 1.75rem; flex: none; }
      .bp-addon-pick__rm { display: inline-flex; align-items: center; justify-content: center; color: var(--color-text-muted); cursor: pointer; }
      .bp-addon-pick__rm:hover { color: var(--color-danger, #dc2626); }
      .bp-addon-pick__total { margin-top: 0.2rem; padding-top: 0.5rem; border-top: 1px solid var(--color-border-hairline); }
    `,
  ],
})
export class AddonMultipickerComponent {
  readonly addons = input<VariantChild[]>([]);
  readonly label = input<string>('Add-on');
  /** The item's CURRENT bundle (pV2-ADDONS-02 full edit) — seeds the staged list when the
   *  quick-view is editing an in-project line. Empty = a fresh add (start with no extras). */
  readonly initial = input<AddedAddon[]>([]);
  /** pV2-ADDONS-02 — BUNDLE mode: the parts come WITH the item, so auto-include every add-on in
   *  the cart at its authored qty (not an empty optional pick). Locked parts can't be changed or
   *  removed. Only seeds a fresh open (empty `initial`); editing an in-project bundle uses its
   *  saved set. The host passes this when the item's sell-mode is 'bundle'. */
  readonly autoInclude = input<boolean>(false);
  /** The PARENT item, shown as the first (non-removable) cart row so the cart reads the full
   *  bundle and its Total reconciles to the one quote row (Liam 2026-11-28). cost = per-unit.
   *  Null = no parent context (plain add-on list). */
  readonly parentLine = input<{ name: string; cost: number; unit?: string | null; timeUnit?: string | null; serves?: number | null } | null>(null);
  /** The parent's qty — two-way so the host (quick-view) owns it for the add/update payload.
   *  Lives in the cart's parent row now (the footer qty stepper moved here). */
  readonly parentQty = model<number>(1);
  /** Optional-services install (Liam 2026-11-30): the parent item's install fee + basis, and
   *  whether the buyer opted in. When on, the cart shows a live install ROW. */
  readonly installCost = input<number | null>(null);
  readonly installUnit = input<string | null>(null);
  readonly installOn = input<boolean>(false);
  /** The staged add-on lines — owned here; re-seeds from `initial` whenever the item (its
   *  `addons`) changes, so a previous item's picks never leak into the next (pV2-ADDONS-02). */
  protected readonly added = linkedSignal<AddedAddon[]>(() => {
    const init = this.initial();
    // Editing an in-project bundle → its saved set wins.
    if (init.length) return init.map((x) => ({ ...x }));
    // INCLUDED items (lock=true) auto-show at their authored qty — which can be 0 for an
    // "open bundle" the buyer fills in; they can't be removed but dial to 0 (Liam 2026-11-30).
    // OPTIONAL add-ons (unlocked) start out and are picked from the dropdown. Driven by the
    // lock flag, not a bundle flag — any item can have both included parts + optional extras.
    return this.addons()
      .filter((a) => a.attributes?.lock === true)
      .map((a) => {
        const q = Number(a.attributes?.qty);
        return {
          id: a.id, name: a.name, cost: Number(a.cost) || 0, unit: a.unit ?? null, timeUnit: a.timeUnit ?? null,
          qty: Number.isFinite(q) ? Math.max(0, Math.floor(q)) : 1, lock: true,
        };
      });
  });
  /** The staged extras, read by the host (quick-view) at add time to build the bundle
   *  payload (pV2-ADDONS-02). Read-only view onto the internally-owned list. */
  readonly extras = this.added.asReadonly();
  /** The chosen option's cover — the host swaps the hero image to it (as a variant does). */
  readonly imageChange = output<string | null>();

  /** Dropdown options = the add-ons a buyer can still PICK: exclude ones already in the cart
   *  (adjust those with the row stepper) and locked parts (fixed in the bundle). When nothing is
   *  left to pick the whole picker row hides (gated on length) — Liam 2026-11-28. */
  protected readonly pickableAddons = computed<VariantChild[]>(() => {
    const inCart = new Set(this.added().map((x) => x.id ?? x.name));
    return this.addons().filter((a) => a.attributes?.lock !== true && !inCart.has(a.id ?? a.name));
  });
  protected readonly pick = signal<string>('');
  /** The option currently chosen in the dropdown (for the description + image preview). */
  protected readonly pickedAddon = computed<VariantChild | null>(() => this.addons().find((a) => (a.id ?? a.name) === this.pick()) ?? null);
  /** The chosen option's description(s) for the shared "What's included" block. */
  protected readonly pickedDescriptions = computed<string[]>(() => {
    const d = this.pickedAddon()?.description;
    return d ? [String(d)] : [];
  });
  protected readonly labelLower = computed(() => this.label().toLowerCase());
  /** The bundle Total — the parent (cost × its qty) plus every add-on (cost × qty). Reconciles
   *  to the single quote row (pV2-ADDONS-02). */
  protected readonly total = computed(() => {
    const p = this.parentLine();
    const parentCost = p ? p.cost * this.parentQty() : 0;
    return parentCost + this.added().reduce((s, x) => s + x.cost * x.qty, 0) + this.installAmount();
  });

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
    const w = String(a.timeUnit).replace(/_/g, ' ');
    const plural = /s$/i.test(w) ? w : w + 's';
    return plural.charAt(0).toUpperCase() + plural.slice(1);
  }
  /** Dropdown selection — swap the hero to the chosen option's cover (parity with variants). */
  protected onPick(val: string): void {
    this.pick.set(val);
    this.imageChange.emit(this.cover(this.pickedAddon()));
  }
  private cover(a: VariantChild | null): string | null {
    const imgs = Array.isArray(a?.images) ? a!.images : [];
    return (imgs.find((i) => i?.is_hero)?.url ?? imgs[0]?.url) ?? null;
  }
  /** Add the dropdown's pick. If that item is ALREADY in the cart, bump its qty (+1) instead of
   *  stacking a confusing duplicate line — standard cart behaviour, and shared across every item
   *  style since they all use this picker (Liam 2026-11-28). A locked line is never merged into
   *  (it's fixed) — but locked items aren't offered in the dropdown anyway. */
  protected add(): void {
    const key = this.pick();
    const a = this.addons().find((x) => (x.id ?? x.name) === key);
    if (!a) return;
    const i = this.added().findIndex((x) => !x.lock && (x.id ?? x.name) === key);
    if (i >= 0) {
      this.added.update((list) => list.map((x, idx) => (idx === i ? { ...x, qty: x.qty + 1 } : x)));
    } else {
      this.added.update((list) => [
        ...list,
        { id: a.id, name: a.name, cost: Number(a.cost) || 0, unit: a.unit ?? null, timeUnit: a.timeUnit ?? null, qty: 1 },
      ]);
    }
    this.pick.set('');
  }
  protected setQty(i: number, q: number): void {
    // Included (locked) parts dial to 0 (can't remove, but can be skipped); optional add-ons ≥ 1.
    const floor = this.added()[i]?.lock ? 0 : 1;
    const n = Math.max(floor, Math.floor(Number(q)) || 0);
    this.added.update((list) => list.map((x, idx) => (idx === i ? { ...x, qty: n } : x)));
  }
  protected removeAt(i: number): void {
    if (this.added()[i]?.lock) return; // locked part — can't be removed
    this.added.update((list) => list.filter((_, x) => x !== i));
  }
}
