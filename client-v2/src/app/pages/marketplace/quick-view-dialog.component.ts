import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, linkedSignal, output, resource, signal, viewChild } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth/auth.service';
import { StoreItemService } from '../../core/store/store-item.service';
import { MarkdownPipe } from '../../shared/markdown.pipe';
import { LucideAngularModule } from 'lucide-angular';
import { DialogModule } from 'primeng/dialog';
import { CatalogueItem, ItemsQuery } from '../../shared/catalogue/catalogue.types';
import { CatalogueService } from '../../core/marketplace/catalogue.service';
import { itemEditLink } from '../../shared/catalogue/item-edit-link';
import { ItemAttributeCardsComponent } from '../../shared/catalogue/item-attribute-cards.component';
import { ItemVariantPickerComponent } from '../../shared/catalogue/item-variant-picker.component';
import { AddonMultipickerComponent, AddedAddon } from '../../shared/catalogue/addon-multipicker.component';
import { CollectionStripComponent, Strip } from '../../shared/catalogue/collection-strip.component';
import { allVariantImages, variantMatrixFor, childrenOfType, unitLabelFor, hirePeriodLabel } from '../../shared/catalogue/variants.util';
import { tierUnitPrice } from '@ballpark/line-pricing';
import { SupplierProfilePaneComponent } from './supplier-profile-pane.component';

/** Add-to-ballpark payload — the item + the chosen variant (pV2-STORE-VARIANTS-
 *  UPCHARGE-01). `variant` is null when the item has no variants / nothing picked. */
export interface QuickAddEvent {
  id: string;
  variant: { values: Record<string, string>; upcharge: number; label: string } | null;
  /** HOW MANY — the count chosen in the dialog (≥1). */
  quantity: number;
  /** pV2-STORE-QTY-TIME-01 — HOW LONG: the duration (periods) for a `time` item;
   *  omitted for non-time items (⇒ 1 in the formula). */
  periods?: number;
  /** Chosen add-ons (pV2-ADDONS-02) — each becomes its own `kind='addon'` cart line.
   *  Empty / omitted when none picked. */
  extras?: { itemId: string; quantity: number }[];
  /** Opt-in to the item's optional install service (Liam 2026-11-30) — the "Optional
   *  services" checkbox. Install is opt-in (line default off), so this pre-sets the line's
   *  `installed` on add. NOTE: honoured once the configure→add path threads it (today the
   *  add path drops quick-view config — same deferral as variant/extras). */
  installed?: boolean;
}

type Pane = 'item' | 'supplier';

/** pV2-STORE-QUICKVIEW-SUPPLIER-01 — the marketplace Quick View, now a TWO-PAGE
 *  overlay: "Item details" and "Supplier profile", switchable by a labelled segmented
 *  control (reusing the `.bp-projnav` pattern — white track / dark selected) AND a
 *  horizontal swipe on touch. The two panes live in a 200%-wide track that
 *  translateX-es between 0 and -50%; both inputs drive one `pane` signal; opening a
 *  new item resets to Item. Page 1 refines the existing item view (eyebrow → title →
 *  description → image carousel → supplier+location → price → variants → spec groups →
 *  Add to ballpark); the item image is plain object-contain on neutral (DECISION 2).
 *  Page 2 is `app-supplier-profile-pane` (cover+logo, name+location, website, markdown
 *  description, "Past projects" gallery). No "Source" field (display-only removal), no
 *  "approved" badge, no store navigation (deferred) — the switcher never routes, so
 *  Marketplace stays mounted behind and closing restores search/filters/scroll. */
