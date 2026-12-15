import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked, TemplateRef } from '@angular/core';
import { LucideAngularModule } from 'lucide-angular';
import { ConfirmService } from '../../shared/confirm/confirm.service';
import { EditFieldComponent, EditFieldOption } from '../../shared/edit-field/edit-field.component';
import { ItemChildrenEditorComponent, ChildRow } from './item-children-editor.component';
import { GroupMap } from './describe-groups.component';
import { SellModeCode, PackagesMeta, sellModeSeed, deriveSoldAs, usesPackageStyle as usesPkgStyle, derivePricingMode } from './sell-modes';
import { addChildRow, removeChildRow, patchChildRow, patchChildGroupsRow, reorderChildRows } from './child-rows.util';

/** pV2-STORE-SELLMODE-EXTRACT-01 — the "How is this sold?" selector, extracted verbatim from
 *  item-edit so the SAME widget runs on the edit page AND the marketplace quick-view (owner,
 *  in-place editing). One set of code, two mounts (Liam 2026-12-11).
 *
 *  The host owns the persisted state (packagesMeta / packages / selectedPackage / bundleParts /
 *  addonsMeta / bundleLockDefault / unit / timeUnit) via two-way `model()`s, so the host's save /
 *  load path is untouched — this component only renders the selector and runs the pure selection
 *  logic, emitting `changed` whenever it mutates state so the host can autosave. Per-row image
 *  upload stays in the host and is projected in via `imagesTpl`. */
/** The package STYLE dimensions — the one source for both the editor's style picker and the
 *  quick-view "Options" entry dropdown (Liam 2026-12-15). */
export const PACKAGE_STYLES: { code: SellModeCode; label: string }[] = [
  { code: 'tiers', label: 'Package' },
  { code: 'sizes', label: 'Size' },
  { code: 'ranks', label: 'Level' },
  { code: 'colours', label: 'Colour' },
  { code: 'shapes', label: 'Shape' },
  { code: 'menu', label: 'Menu' },
  { code: 'custom', label: 'Custom' },
];

