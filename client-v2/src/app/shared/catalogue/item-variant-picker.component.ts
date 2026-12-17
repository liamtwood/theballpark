import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { VariantMatrix, VariantValue, variantMatrixFor, normalizeVariants, computeUnitPrice, minUnitPrice, hasPricing, selectedImage, selectedDescriptions } from './variants.util';
import { WhatsIncludedComponent } from './whats-included.component';
import { AutofocusDirective } from '../autofocus.directive';

/** The resolved selection emitted to the host (for add-to-quote wiring). */
export interface VariantSelection { values: Record<string, string>; price: number; }

/** pV2-STORE-VARIANTS-UPCHARGE-01 — the configurator for a variant product. Reads
 *  `attributes.variants` (upcharge shape via normalizeVariants — legacy combos still
 *  read), renders one selector row per dimension, and computes the configured unit
 *  price = base + Σ(selected upcharges). Volume pricing (a qty-based % discount) is a
 *  SEPARATE mechanism applied at the quote line, so it never collides here. Each chip
 *  shows its "+£" on hover. Emits the resolved selection + configured price. Renders
 *  nothing when the item has no dimensions. */
@Component({
  selector: 'app-item-variant-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CurrencyPipe, FormsModule, LucideAngularModule, WhatsIncludedComponent, AutofocusDirective],
  template: `
    @if (dimensions().length) {
      <div class="bp-variant-picker">
        @for (d of dimensions(); track d.name) {
          <div class="bp-variant-row">
            @if (showDimLabels()) { <span class="bp-variant-row__label">{{ d.name }}</span> }
            @if (presentation() === 'picklist') {
              <!-- pV2-STORE-PACKAGES-01 — picklist presentation (packages_meta). -->
              <select class="bp-input-field bp-variant-select" (change)="choose(d.name, $any($event.target).value)">
                <!-- Placeholder first so the buyer sees the BASE item cover before picking (Liam). -->
                <option value="" [selected]="!selected()[d.name]">Select {{ d.name }}</option>
                @for (v of d.values; track v.value) {
                  <option [value]="v.value" [selected]="selected()[d.name] === v.value">{{ v.value }}@if (valuePrice(v); as vp) { — {{ vp }}@if (v.unitLabel) {&nbsp;{{ v.unitLabel }}}}</option>
                }
              </select>
            } @else {
              <div class="bp-variant-row__opts">
                @for (v of d.values; track v.value) {
                  @if (editable()) {
                    <!-- Owner Quick Edit: the chip is a <div> (not a button) so inputs can live
                         inside it. Clicking the chip SELECTS it AND enters edit — name + price go
                         blue. Switching to another chip, Enter, or the ✓ saves via the host
                         (optionEdit) → saveVariants and returns to the parent view; clicking the
                         description/photos keeps the edit open. No pencil: select == edit (Liam 2026-12-15). -->
                    <div
                      class="bp-variant-chip bp-variant-chip--edit"
                      [class.bp-variant-chip--on]="selected()[d.name] === v.value"
                      [class.bp-variant-chip--editing]="editingValue() === v.value"
                      [style.--vc]="v.color || 'var(--theme-accent)'"
                      (click)="editingValue() === v.value ? null : startEdit(d.name, v)"
                    >
                      @if (selected()[d.name] === v.value && editingValue() !== v.value) {
                        <lucide-icon class="bp-variant-chip__tick" name="check" [size]="15" />
                      }
                      @if (editingValue() === v.value) {
                        <input class="bp-variant-chip__edit" appAutofocus [ngModel]="nameBuf()" (ngModelChange)="nameBuf.set($event)"
                               (click)="$event.stopPropagation()" (keydown.enter)="commitEdit()" (keydown.escape)="cancelEdit()" aria-label="Option name" />
                        <span class="bp-variant-chip__price">£<input class="bp-variant-chip__edit bp-variant-chip__edit--price" inputmode="decimal" [ngModel]="priceBuf()" (ngModelChange)="priceBuf.set($event)"
                              (click)="$event.stopPropagation()" (keydown.enter)="commitEdit()" (keydown.escape)="cancelEdit()" aria-label="Option price" /></span>
                        <button type="button" class="bp-variant-chip__editbtn bp-variant-chip__editbtn--del" (click)="requestDelete($event, v.value)" aria-label="Delete option"><lucide-icon name="trash-2" [size]="12" /></button>
                        <button type="button" class="bp-variant-chip__editbtn bp-variant-chip__editbtn--done" (click)="commitEdit($event)" aria-label="Done editing option"><lucide-icon name="check" [size]="13" /></button>
                      } @else {
                        <span class="bp-variant-chip__name">{{ v.value }}</span>
                        @if (valuePrice(v); as vp) {
                          <span class="bp-variant-chip__price">{{ vp }}@if (v.unitLabel) { <span class="bp-variant-chip__unit">&nbsp;{{ v.unitLabel }}</span>}</span>
                        } @else {
                          <span class="bp-variant-chip__price text-muted">Set price</span>
                        }
                      }
                    </div>
                  } @else {
                    <button
                      type="button"
                      class="bp-variant-chip"
                      [class.bp-variant-chip--on]="selected()[d.name] === v.value"
                      [style.--vc]="v.color || 'var(--theme-accent)'"
                      (click)="pick(d.name, v.value)"
                    >
                      @if (selected()[d.name] === v.value) {
                        <lucide-icon class="bp-variant-chip__tick" name="check" [size]="15" />
                      }
                      <span class="bp-variant-chip__name">{{ v.value }}</span>
                      @if (valuePrice(v); as vp) { <span class="bp-variant-chip__price">{{ vp }}@if (v.unitLabel) { <span class="bp-variant-chip__unit">&nbsp;{{ v.unitLabel }}</span>}</span> }
                    </button>
                  }
                }
                @if (editable()) {
                  <!-- Inline add: the draft chip (name + price blur-to-save) that the "+ Add option"
                       chip opens — select == edit, so adding mirrors editing (Liam 2026-12-15). -->
                  @if (editingValue() === NEW) {
                    <div class="bp-variant-chip bp-variant-chip--edit bp-variant-chip--editing">
                      <input class="bp-variant-chip__edit" appAutofocus [ngModel]="nameBuf()" (ngModelChange)="nameBuf.set($event)"
                             placeholder="Name" (keydown.enter)="commitEdit()" (keydown.escape)="cancelEdit()" aria-label="New option name" />
                      <span class="bp-variant-chip__price">£<input class="bp-variant-chip__edit bp-variant-chip__edit--price" inputmode="decimal" [ngModel]="priceBuf()" (ngModelChange)="priceBuf.set($event)"
                            (keydown.enter)="commitEdit()" (keydown.escape)="cancelEdit()" aria-label="New option price" /></span>
                      <button type="button" class="bp-variant-chip__editbtn bp-variant-chip__editbtn--done" (click)="commitEdit($event)" aria-label="Add option"><lucide-icon name="check" [size]="13" /></button>
                    </div>
                  } @else {
                    <button type="button" class="bp-variant-chip bp-variant-chip--add" (click)="addOption()" [attr.aria-label]="'Add ' + d.name">
                      <lucide-icon name="plus" [size]="13" /><span class="bp-variant-chip__name">Add {{ d.name }}</span>
                    </button>
                  }
                }
              </div>
            }
          </div>
        }

        <!-- pV2-STORE-VARIANT-DESC-01 — supporting copy for the picked value(s), under
             the choice boxes. Reveals on pick (mirrors the hero-image swap); markdown
             via the safe md pipe. Multi-dimension items stack one note per picked value
             (tracked by value). -->
        <!-- The owner Quick Edit renders its OWN editable "What's included" in place of this
             read-only copy (showWhatsIncluded=false), so the two never duplicate. -->
        @if (showWhatsIncluded()) {
          <app-whats-included [descriptions]="descriptionTexts()" />
        }

        <!-- Price line only when a choice can change the price (any non-zero upcharge),
             and only when the host hasn't taken over the price (Quick View shows it on
             the "Add to ballpark · £…" button instead, so showPrice is false there). -->
        @if (showPrice() && hasPricing()) {
          <div class="bp-variant-price">
            @if (allChosen()) {
              <span class="bp-price-large">{{ unitPrice() | currency: 'GBP' : 'symbol' : priceDigits(unitPrice()) }}</span>
            } @else {
              <span class="bp-price-large">From {{ minPrice() | currency: 'GBP' : 'symbol' : priceDigits(minPrice()) }}</span>
              <span class="bp-caption text-secondary">Choose all options for the exact price</span>
            }
          </div>
        }
      </div>
    }
  `,
  styles: [
    `
      .bp-variant-picker { display: flex; flex-direction: column; gap: 0.85rem; }
      .bp-variant-row { display: flex; flex-direction: column; gap: 0.4rem; }
      .bp-variant-row__label {
        font-size: var(--text-xs);
        font-weight: 600;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        color: var(--color-text-secondary);
      }
      .bp-variant-row__opts { display: flex; flex-wrap: wrap; gap: 0.5rem; }
      /* Editable chip (owner Quick Edit) — a <div>, clickable to select. A hover edit button sits
         bottom-right (clear of the price, bottom-left); clicking it turns name + price into blue
         inputs. Extra right padding keeps the button off the text. */
      .bp-variant-chip--edit { cursor: pointer; padding-right: 2rem; }
      /* Editing carries two buttons (delete + done), so widen the right gutter to clear both. */
      .bp-variant-chip--editing { cursor: default; padding-right: 3.7rem; }
      .bp-variant-chip__edit, .bp-variant-chip__edit:focus, .bp-variant-chip__edit:focus-visible {
        font: inherit; background: transparent; border: 0; border-radius: 0; padding: 0; margin: 0;
        outline: none; box-shadow: none; appearance: none; -webkit-appearance: none;
        color: #2563eb; -webkit-text-fill-color: #2563eb; caret-color: #2563eb;
        /* Size the name input to its text so a chip doesn't resize when it flips into edit
           (the display span hugs the text; a fixed width made it jump — Liam 2026-12-11). */
        field-sizing: content; min-width: 2ch; max-width: 14ch; }
      .bp-variant-chip__edit--price { width: 5ch; min-width: 5ch; }
      .bp-variant-chip__edit::-webkit-outer-spin-button, .bp-variant-chip__edit::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
      /* The hover edit / done button, bottom-right of the chip. */
      .bp-variant-chip__editbtn {
        position: absolute; right: 0.4rem; bottom: 0.4rem; display: inline-flex; align-items: center; justify-content: center;
        width: 1.4rem; height: 1.4rem; border-radius: 999px; border: 1px solid var(--color-border-hairline);
        background: var(--color-surface); color: var(--color-text-secondary); cursor: pointer;
        opacity: 0; transition: opacity 0.12s ease, color 0.12s ease, border-color 0.12s ease; }
      .bp-variant-chip--edit:hover .bp-variant-chip__editbtn { opacity: 0.7; }
      .bp-variant-chip__editbtn:hover { opacity: 1; color: var(--theme-accent); border-color: var(--theme-accent); }
      .bp-variant-chip__editbtn--done { opacity: 1; color: #2563eb; border-color: #2563eb; }
      /* Delete sits to the LEFT of done; red on hover. Always shown while editing (not hover-gated). */
      .bp-variant-chip__editbtn--del { right: 1.9rem; opacity: 1; }
      .bp-variant-chip__editbtn--del:hover { color: #dc2626; border-color: #dc2626; }
      /* "+ Add option" chip — a dashed, muted chip that opens a blank draft in edit mode. */
      .bp-variant-chip--add { border-style: dashed; cursor: pointer; display: inline-flex; align-items: center; gap: 0.3rem;
        color: var(--color-text-secondary); background: transparent; }
      .bp-variant-chip--add:hover { color: var(--theme-accent); border-color: var(--theme-accent); }
      /* .bp-variant-chip* now live in styles.css (shared with the item-edit Packages
         editor so authoring chips match buyer chips) — pV2-STORE-PACKAGES-01. */
      /* Custom chevron so the arrow has consistent breathing room (native select
         crowds it against the edge) — pV2-STORE-PACKAGES-01. */
      .bp-variant-select {
        max-width: 22rem;
        appearance: none;
        -webkit-appearance: none;
        padding-right: 2.5rem;
        background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg>");
        background-repeat: no-repeat;
        background-position: right 0.85rem center;
        background-size: 1rem;
      }
      .bp-variant-price { display: flex; flex-direction: column; gap: 0.15rem; margin-top: 0.15rem; }
      /* pV2-STORE-VARIANT-DESC-01 — the picked value's supporting copy, under the rows. */
      /* "What's included" copy lives in the shared app-whats-included component. */
    `,
  ],
})
export class ItemVariantPickerComponent {
  /** The item's attributes bag (reads `.variants`). */
  readonly attributes = input<Record<string, unknown> | null>(null);
  /** pV2-STORE-VARIANT-CHILDREN-01 — the item's variant child rows (preferred source). */
  readonly variants = input<unknown[]>([]);
  /** Base unit price — the configured price builds on this (+ upcharges). */
  readonly basePrice = input<number | null>(null);
  /** The parent item's unit basis — children with no unit of their own inherit it for display,
   *  so a "per day" item shows each option as "£11 per day" (Liam 2026-12-15). */
  readonly parentUnit = input<string | null>(null);
  readonly parentTimeUnit = input<string | null>(null);
  readonly parentServes = input<number | null>(null);
  /** Show the picker's own configured-price line. Off when the host surfaces the
   *  price elsewhere — e.g. Quick View's "Add to ballpark · £…" button (Liam 2026-11-23). */
  readonly showPrice = input<boolean>(true);
  /** Show the read-only "What's included" copy under the choices. Off when the host renders its
   *  own editable version (owner Quick Edit) so the description isn't shown twice (Liam 2026-12-11). */
  readonly showWhatsIncluded = input<boolean>(true);
  /** Show each dimension's own label row (the group label, e.g. "Package"). Off when the host
   *  renders its own section header carrying that label (owner Quick Edit) so it isn't shown twice
   *  (Liam 2026-12-11). */
  readonly showDimLabels = input<boolean>(true);
  /** Owner Quick Edit — the option chips gain a hover edit button (bottom-right). Clicking it flips
   *  the chip into edit mode: name + price turn into blue inputs, and `optionEdit` fires on commit
   *  for the host to persist. Clicking the chip body still SELECTS the option (Liam 2026-12-11). */
  readonly editable = input<boolean>(false);
  /** A COMMAND counter: each increment tells the picker to commit + close any open chip edit — the
   *  host bumps it when the parent header enters edit, so only one zone edits at a time (Liam 2026-12-15). */
  readonly closeChildEdit = input<number>(0);
  /** A COMMAND counter: each increment tells the picker to CANCEL (discard) any open chip edit —
   *  the host bumps it from the option-edit Cancel cross (Liam 2026-12-16). */
  readonly cancelChildEdit = input<number>(0);
  /** An option was edited — the host maps `value` (the option's CURRENT name, before this edit) to
   *  its child row and applies whichever of `name` / `price` changed (both sent as typed). */
  readonly optionEdit = output<{ value: string; name: string; price: string }>();
  /** A NEW option was added inline (the "+ Add option" chip) — name + price as typed; the host
   *  appends a child row and persists (Liam 2026-12-15). */
  readonly optionAdd = output<{ name: string; price: string }>();
  /** An option was deleted (its current name) — the host drops the child row and persists. */
  readonly optionDelete = output<string>();
  /** Edit mode OPENED on an option (its current name) — the host lights up the matching description
   *  + image column so name / cost / description / photos all edit together (Liam 2026-12-11). */
  readonly editStart = output<string>();
  /** Edit mode CLOSED without committing (Esc) — the host drops its description/image edit state. */
  readonly editCancel = output<void>();
  /** Pre-seed the selection (e.g. a project line's chosen variant shown read-only) — overrides
   *  the default first-value pick. Keyed by dimension name, matching the matrix (Liam 2026-11-28). */
  readonly initialSelection = input<Record<string, string> | null>(null);