@Component({
  selector: 'app-quick-view-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CurrencyPipe,
    RouterLink,
    LucideAngularModule,
    DialogModule,
    ItemAttributeCardsComponent,
    ItemVariantPickerComponent,
    AddonMultipickerComponent,
    CollectionStripComponent,
    SupplierProfilePaneComponent,
    MarkdownPipe,
  ],
  template: `
    <p-dialog
      [visible]="!!item()"
      (visibleChange)="onVisible($event)"
      styleClass="bp-modal bp-quickview"
      [closable]="true"
      [closeOnEscape]="true"
      [dismissableMask]="true"
      [modal]="true"
      [style]="{ width: '1040px', maxWidth: '96vw' }"
    >
      <!-- Templates stay UNCONDITIONAL so PrimeNG's ContentChildren registers
           them (an outer @if hid them → empty dialog); guard inside instead. -->
      <!-- The page switcher lives in the header (never scrolls) — a labelled
           segmented control + roving tabindex; arrow keys move between panes. -->
      <ng-template pTemplate="header">
        @if (displayItem(); as it) {
          <div class="bp-qv-head grid w-full items-center gap-3">
            <!-- Supplier context, top-left (Liam 2026-11-10): the supplier's logo
                 (store icon fallback) + name. A Back button appears when you've followed a
                 collection/related link — it pops back toward the item you opened from. -->
            <div class="bp-qv-head__supplier flex min-w-0 items-center gap-2">
              @if (canGoBack()) {
                <button type="button" class="bp-qv-back" (click)="goBack()" aria-label="Back">
                  <lucide-icon name="arrow-left" [size]="16" /> Back
                </button>
              }
              @if (it.supplierLogoUrl) {
                <img class="bp-qv-head__logo" [src]="it.supplierLogoUrl" [alt]="it.supplierName" />
              } @else {
                <lucide-icon name="store" [size]="18" class="shrink-0" />
              }
              <span class="truncate">{{ it.supplierName }}</span>
            </div>
            <div class="bp-projnav justify-self-center" role="tablist" aria-label="Quick view pages"
                 (keydown.arrowright)="setPane('supplier', true)"
                 (keydown.arrowleft)="setPane('item', true)">
              <button type="button" role="tab" id="qv-tab-item" class="bp-projnav-opt"
                      [class.bp-projnav-opt--active]="pane() === 'item'"
                      [attr.aria-selected]="pane() === 'item'"
                      [attr.tabindex]="pane() === 'item' ? 0 : -1"
                      aria-controls="qv-pane-item"
                      (click)="setPane('item')">
                @if (pane() === 'item') { <lucide-icon name="check" [size]="15" /> }
                Item details
              </button>
              <button type="button" role="tab" id="qv-tab-supplier" class="bp-projnav-opt"
                      [class.bp-projnav-opt--active]="pane() === 'supplier'"
                      [attr.aria-selected]="pane() === 'supplier'"
                      [attr.tabindex]="pane() === 'supplier' ? 0 : -1"
                      aria-controls="qv-pane-supplier"
                      (click)="setPane('supplier')">
                @if (pane() === 'supplier') { <lucide-icon name="check" [size]="15" /> }
                Supplier profile
              </button>
            </div>
            <!-- Right spacer keeps the switcher centred in the 1fr/auto/1fr grid. -->
            <div></div>
          </div>
        }
      </ng-template>

      @if (displayItem(); as it) {
        <div class="bp-qv-viewport"
             (touchstart)="onTouchStart($event)"
             (touchmove)="onTouchMove($event)"
             (touchend)="onTouchEnd()"
             (touchcancel)="onTouchEnd()">
          <div class="bp-qv-track" [class.bp-qv-track--drag]="dragging()"
               [style.transform]="trackTransform()"
               [style.height]="trackH() ? trackH() + 'px' : null">
            <!-- PAGE 1 — Item details. -->
            <section #itemPane class="bp-qv-pane bp-qv-pane--item" role="tabpanel"
                     id="qv-pane-item" aria-labelledby="qv-tab-item"
                     [attr.aria-hidden]="pane() !== 'item' ? 'true' : null"
                     [attr.inert]="pane() !== 'item' ? '' : null">
              <!-- ONE layout (Liam 2026-11-12). LEFT = the image, held fixed while the
                   RIGHT column (all the detail) scrolls. Equal-width columns. -->
              <div class="bp-qv2">
                <div #imgCol class="bp-qv2__main min-w-0">
                  @if (imageList().length) {
                    <!-- Main image with prev/next arrows; thumbnails below. -->
                    <div class="bp-qv2__hero-wrap">
                      <img class="bp-qv2__hero" [src]="heroImage()" [alt]="it.name" />
                      @if (imageList().length > 1) {
                        <button type="button" class="bp-qv2__nav bp-qv2__nav--prev" aria-label="Previous image" (click)="heroStep(-1)">
                          <lucide-icon name="chevron-left" [size]="20" />
                        </button>
                        <button type="button" class="bp-qv2__nav bp-qv2__nav--next" aria-label="Next image" (click)="heroStep(1)">
                          <lucide-icon name="chevron-right" [size]="20" />
                        </button>
                      }
                    </div>
                    @if (imageList().length > 1) {
                      <div class="bp-qv2__thumbs mt-2">
                        @for (img of imageList(); track img; let i = $index) {
                          <button type="button" class="bp-qv2__thumb" [class.bp-qv2__thumb--on]="heroIdx() === i"
                                  [attr.aria-label]="'Image ' + (i + 1)" (click)="heroIdx.set(i)">
                            <img [src]="img" [alt]="it.name + ' image ' + (i + 1)" />
                          </button>
                        }
                      </div>
                    }
                  } @else {
                    <div class="bp-qv2__hero bp-qv2__hero--empty flex items-center justify-center text-secondary">
                      <lucide-icon name="store" [size]="28" [strokeWidth]="1.5" />
                    </div>
                  }
                </div>

                <!-- RIGHT: all the detail — capped to the image column's height so
                     the image shows in full and the detail scrolls beside it. -->
                <div class="bp-qv2__side" [style.--qv-side-max.px]="sideMaxH()">
                  <h2 class="bp-qv2__name">@if (it.parentName) {<span class="font-normal text-secondary">{{ it.parentName }} — </span>}{{ it.name }}</h2>
                  @if (it.description) {
                    <div class="bp-md bp-body text-secondary" [innerHTML]="it.description | md"></div>
                  }
                  <!-- Optional services (Liam 2026-11-30): the install service is an OPT-IN extra
                       (real case: "standard service includes install & de-rig, but for an additional
                       charge we'll work with the designer for 2 days…"). Sits under the parent
                       description so the opt-in is ABOVE the cart it drives. A checkbox opts in; it
                       rides the add payload (installOptIn) + shows the live install row in the cart. -->
                  @if (it.installDescription) {
                    <hr class="bp-qv2__rule" />
                    <div>
                      @if ((it.installCost ?? 0) > 0) {
                        <!-- Priced install → an OPT-IN extra (adds a cart line). -->
                        <span class="bp-qv-spec__label"><lucide-icon name="wrench" [size]="13" /> Optional services</span>
                        <label class="mt-2 flex cursor-pointer items-start gap-2.5">
                          <input type="checkbox" class="bp-check mt-0.5 shrink-0" [checked]="installOptIn()"
                                 (change)="installOptIn.set(!installOptIn())" aria-label="Add the optional service" />
                          <span class="bp-md bp-body-small text-secondary" [innerHTML]="it.installDescription | md"></span>
                        </label>
                      } @else {
                        <!-- Free install (cost 0) → it's INCLUDED, not an opt-in (Liam 2026-12-01). -->
                        <span class="bp-qv-spec__label"><lucide-icon name="check" [size]="13" /> Included services</span>
                        <div class="mt-2 bp-md bp-body-small text-secondary" [innerHTML]="it.installDescription | md"></div>
                      }
                    </div>
                  }
                  <!-- Standing base price hides whenever the item has a variant picker
                       (Liam 2026-11-24): the variant buttons carry no price (showPrice
                       false) and the configured price rides the Add-to-ballpark CTA, so a
                       "From £X" up top is misleading. Non-variant items still show it. -->
                  @if (!hasVariantDims() && it.basePrice !== null) {
                    <div class="bp-price-large">Cost {{ it.basePrice | currency: 'GBP' : 'symbol' : '1.0-0' }}@if (priceUnitLabel(it); as u) { <span class="bp-body-small font-normal text-secondary">&nbsp;{{ u }}</span> }</div>
                  }
                  <!-- Variant group — only when the item actually has variants (incl. Option
                       Levels). The configured price rides the "Add to ballpark · £…" CTA, so
                       the picker shows no price here. A separator precedes it only when shown,
                       so an add-on-only item never gets a stray divider. -->
                  @if (hasVariantDims()) {
                    <app-item-variant-picker [attributes]="it.attributes ?? null" [variants]="variantChildren()" [basePrice]="it.basePrice"
                                             [showPrice]="false" [initialSelection]="preselectVariant()"
                                             (selectionChange)="chosenCombo.set($event)" (imageChange)="onVariantImage($event)" />
                  }

                  <!-- pV2-ADDONS-01 — add-ons as their own group (buyer picks extras; each
                       becomes its own line). Rendered through the same picker, keyed off the
                       item's addons_meta for the group label/presentation. -->
                  <!-- The item cart = the add-on picker ONLY (pV2-ADDONS-02): the dropdown + its
                       extras list + total. Self-contained; the parent is added by the footer CTA. -->
                  @if (hasCart()) {
                    <hr class="bp-qv2__rule" />
                    <!-- Variant + cart (Liam 2026-11-30): the parts/add-ons attach to — and price
                         off — the chosen config, so they stay LOCKED until a configuration is
                         picked. No blind add onto an unresolved base. Items with no variant dims
                         show the cart straight away (needsSelection false). -->
                    @if (needsSelection()) {
                      <p class="bp-body-small flex items-center gap-1.5 text-secondary">
                        <lucide-icon name="lock" [size]="14" class="shrink-0 text-muted" />
                        Choose a configuration above to add extras.
                      </p>
                    } @else {
                      <app-addon-multipicker [addons]="addonChildren()" [spaces]="spaceChildren()" [bundleParts]="bundleChildren()" [label]="addonLabel()" [spacesLabel]="spacesLabel()"
                                             [initial]="initialExtras()"
                                             [parentLine]="parentCartLine()" [parentQty]="qty()" (parentQtyChange)="qty.set($event)"
                                             [parentIsTime]="isTimeItem()" [parentPeriods]="periods()" [parentPeriodsLabel]="periodsLabel()" (parentPeriodsChange)="periods.set($event)"
                                             [parentHireLabel]="hireWindowLabel()"
                                             [installCost]="it.installCost ?? null" [installUnit]="it.installUnit ?? null" [installOn]="installOptIn()"
                                             (imageChange)="onVariantImage($event)" />
                    }
                  }

                  @if (tiers().length) {
                    <hr class="bp-qv2__rule" />
                    <div>
                      <span class="bp-qv-spec__label"><lucide-icon name="tags" [size]="13" /> Volume pricing@if (tierPriceUnit()) {&nbsp;· {{ tierPriceUnit() }}}</span>
                      <dl class="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
                        @for (t of tiers(); track $index) {
                          <dt class="bp-body-small text-secondary">{{ t.min }}@if (t.max != null) {–{{ t.max }}} @else {+}</dt>
                          <dd class="bp-body-small text-text">£{{ t.price }}</dd>
                        }
                      </dl>
                    </div>
                  }
                  <app-item-attribute-cards [attributes]="it.attributes ?? null" />

                  <!-- pV2-ADDONS-02 — Related items (complements this item points at) FIRST, then
                       the membership Collections. ONE behaviour: every member is a LINK (click →
                       open it, with a Back button to return). Add-to-cart is the add-ons picker only. -->
                  @for (col of related(); track col.id) {
                    <hr class="bp-qv2__rule" />
                    <app-collection-strip [strip]="col" icon="sparkles" (open)="onOpenItem($event)" />
                  }
                  @for (col of collections(); track col.id) {
                    <hr class="bp-qv2__rule" />
                    <app-collection-strip [strip]="col" icon="layers" (open)="onOpenItem($event)" />
                  }
                </div>
              </div>
            </section>

            <!-- PAGE 2 — Supplier profile (reads GET /api/marketplace/suppliers/:id). -->
            <section #supplierPane class="bp-qv-pane bp-qv-pane--supplier" role="tabpanel"
                     id="qv-pane-supplier" aria-labelledby="qv-tab-supplier"
                     [attr.aria-hidden]="pane() !== 'supplier' ? 'true' : null"
                     [attr.inert]="pane() !== 'supplier' ? '' : null">
              <app-supplier-profile-pane [supplierId]="it.supplierId" [wide]="true" />
            </section>
          </div>
        </div>
      }

      <ng-template pTemplate="footer">
        @if (displayItem(); as it) {
          <!-- Ballpark ID pinned to the footer's left edge (mr-auto), opposite the
               Edit/Close actions. Empty slot still holds the left so buttons stay right. -->
          <div class="mr-auto min-w-0">
            @if (it.bpin; as id) {
              <p class="bp-caption truncate text-secondary">Ballpark ID&nbsp;·&nbsp;<span class="text-text" style="font-family: var(--font-mono); letter-spacing: .03em;">{{ id }}</span></p>
            }
          </div>
          @if (canManage() && editLink(); as link) {
            <!-- Edit pencil — ONLY in a management surface (My Shop / Approvals), never on
                 the read-only Marketplace browse. Gated by canManage so an admin peeking at
                 a live item from the browse can't jump to the editor (Liam 2026-10-28). -->
            <!-- BE-00150 — do NOT close() on Edit: that would clear the host's ?qv before
                 navigating, so Back wouldn't reopen the Quick View. Let the navigation unmount
                 the dialog; the URL (?qv=<id>) survives, and Back re-derives it. -->
            <a [routerLink]="link" class="bp-btn--secondary">
              <lucide-icon name="square-pen" [size]="15" /> Edit
            </a>
          }
          @if (canManage() && canDecide()) {
            <!-- pV2-STORE-APPROVALS-01 — moderator approve/reject (parity with the
                 card queue). Soft green / red (feedback). Server enforces authority. -->
            <button type="button" class="bp-act bp-act--green" [disabled]="busy()" (click)="decide('approve')">
              <lucide-icon name="check" [size]="15" /> Approve
            </button>
            <button type="button" class="bp-act bp-act--red" [disabled]="busy()" (click)="decide('reject')">
              <lucide-icon name="octagon-x" [size]="15" /> Reject
            </button>
          }
          @if (showAdd() && (!hasCart() || isTimeItem())) {
            <!-- Footer Qty = the COUNT (how many). pV2-STORE-QTY-TIME-01: a time item also
                 gets a DURATION stepper (periods) + its unit ("Weeks"). With a cart the
                 duration lives in the cart's parent row, so only Qty shows here. -->
            <div class="flex items-center gap-1.5">
              <span class="bp-field-label">Qty</span>
              <button type="button" class="bp-qty-step" aria-label="Decrease quantity" (click)="stepQty(-1)"><lucide-icon name="minus" [size]="13" /></button>
              <input type="number" min="1" step="1" inputmode="numeric" class="bp-input-field text-center" style="width: 4rem;"
                     [value]="qty()" (input)="setQty($any($event.target).value)" aria-label="Quantity" />
              <button type="button" class="bp-qty-step" aria-label="Increase quantity" (click)="stepQty(1)"><lucide-icon name="plus" [size]="13" /></button>
            </div>
            @if (isTimeItem() && !hasCart()) {
              <div class="flex items-center gap-1.5">
                <button type="button" class="bp-qty-step" aria-label="Decrease duration" (click)="stepPeriods(-1)"><lucide-icon name="minus" [size]="13" /></button>
                <input type="number" min="1" step="1" inputmode="numeric" class="bp-input-field text-center" style="width: 4rem;"
                       [value]="periods()" (input)="setPeriods($any($event.target).value)" aria-label="Duration" />
                <button type="button" class="bp-qty-step" aria-label="Increase duration" (click)="stepPeriods(1)"><lucide-icon name="plus" [size]="13" /></button>
                <span class="bp-meta text-secondary">{{ periodsLabel() }}</span>
              </div>
            }
          }
          <button type="button" class="bp-btn--secondary" (click)="close.emit()">Close</button>
          @if (editLineId() && hasCart()) {
            <!-- pV2-ADDONS-02 full edit — reconcile the in-project bundle to the picker's
                 current set (add / remove / qty). Shown only when editing a project line. -->
            <button type="button" class="bp-btn--primary" (click)="emitUpdate()">Update ballpark</button>
          }
          @if (showAdd()) {
            @if (needsSelection()) {
              <!-- Variants: force a choice first (Liam) — no blind add-to-cart. -->
              <button type="button" class="bp-btn--primary" disabled>Select options</button>
            } @else {
              <button type="button" class="bp-btn--primary" (click)="emitAdd(it)">
                Add to ballpark@if (ctaDisplayTotal() !== null) { &nbsp;·&nbsp;{{ ctaDisplayTotal() | currency: 'GBP' : 'symbol' : '1.0-0' }} }
              </button>
            }
          }
        }
      </ng-template>
    </p-dialog>
  `,
  styles: [
    `
      /* Two-page switcher (pV2-STORE-QUICKVIEW-SUPPLIER-01). The viewport clips the
         200%-wide track horizontally; touch-action pan-y lets the dialog body scroll
         vertically while we own horizontal swipes. */
      .bp-qv-viewport { overflow: hidden; width: 100%; touch-action: pan-y; }
      .bp-qv-track {
        position: relative;
        width: 200%;
        min-height: 160px;
        transition: transform 0.32s cubic-bezier(0.4, 0, 0.2, 1), height 0.24s ease;
        will-change: transform;
      }
      /* Follow the finger with no animation during an active drag. */
      .bp-qv-track--drag { transition: none; }
      /* Each pane = one viewport width (50% of the 200% track); absolute so the
         inactive (offscreen) pane never adds to the measured height — the track
         height is driven to the ACTIVE pane's height in TS (ResizeObserver). */
      .bp-qv-pane { position: absolute; top: 0; width: 50%; }
      .bp-qv-pane--item { left: 0; }
      .bp-qv-pane--supplier { left: 50%; }
      @media (prefers-reduced-motion: reduce) {
        .bp-qv-track { transition: none; }
      }

      /* .bp-qv-spec* live in global styles.css (shared with the item view).
         The image carousel chrome moved to app-image-carousel (extract-before-
         duplicate — shared with the supplier "Past projects" gallery). */

      /* ── The item view — equal two-column (images left, details right) ────── */
      .bp-qv2 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 1.75rem;
        align-items: start;
      }
      /* The configurator column stays in view while the left column scrolls. */
      /* Larger product name in layout 2 (Liam: "make the Name a larger font"). */
      .bp-qv2__rule { border: 0; border-top: 1px solid var(--color-border-hairline); margin: 0; }
      /* Collection / Related strips live in app-collection-strip (shared). */
      .bp-qv2__name {
        font-family: var(--font-display, var(--font-body));
        font-size: var(--text-2xl, 1.5rem);
        font-weight: 600;
        line-height: var(--leading-tight, 1.2);
        color: var(--color-text);
        margin: 0;
      }
      /* The detail column scrolls on its own so the image stays fixed beside it. */
      .bp-qv2__side {
        display: flex;
        flex-direction: column;
        gap: 1rem;
        /* Target the image column's height (set inline as --qv-side-max, floored taller
           in TS) so the image shows in full and the detail scrolls beside it — but never
           taller than 82vh so it can't overflow the screen. 78vh fallback before measure.
           A CSS var (not an inline max-height) so the <720px rule below can drop the cap. */
        /* Caps to the image column's height (set inline as --qv-side-max = the image height)
           so the dialog is confined to the image vertically and never grows when a package is
           picked — the extra content scrolls INSIDE the pane. 82vh ceiling so it can't overflow
           the screen; 78vh fallback before measure (Liam 2026-12-01). */
        max-height: min(var(--qv-side-max, 78vh), 82vh);
        overflow-y: auto;
        padding-right: 6px;
      }
      /* Header: supplier left · page switcher centred · layout picker right. */
      .bp-qv-head { grid-template-columns: 1fr auto 1fr; }
      .bp-qv-head__supplier { min-width: 0; font-size: var(--text-lg); font-weight: 600; color: var(--color-text); }
      .bp-qv-head__supplier lucide-icon { color: var(--theme-accent); }
      .bp-qv-head__logo {
        width: 28px;
        height: 28px;
        flex: none;
        border-radius: 50%;
        object-fit: cover;
        border: 1px solid var(--color-border-hairline);
      }
      /* Back button (shown after following a collection/related link). */
      .bp-qv-back {
        display: inline-flex; align-items: center; gap: 0.25rem; flex: none;
        font-size: var(--text-sm); font-weight: 600; color: var(--theme-accent);
        background: none; border: none; cursor: pointer; padding: 0.25rem 0.4rem 0.25rem 0;
      }
      .bp-qv-back:hover { text-decoration: underline; }
      /* Hero photo + thumbnails — standard card radius (Liam: "our standard round").
         A FIXED 4:3 frame + object-fit:cover so every image fills the SAME box (Liam
         2026-11-28 — a bundle mixes a wide lifestyle render with square product shots,
         and varied-ratio images read as "different sizes"). cover crops the white margins
         on product shots (subject fills) and the edges of a wide render; no letterbox. */
      .bp-qv2__hero-wrap { position: relative; width: 100%; aspect-ratio: 4 / 3; }
      .bp-qv2__hero {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
        border-radius: var(--radius-card);
      }
      /* Prev / next arrows over the main image. */
      .bp-qv2__nav {
        position: absolute;
        top: 50%;
        transform: translateY(-50%);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        border: 1px solid var(--color-border-hairline);
        border-radius: 50%;
        background: var(--color-surface);
        color: var(--color-text);
        box-shadow: var(--shadow-sm);
        opacity: 0.92;
        cursor: pointer;
      }
      .bp-qv2__nav:hover { background: var(--color-fill); opacity: 1; }
      .bp-qv2__nav--prev { left: 8px; }
      .bp-qv2__nav--next { right: 8px; }
      /* The empty placeholder still needs a visible frame to hold the icon. */
      .bp-qv2__hero--empty {
        height: 200px;
        background: var(--color-fill);
        border-radius: var(--radius-card);
      }
      .bp-qv2__thumbs { display: flex; flex-wrap: wrap; gap: 0.5rem; }
      .bp-qv2__thumb {
        width: 56px;
        height: 56px;
        padding: 0;
        overflow: hidden;
        border-radius: var(--radius-card);
        border: 1px solid var(--color-border-hairline);
        background: var(--color-fill);
        cursor: pointer;
      }
      .bp-qv2__thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .bp-qv2__thumb--on { border-color: var(--theme-accent); box-shadow: 0 0 0 1px var(--theme-accent); }
      /* Single column on narrow viewports — the detail flows below the image
         (no internal scroll; the whole dialog scrolls instead). */
      @media (max-width: 720px) {
        .bp-qv2 { grid-template-columns: 1fr; gap: 1.25rem; }
        .bp-qv2__side { height: auto; max-height: none; overflow: visible; padding-right: 0; }
      }
    `,
  ],
})
export class QuickViewDialogComponent {
  readonly item = input<CatalogueItem | null>(null);
  /** The price-line unit suffix — the SAME shared helper variants/add-ons use ("per week",
   *  "(Max 300)", …), so the item and its options read identically (Liam 2026-11-25). */
  protected priceUnitLabel(it: CatalogueItem): string {
    // pV2-STORE-HIRE-UNIT-01 — standard hire reads the supplier's window ("For 5 days"),
    // falling back to "per hire" when no window is set, never a "per …" rate.
    if (it.unit === 'time' && it.timeUnit === 'standard') {
      return hirePeriodLabel(it.supplierHireMinDays, it.supplierHireMaxDays) || 'per hire';
    }
    const cap = (it.attributes as Record<string, unknown> | null)?.['capacity'];
    return unitLabelFor(it.unit, it.timeUnit, it.serves, typeof cap === 'number' ? cap : null);
  }
  /** Whether this surface is a management view (My Shop / Approvals). Default false
   *  = read-only: no Edit, no Approve/Reject. The Marketplace browse leaves it false
   *  so the dialog is a pure peek even for owners/admins (Liam 2026-10-28). */
  readonly canManage = input<boolean>(false);
  /** Show the "Add to ballpark" action (off when the item is already in a
   *  project's estimate — a read-only quick view). */
  readonly showAdd = input<boolean>(true);
  /** Pre-select a variant in the picker (a project line's chosen variant shown read-only) —
   *  keyed by dimension name, matching the item's variant matrix (Liam 2026-11-28). */
  readonly preselectVariant = input<Record<string, string> | null>(null);
  /** pV2-ADDONS-02 full edit — the parent project line's row id when this quick-view is
   *  editing an in-project bundle. Non-null → the add-on picker is seeded from the current
   *  bundle and an "Update ballpark" action reconciles it (via the `update` output). */
  readonly editLineId = input<string | null>(null);
  /** The line's CURRENT add-on bundle, seeding the picker when editing (pV2-ADDONS-02). */
  readonly initialExtras = input<AddedAddon[]>([]);
  /** The parent line's CURRENT qty when editing a project item — seeds the cart's parent-row
   *  stepper so Update doesn't reset it. Null / add flow = start at 1 (pV2-ADDONS-02). */
  readonly initialQty = input<number | null>(null);
  /** pV2-STORE-QTY-TIME-01 — the line's CURRENT duration (periods) when editing a `time`
   *  line, so the "How long" stepper seeds from the saved value. Null / add flow = 1. */
  readonly initialPeriods = input<number | null>(null);
  /** The line's CURRENT install opt-in when editing — seeds the Optional-services checkbox so
   *  it reflects the saved state (not a stale unchecked), and shows the install row (Liam 2026-11-30). */
  readonly initialInstalled = input<boolean>(false);
  readonly close = output<void>();
  readonly add = output<QuickAddEvent>();
  /** pV2-ADDONS-02 — the edited bundle: the parent's new qty + the complete desired add-on set,
   *  applied by the host via setLineExtras. Emitted from the "Update ballpark" action. */
  readonly update = output<{ lineId: string; quantity: number; periods?: number; extras: { itemId: string; quantity: number }[]; installed: boolean }>();