@Component({
  selector: 'app-sell-mode-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LucideAngularModule, ItemChildrenEditorComponent, EditFieldComponent],
  template: `
    <div class="bp-qv-spec">
      <!-- The primary "How is this sold?" row (Single / Options / Bundle …) hides when the host
           pins a primary — e.g. the quick-view, entered via its own "Options" chip, so the choice
           is already made (Liam 2026-12-11). The style sub-row + option grid still show. -->
      @if (!forcedPrimary()) {
        <div class="flex items-center gap-1.5">
          <span class="bp-qv-spec__label"><lucide-icon name="sparkles" [size]="13" /> How is this sold?</span>
          <button type="button" class="bp-sellinfo-btn" (click)="sellHelpOpen.set(!sellHelpOpen())" [attr.aria-expanded]="sellHelpOpen()" aria-label="What do these mean?">
            <lucide-icon name="info" [size]="14" />
          </button>
        </div>
        @if (sellHelpOpen()) {
          <dl class="bp-sellhelp">
            @for (p of visiblePrimaries(); track p.key) { <dt>{{ p.label }}</dt><dd>{{ p.hint }}</dd> }
          </dl>
        }
        <div class="bp-sellpills mt-2">
          @for (p of visiblePrimaries(); track p.key) {
            <button type="button" class="bp-sellpill" [class.bp-sellpill--on]="activePrimary() === p.key" (click)="selectPrimary(p)">
              {{ p.label }}@if (p.subs?.length) { <lucide-icon class="bp-sellpill__caret" name="chevron-down" [size]="13" /> }
            </button>
          }
        </div>
        @if (sellHint()) { <p class="bp-sellhint">{{ sellHint() }}</p> }
      }
      @if (styleDropdown()) {
        <!-- Quick Edit: a compact dropdown (None default) instead of the chip row — clicking Options
             no longer forces the first style, and None backs out to no options (Liam 2026-12-15). -->
        <div class="mt-3">
          <app-edit-field label="What options can a customer choose from?" type="select" density="page" [editing]="true"
                          [options]="styleDropdownOptions()" [value]="styleValue()" (valueChange)="onStylePick($event)" />
        </div>
      } @else if (activeSubs().length) {
        <div class="text-sm font-semibold text-text mt-3 mb-1.5">{{ subLead() }}</div>
        <div class="bp-sellsub">
          @for (s of activeSubs(); track s.label) {
            <button type="button" class="bp-sellpill bp-sellpill--sub" [class.bp-sellpill--on]="subActive(s)" (click)="selectSub(s)">{{ s.label }}</button>
          }
        </div>
        @if (activeSubHint()) { <p class="bp-sellhint bp-sellhint--sub">{{ activeSubHint() }}</p> }
      }
      @if (activePrimary() === 'package') {
        <div class="text-sm font-semibold text-text mt-3 mb-1.5">{{ styleTitle() }}</div>
        <div class="bp-optpills">
          @for (p of packages(); track $index) {
            @if (p.name.trim()) {
              <span class="bp-optpill" style="cursor: pointer;" role="button" tabindex="0"
                    [attr.aria-label]="'Edit ' + p.name" [title]="'Edit ' + p.name"
                    (click)="openPackageEditor($index)" (keydown.enter)="openPackageEditor($index)">
                @if (p.color) { <span class="bp-optpill__sw" [style.background]="p.color"></span> }
                {{ p.name }}
                <button type="button" class="bp-optpill__x" (click)="$event.stopPropagation(); removePackage($index)" [attr.aria-label]="'Remove ' + p.name"><lucide-icon name="x" [size]="12" /></button>
              </span>
            }
          }
        </div>
        <app-item-children-editor
          [drawerOnly]="true"
          [rows]="packages()"
          [selectedIndex]="selectedPackage()"
          label="package"
          [presentation]="packagesMeta().presentation"
          [showColor]="true"
          [showCost]="pricingMode() === 'each'"
          [currencySuffix]="currencySuffix()"
          [unitOptions]="unitOptions()"
          [timeUnitOptions]="timeUnitOptions()"
          [sizeOptions]="sizeOptions()"
          (selectRow)="selectedPackage.set($event)"
          (add)="addPackage(soldAs() === 'spaces' ? 'capacity' : (unit() || ''))"
          (remove)="removePackage($event)"
          (patchRow)="patchPackage(selectedPackage(), $event.key, $event.value)"
          (patchAt)="patchPackage($event.index, $event.key, $event.value)"
          (patchGroups)="patchPackageGroups(selectedPackage(), $event)"
          (reorder)="reorderPackages($event)"
          [(drawerOpen)]="packageDrawerOpen"
          [imagesTpl]="imagesTpl()" />
      }
    </div>
  `,
})
export class SellModeEditorComponent {
  private readonly confirm = inject(ConfirmService);

  // ── Reads (host context) ──────────────────────────────────────────────────
  readonly editing = input<boolean>(false);
  /** The item's TOP category name — drives the category→pills delta. */
  readonly categoryName = input<string | null>(null);
  readonly currencySuffix = input<string>('');
  readonly unitOptions = input<EditFieldOption[]>([]);
  readonly timeUnitOptions = input<EditFieldOption[]>([]);
  readonly sizeOptions = input<EditFieldOption[]>([]);
  /** Variant-matrix dimension count (for the legacy `levels` soldAs derivation). */
  readonly variantDims = input<number>(0);
  /** Fresh, never-saved item → the category may seed the mode/unit once (edit page create flow).
   *  false everywhere else (quick-view edits existing items), so the seed effect no-ops. */
  readonly isNew = input<boolean>(false);
  /** Per-package image gallery, projected from the host (keeps media upload host-side). */
  readonly imagesTpl = input<TemplateRef<unknown> | null>(null);
  /** When set (quick-view), the primary "How is this sold?" row is hidden and the editor lands on
   *  this primary — the host already made the choice by how it opened the editor (Liam 2026-12-11). */
  readonly forcedPrimary = input<string | null>(null);
  /** Quick Edit only: render the package STYLE choice as a None-default dropdown (instead of the
   *  chip row) and don't auto-land on the forced primary — so Options starts at None, not the first
   *  style, and the editor never shows an empty box (Liam 2026-12-15). */
  readonly styleDropdown = input<boolean>(false);
  /** Quick Edit only: a style code to land on ONCE when the editor opens, chosen at the collapsed
   *  "Options" entry dropdown — so picking a style there opens the editor already on it, no second
   *  pick. Applied via the editor's own selectSub (Liam 2026-12-15). */
  readonly landStyle = input<string | null>(null);

