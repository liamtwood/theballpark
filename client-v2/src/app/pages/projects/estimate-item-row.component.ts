import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { QuoteLine } from '../../core/projects/project.types';
import { QtyInputComponent } from './qty-input.component';
import { editable, hasInstall, isDeclined, isInstalled, lineCost, unitPlain, unitPrice } from './quote-line.util';
import { unitLabelFor } from '../../shared/catalogue/variants.util';
import { lineDisplayCode, needsYou } from '../../core/status/line-display-status';
import { StatusPillComponent } from '../../shared/status-pill/status-pill.component';

/** pV2-CART-01 — one quote line row (thumb + name/status + cost·unit +
 *  Installed? + qty + line total + trash/lock). Read-only once out for quote.
 *  Extracted from project-estimate (audit M1). */
@Component({
  selector: 'app-estimate-item-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CurrencyPipe, LucideAngularModule, QtyInputComponent, StatusPillComponent],
  // One row = the shared estimate grid (ITEM | QTY | COSTED BY | QUICK VIEW |
  // BALLPARK | trash), aligned to the column-header row in project-estimate via
  // the same .bp-estimate-grid template. Full-width with only a BOTTOM hairline
  // divider — no side border, no per-row card (Liam, 2026-10-15).
  host: {
    class: 'bp-estimate-grid border-b border-hairline px-3 py-3',
    '[class.bp-eir--selected]': 'selected()',
    // Declined/cancelled lines dim — they stay on the Final Quote for the
    // record but are excluded from every total (pV2-INBOX-05).
    '[class.opacity-55]': 'isDeclined()',
  },
  // Only the image + name + Quick view open the item preview (Liam QC) — the row
  // carries interactive controls (qty, Installed?, remove), so a whole-row click
  // kept opening the preview by accident.
  template: `
    <!-- ITEM — thumb + name (+ Custom/status/variant) + per-unit price + install -->
    <div class="flex min-w-0 items-start gap-3">
      @if (line().imageUrl) {
        <img [src]="line().imageUrl" alt="" role="button" tabindex="0" [attr.aria-label]="'View ' + line().name"
             class="h-14 w-14 shrink-0 cursor-pointer rounded-[var(--radius-card)] object-cover"
             (click)="select.emit()" (keydown.enter)="select.emit()" />
      } @else {
        <span class="bp-icon-block h-14 w-14 shrink-0 cursor-pointer" role="button" tabindex="0" [attr.aria-label]="'View ' + line().name"
              (click)="select.emit()" (keydown.enter)="select.emit()"><lucide-icon name="store" [size]="20" /></span>
      }
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <span class="bp-list-title cursor-pointer truncate hover:underline" role="button" tabindex="0"
                (click)="select.emit()" (keydown.enter)="select.emit()">{{ line().name }}</span>
          @if (line().isCustom) {
            <span class="bp-pill bp-pill--muted shrink-0" title="Custom line — no catalogue backing until a supplier quotes it">Custom</span>
          }
          <!-- Send-status only for lines that actually go to a supplier. An
               agent's own custom line (no supplier) never gets sent. -->
          @if (isFinal() && line().supplierId) {
            <app-status-pill list="line_display_status" [code]="code()" [strong]="needsYou()" />
          }
        </div>
        <!-- pV2-STORE-VARIANTS-UPCHARGE-01 — the chosen variant ("Ivory · Bedazzled"). -->
        @if (line().variant?.label) {
          <div class="bp-meta mt-0.5 truncate text-secondary"><lucide-icon name="layers" [size]="12" class="mr-1 inline align-[-1px]" />{{ line().variant!.label }}</div>
        }
        <!-- D13 (Liam 2026-11-30): the per-unit rate moved OUT of the name stack and now
             stacks under its unit's column (QTY for count units, TIME for time). The
             install control moved to its own INSTALLED column. The name area is just
             name + status + variant + the add-on hint. -->
        <!-- pV2-ADDONS-02 — the Ballpark figure is the BUNDLE total; this hint says so (the
             itemised add-ons live in the quick-view cart). -->
        @if (addonCount() > 0) {
          <div class="bp-meta mt-0.5 truncate text-secondary"><lucide-icon name="plus" [size]="12" class="mr-1 inline align-[-1px]" />includes {{ addonCount() }} add-on{{ addonCount() === 1 ? '' : 's' }}</div>
        }
      </div>
    </div>

    <!-- QTY — the container count ("how many"). A package's counts live on its add-ons,
         so its cell is empty. pV2-STORE-QTY-TIME-01: a TIME line now also has an editable
         count here (how many items), and its duration lives separately in the TIME cell.
         The rate stacks here for count units; for a time line it stacks under TIME. -->
    @if (isPackage()) {
      <span></span>
    } @else {
      <div class="flex min-w-0 flex-col items-start gap-1">
        @if (canEdit()) {
          <!-- Stop clicks in the qty control from bubbling to the row's select
               (which opens the item preview) — you're editing qty, not opening. -->
          <app-qty-input [value]="line().quantity" [label]="line().name ?? 'item'"
                         (click)="$event.stopPropagation()" (qtyCommit)="qtyChange.emit($event)" />
        } @else {
          <span class="bp-body-small text-secondary" title="Out for quote — change it in the inbox">× {{ line().quantity }}</span>
        }
        @if (!isTime() && displayUnit() > 0) {
          <span class="bp-meta truncate text-secondary">{{ displayUnit() | currency: cur() : 'symbol' : rateDigits() }}@if (unitLabel(); as u) {&nbsp;{{ u }}}</span>
        }
      </div>
    }

    <!-- TIME — a persistent column: valued only when the BASE unit is time. Holds the
         editable DURATION (periods) + its per-time rate; blank for count units.
         pV2-STORE-QTY-TIME-01 — the duration is now its own field (periods), independent
         of the QTY count; the TIME stepper writes periods via periodsChange. -->
    @if (!isPackage() && isTime()) {
      <div class="flex min-w-0 flex-col items-start gap-1">
        @if (canEdit()) {
          <app-qty-input [value]="line().periods ?? 1" [label]="(line().name ?? 'item') + ' duration'"
                         (click)="$event.stopPropagation()" (qtyCommit)="periodsChange.emit($event)" />
        } @else {
          <span class="bp-body-small text-secondary" title="Out for quote — change it in the inbox">{{ line().periods ?? 1 }}</span>
        }
        <span class="bp-meta text-secondary">{{ timeUnitLabel() }}</span>
        @if (displayUnit() > 0) {
          <span class="bp-meta truncate text-secondary">{{ displayUnit() | currency: cur() : 'symbol' : rateDigits() }}@if (unitLabel(); as u) {&nbsp;{{ u }}}</span>
        }
      </div>
    } @else {
      <span></span>
    }

    <!-- INSTALLED — its own column (D13): the toggle + the install fee stacked beneath
         it. Only when the line carries an install price; blank otherwise. -->
    @if (canInstall()) {
      <label class="flex min-w-0 flex-col items-start gap-1" [class.opacity-40]="!canEdit()"
             [title]="installed() ? 'Installation included' : 'Add installation'">
        <input type="checkbox" class="bp-check" [checked]="installed()" [disabled]="!canEdit()"
               (change)="installToggle.emit()" (click)="$event.stopPropagation()" />
        <span class="bp-meta truncate text-secondary">
          @if (line().installUnit === 'percentage') {
            {{ line().installCost }}%
          } @else {
            {{ line().installCost | currency: cur() : 'symbol' : '1.0-2' }}@if (line().installUnit === 'per_order') {&nbsp;/ order} @else {&nbsp;/ {{ unitText() }}}
          }
        </span>
      </label>
    } @else {
      <span></span>
    }

    <!-- COSTED BY — the supplier (catalogue owner); custom lines have none. -->
    <span class="bp-meta min-w-0 truncate text-secondary" [title]="line().supplierName ?? ''">{{ line().supplierName || (line().isCustom ? '—' : 'Supplier') }}</span>

    <!-- BALLPARK — the line total. -->
    <span class="bp-body-small tabular-nums text-secondary" [class.line-through]="isDeclined()" [class.text-muted]="isDeclined()"
          [title]="isDeclined() ? 'Declined — not included in the total' : ''">{{ displayCost() | currency: cur() : 'symbol' : '1.0-0' }}</span>

    <!-- trash / lock -->
    @if (canEdit()) {
      <button type="button" class="justify-self-start rounded-md p-1 text-muted transition-colors hover:text-danger"
              (click)="$event.stopPropagation(); remove.emit()" [attr.aria-label]="'Remove ' + line().name" title="Remove item">
        <lucide-icon name="trash-2" [size]="15" />
      </button>
    } @else {
      <span class="justify-self-start p-1 text-muted" title="Out for quote — locked"><lucide-icon name="lock" [size]="14" /></span>
    }
  `,
  styles: [
    `
      /* Borderless row: a left accent bar marks the selected line (no full
         border/ring now that the rows are divider-separated). */
      :host(.bp-eir--selected) {
        box-shadow: inset 3px 0 0 var(--theme-accent);
      }
    `,
  ],
})
export class EstimateItemRowComponent {
  readonly line = input.required<QuoteLine>();
  /** pV2-ADDONS-02 — the raw (un-marked-up) cost of this line's add-on bundle, folded into
   *  the Ballpark figure so the one row shows the bundle total (the add-ons don't get their
   *  own sub-rows — the detail lives in the quick-view cart). 0 when there are no add-ons. */
  readonly extrasTotal = input<number>(0);
  /** How many add-ons are bundled under this line — drives the "includes N add-on(s)" hint. */
  readonly addonCount = input<number>(0);
  /** Display markup (1 + margin%) — hard-cost lines show the marked-up price the
   *  client sees; the raw supplier price stays in the inbox. Fees pass 1. */
  readonly markup = input<number>(1);
  readonly isFinal = input<boolean>(false);
  readonly selected = input<boolean>(false);
  readonly cur = input.required<string>();
  readonly select = output<void>();
  readonly qtyChange = output<number>();
  /** pV2-STORE-QTY-TIME-01 — HOW LONG: the TIME stepper emits the new duration (periods). */
  readonly periodsChange = output<number>();
  readonly installToggle = output<void>();
  readonly remove = output<void>();
  readonly options = output<void>();