  // ── In-dialog navigation (pV2-ADDONS-02) ──────────────────────────────────
  // `item` is the ENTRY item (host-owned). Following a collection/related LINK pushes the
  // clicked item onto `focusStack`; `displayItem` is what the dialog renders (top of stack,
  // else the entry). A Back button pops. The stack resets whenever the entry item changes.
  private readonly catalogue = inject(CatalogueService);
  protected readonly focusStack = linkedSignal<CatalogueItem[]>(() => { this.item(); return []; });
  protected readonly displayItem = computed<CatalogueItem | null>(() => this.focusStack().at(-1) ?? this.item());
  protected readonly canGoBack = computed(() => this.focusStack().length > 0);
  protected goBack(): void { this.focusStack.update((s) => s.slice(0, -1)); }
  /** A strip link was clicked — fetch that item and push it into focus. In a management view
   *  (My Shop / admin) we first search the item's OWN supplier scope so own-org DRAFTS resolve
   *  (a public search only sees approved+active); otherwise / as a fallback, the public search. */
  protected async onOpenItem(key: string): Promise<void> {
    const find = async (q: ItemsQuery): Promise<CatalogueItem | null> =>
      (await this.catalogue.items(q)).items.find((i) => i.bpin === key || i.id === key) ?? null;
    try {
      let hit: CatalogueItem | null = null;
      const sup = this.displayItem()?.supplierId;
      if (this.canManage() && sup) hit = await find({ q: key, supplier: sup });
      hit ??= await find({ q: key });
      if (hit) this.focusStack.update((s) => [...s, hit]);
    } catch { /* member not reachable in this scope — stay on the current item */ }
  }