  // ── Two-way state (OWNED by the host; we mutate through the models) ────────
  readonly packagesMeta = model<PackagesMeta>({ label: 'Package', presentation: 'buttons', select: 'one', soldAs: '' });
  readonly packages = model<ChildRow[]>([]);
  readonly selectedPackage = model<number>(0);
  readonly bundleParts = model<ChildRow[]>([]);
  readonly addonsMeta = model<PackagesMeta>({ label: 'Extra', presentation: 'buttons', select: 'multi', soldAs: '' });
  readonly bundleLockDefault = model<boolean>(true);
  readonly packageDrawerOpen = model<boolean>(false);
  readonly unit = model<string>('');
  readonly timeUnit = model<string>('');

  /** Fires whenever we mutate state — the host autosaves. */
  readonly changed = output<void>();

  protected readonly sellHelpOpen = signal(false);

  // ── Child-row ops on the packages model (shared pure util) ────────────────
  protected addPackage(unit: string): void {
    const r = addChildRow(this.packages(), unit);
    this.packages.set(r.rows); this.selectedPackage.set(r.sel); this.changed.emit();
  }
  protected removePackage(i: number): void {
    const r = removeChildRow(this.packages(), this.selectedPackage(), i);
    this.packages.set(r.rows); this.selectedPackage.set(r.sel); this.changed.emit();
  }
  protected patchPackage(i: number, key: keyof ChildRow, val: string): void {
    this.packages.set(patchChildRow(this.packages(), i, key, val)); this.changed.emit();
  }
  protected patchPackageGroups(i: number, groups: GroupMap): void {
    this.packages.set(patchChildGroupsRow(this.packages(), i, groups)); this.changed.emit();
  }
  protected reorderPackages(e: { from: number; to: number }): void {
    this.packages.set(reorderChildRows(this.packages(), e.from, e.to)); this.selectedPackage.set(e.to); this.changed.emit();
  }
  protected openPackageEditor(index: number): void {
    this.selectedPackage.set(index);
    this.packageDrawerOpen.set(true);
  }

  protected patchPackagesMeta(p: Partial<PackagesMeta>): void {
    this.packagesMeta.update((m) => ({ ...m, ...p })); this.changed.emit();
  }

  // ── "How is this sold?" — category-driven sell modes (sell-modes.ts) ──────
  protected readonly sellPrimaries: { key: string; label: string; hint: string; code: SellModeCode; subs?: { code: SellModeCode; label: string; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; hint?: string }[] }[] = [
    { key: 'single', label: 'Single', hint: 'One offering at one price', code: 'single' },
    { key: 'package', label: 'Options', hint: 'You can offer any number of options and the shopper must pick 1 option', code: 'tiers',
      subs: PACKAGE_STYLES },
    { key: 'bundle', label: 'Bundle', hint: 'Pick several items and set their quantities — sold together for one fixed price', code: 'bundle' },
    { key: 'build', label: 'Build', hint: 'Scope a project in phases or objects; cost each one up in its own estimate — the total is their sum', code: 'build' },
    { key: 'venue', label: 'Venue', hint: 'For venues with rooms or areas to book', code: 'spaces',
      subs: [
        { code: 'single', label: 'Single Space', unit: 'time', timeUnit: 'day' },
        { code: 'spaces', label: 'Many Spaces', select: 'multi' },
      ] },
    { key: 'levels', label: 'Many Options', hint: 'A base plus nested options — pick each, the price adds up', code: 'levels' },
  ];