  // ── Owner inline edit of a chip (editable only): one edit button → name + price both blue ──
  /** Which option value (its CURRENT name) is mid-edit; null = none. */
  protected readonly editingValue = signal<string | null>(null);
  protected readonly nameBuf = signal('');
  protected readonly priceBuf = signal('');
  /** Sentinel value for the in-progress NEW option (the "+ Add option" draft chip) — it has no
   *  real child row yet, so it never collides with a real option name (Liam 2026-12-15). */
  protected readonly NEW = '\u0000__new_option__';
  /** The raw (unformatted) price to seed the price editor — the absolute amount, else ''. */
  protected priceRaw(v: VariantValue): string {
    return v.mode === 'absolute' && v.amount != null ? String(Math.round(v.amount)) : '';
  }
  /** Clicking a chip SELECTS it (hero + BPIN jump to the child) AND opens its inline edit — select
   *  == edit in owner Quick Edit (Liam 2026-12-15). Flush any other chip mid-edit first. */
  protected startEdit(dim: string, v: VariantValue): void {
    if (this.editingValue() === v.value) return;
    if (this.editingValue() != null) this.commitEdit();
    this.pick(dim, v.value, true);
    this.nameBuf.set(v.value);
    this.priceBuf.set(this.priceRaw(v));
    this.editingValue.set(v.value);
    this.editStart.emit(v.value);
  }
  /** "+ Add option" — open a blank DRAFT chip in edit mode (no real row until committed). */
  protected addOption(): void {
    if (this.editingValue() != null) this.commitEdit();
    this.nameBuf.set('');
    this.priceBuf.set('');
    this.editingValue.set(this.NEW);
  }
  /** Commit the in-progress edit and return to the parent view. Fired by Enter, the ✓ button, or
   *  clicking another chip. A NEW draft emits optionAdd (if named); an existing option emits
   *  optionEdit (name + price; the host bundles the description). */
  protected commitEdit(e?: Event): void {
    e?.stopPropagation();
    const value = this.editingValue();
    if (value == null) return;
    this.editingValue.set(null);
    if (value === this.NEW) {
      const name = this.nameBuf().trim();
      if (name) this.optionAdd.emit({ name, price: this.priceBuf().trim() });
      return;                                   // nothing selected to leave — stays on parent
    }
    this.optionEdit.emit({ value, name: this.nameBuf().trim(), price: this.priceBuf().trim() });
    this.deselect(value);
  }
  protected cancelEdit(): void {
    const value = this.editingValue();
    this.editingValue.set(null);
    this.editCancel.emit();
    if (value != null && value !== this.NEW) this.deselect(value);
  }
  /** Delete the option being edited (confirmed) — the host drops the child row and persists. */
  protected requestDelete(e: Event, value: string): void {
    e.stopPropagation();
    if (!confirm('Delete this option? It will be removed from the item.')) return;
    this.editingValue.set(null);
    this.deselect(value);
    this.optionDelete.emit(value);
  }
  /** Leave the selected child → back to the parent (parent cover + parent Ballpark ID). */
  private deselect(value: string): void {
    const dim = this.selectedDim({ value } as VariantValue);
    this.selected.update((s) => { const n = { ...s }; if (n[dim] === value) delete n[dim]; return n; });
  }
  /** The dimension that owns a value (single-dimension packages have one row). */
  private selectedDim(v: VariantValue): string {
    return this.dimensions().find((d) => d.values?.some((x) => x.value === v.value))?.name ?? this.dimensions()[0]?.name ?? '';
  }
  /** The resolved selection (null until every dimension is chosen). */
  readonly selectionChange = output<VariantSelection | null>();
  /** pV2-STORE-IMAGE-VARIANTS-01 — the image for the current pick (the most specific
   *  selected value that has one), or null. Fires on every pick so the host can swap
   *  the hero/cover image live — even before all dimensions are chosen. */
  readonly imageChange = output<string | null>();