  /** The add-on picker instance (present only while the add-on group is rendered) —
   *  read at add time for the chosen extras (pV2-ADDONS-02). */
  protected readonly addonPicker = viewChild(AddonMultipickerComponent);

  /** Assemble the add payload — the item id + the chosen variant (values, per-unit
   *  upcharge relative to base, and a display label), or null variant when none — plus
   *  the staged add-on extras, each riding along as its own `kind='addon'` cart line. */
  protected emitAdd(it: CatalogueItem): void {
    const c = this.chosenCombo();
    const base = it.basePrice ?? 0;
    const variant = c
      ? { values: c.values, upcharge: Math.round((c.price - base) * 100) / 100, label: this.chosenLabel() }
      : null;
    // Extras ride along (pV2-ADDONS-02) — only those with a catalogue id are sellable lines.
    // periods (pV2-STORE-QTY-TIME-01) — HOW LONG, only for a time item (else omitted ⇒ 1).
    this.add.emit({ id: it.id, variant, quantity: this.qty(), periods: this.isTimeItem() ? this.periods() : undefined, extras: this.pickedExtras(), installed: this.installOptIn() });
  }

  /** The picker's staged extras as the add/update payload shape — only those with a
   *  catalogue id are sellable lines (pV2-ADDONS-02). */
  private pickedExtras(): { itemId: string; quantity: number }[] {
    return (this.addonPicker()?.extras() ?? [])
      .filter((x) => !!x.id && x.qty > 0) // a bundle part dialled to 0 is skipped — not a line
      .map((x) => ({ itemId: x.id as string, quantity: x.qty }));
  }