  /** The package-STYLE modes (a chosen style dimension: Colour/Size/Tier/Shape/Menu/Custom). */
  protected readonly usesPackageStyle = computed(() => usesPkgStyle(this.soldAs()));
  /** The effective pricing (shared derivation). */
  protected readonly pricingMode = computed<'uniform' | 'volume' | 'each'>(() => derivePricingMode(this.packagesMeta(), this.soldAs()));
  /** The chips-row title = the picked style, pluralised (Colour → Colours). */
  protected readonly styleTitle = computed<string>(() => {
    const l = this.packagesMeta().label || 'Option';
    return /s$/i.test(l) ? l : l + 's';
  });

  /** The codes each primary can resolve to — disambiguates a shared code. */
  private readonly PRIMARY_CODES: Record<string, SellModeCode[]> = {
    single: ['single', 'volume'],
    package: ['tiers', 'sizes', 'ranks', 'colours', 'shapes', 'menu', 'custom'],
    bundle: ['bundle'],
    build: ['build'],
    venue: ['spaces', 'single'],
    levels: ['levels'],
  };
  protected readonly pickedPrimary = signal<string | null>(null);
  protected readonly activePrimary = computed<string | null>(() => {
    const s = this.soldAs();
    const picked = this.pickedPrimary();
    if (picked && this.PRIMARY_CODES[picked]?.includes(s)) return picked;
    if (s === 'tiers' || s === 'sizes' || s === 'ranks' || s === 'colours' || s === 'shapes' || s === 'menu' || s === 'custom') return 'package';
    if (s === 'spaces') return 'venue';
    if (s === 'single' || s === 'volume') return 'single';
    return s; // bundle | levels
  });

  /** The selected category's sell "type" (prototype name-match; 'rent' folds to 'hire'). */
  protected readonly categoryType = computed<string | null>(() => {
    const n = (this.categoryName() ?? '').toLowerCase();
    if (/\bvenue\b/.test(n)) return 'venue';
    if (/\bhire\b|\brent\b/.test(n)) return 'hire';
    if (/\bbuild\b/.test(n)) return 'setbuild';
    if (/\bcater/.test(n)) return 'catering';
    return null;
  });
  private readonly BASE_PRIMARIES = ['single', 'package', 'bundle'];
  private readonly CATEGORY_DELTA: Record<string, { replace?: string[]; add?: string[]; remove?: string[] }> = {
    venue: { replace: ['venue'] },
    setbuild: { add: ['build'] },
    catering: { remove: ['bundle'] },
  };
  private readonly CATEGORY_SEED: Record<string, string> = { venue: 'venue' };
  private readonly CATEGORY_UNIT: Record<string, { unit: string; timeUnit: string }> = {
    hire: { unit: 'time', timeUnit: 'standard' },
  };
  protected readonly allowedPrimaries = computed<string[]>(() => {
    const t = this.categoryType();
    const d = t ? this.CATEGORY_DELTA[t] : undefined;
    if (d?.replace) return d.replace;
    let set = [...this.BASE_PRIMARIES];
    if (d?.add) set.push(...d.add.filter((k) => !set.includes(k)));
    if (d?.remove) set = set.filter((k) => !d.remove!.includes(k));
    return set;
  });
  protected readonly visiblePrimaries = computed(() => {
    const allow = this.allowedPrimaries();
    const active = this.activePrimary();
    if (active && !allow.includes(active)) return this.sellPrimaries;
    return this.sellPrimaries.filter((p) => allow.includes(p.key));
  });