  // pV2-STORE-PACKAGES-01 — real variants, else packages as a single "Package"
  // dimension, so a package item renders through the same picker.
  private readonly matrix = computed<VariantMatrix | null>(() => variantMatrixFor(this.attributes(), this.variants(),
    { unit: this.parentUnit(), timeUnit: this.parentTimeUnit(), serves: this.parentServes() }));
  protected readonly dimensions = computed(() => this.matrix()?.dimensions ?? []);
  /** pV2-STORE-PACKAGES-01 — buyer picks via chips (buttons) or a dropdown (picklist),
   *  per attributes.packages_meta.presentation. Real variants always render as chips. */
  protected readonly presentation = computed<'buttons' | 'picklist'>(() => {
    const attrs = this.attributes() as Record<string, unknown> | null;
    // Option Levels (the multi-dimension configurator held in attributes.variants) reads
    // better as dropdowns than rows of chips — render it as picklists (Liam 2026-11-25).
    if (normalizeVariants(attrs?.['variants'])) return 'picklist';
    const m = attrs?.['packages_meta'] as { presentation?: unknown } | undefined;
    return m?.presentation === 'picklist' ? 'picklist' : 'buttons';
  });
  /** Any value affects the price → show the price line. */
  protected readonly hasPricing = computed(() => hasPricing(this.matrix()));
  /** pV2-STORE-VARIANT-DESC-01 — descriptions of the currently selected value(s). */
  protected readonly descriptions = computed(() => selectedDescriptions(this.matrix(), this.selected()));
  /** The picked value(s)' description text for the shared "What's included" block. */
  protected readonly descriptionTexts = computed<string[]>(() => this.descriptions().map((d) => d.description));