  /** "Update ballpark" (full edit) — reconcile the in-project bundle to the picker's
   *  current set, then close. The host applies it via setLineExtras (pV2-ADDONS-02). */
  protected emitUpdate(): void {
    const lineId = this.editLineId();
    if (!lineId) return;
    this.update.emit({ lineId, quantity: this.qty(), periods: this.isTimeItem() ? this.periods() : undefined, extras: this.pickedExtras(), installed: this.installOptIn() });
    this.close.emit();
  }

  private readonly auth = inject(AuthService);
  private readonly store = inject(StoreItemService);
  private readonly api = inject(ApiService);

  // pV2-ADDONS-02 — the collections this item is in (+ their other members), lazy-loaded
  // when the dialog's item changes; drives the collection strip below the content.
  protected readonly collectionsRes = resource({
    params: () => { const id = this.displayItem()?.id; return id ? { id } : undefined; },
    loader: ({ params }) => firstValueFrom(this.api.get<Strip[]>(`/api/marketplace/items/${params.id}/collections`)),
  });
  protected readonly collections = computed<Strip[]>(() => this.collectionsRes.value() ?? []);

  // pV2-ADDONS-02 — Related items: members of the collections this item POINTS AT (not a member of).
  protected readonly relatedRes = resource({
    params: () => { const id = this.displayItem()?.id; return id ? { id } : undefined; },
    loader: ({ params }) => firstValueFrom(this.api.get<Strip[]>(`/api/marketplace/items/${params.id}/related`)),
  });
  protected readonly related = computed<Strip[]>(() => this.relatedRes.value() ?? []);