  protected readonly canEdit = computed(() => editable(this.line()));
  protected readonly canInstall = computed(() => hasInstall(this.line()));
  protected readonly installed = computed(() => isInstalled(this.line()));
  protected readonly cost = computed(() => lineCost(this.line()) + this.extrasTotal());
  /** A "package" line — a priceless container whose cost lives entirely on its add-ons
   *  (pV2-ADDONS-02, Liam 2026-11-28). Its own qty + rate are meaningless (£0 × n = £0), so
   *  they're hidden; the Ballpark figure is the add-on roll-up, and the counts live on the
   *  add-on lines in the cart. */
  protected readonly isPackage = computed(() => unitPrice(this.line()) === 0 && this.addonCount() > 0);
  /** Marked-up unit price + line total for display (raw × markup). Unit uses the
   *  volume-tier price at the current qty (BE-00105) so unit × qty reconciles
   *  with the displayed line total. */
  protected displayUnit(): number { return unitPrice(this.line()) * this.markup(); }
  protected displayCost(): number { return this.cost() * this.markup(); }
  protected readonly isDeclined = computed(() => isDeclined(this.line()));
  protected code(): string { return lineDisplayCode(this.line(), 'buyer'); }
  /** Bold the pill when the line is on the agency (the supplier sent last) — Liam 2026-10-30. */
  protected needsYou(): boolean { return needsYou(this.line(), 'buyer'); }
  protected unitText(): string { return unitPlain(this.line().unit); }
  /** A time-based line (unit 'time') — HOW MANY lives in QTY (quantity) and HOW LONG
   *  in TIME (periods); the TIME stepper edits periods (pV2-STORE-QTY-TIME-01). */
  protected readonly isTime = computed(() => this.line().unit === 'time');
  /** The duration unit, pluralised off the current DURATION (periods) — "week" /
   *  "weeks", "night" / "nights" (item_time_unit values pluralise with a plain +s). */
  protected timeUnitLabel(): string {
    const tu = this.line().timeUnit || 'period';
    return (this.line().periods ?? 1) === 1 ? tu : `${tu}s`;
  }
  /** The per-unit rate suffix — the SHARED label ("per week", "per guest", "" for each), so
   *  'time' resolves to its timeUnit (not the raw "time") and per_guest reads once, not
   *  "per per guest" (Liam 2026-11-28). */
  protected unitLabel(): string {
    const l = this.line();
    return unitLabelFor(l.unit, l.timeUnit, l.serves, (l.attributes as { capacity?: number } | null)?.capacity ?? null);
  }
  /** 2 decimals only when the rate is fractional ("£27.40 per guest", "£1,800 per week") —
   *  avoids "£1,800.00" on round rates while keeping the pence on a per-guest rate. */
  protected rateDigits(): string {
    const v = this.displayUnit();
    return Math.abs(v - Math.round(v)) < 0.005 ? '1.0-0' : '1.2-2';
  }
}