  /** Category-type the mode was last aligned to — re-align only on an actual change. */
  private _lastCatType: string | null | undefined = undefined;
  /** Align the sell MODE + UNIT to the category, on a fresh, never-saved item only. */
  private readonly _seedFromCategory = effect(() => {
    if (!this.isNew()) {                 // only before the first save
      this._lastCatType = undefined;     // reset so a later fresh item re-aligns
      return;
    }
    const t = this.categoryType();
    const u = t ? this.CATEGORY_UNIT[t] : null;
    if (u && !this.unit()) { this.unit.set(u.unit); this.timeUnit.set(u.timeUnit); this.changed.emit(); }
    const changed = t !== this._lastCatType;
    this._lastCatType = t;
    if (!changed) return;
    const allow = this.allowedPrimaries();
    const active = this.activePrimary();
    if (active && allow.includes(active)) return;
    const seedKey = (t ? this.CATEGORY_SEED[t] : null) ?? allow[0];
    const primary = this.sellPrimaries.find((p) => p.key === seedKey);
    if (primary) this.selectPrimary(primary);
  });

  /** When the host pins a primary (quick-view "Options" chip), land on it once if the item isn't
   *  already there — e.g. a plain single item opened via Options seeds the package set, so hiding
   *  the primary row never leaves the editor showing the Single "Pricing" sub-row (Liam 2026-12-11). */
  private _forcedApplied = false;
  private readonly _landOnForced = effect(() => {
    const fp = this.forcedPrimary();
    // Dropdown mode drives the style itself (None default) — don't auto-land on a forced primary.
    if (!fp || this._forcedApplied || this.styleDropdown()) return;
    untracked(() => {
      if (this.activePrimary() === fp) { this._forcedApplied = true; return; }
      const p = this.sellPrimaries.find((x) => x.key === fp);
      if (p) { this._forcedApplied = true; this.selectPrimary(p); }
    });
  });

  /** Apply the entry dropdown's chosen style ONCE when the editor opens (Quick Edit). */
  private _landStyleApplied = false;
  private readonly _applyLandStyle = effect(() => {
    const code = this.landStyle();
    if (!code || this._landStyleApplied) return;
    untracked(() => {
      this._landStyleApplied = true;
      const sub = this.packageSubs().find((s) => s.code === code);
      if (sub) void this.selectSub(sub);
    });
  });

  protected readonly activeSubs = computed(() => {
    const primary = this.activePrimary();
    return this.sellPrimaries.find((p) => p.key === primary)?.subs ?? [];
  });
  protected readonly activeSubHint = computed<string>(() => {
    const active = this.activeSubs().find((s) => this.subActive(s));
    return (active as { hint?: string } | undefined)?.hint ?? '';
  });
  protected readonly sellHint = computed<string>(() => {
    if (this.soldAs() === 'volume') return 'One price with quantity-break discounts for larger quantities.';
    return this.sellPrimaries.find((p) => p.key === this.activePrimary())?.hint ?? '';
  });
  protected readonly subLead = computed<string>(() => {
    switch (this.activePrimary()) {
      case 'package': return 'What options can a customer choose from?';
      case 'venue': return 'Spaces';
      case 'bundle': return 'Parts';
      case 'build': return 'Scope';
      case 'single': return 'Pricing';
      default: return '';
    }
  });

  // ── Style dropdown (Quick Edit) — None + the package styles, driving soldAs directly ──────
  protected readonly packageSubs = computed(() => this.sellPrimaries.find((p) => p.key === 'package')?.subs ?? []);
  protected readonly styleDropdownOptions = computed<EditFieldOption[]>(() => [
    { value: '', label: 'None' },
    ...this.packageSubs().map((s) => ({ value: s.code, label: s.label })),
  ]);
  /** The dropdown's current value — the active package style, or '' (None) when there are no options. */
  protected readonly styleValue = computed<string>(() => (this.activePrimary() === 'package' ? this.soldAs() : ''));
  protected onStylePick(code: string): void {
    if (!code) { void this.applySellMode('single'); return; }   // None → no options
    const sub = this.packageSubs().find((s) => s.code === code);
    if (sub) void this.selectSub(sub);
  }