  /** Edit destination for viewers with rights (owner → their editor; platform admin →
   *  the org-scoped editor/approve page); null otherwise (no pencil). Shared with the
   *  item card's moderation row (extract-before-duplicate). */
  protected readonly editLink = computed<string[] | null>(() => itemEditLink(this.auth.user(), this.displayItem()));

  // ── Moderation (pV2-STORE-APPROVALS-01) ───────────────────────────────────
  /** Approve/Reject show for a ballpark admin on a PENDING item — parity with the
   *  card's inline moderation. A supplier (owner) sees only Edit; client gate only,
   *  the server enforces moderator authority. */
  protected readonly canDecide = computed(
    () => this.auth.user()?.activeOrgType === 'ballpark' && this.displayItem()?.approvalStatus === 'pending'
  );
  protected readonly busy = signal(false);

  /** Approve/reject, then close — the grid reloads via bust() (rev bump), so the
   *  item leaves the pending queue behind the closing dialog. */
  protected decide(decision: 'approve' | 'reject'): void {
    const it = this.displayItem();
    if (!it || this.busy()) return;
    this.busy.set(true);
    firstValueFrom(this.store.decide(it.id, decision))
      .then(() => this.close.emit())
      .catch(() => { /* host keeps the dialog open; a toast lands with the dialog work */ })
      .finally(() => this.busy.set(false));
  }

  /** Suffix on the "Volume pricing" heading — "per week" for a time item (the tier prices
   *  are per-period), "" otherwise (Liam 2026-12-09). */
  protected readonly tierPriceUnit = computed<string>(() => {
    if (!this.isTimeItem()) return '';
    const tu = (this.displayItem()?.timeUnit || this.variantChildren().find((v) => v.timeUnit)?.timeUnit || 'period').replace(/_/g, ' ');
    return `per ${tu}`;
  });
  /** Volume price tiers (guide pricing) — KEY data shown up top. */
  protected readonly tiers = computed(() => {
    const a = this.displayItem()?.attributes as Record<string, unknown> | null | undefined;
    return (a && Array.isArray(a['price_tiers']) ? a['price_tiers'] : []) as { min: number; max: number | null; price: number }[];
  });

  /** The combo chosen in the variant picker (null until a full combo is picked) —
   *  drives the "Add to ballpark" value. Reset per displayed item (the reset effect). */
  protected readonly chosenCombo = signal<{ values: Record<string, string>; price: number } | null>(null);
  /** "Optional services" opt-in (Liam 2026-11-30) — install is opt-in, so this starts OFF
   *  and rides the add payload. Reset per displayed item (the reset effect). */
  protected readonly installOptIn = signal(false);
  /** The CTA price = the item's resolved variant/base unit price × the footer qty. (Add-ons show
   *  their own total in the add-on cart; the footer CTA is the parent item only.) */
  /** The resolved per-unit GUIDE price: a chosen variant's absolute price wins; else the
   *  VOLUME-TIER price for the current count (pV2-PRICING-SSOT tierUnitPrice); else the item
   *  base. An armchair-type hire prices ONLY in tiers (base + variant both null), so without
   *  the tier fallback its total reads £0. */
  protected readonly unitPrice = computed<number>(() => {
    const combo = this.chosenCombo()?.price ?? null;
    if (combo != null && combo > 0) return combo;
    const tier = tierUnitPrice(this.tiers(), this.qty());
    if (tier != null) return tier;
    return this.displayItem()?.basePrice ?? 0;
  });
  protected readonly ctaTotal = computed<number | null>(() => {
    const unit = this.unitPrice();
    // pV2-STORE-QTY-TIME-01 — rate × HOW MANY × HOW LONG (periods only for a time item).
    return unit * this.qty() * (this.isTimeItem() ? this.periods() : 1);
  });
  /** The resolved parent unit price for the cart row — same guide resolution as the CTA. */
  protected readonly parentUnit = computed<number>(() => this.unitPrice());
  /** The chosen variant's display label ("Double", "Ivory · Bedazzled") — the join of its
   *  dimension values. Empty when nothing is picked. Shared by the add payload + the cart row
   *  so the item cart shows the configured name (Liam 2026-11-30). */
  protected readonly chosenLabel = computed<string>(() => {
    const c = this.chosenCombo();
    return c ? Object.values(c.values).join(' · ') : '';
  });
  /** The parent row shown in the add-on cart (first row) — name + unit price; the cart's own
   *  qty stepper drives `qty` (pV2-ADDONS-02). Null when the item has no add-on options. */
  protected readonly parentCartLine = computed<{ name: string; cost: number; unit: string | null; timeUnit: string | null; serves: number | null } | null>(() => {
    const it = this.displayItem();
    if (!it || !this.hasCart()) return null;
    // pV2-STORE-SPACES-01 — a spaces/venue item never surfaces its own price here: the rooms
    // (+ extras) ARE the cart, so the parent venue is never a cart line (Liam 2026-12-01).
    if (this.spaceChildren().length > 0) return null;
    const label = this.chosenLabel();
    // For a package/tier item the per-unit basis (e.g. per_guest) lives on the TIERS, not the
    // parent — so fall back to the variant children's unit when the item itself has none. This
    // lets a locked per-guest extra scale with the headcount on packages, exactly like bundles
    // (shared addon-multipicker; Liam 2026-12-03).
    const unit = it.unit ?? this.variantChildren().find((v) => v.unit)?.unit ?? null;
    return { name: label ? `${it.name} — ${label}` : it.name, cost: this.parentUnit(), unit, timeUnit: it.timeUnit ?? null, serves: it.serves ?? null };
  });
  /** The CTA figure — the BUNDLE total (parent + add-ons) for an add-on item, else the plain
   *  parent total. So "Add to ballpark · £2,290" matches the cart (pV2-ADDONS-02). */
  protected readonly ctaDisplayTotal = computed<number | null>(() => {
    const base = this.ctaTotal();
    if (!this.hasCart()) return base;
    const extras = (this.addonPicker()?.extras() ?? []).reduce((s, x) => s + x.cost * x.qty, 0);
    return (base ?? 0) + extras;
  });
  /** The add-on group's label from the item's addons_meta (falls back to "Add-on"). */
  protected readonly addonLabel = computed<string>(() => {
    const meta = (this.displayItem()?.attributes as Record<string, unknown> | null)?.['addons_meta'] as { label?: unknown } | undefined;
    return typeof meta?.label === 'string' && meta.label.trim() ? meta.label.trim() : 'Extra';
  });
  /** pV2-STORE-SPACES-01 — the spaces/rooms group label (packages_meta.label, where
   *  soldAs='spaces' lives). Drives the Spaces picklist, separate from Add-ons. */
  protected readonly spacesLabel = computed<string>(() => {
    const meta = (this.displayItem()?.attributes as Record<string, unknown> | null)?.['packages_meta'] as { label?: unknown } | undefined;
    return typeof meta?.label === 'string' && meta.label.trim() ? meta.label.trim() : 'Space';
  });
  // pV2 child-item unification — the ONE `children` list, split by type for display.
  protected readonly variantChildren = computed(() => childrenOfType(this.displayItem()?.children, 'variant'));
  protected readonly addonChildren = computed(() => childrenOfType(this.displayItem()?.children, 'addon'));
  /** pV2-STORE-BUNDLE-01 — BUNDLE PARTS (type='bundle'): inclusions that auto-seed the cart. */
  protected readonly bundleChildren = computed(() => childrenOfType(this.displayItem()?.children, 'bundle'));
  /** pV2-STORE-SPACES-01 — SPACES/ROOMS (type='space'): a multi-pick cart group. For now they
   *  ride the add-on picker (same behavior); the distinct type lets them split into their own
   *  labelled group later with no data change. */
  protected readonly spaceChildren = computed(() => childrenOfType(this.displayItem()?.children, 'space'));
  /** The item has an item-cart = it carries bundle parts and/or optional add-ons and/or spaces.
   *  Drives the cart block, the parent cart row, and the footer qty placement. */
  protected readonly hasCart = computed(() => this.addonChildren().length > 0 || this.bundleChildren().length > 0 || this.spaceChildren().length > 0);

