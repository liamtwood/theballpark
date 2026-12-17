import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, Observable } from 'rxjs';
import { LucideAngularModule } from 'lucide-angular';
import { TooltipModule } from 'primeng/tooltip';
import { CatalogueItem, sizedImage } from './catalogue.types';
import { variantMatrixFor, childrenOfType, unitLabelFor, hirePeriodLabel, VariantChild } from './variants.util';
import { itemEditLink } from './item-edit-link';
import { StatusPillComponent } from '../status-pill/status-pill.component';
import { StoreItemService } from '../../core/store/store-item.service';
import { ConfirmService } from '../confirm/confirm.service';
import { AuthService } from '../../core/auth/auth.service';

/** Naive English pluraliser for a GROUP LABEL ("Space" → "Spaces", "Box" → "Boxes",
 *  "Category" → "Categories"). Labels are short supplier-authored nouns, so the simple
 *  rules cover them; an already-plural label (ends in "s") is left as-is. */
function pluralise(word: string): string {
  const w = word.trim();
  if (!w || /s$/i.test(w)) return w;
  if (/(x|z|ch|sh)$/i.test(w)) return w + 'es';
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ies';
  return w + 's';
}

/** pV2-CARDS-01 — the catalog item card per CARDS.md image 2 (Converted
 *  Railway Arch): image top, name, category `.bp-tag-chip`, prominent
 *  `.bp-price-large` ("From £2,000"), pin + city row, full-width bottom
 *  CTA with the Add ↔ Added two-state. Chrome comes from `.bp-card
 *  .bp-card--zoom` (one-definition; RP-07 guard enforces). Dumb:
 *  selection in, clicks out. The CTA wires to FAVOURITES for now —
 *  the quote CTA replaces it in pV2-06f. */