  protected selectPrimary(p: { key: string; code: SellModeCode; subs?: { code: SellModeCode; label: string; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; byUnit?: boolean; forceUnit?: boolean }[] }): void {
    const prev = this.pickedPrimary();
    this.pickedPrimary.set(p.key);
    const first = p.subs?.[0];
    const applied = first ? this.selectSub(first) : this.applySellMode(p.code);
    void applied.then((ok) => { if (!ok) this.pickedPrimary.set(prev); });
  }

  protected subActive(s: { code: SellModeCode; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; byUnit?: boolean }): boolean {
    if (s.select) return this.soldAs() === s.code && this.packagesMeta().select === s.select;
    if (s.lock !== undefined) return this.soldAs() === s.code && this.bundleLockDefault() === s.lock;
    if (s.byUnit) return this.soldAs() === s.code && this.unit() === s.unit
      && (!s.timeUnit || this.timeUnit() === s.timeUnit);
    return this.soldAs() === s.code;
  }

  protected selectSub(s: { code: SellModeCode; label?: string; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; forceUnit?: boolean }): Promise<boolean> {
    const apply = (): void => {
      if (s.select) this.patchPackagesMeta({ select: s.select });
      if (s.lock !== undefined) {
        this.bundleLockDefault.set(s.lock);
        this.bundleParts.update((rows) => rows.map((r) => ({ ...r, lock: s.lock! })));
        this.changed.emit();
      }
      if (s.forceUnit) {
        if (s.unit) this.unit.set(s.unit);
        this.timeUnit.set(s.timeUnit ?? '');
        this.changed.emit();
      } else {
        if (s.unit && !this.unit()) { this.unit.set(s.unit); this.changed.emit(); }
        if (s.timeUnit && !this.timeUnit()) { this.timeUnit.set(s.timeUnit); this.changed.emit(); }
      }
      if (this.activePrimary() === 'package' && s.label && s.label !== 'Custom'
          && ['Package', '', 'Tier', 'Size', 'Colour', 'Shape'].includes(this.packagesMeta().label)) {
        this.patchPackagesMeta({ label: s.label });
      }
    };
    if (this.soldAs() !== s.code) return this.applySellMode(s.code).then((ok) => { if (ok) apply(); return ok; });
    apply();
    return Promise.resolve(true);
  }

  /** The current mode — stored, else derived (shared derivation). */
  protected readonly soldAs = computed<SellModeCode>(() => deriveSoldAs(this.packagesMeta(), this.packages().length, this.variantDims()));

  /** Pick a sell mode — seeds the composition; confirms before replacing edited rows. */
  protected async applySellMode(code: SellModeCode): Promise<boolean> {
    if (code === this.soldAs() && this.packagesMeta().soldAs) return true;
    const seed = sellModeSeed(code);
    const hasRows = this.packages().some((p) => String(p.cost ?? '') !== '' || (p.description ?? '').trim() !== '' || (p.images?.length ?? 0) > 0);
    const willReplaceRows = code === 'single' || code === 'spaces' || code === 'bundle' || code === 'build' || seed.rows.length > 0;
    if (hasRows && willReplaceRows) {
      const ok = await this.confirm.ask({
        title: 'Change how this is sold?',
        message: 'This replaces the current options with a fresh set — your edits to them will be lost.',
        confirmLabel: 'Replace',
        danger: true,
      });
      if (!ok) return false;
    }
    this.packagesMeta.set({ ...seed.meta, soldAs: code });
    if (code === 'bundle') this.addonsMeta.update((m) => ({ ...m, presentation: 'picklist' }));
    if (code === 'build') { this.addonsMeta.update((m) => ({ ...m, presentation: 'picklist' })); this.bundleLockDefault.set(true); }
    if (willReplaceRows) {
      const rows = seed.rows;
      this.packages.set(rows.map((r) => ({ name: r.name, description: '', cost: '', qty: '1', lock: false, leadTime: '', groups: {}, unit: seed.rowUnit, serves: '', capacity: '', timeUnit: '', size: '', images: [], color: r.color ?? '' })));
      this.selectedPackage.set(0);
    }
    this.changed.emit();
    return true;
  }
}