  // ── Item image carousel (pV2-STORE-IMAGE-VARIANTS-01) ─────────────────────────
  /** The item's full gallery (cover first) + each variant option's image, deduped —
   *  what the shared carousel pages. Falls back to [coverUrl] when a projection didn't
   *  send the gallery array. */
  protected readonly imageList = computed(() => {
    const it = this.displayItem();
    const gallery = it?.images?.length ? it.images : (it?.coverUrl ? [it.coverUrl] : []);
    // pV2-STORE-PACKAGES-01 — include package/variant covers (variantMatrixFor covers
    // both) so selecting a variant can jump the hero to its cover.
    const m = variantMatrixFor((it?.attributes as Record<string, unknown> | null) ?? null, this.variantChildren());
    // pV2-ADDONS-01 — add-on covers too, so picking an add-on can jump the hero (same as a variant).
    const am = variantMatrixFor(null, this.addonChildren());
    // pV2-STORE-BUNDLE-01 — bundle-part covers too (a bundle mixes a lifestyle render + part shots).
    const bm = variantMatrixFor(null, this.bundleChildren());
    const sm = variantMatrixFor(null, this.spaceChildren());
    const imgs = [...gallery, ...allVariantImages(m), ...allVariantImages(am), ...allVariantImages(bm), ...allVariantImages(sm)].filter((u): u is string => !!u);
    return [...new Set(imgs)];
  });
  /** The selected image index into imageList() (hero + thumbnail gallery). */
  protected readonly heroIdx = signal(0);
  protected readonly heroImage = computed(() => {
    const imgs = this.imageList();
    if (!imgs.length) return null;
    return imgs[Math.min(Math.max(this.heroIdx(), 0), imgs.length - 1)];
  });
  /** Picking a variant option jumps the hero to its image; none → stay put (Liam). */
  protected onVariantImage(img: string | null): void {
    if (!img) return;
    const i = this.imageList().indexOf(img);
    if (i >= 0) this.heroIdx.set(i);
  }
  /** Prev / next arrows on the main image — wrap around the gallery. */
  protected heroStep(d: number): void {
    const n = this.imageList().length;
    if (n) this.heroIdx.set((this.heroIdx() + d + n) % n);
  }

  // ── Two-page switcher (pV2-STORE-QUICKVIEW-SUPPLIER-01) ────────────────────────
  protected readonly pane = signal<Pane>('item');
  /** Horizontal drag offset in px during a touch swipe (0 at rest). */
  protected readonly dragDx = signal(0);
  protected readonly dragging = signal(false);

  private readonly itemPane = viewChild<ElementRef<HTMLElement>>('itemPane');
  private readonly supplierPane = viewChild<ElementRef<HTMLElement>>('supplierPane');
  private readonly imgCol = viewChild<ElementRef<HTMLElement>>('imgCol');
  private readonly itemH = signal(0);
  private readonly supplierH = signal(0);
  /** The image column's height — the detail column caps to it (with a sensible
   *  floor) so the image shows in full and the detail scrolls beside it. */
  private readonly imgColH = signal(0);
  protected readonly sideMaxH = computed(() => {
    // The detail column caps to the IMAGE column's height exactly, so the dialog is CONFINED
    // to the image vertically — it never grows when a package is picked (the extra content
    // scrolls inside the pane instead). CSS caps it at 82vh so it can't overflow the screen
    // (Liam 2026-12-01). No artificial floor — a short image → a short, tidy dialog.
    return this.imgColH() || null;
  });
  /** Track height follows the ACTIVE pane (so a short pane leaves no whitespace and a
   *  tall one scrolls the dialog body); during a drag it's the taller of the two so the
   *  incoming pane isn't clipped mid-slide. */
  protected readonly trackH = computed(() =>
    this.dragging() ? Math.max(this.itemH(), this.supplierH()) : (this.pane() === 'item' ? this.itemH() : this.supplierH())
  );
  protected readonly trackTransform = computed(() => {
    const base = this.pane() === 'item' ? 0 : -50;
    return `translateX(calc(${base}% + ${this.dragDx()}px))`;
  });

  /** Select a pane (click/swipe/arrows). `focusTab` moves focus to the tab (keyboard). */
  protected setPane(p: Pane, focusTab = false): void {
    this.pane.set(p);
    if (focusTab && typeof document !== 'undefined') {
      queueMicrotask(() => document.getElementById('qv-tab-' + p)?.focus());
    }
  }

  // Swipe mechanics: axis-lock on gesture start so a horizontal pane-swipe doesn't
  // fight the dialog body's vertical scroll; commit on ~45% width OR a velocity flick,
  // else snap back. Touch-only — desktop uses the control + arrow keys.
  private sx = 0;
  private sy = 0;
  private st = 0;
  private axis: 'none' | 'h' | 'v' = 'none';
  private vw = 1;

  protected onTouchStart(e: TouchEvent): void {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    this.sx = t.clientX;
    this.sy = t.clientY;
    this.st = performance.now();
    this.axis = 'none';
    this.dragDx.set(0);
    this.vw = (e.currentTarget as HTMLElement).clientWidth || 1;
  }