  /** The chosen value per dimension (empty until the visitor picks). */
  protected readonly selected = signal<Record<string, string>>({});

  protected readonly allChosen = computed(() => {
    const sel = this.selected();
    return this.dimensions().length > 0 && this.dimensions().every((d) => sel[d.name] != null);
  });

  /** Configured unit price = base, then per dimension (absolute sets, upcharge adds). */
  protected readonly unitPrice = computed(() => computeUnitPrice(this.basePrice(), this.matrix(), this.selected()));

  /** Cheapest achievable configured price — the honest "From". */
  protected readonly minPrice = computed(() => minUnitPrice(this.basePrice(), this.matrix()));

  constructor() {
    // BUTTONS: auto-select the first value per dimension (Liam 2026-11-11) so Quick View
    // opens pre-configured. PICKLIST: start EMPTY on a "Select {group}" placeholder so the
    // buyer sees the base item cover before picking (Liam 2026-11-25).
    effect(() => {
      const dims = this.matrix()?.dimensions ?? [];
      // While a chip is mid-edit (owner Quick Edit), an optimistic save rebuilds the matrix and
      // would re-run this effect — DON'T reset the selection out from under the active edit, or
      // the edited chip loses its selection (hero/BPIN/description) and navigation needs two
      // clicks (Liam 2026-12-15). The edit's own commit returns to the parent.
      if (this.editingValue() != null) return;
      // A seeded selection (a project line's chosen variant) wins — keep only values that
      // still exist in the matrix, so a stale option can't desync the picker.
      const seed = this.initialSelection();
      if (seed && Object.keys(seed).length) {
        const kept: Record<string, string> = {};
        for (const d of dims) if (d.values?.some((v) => v.value === seed[d.name])) kept[d.name] = seed[d.name];
        if (Object.keys(kept).length) { this.selected.set(kept); return; }
      }
      const def: Record<string, string> = {};
      // Owner Quick Edit (editable) opens UNSELECTED on the parent — parent cover + parent Ballpark
      // ID — so clicking a child is what reveals that child's id/cover (Liam 2026-12-15). The shopper
      // Quick View still pre-configures BUTTONS to the first value so it opens ready to add.
      if (this.presentation() !== 'picklist' && !this.editable()) {
        for (const d of dims) if (d.values?.length) def[d.name] = d.values[0].value;
      }
      this.selected.set(def);
    });
    // Emit the full selection + configured price once every dimension is chosen.
    effect(() => {
      if (!this.allChosen()) { this.selectionChange.emit(null); return; }
      this.selectionChange.emit({ values: { ...this.selected() }, price: this.unitPrice() });
    });
    // Swap the hero image live as values are picked (the selected value's image).
    effect(() => { this.imageChange.emit(selectedImage(this.matrix(), this.selected())); });
    // One edit zone — when the host signals the parent header entered edit, close any chip edit.
    // Depends ONLY on the command counter (editingValue read untracked) so opening a chip — which
    // bumps editingValue — can't trip this and self-close (Liam 2026-12-15).
    effect(() => {
      this.closeChildEdit();
      untracked(() => { if (this.editingValue() != null) this.commitEdit(); });
    });
    // Cancel command — discard the open edit (same guard pattern: react only to the counter).
    effect(() => {
      this.cancelChildEdit();
      untracked(() => { if (this.editingValue() != null) this.cancelEdit(); });
    });
  }