@Component({
  selector: 'app-item-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CurrencyPipe, RouterLink, LucideAngularModule, TooltipModule, StatusPillComponent],
  host: {
    class: 'bp-card bp-card--zoom cursor-pointer',
    '[class.bp-card--selected]': 'selected()',
    '(click)': 'open()',
    tabindex: '0',
    role: 'button',
    '(keydown.enter)': 'open()',
  },
  template: `
    <!-- Media region — positioning context for the packages affordance + reveal. -->
    <div class="bp-item-card__media">
      @if (resolvedCover()) {
        <!-- First row eager (LCP); the rest lazy. NOTE: hidden tabs defer
             lazy images entirely (Chrome) — looks broken in headless
             previews, fine in real browsers. Default display = plain object-cover;
             cover "treatments" (blurred-fill / adaptive background) are a planned
             per-image supplier option (FR), not applied by default. -->
        <img
          class="bp-item-card__img"
          [src]="cardSrc()"
          [alt]="item().name"
          [attr.loading]="eager() ? 'eager' : 'lazy'"
          decoding="async"
        />
      } @else {
        <!-- Generic "Image coming soon" placeholder — shown when the item has no
             cover (incl. extracts where only the supplier's generic placeholder was
             found, which we drop on pull). Deliberate > a wrong/placeholder photo. -->
        <div class="bp-item-card__img bp-item-card__img--empty flex flex-col items-center justify-center gap-1.5 text-secondary">
          <lucide-icon name="image" [size]="24" [strokeWidth]="1.5" />
          <span class="bp-caption">Image coming soon</span>
        </div>
      }

      <!-- pV2-STORE-VARIANT-CHILDREN-01 — a parent that composes variant children gets
           a "packages" button (bottom-right of the image); clicking it DRILLS the grid
           into that parent's child items (shown as their own cards via ?parent=). -->
      @if (hasChildren()) {
        <button
          type="button"
          class="bp-pkg-btn"
          [attr.aria-label]="'View ' + childCount() + ' ' + packageLabelPlural()"
          [pTooltip]="'View ' + childCount() + ' ' + (childCount() === 1 ? packageLabel() : packageLabelPlural())"
          tooltipStyleClass="bp-tooltip"
          tooltipPosition="top"
          (click)="drillPackages($event)"
        >
          <lucide-icon name="package-open" [size]="15" />
        </button>
      }
    </div>
    @if (!item().isActive) {
      <!-- pV2-STORE-01 — inactive items (owner/admin view) carry their status. -->
      <span class="absolute left-2.5 top-2.5 z-10">
        <app-status-pill list="item_approval_status" [code]="item().approvalStatus" />
      </span>
    }
    <!-- Wishlist + Add-to-Quote are BUYER actions — agents only. Suppliers and
         ballpark admins don't favourite/quote (they manage/moderate). -->
    @if (isAgent()) {
      <!-- Wishlist heart HIDDEN for now (Liam 2026-10-29) — flip showFavourite
           to bring it back. When hidden, the "+" takes the top-right slot (it
           drops the --second offset below). -->
      @if (showFavourite) {
        <button
          type="button"
          class="bp-fav-btn"
          [class.bp-fav-btn--on]="favourited()"
          [attr.aria-label]="favourited() ? 'Remove from Wishlist' : 'Add to Wishlist'"
          [pTooltip]="favourited() ? 'Remove from Wishlist' : 'Add to Wishlist'"
          tooltipStyleClass="bp-tooltip"
          tooltipPosition="top"
          (click)="onFavClick($event)"
        >
          <lucide-icon name="heart" [size]="15" />
        </button>
      }
      <!-- The customer-proposed "+" (v1 lineage) — replaced the gradient
           foot CTA (v2.20q). OWN state, independent of the heart (QC: one
           click was lighting both). TRANSITIONAL: session-local draft mark
           until pV2-06f lands the real quote flow. Sits left of the heart
           (--second) only while the heart shows; otherwise it owns the slot. -->
      <button
        type="button"
        class="bp-fav-btn"
        [class.bp-fav-btn--second]="showFavourite"
        [class.bp-fav-btn--on]="quoted() && !hasVariantDims()"
        [attr.aria-label]="quoteBtnLabel()"
        [pTooltip]="quoteBtnLabel()"
        tooltipStyleClass="bp-tooltip"
        tooltipPosition="top"
        (click)="onQuoteClick($event)"
      >
        <!-- Plus for add-to-quote; sliders for "select options" (variants need a
             choice first — the "+" opens the picker instead). -->
        <lucide-icon [name]="hasVariantDims() ? 'sliders-horizontal' : 'plus'" [size]="15" />
      </button>
    }

    <div class="min-w-0 px-3.5 pb-3.5 pt-3">
      @if (item().parentName) {
        <div class="bp-caption truncate text-secondary">{{ item().parentName }}</div>
      }
      <div class="bp-list-title truncate">{{ item().name }}</div>
      <!-- First two lines of the description in place of the category chip (Liam 2026-12-07).
           Always reserve the two-line block (min-h-[2lh]) even when empty, so every card is
           the same height (Liam 2026-12-07). -->
      <p class="bp-caption text-secondary mt-1.5 line-clamp-2 min-h-[2lh]">{{ item().description }}</p>
      <!-- Price then unit on its OWN line below (Liam 2026-12-07) — "Cost £4,500" /
           "per day". The supplier line was dropped from the card here. -->
      <div class="mt-2">
        @if (fromPrice(); as fp) {
          <div class="bp-price-large">Cost {{ fp | currency: 'GBP' : 'symbol' : '1.0-0' }}</div>
          <div class="bp-caption font-normal text-secondary">{{ unitSuffixDisplay() }}</div>
        } @else {
          <!-- No price yet: keep the "Cost" heading (no number) so the price block is the same
               two-line height as a priced card, with "Price on request" in the unit slot below
               (Liam 2026-12-08). -->
          <div class="bp-price-large">Cost</div>
          <div class="bp-caption font-normal text-secondary">Price on request</div>
        }
      </div>
      <!-- Quick view (browse) + Quick edit (My Shop owner) sit as a pill pair under
           the price. Quick edit opens the Quick Edit dialog — the SAME action as the
           manage-row pencil, so when it shows the pencil's inlineEdit branch drops out
           below to avoid two edit buttons (Liam 2026-12-15). -->
      @if (showQuickView() || inlineEdit()) {
        <div class="mt-2.5 flex items-center gap-2">
          @if (showQuickView()) {
            <button type="button" class="bp-qv-pill" (click)="onQuickView($event)">
              <lucide-icon name="eye" [size]="13" [strokeWidth]="1.75" /> Quick view
            </button>
          }
          @if (inlineEdit()) {
            <button type="button" class="bp-qv-pill" (click)="onEditInline($event)">
              <lucide-icon name="square-pen" [size]="13" [strokeWidth]="1.75" /> Quick edit
            </button>
          }
        </div>
      }
      @if (canManage() && !quickViewOnly()) {
        <!-- pV2-STORE-01 — owner (or a platform admin on the org's Shop tab, via
             adminEditOrgId) manages the item: Edit, Duplicate, Show/Hide, Trash.
             quickViewOnly (marketplace/shopfront browse) suppresses ALL manage
             affordances — those surfaces are view-only; edit lives in the Shop. -->
        <!-- Owner action order (Liam QC 2026-10-28): Edit → Duplicate → Activate →
             Reclassify → Delete. Borderless icons, evenly spaced AND centered in
             the card (Liam 2026-11-10). -mx-3.5 cancels the body's px-3.5 so the
             row uses the FULL card width (the icons were cramped inside the padding);
             space-evenly then spreads them with equal edge margins = centred. -->
        <div class="-mx-3.5 mt-3 flex items-center justify-evenly">
          <!-- Approved items are editable too now (photos locked in the editor).
               My Shop (inlineEdit) opens the Quick Edit dialog instead of routing to the full
               editor page — the full page is still one click away from inside the dialog
               (pV2-STORE-QUICKEDIT-01, Liam 2026-12-11). -->
          <!-- Edit pencil only in the NON-inlineEdit manage context (admin org-shop →
               full editor). On My Shop (inlineEdit) the Quick edit pill above is the
               edit affordance, so the pencil drops out here (Liam 2026-12-15). -->
          @if (!inlineEdit()) {
            <a
              [routerLink]="editLink()"
              class="bp-item-card__act"
              title="Edit"
              aria-label="Edit"
              (click)="onEditClick($event)"
            >
              <lucide-icon name="square-pen" [size]="15" />
            </a>
          }
          <button type="button" class="bp-item-card__act" [disabled]="busy()" title="Duplicate" aria-label="Duplicate" (click)="onDuplicate($event)">
            <lucide-icon name="copy" [size]="15" />
          </button>
          <button
            type="button"
            class="bp-item-card__act"
            [disabled]="busy() || (!item().isActive && item().approvalStatus !== 'approved')"
            [title]="item().isActive ? 'Deactivate (make unavailable)' : (item().approvalStatus === 'approved' ? 'Activate (make available)' : 'Only approved items can be activated')"
            [attr.aria-label]="item().isActive ? 'Deactivate' : 'Activate'"
            (click)="onToggleActive($event)"
          >
            <lucide-icon [name]="item().isActive ? 'eye-off' : 'eye'" [size]="15" />
          </button>
          <!-- More actions (Liam 2026-11-27): pulls up the multipick bar for THIS item alone
               (the host selects only it), giving the full action set — Reclassify, De-approve,
               Submit, Refresh images, Delete. Replaces the inline Reclassify + Trash icons. -->
          <button type="button" class="bp-item-card__act" title="More actions" aria-label="More actions" (click)="onMore($event)">
            <lucide-icon name="ellipsis" [size]="15" />
          </button>
        </div>
      }
      @if (showModeration()) {
        <!-- pV2-STORE-APPROVALS-01 — the moderation queue (ballpark admin on the
             /marketplace?status=pending screen, where the owner manage row doesn't
             apply). Approve/Reject only while pending; Edit (org-scoped editor)
             any status. Client gate only — the server enforces moderator authority
             on PUT /api/admin/items/:id/approval. -->
        <div class="mt-3 flex items-center gap-2">
          @if (item().approvalStatus === 'pending') {
            <button type="button" class="bp-item-card__act bp-item-card__act--approve" [disabled]="busy()" title="Approve" aria-label="Approve" (click)="onApprove($event)">
              <lucide-icon name="check" [size]="15" />
            </button>
            <button type="button" class="bp-item-card__act bp-item-card__act--reject" [disabled]="busy()" title="Reject" aria-label="Reject" (click)="onReject($event)">
              <lucide-icon name="octagon-x" [size]="15" />
            </button>
          }
          @if (moderateEditLink(); as link) {
            <a [routerLink]="link" class="bp-item-card__act" title="Edit" aria-label="Edit" (click)="onEditClick($event)">
              <lucide-icon name="square-pen" [size]="15" />
            </a>
          }
        </div>
      }
    </div>
  `,
  styles: `
    /* Borderless icon buttons (Liam 2026-11-10) — no chrome; the moderation
       soft-fill modifiers below re-assert their own border-color + background,
       so the transparent (not none) border keeps those outlines intact. */
    .bp-item-card__act {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      flex: none;
      border: 1px solid transparent;
      border-radius: var(--radius-input, 8px);
      background: transparent;
      color: var(--color-text-secondary, var(--color-text));
      cursor: pointer;
    }
    .bp-item-card__act:hover { background: var(--color-fill); }
    .bp-item-card__act:disabled { opacity: 0.5; cursor: default; }
    .bp-item-card__act--danger:hover {
      background: var(--color-danger-soft, var(--color-fill));
      color: var(--color-danger, var(--color-text));
      border-color: var(--color-danger, var(--color-border-hairline));
    }
    /* Moderation actions — standard soft fills (feedback: Approve=green, Reject=red). */
    .bp-item-card__act--approve {
      background: var(--color-success-soft);
      color: var(--color-success);
      border-color: color-mix(in srgb, var(--color-success) 25%, transparent);
    }
    .bp-item-card__act--approve:hover:not(:disabled) {
      background: color-mix(in srgb, var(--color-success-soft) 82%, var(--color-success));
    }
    .bp-item-card__act--reject {
      background: var(--color-danger-soft);
      color: var(--color-danger);
      border-color: color-mix(in srgb, var(--color-danger) 25%, transparent);
    }
    .bp-item-card__act--reject:hover:not(:disabled) {
      background: color-mix(in srgb, var(--color-danger-soft) 82%, var(--color-danger));
    }
    /* .bp-qv-link promoted to global styles.css (shared with the estimate line) */
    /* Card type a touch smaller than the shared defaults (Liam 2026-10-29) —
       keeps the denser grid legible without crowding. Scoped to the card via
       :host so .bp-list-title / .bp-tag-chip / .bp-price-large / .bp-caption are
       unchanged everywhere else. */
    :host .bp-list-title  { font-size: var(--text-sm); }
    :host .bp-tag-chip    { font-size: var(--text-xs); }
    :host .bp-price-large { font-size: var(--text-xl); }
    :host .bp-caption     { font-size: var(--text-xs); }
  `,
})
export class ItemCardComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly store = inject(StoreItemService);
  private readonly confirm = inject(ConfirmService);
  private readonly auth = inject(AuthService);

  /** Wishlist heart hidden for now (Liam 2026-10-29) — flip to true to restore
   *  it (the "+" then shifts back to its --second slot left of the heart). */
  protected readonly showFavourite = false;
  /** Wishlist / Add-to-Quote are buyer actions — agency users only. */
  protected readonly isAgent = computed(() => this.auth.user()?.activeOrgType === 'agency');
  /** Ballpark admins moderate — a card click opens the review page, not Quick View. */
  protected readonly isAdmin = computed(() => this.auth.user()?.activeOrgType === 'ballpark');
  /** Show the manage buttons for the owner OR a platform admin on the org's Shop
   *  tab (adminEditOrgId set) — cross-org actions route to the admin endpoints. */
  protected readonly canManage = computed(() => this.item().ownedByActiveOrg || !!this.adminEditOrgId());
  /** Edit destination: the admin org-scoped editor when managing another org, else
   *  the owner's item editor. */
  protected readonly editLink = computed(() => {
    const org = this.adminEditOrgId();
    return org && !this.item().ownedByActiveOrg
      ? ['/admin/orgs', org, 'items', this.item().id] // admin route stays UUID
      : ['/store/items', this.item().bpin ?? this.item().id]; // store route → BPIN
  });

  // ── Moderation (pV2-STORE-APPROVALS-01) ───────────────────────────────────
  /** The moderation action row shows for a ballpark admin on a surface where the
   *  owner manage row doesn't apply (the global /marketplace?status=pending queue):
   *  NOT the owner's / admin-shop manage context (canManage), and NOT a browse-only
   *  surface (quickViewOnly). Approve/Reject are further gated to pending inside. */
  protected readonly showModeration = computed(
    () => this.isAdmin() && !this.canManage() && !this.quickViewOnly()
  );
  /** Edit destination for the moderating admin — the shared gate (owner → store
   *  editor; ballpark admin → the org-scoped editor/approve page). */
  protected readonly moderateEditLink = computed(() => itemEditLink(this.auth.user(), this.item()));

  /** Card meta: just the supplier name — the city was dropped from the card to
   *  keep the dense grid tidy (Liam 2026-10-29); it still lives in the preview /
   *  detail view. */
  protected readonly supplierMeta = computed(() => this.item().supplierName ?? '');

  readonly item = input.required<CatalogueItem>();
  readonly selected = input<boolean>(false);
  /** Above-the-fold cards load eagerly (LCP); the grid sets this. */
  readonly eager = input<boolean>(false);
  readonly favourited = input<boolean>(false);
  /** Draft-quote mark (session-local until 06f) — independent of the heart. */
  readonly quoted = input<boolean>(false);
  /** Show the "Quick view" link (marketplace browse only). */
  readonly showQuickView = input<boolean>(false);
  /** pV2-ADMIN-ORG-ITEM-CREATE-01 — when set (platform admin on a supplier's Shop
   *  tab), a card click opens the admin item EDITOR for that org, not review/QV. */
  readonly adminEditOrgId = input<string | null>(null);
  /** Browse-only surface (shopfront): a body click always opens the Quick View,
   *  never the editor/review — even for admins/owners (Liam 2026-09-25). */
  readonly quickViewOnly = input<boolean>(false);
  /** pV2-STORE-QUICKEDIT-01 — My Shop: the owner Edit pencil opens the Quick Edit dialog
   *  (emits `edit`) instead of routing to the full editor page. Off elsewhere → the pencil
   *  stays a routerLink to the editor. */
  readonly inlineEdit = input<boolean>(false);
  readonly clicked = output<string>();
  readonly favouriteToggled = output<string>();
  readonly quoteToggled = output<string>();
  readonly quickView = output<string>();
  /** Owner clicked Edit on a card where inlineEdit is set — host opens the Quick Edit dialog. */
  readonly edit = output<string>();

  /** Quick view — don't also trigger the card's navigate-on-click. */
  protected onQuickView(e: Event): void {
    e.stopPropagation();
    this.quickView.emit(this.item().id);
  }

  /** The cover to show: the item's own cover if it has one, else the first child that carries
   *  an image (its hero, or its first). A parent with no photo but variants/packages that do gets
   *  a real picture instead of the placeholder (Liam 2026-12-10). */
  protected readonly resolvedCover = computed<string | null>(() => {
    const own = this.item().coverUrl;
    if (own) return own;
    const kids = Array.isArray(this.item().children) ? (this.item().children as VariantChild[]) : [];
    for (const c of kids) {
      const imgs = Array.isArray(c?.images) ? c.images! : [];
      const cover = imgs.find((i) => i?.is_hero)?.url ?? imgs[0]?.url ?? null;
      if (cover) return cover;
    }
    return null;
  });

  protected cardSrc(): string | null {
    return sizedImage(this.resolvedCover(), 480);
  }

  protected onFavClick(e: Event): void {
    e.stopPropagation(); // the host click selects the card
    this.favouriteToggled.emit(this.item().id);
  }

  /** Item has picker dimensions (variants, incl. free-pick) — the buyer must choose
   *  before adding, so the "+" opens the Quick View instead of blind-adding (Liam). */
  protected readonly hasVariantDims = computed(() =>
    // pV2-STORE-PACKAGES-01 — packages are picker dimensions too → "Select options".
    !!variantMatrixFor((this.item().attributes as Record<string, unknown> | null) ?? null, childrenOfType(this.item().children, 'variant'))?.dimensions.length,
  );
  /** pV2-STORE-VARIANT-CHILDREN-01 — real variant CHILD rows present → show the packages
   *  drill button. Distinct from hasVariantDims (which also covers Option-Levels dims held
   *  in attributes): the drill is about real child items only. */
  protected readonly childCount = computed(() =>
    (Array.isArray(this.item().children) ? (this.item().children as VariantChild[]) : [])
      .filter((v) => String(v?.name ?? '').trim() !== '').length,
  );
  protected readonly hasChildren = computed(() => this.childCount() > 0);
  /** The card's price unit suffix ("per week", "per 200 guests", "(Max 300)") — the SAME
   *  shared helper the quick view uses, so the card reads the same (Liam 2026-11-25). */
  protected readonly unitSuffix = computed(() => {
    const it = this.item();
    // The suffix must match the SOURCE of the "From" price: when that price is a priced
    // variant child (packages/sizes), use THAT child's unit — else a £2,516 Small-package
    // (platter, serves 50) price reads "per guest" off the parent's stale base unit
    // (Liam 2026-11-26, "notice the per guest on the parent").
    const child = this.fromChild();
    const unit = child ? child.unit : it.unit;
    const timeUnit = child ? child.timeUnit : it.timeUnit;
    // pV2-STORE-HIRE-UNIT-01 — a standard-hire item (time_unit = 'standard') reads the
    // supplier's hire WINDOW ("For 5 days", "1 to 3 days") instead of a "per …" rate; the
    // price is the hire, not a per-day/week figure (Liam 2026-12-10).
    if (unit === 'time' && timeUnit === 'standard') {
      return hirePeriodLabel(it.supplierHireMinDays, it.supplierHireMaxDays);
    }
    if (child) {
      const cCap = child.attributes?.capacity;
      return unitLabelFor(child.unit, child.timeUnit, child.serves, typeof cCap === 'number' ? cCap : null);
    }
    const cap = (it.attributes as Record<string, unknown> | null)?.['capacity'];
    return unitLabelFor(it.unit, it.timeUnit, it.serves, typeof cap === 'number' ? cap : null);
  });
  /** The unit line under Cost, ALWAYS shown for card consistency — the shared helper returns
   *  '' for the default 'each' unit (deliberately, so other surfaces stay clean), so fall back
   *  to "each" here so every card has the two-line price block (Liam 2026-12-07). */
  protected readonly unitSuffixDisplay = computed(() => {
    const s = this.unitSuffix();
    if (s) return s;
    // pV2-STORE-HIRE-UNIT-01 — a standard-hire item whose supplier set no window
    // coalesces to "per hire", never "each" (Liam 2026-12-10, "each → else/nvl").
    const it = this.item();
    const child = this.fromChild();
    const unit = child ? child.unit : it.unit;
    const timeUnit = child ? child.timeUnit : it.timeUnit;
    return (unit === 'time' && timeUnit === 'standard') ? 'per hire' : 'each';
  });
  /** pV2-STORE-VARIANT-CHILDREN-01 — the item's own GROUP LABEL (packages_meta.label,
   *  e.g. "Space" / "Colour"), defaulting to "Package". Drives the drill button + back
   *  bar so the wording matches how the supplier named the group. Pluralised for display
   *  (the drill always shows the whole group). */
  protected readonly packageLabel = computed(() => {
    const it = this.item();
    const attrs = it.attributes as Record<string, unknown> | null;
    // Variant children → packages_meta ("Space" / "Colour"); add-on-only → addons_meta
    // ("Extras"). So the drill reads "Extras for Food Truck", "Spaces for The O2", etc.
    const hasVariants = childrenOfType(it.children, 'variant').length > 0;
    const meta = attrs?.[hasVariants ? 'packages_meta' : 'addons_meta'] as { label?: unknown } | undefined;
    return typeof meta?.label === 'string' && meta.label.trim() ? meta.label.trim() : (hasVariants ? 'Package' : 'Extra');
  });
  protected readonly packageLabelPlural = computed(() => pluralise(this.packageLabel()));
  /** Drill the grid into this parent's children (URL-is-state): set ?parent (+ the parent
   *  name/label for the back bar), clear the category/tag selection so every child shows,
   *  keep the pinned-supplier route intact. */
  protected drillPackages(e: Event): void {
    e.stopPropagation(); // never bubble to the card's open()
    const it = this.item();
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { parent: it.bpin ?? it.id, pkgName: it.name, pkgLabel: this.packageLabelPlural(), cat: null, sub: null, sub2: null, tag: null, item: null },
      queryParamsHandling: 'merge',
    });
  }

  /** pV2-STORE-PACKAGES-01 — a variant item's card price is the LOWEST priced option
   *  ("From £x"); every option is priced (no parent cost). Plain items use base price. */
  /** The variant child the "From" price comes from (cheapest PRICED option), or null when
   *  the price is the item's own base/tier price. ONE source so fromPrice and unitSuffix
   *  can't diverge (Liam 2026-11-26). */
  protected readonly fromChild = computed<VariantChild | null>(() => {
    // Variant AND space children are both priced OPTIONS of the parent (a Venue's rooms are
    // type='space', Liam 2026-12-09) — the card's "From" price is the cheapest of either.
    // Add-ons stay excluded (they're extras, not the offering).
    const all = this.item().children;
    const kids = ([...childrenOfType(all, 'variant'), ...childrenOfType(all, 'space')] as VariantChild[])
      .filter((v) => Number.isFinite(Number(v?.cost)) && Number(v?.cost) > 0);
    if (!kids.length) return null;
    return kids.reduce((lo, v) => (Number(v.cost) < Number(lo.cost) ? v : lo));
  });

  protected readonly fromPrice = computed<number | null>(() => {
    const it = this.item();
    const attrs = it.attributes as Record<string, unknown> | null;
    // Real variant child rows → the lowest option cost (add-ons excluded — they're extras).
    const child = this.fromChild();
    if (child) return Number(child.cost);
    // Priced options (tiers / spaces) → the lowest option (legacy JSON packages).
    const pkgs = Array.isArray(attrs?.['packages']) ? (attrs!['packages'] as { cost?: unknown }[]) : [];
    const costs = pkgs.map((p) => Number(p?.cost)).filter((c) => Number.isFinite(c) && c > 0);
    if (costs.length) return Math.min(...costs);
    // Single / priced item → base price.
    if (it.basePrice != null) return it.basePrice;
    // Volume mode → no base; the price is the volume tiers' entry (lowest min-qty).
    const tiers = Array.isArray(attrs?.['price_tiers']) ? (attrs!['price_tiers'] as { min?: unknown; price?: unknown }[]) : [];
    if (tiers.length) {
      const entry = tiers.reduce((lo, t) => (Number(t.min ?? 1) < Number(lo.min ?? 1) ? t : lo));
      const p = Number(entry.price);
      if (Number.isFinite(p) && p > 0) return p;
    }
    return null;
  });
  /** "+" button label — for variant items, "Select <group label>" (e.g. "Select Colour",
   *  "Select Package") so the hover matches how the supplier named the group, instead of a
   *  generic "Select options" (Liam 2026-12-15); else the quote toggle. */
  protected readonly quoteBtnLabel = computed(() =>
    this.hasVariantDims() ? 'Select ' + this.packageLabel() : (this.quoted() ? 'Added to Quote' : 'Add to Quote')
  );

  protected onQuoteClick(e: Event): void {
    e.stopPropagation();
    // Variants → send them to the picker (Quick View), never a blind add-to-quote.
    if (this.hasVariantDims()) { this.quickView.emit(this.item().id); return; }
    this.quoteToggled.emit(this.item().id);
  }

  /** Clicking the card opens the item page (pV2-STORE-01). Owners land on the
   *  editor (works for their own drafts); everyone else opens the read-only
   *  view (`?view=1`) — which the page resolves to moderate for ballpark admins
   *  and view for agents. The Edit button below is the owner's explicit edit. */
  protected open(): void {
    // Browse-only surfaces (the public shopfront) ALWAYS open the read-only Quick View
    // on a body click — even for admins/owners. Editing there is via the pencil in the
    // dialog, never a jump to the editor/approve page (Liam 2026-09-25).
    if (this.quickViewOnly() && this.showQuickView()) { this.quickView.emit(this.item().id); return; }
    const owned = this.item().ownedByActiveOrg;
    // pV2-ADMIN-ORG-ITEM-CREATE-01 — admin editing a supplier's catalogue: a card
    // click opens the org-scoped item editor (takes precedence over review/QV).
    const adminOrg = this.adminEditOrgId();
    if (adminOrg) {
      void this.router.navigate(['/admin/orgs', adminOrg, 'items', this.item().id]);
      return;
    }
    // BE-00126 — a ballpark admin MODERATES: a card click opens the review page
    // (item-edit moderator mode) so they can Approve/Reject straight from the
    // approvals queue, never the read-only Quick View dead-end. Mirrors the
    // item-preview "Review product" link (isModerator wins over ?view).
    if (this.isAdmin()) {
      void this.router.navigate(['/store/items', this.item().bpin ?? this.item().id]);
      return;
    }
    // BE-00104 — a marketplace/browse surface must NEVER route a card click to
    // the edit screen, even for the owner: the click opens the read-only Quick
    // View DIALOG (matching list/table view, which already emits entitySelected
    // → quick view for every row). Editing is owner-in-store only, reached via
    // the explicit Edit pencil below — never a body click. Read-only surfaces
    // without a quick view (none today) fall back to the read-only item page.
    if (this.showQuickView()) {
      this.quickView.emit(this.item().id);
      return;
    }
    void this.router.navigate(
      ['/store/items', this.item().bpin ?? this.item().id],
      owned ? {} : { queryParams: { view: 1 } }
    );
  }

  /** The Edit link navigates itself — don't also trigger the card open. */
  protected onEditClick(e: Event): void {
    e.stopPropagation();
  }

  /** My Shop Edit pencil → open the Quick Edit dialog (host-owned), not the card open. */
  protected onEditInline(e: Event): void {
    e.stopPropagation();
    this.edit.emit(this.item().id);
  }

  /** Build-from-components entry — SHELVED (the button was replaced by Reclassify).
   *  Output kept for back-compat with the grid's passthrough; no longer emitted. */
  readonly build = output<string>();
  protected onBuild(e: Event): void {
    e.stopPropagation();
    this.build.emit(this.item().id);
  }

  /** Reclassify THIS item (owner-only) — the host opens the shared reclassify picker. */
  readonly reclassify = output<string>();
  protected onReclassify(e: Event): void {
    e.stopPropagation();
    this.reclassify.emit(this.item().id);
  }
  /** "…" → pull up the multipick bar for THIS item alone (the host selects only it). */
  readonly moreActions = output<string>();
  protected onMore(e: Event): void {
    e.stopPropagation();
    this.moreActions.emit(this.item().id);
  }

  // ── Owner item management (pV2-STORE-01) ──────────────────────────────────
  /** Emitted after a mutation so the host grid can refresh its list. */
  readonly changed = output<void>();
  /** Guards against double-submits while a mutation is in flight. */
  protected readonly busy = signal(false);

  protected onDuplicate(e: Event): void {
    e.stopPropagation();
    if (this.busy()) return;
    this.busy.set(true);
    const adminOrg = this.adminEditOrgId();
    const dup = adminOrg && !this.item().ownedByActiveOrg
      ? this.store.duplicateForOrg(adminOrg, this.item().id)
      : this.store.duplicate(this.item().id);
    firstValueFrom(dup)
      .then((copy) => {
        // Open the new copy in the editor so it can be tweaked + saved.
        void this.router.navigate(
          adminOrg && !this.item().ownedByActiveOrg
            ? ['/admin/orgs', adminOrg, 'items', copy.id] // admin route stays UUID
            : ['/store/items', copy.bpin ?? copy.id]
        );
      })
      .catch(() => { /* host keeps the row; a toast lands with the dialog work */ })
      .finally(() => this.busy.set(false));
  }
  protected async onToggleActive(e: Event): Promise<void> {
    e.stopPropagation();
    if (this.busy()) return;
    const item = this.item();
    const activating = !item.isActive;
    // Only approved items can go live (the button is also disabled otherwise).
    if (activating && item.approvalStatus !== 'approved') return;
    const ok = await this.confirm.ask(
      activating
        ? {
            title: 'Activate item?',
            message: 'This will make this item available for purchase.',
            confirmLabel: 'Activate',
            cancelLabel: 'Cancel',
            danger: false,
            icon: 'eye',
          }
        : {
            title: 'Deactivate item?',
            message: 'This will make this item unavailable for purchase.',
            confirmLabel: 'Deactivate',
            cancelLabel: 'Cancel',
            danger: false,
            icon: 'eye-off',
          }
    );
    if (!ok) return;
    const adminOrg = this.adminEditOrgId();
    this.run(adminOrg && !item.ownedByActiveOrg
      ? this.store.setActiveForOrg(adminOrg, item.id, activating)
      : this.store.setActive(item.id, activating));
  }
  protected async onTrash(e: Event): Promise<void> {
    e.stopPropagation();
    if (this.busy()) return;
    const ok = await this.confirm.ask({
      title: `Delete “${this.item().name}”?`,
      message: 'This removes it from your store.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
    });
    if (!ok) return;
    const adminOrg = this.adminEditOrgId();
    this.run(adminOrg && !this.item().ownedByActiveOrg
      ? this.store.removeForOrg(adminOrg, this.item().id)
      : this.store.remove(this.item().id));
  }

  // ── Moderation decisions (pV2-STORE-APPROVALS-01) ─────────────────────────
  /** Approve / reject the pending item inline. `decide` pipes bust() (grid reloads
   *  via rev) and `run` emits `changed` so the host refetches — the item then drops
   *  off the pending queue. Server enforces moderator authority; this is UX gating. */
  protected onApprove(e: Event): void {
    e.stopPropagation();
    this.run(this.store.decide(this.item().id, 'approve'));
  }
  protected onReject(e: Event): void {
    e.stopPropagation();
    this.run(this.store.decide(this.item().id, 'reject'));
  }

  private run(op: Observable<unknown>): void {
    if (this.busy()) return;
    this.busy.set(true);
    firstValueFrom(op)
      .then(() => this.changed.emit())
      .catch(() => { /* host keeps the row; a toast lands with the dialog work */ })
      .finally(() => this.busy.set(false));
  }
}