  protected onTouchMove(e: TouchEvent): void {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - this.sx;
    const dy = t.clientY - this.sy;
    if (this.axis === 'none') {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      this.axis = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
      if (this.axis === 'h') this.dragging.set(true);
    }
    if (this.axis !== 'h') return;
    e.preventDefault(); // owns the horizontal gesture → stop the body scrolling sideways
    // Rubber-band to the one reachable direction: Item can only swipe left, Supplier right.
    let d = this.pane() === 'item' ? Math.min(0, dx) : Math.max(0, dx);
    d = Math.max(-this.vw, Math.min(this.vw, d));
    this.dragDx.set(d);
  }

  protected onTouchEnd(): void {
    if (this.axis === 'h') {
      const d = this.dragDx();
      const dt = performance.now() - this.st;
      const vel = Math.abs(d) / Math.max(dt, 1); // px/ms
      const commit = Math.abs(d) > this.vw * 0.45 || vel > 0.5;
      if (commit) {
        if (this.pane() === 'item' && d < 0) this.pane.set('supplier');
        else if (this.pane() === 'supplier' && d > 0) this.pane.set('item');
      }
    }
    this.dragging.set(false);
    this.dragDx.set(0);
    this.axis = 'none';
  }

  constructor() {
    // Opening — or NAVIGATING to — a new displayed item resets the Item pane + per-item UI
    // state, so a picked variant never leaks across items (Liam 2026-11-27). Tracks displayItem
    // so following a collection/related link resets too, not just a new entry item.
    effect(() => {
      const atEntry = this.displayItem() === this.item();
      this.pane.set('item');
      this.heroIdx.set(0);
      // Seed the parent qty from the line only on the ENTRY item (the one being edited);
      // navigating to a related/collection item is a fresh add → qty 1 (pV2-ADDONS-02).
      this.qty.set(atEntry ? (this.initialQty() ?? 1) : 1);
      // pV2-STORE-QTY-TIME-01 — seed HOW LONG from the edited time line (entry item only).
      this.periods.set(atEntry ? (this.initialPeriods() ?? 1) : 1);
      this.chosenCombo.set(null);
      // Seed the install opt-in from the edited line (entry item only); a fresh add / a
      // navigated-to related item starts off (Liam 2026-11-30).
      this.installOptIn.set(atEntry ? this.initialInstalled() : false);
    });

    // Track the active pane's height (ResizeObserver → auto-height the sliding track).
    // Re-runs as the pane elements mount/unmount with the dialog.
    effect((onCleanup) => {
      if (typeof ResizeObserver === 'undefined') return;
      const pairs: readonly [HTMLElement | undefined, (n: number) => void][] = [
        [this.itemPane()?.nativeElement, (n) => this.itemH.set(n)],
        [this.supplierPane()?.nativeElement, (n) => this.supplierH.set(n)],
        [this.imgCol()?.nativeElement, (n) => this.imgColH.set(n)],
      ];
      const observers: ResizeObserver[] = [];
      for (const [el, set] of pairs) {
        if (!el) continue;
        const ro = new ResizeObserver(() => set(el.offsetHeight));
        ro.observe(el);
        set(el.offsetHeight);
        observers.push(ro);
      }
      onCleanup(() => observers.forEach((o) => o.disconnect()));
    });
  }

  /** Quantity to add (pV2-STORE-VARIANTS-UPCHARGE-01 / Liam) — enterable in the
   *  dialog so you can type 100 rather than nudging the card stepper. Resets to 1
   *  when the dialog opens on a new item. */
  protected readonly qty = signal(1);
  protected stepQty(d: number): void { this.qty.set(Math.max(1, this.qty() + d)); }
  protected setQty(v: string): void { const n = Math.floor(Number(v)); this.qty.set(Number.isFinite(n) && n >= 1 ? n : 1); }

  /** pV2-STORE-QTY-TIME-01 — HOW LONG: the duration (periods) for a `time` item. A
   *  second number alongside `qty` (HOW MANY): a time item is N items for a period of
   *  time. Defaults to 1; only sent on add when the item is time-priced. */
  protected readonly periods = signal(1);
  protected stepPeriods(d: number): void { this.periods.set(Math.max(1, this.periods() + d)); }
  protected setPeriods(v: string): void { const n = Math.floor(Number(v)); this.periods.set(Number.isFinite(n) && n >= 1 ? n : 1); }
  /** The item's resolved unit — the parent's own unit, else a variant child's unit
   *  (a time item like the Food Truck carries `time` only on its variant rows, so the
   *  parent `unit` is null). Mirrors parentCartLine's resolution so the footer and the
   *  cart row agree on whether it's time. */
  protected readonly resolvedUnit = computed<string | null>(() =>
    this.displayItem()?.unit ?? this.variantChildren().find((v) => v.unit)?.unit ?? null);
  /** The resolved time granularity (item's, else the first child's). */
  protected readonly resolvedTimeUnit = computed<string | null>(() =>
    this.displayItem()?.timeUnit ?? this.variantChildren().find((v) => v.timeUnit)?.timeUnit ?? null);
  /** pV2-STORE-HIRE-UNIT-01 — a standard-hire item (time + time_unit = 'standard') is
   *  priced FLAT (the hire), so it is NOT a duration item: no weeks stepper, no ×periods. */
  protected readonly isStandardHire = computed(() => this.resolvedUnit() === 'time' && this.resolvedTimeUnit() === 'standard');
  /** Whether the item on show is time-priced AND per-period (needs the duration control).
   *  Standard hire is time-unit but flat, so it's excluded. */
  protected readonly isTimeItem = computed(() => this.resolvedUnit() === 'time' && !this.isStandardHire());
  /** The supplier's hire-window label for a standard-hire item ("For 5 days", "1 to 3
   *  days"); '' when not standard hire or no window set. */
  protected readonly hireWindowLabel = computed(() =>
    // The supplier window lives on the ROOT item (CatalogueItem), not a selected variant
    // child — so read item(), which always carries it (Liam 2026-12-10).
    this.isStandardHire() ? hirePeriodLabel(this.item()?.supplierHireMinDays, this.item()?.supplierHireMaxDays) : '');
  /** The duration unit, pluralised off the current duration ("Weeks" / "Days"). */
  protected readonly periodsLabel = computed(() => {
    const tu = (this.displayItem()?.timeUnit || this.variantChildren().find((v) => v.timeUnit)?.timeUnit || 'period').replace(/_/g, ' ');
    const cap = tu.charAt(0).toUpperCase() + tu.slice(1);
    return this.periods() === 1 ? cap : `${cap}s`;
  });

  /** Has picker DIMENSIONS (incl. free-pick with no combos) — needs a choice before
   *  add-to-quote (Liam: variants → "Select options", never a blind add). */
  protected readonly hasVariantDims = computed(() =>
    // pV2-STORE-PACKAGES-01 — packages count as picker dimensions too (same CTA path).
    !!variantMatrixFor((this.displayItem()?.attributes as Record<string, unknown> | null) ?? null, this.variantChildren())?.dimensions.length,
  );
  protected readonly needsSelection = computed(() => this.hasVariantDims() && !this.chosenCombo());

  protected onVisible(visible: boolean): void {
    if (!visible) { this.qty.set(1); this.periods.set(1); this.close.emit(); }
  }
}