  protected pick(dim: string, value: string, force = false): void {
    this.selected.update((s) => {
      const next = { ...s };
      if (!force && next[dim] === value) delete next[dim]; // click again to clear (not when forced)
      else next[dim] = value;
      return next;
    });
  }

  /** Picklist (dropdown) selection — the empty placeholder clears the pick. */
  protected choose(dim: string, value: string): void {
    this.selected.update((s) => {
      const next = { ...s };
      if (value === '') delete next[dim]; else next[dim] = value;
      return next;
    });
  }

  /** The price shown UNDER a value's name — whole £ when round, 2 dps when there
   *  are pence (it's money): absolute "£1,200" / "£1,353.10", upcharge
   *  "+£5" / "+£5.50"/"−£2.50", null for a free pick (just the name). */
  protected valuePrice(v: VariantValue): string | null {
    if (v.mode === 'none' || !v.amount) return null;
    // Whole pounds only — no pence anywhere in the catalogue (Liam 2026-11-25).
    const money = (n: number) => '£' + Math.round(Math.abs(n)).toLocaleString('en-GB', { maximumFractionDigits: 0 });
    if (v.mode === 'absolute') return money(v.amount);
    return (v.amount > 0 ? '+' : '−') + money(v.amount);
  }

  protected priceDigits(_p: number | null): string {
    return '1.0-0'; // whole pounds only — no pence (Liam 2026-11-25)
  }
}
