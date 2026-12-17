import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, linkedSignal, output, resource, signal, viewChild, WritableSignal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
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
import { CatalogueExtractClient, ExtractPreview } from '../../core/catalogue-extract.client';
import { itemEditLink } from '../../shared/catalogue/item-edit-link';
import { ItemAttributeCardsComponent, ATTRIBUTE_GROUP_KEYS } from '../../shared/catalogue/item-attribute-cards.component';
import { ItemVariantPickerComponent } from '../../shared/catalogue/item-variant-picker.component';
import { AddonMultipickerComponent, AddedAddon } from '../../shared/catalogue/addon-multipicker.component';
import { CollectionStripComponent, Strip } from '../../shared/catalogue/collection-strip.component';
import { allVariantImages, variantMatrixFor, childrenOfType, unitLabelFor, hirePeriodLabel, VariantChild } from '../../shared/catalogue/variants.util';
import { tierUnitPrice } from '@ballpark/line-pricing';
import { SupplierProfilePaneComponent } from './supplier-profile-pane.component';
import { AutofocusDirective } from '../../shared/autofocus.directive';
import { RestoreFocusDirective } from '../../shared/restore-focus.directive';
import { DrawerComponent } from '../../shared/drawer/drawer.component';
import { ImagePickerComponent } from '../../shared/image-picker/image-picker.component';
import { GalleryImage, PickerResult, PickerTab } from '../../core/media/media.types';
import { MediaService } from '../../core/media/media.service';
import { VolumeTiersEditorComponent, VolumeTier } from '../../shared/catalogue/volume-tiers-editor.component';
import { SellModeEditorComponent, PACKAGE_STYLES, seededPackages } from '../store/sell-mode-editor.component';
import { PackagesMeta, sellModeSeed, SellModeCode } from '../store/sell-modes';
import { ChildRow } from '../store/item-children-editor.component';
import { variantRowToChildRow, childRowsToPayload, blankChildRow } from '../store/child-rows.util';
import { EditFieldComponent, EditFieldOption } from '../../shared/edit-field/edit-field.component';
import { VariantRow, VariantInput, StoreItemWrite } from '../../core/store/store-item.service';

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

/** pV2-STORE-GUIDED-CREATE-01 — a new (id-less) item's option setup, handed to the host on Save so
 *  it can persist after creating the row. `attributes`/`unit`/`timeUnit` fold into the create body;
 *  the child rows are saved against the new id. */
export interface DraftOptions {
  attributes: Record<string, unknown>;
  unit: string | null;
  timeUnit: string | null;
  variants: VariantInput[];
  bundleParts: VariantInput[];
}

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
    FormsModule,
    RouterLink,
    LucideAngularModule,
    DialogModule,
    ItemAttributeCardsComponent,
    ItemVariantPickerComponent,
    AddonMultipickerComponent,
    CollectionStripComponent,
    SupplierProfilePaneComponent,
    EditFieldComponent,
    MarkdownPipe,
    AutofocusDirective,
    RestoreFocusDirective,
    DrawerComponent,
    ImagePickerComponent,
    VolumeTiersEditorComponent,
    SellModeEditorComponent,
  ],
  template: `
    <p-dialog
      [visible]="!!item()"
      [appRestoreFocus]="!!item()"
      (visibleChange)="onVisible($event)"
      styleClass="bp-modal bp-quickview"
      [closable]="true"
      [closeOnEscape]="true"
      [dismissableMask]="true"
      [modal]="true"
      [draggable]="false"
      [resizable]="false"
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
                  @if (heroGallery().length) {
                    <!-- Main image with prev/next arrows; thumbnails below. Owner on a draft:
                         click the image to open the photo drawer (item cover, or — while editing an
                         option — that option's photos). -->
                    <div class="bp-qv2__hero-wrap">
                      <img class="bp-qv2__hero" [src]="heroImage()" [alt]="it.name"
                           [style.cursor]="canEditPhotos() ? 'pointer' : null"
                           (click)="canEditPhotos() && openImageDrawer(optionEditing() ? 'option' : 'item')" />
                      @if (canInlineEdit() && heroLabel()) {
                        <div class="bp-qv2__hero-tag">{{ heroLabel() }}</div>
                      }
                      @if (canEditPhotos()) {
                        <button type="button" class="bp-qv2__img-edit" (click)="openImageDrawer(optionEditing() ? 'option' : 'item')"
                                [attr.aria-label]="optionEditing() ? 'Edit option photo' : 'Edit photo'"
                                [title]="optionEditing() ? ('Photo for ' + optionEditing()) : 'Edit photo'">
                          <lucide-icon name="pencil" [size]="13" />
                        </button>
                      }
                      @if (heroGallery().length > 1) {
                        <button type="button" class="bp-qv2__nav bp-qv2__nav--prev" aria-label="Previous image" (click)="heroStep(-1)">
                          <lucide-icon name="chevron-left" [size]="20" />
                        </button>
                        <button type="button" class="bp-qv2__nav bp-qv2__nav--next" aria-label="Next image" (click)="heroStep(1)">
                          <lucide-icon name="chevron-right" [size]="20" />
                        </button>
                      }
                    </div>
                  } @else if (canEditPhotos()) {
                    <button type="button" class="bp-qv2__hero bp-qv2__hero--empty flex flex-col items-center justify-center gap-2 text-secondary"
                            style="cursor:pointer" (click)="openImageDrawer(optionEditing() ? 'option' : 'item', 'add')" [attr.aria-label]="optionEditing() ? ('Add photo for ' + optionEditing()) : 'Add photos'">
                      <lucide-icon name="image-plus" [size]="30" [strokeWidth]="1.5" />
                      <span class="bp-caption">{{ optionEditing() ? ('Add ' + optionEditing() + ' photo') : 'Add photos' }}</span>
                    </button>
                  } @else {
                    <div class="bp-qv2__hero bp-qv2__hero--empty flex items-center justify-center text-secondary">
                      <lucide-icon name="store" [size]="28" [strokeWidth]="1.5" />
                    </div>
                  }
                  <!-- Thumb row. Owner: real images + reserved "add" slots (stable height, room
                       to add more). Shopper: the real gallery, only when there's more than one. -->
                  @if (canEditPhotos()) {
                    <div class="bp-qv2__thumbs mt-2">
                      @for (slot of photoSlots(); track $index; let i = $index) {
                        @if (slot) {
                          <button type="button" class="bp-qv2__thumb" [class.bp-qv2__thumb--on]="heroIdx() === i"
                                  [attr.aria-label]="'Image ' + (i + 1)" (click)="heroIdx.set(i)">
                            <img [src]="slot" [alt]="it.name + ' image ' + (i + 1)" />
                          </button>
                        } @else {
                          <button type="button" class="bp-qv2__thumb bp-qv2__thumb--add" (click)="openImageDrawer(optionEditing() ? 'option' : 'item', 'add')" aria-label="Add image">
                            <lucide-icon name="plus" [size]="16" />
                          </button>
                        }
                      }
                      <!-- Quick drop zone — double-width tile filling the row's tail: drag images in
                           or click to browse (multiple), uploaded straight onto the gallery, no drawer
                           (Liam 2026-12-17). Option-aware: targets the open option's photos. -->
                      <label class="bp-qv2__thumb bp-qv2__drop" [class.bp-qv2__drop--over]="quickDragOver()"
                             (dragover)="onQuickDrag($event, true)" (dragleave)="onQuickDrag($event, false)" (drop)="onQuickDrop($event)">
                        <input type="file" class="hidden" accept="image/*" multiple (change)="onQuickFiles($event)" [disabled]="quickUploading()" />
                        <lucide-icon name="upload" [size]="16" [strokeWidth]="1.6" />
                        <span class="bp-caption">{{ quickUploading() ? 'Uploading…' : 'Drop images here' }}</span>
                      </label>
                      <span class="bp-qv2__drop-hint bp-caption text-secondary">or click to browse — adds several at once</span>
                    </div>
                  } @else if (heroGallery().length > 1) {
                    <div class="bp-qv2__thumbs mt-2">
                      @for (img of heroGallery(); track img; let i = $index) {
                        <button type="button" class="bp-qv2__thumb" [class.bp-qv2__thumb--on]="heroIdx() === i"
                                [attr.aria-label]="'Image ' + (i + 1)" (click)="heroIdx.set(i)">
                          <img [src]="img" [alt]="it.name + ' image ' + (i + 1)" />
                        </button>
                      }
                    </div>
                  }
                </div>

                <!-- RIGHT: all the detail — capped to the image column's height so
                     the image shows in full and the detail scrolls beside it. -->
                <div class="bp-qv2__side" [style.--qv-side-max.px]="sideMaxH()">
                  <!-- AI Assist — fill this item's details from a product web page. Owner + existing
                       item only; opens the review drawer (pV2-STORE-EXTRACT-PREVIEW-01, Liam 2026-12-16). -->
                  @if (canUseAiAssist()) {
                    <div class="flex justify-end mb-1">
                      <button type="button" class="bp-ai-chip" (click)="openAiAssist()">
                        <lucide-icon name="sparkles" [size]="13" /> AI Assist
                      </button>
                    </div>
                  }
                  <!-- Name row: for the owner the name is ALWAYS a dashed box (type straight in — no
                       click-to-reveal, no edit-mode flip); shoppers / preview read it as the heading
                       (Liam 2026-12-15). -->
                  <div class="bp-qv2__name-row">
                    @if (canInlineEdit()) {
                      <input class="bp-qv2__name bp-inline-edit" [class.bp-qv2__name-box]="!pName().trim()"
                             [ngModel]="pName()" (ngModelChange)="pName.set($event)"
                             (blur)="commitName()" (keydown.enter)="commitName()" (keydown.escape)="revertParentField()" aria-label="Product name" placeholder="Name" />
                    } @else {
                      <h2 class="bp-qv2__name">@if (it.parentName) {<span class="font-normal text-secondary">{{ it.parentName }} — </span>}{{ dName() }}</h2>
                    }
                  </div>
                  <!-- Description: "+ Add a description" → click expands JUST this textarea; blur
                       collapses back (to the rendered text if filled, else the add row) (Liam 2026-12-15). -->
                  @if (editDesc()) {
                    <textarea class="bp-body text-secondary bp-inline-edit mt-1" appAutofocus [ngModel]="pDesc()" (ngModelChange)="pDesc.set($event)"
                              (blur)="commitDesc(); editDesc.set(false)" (keydown.escape)="revertParentField(); editDesc.set(false)" aria-label="Description" placeholder="Add a description"></textarea>
                  } @else if (dDescription()) {
                    <div class="bp-md bp-body text-secondary" [style.cursor]="canInlineEdit() ? 'pointer' : null"
                         (click)="openDesc()" [innerHTML]="dDescription() | md"></div>
                  } @else if (canInlineEdit()) {
                    <button type="button" class="bp-inline-add mt-1" (click)="openDesc()">
                      <lucide-icon name="plus" [size]="13" /> Add a description
                    </button>
                  }
                  <!-- Optional services now live in their own section slot below (Liam 2026-12-11) —
                       inline-editable for the owner, opt-in for the shopper. -->
                  <!-- Base cost is ALWAYS shown now — variant items included (Liam 2026-12-11 removed
                       the old hasVariantDims hide "for now"). Edit mode: Cost + Unit + the unit-driven
                       field as compact fields (the SAME app-edit-field + item_unit switch the edit page
                       uses, at "drawer" density): each / per guest = none; platter → Serves; time → Time
                       unit. Each persists via the quiet patch. -->
                  @if (editCost()) {
                    <div class="flex items-end gap-2.5 flex-wrap bp-qv2__cost-fields">
                      <app-edit-field class="w-24" label="Cost (£)" type="number" density="drawer" [editing]="true" [value]="dBasePrice() !== null ? (dBasePrice() + '') : ''" (valueChange)="onCost($event)" />
                      <app-edit-field class="w-32" label="Unit" type="select" density="drawer" [options]="unitOptions()" [editing]="true" [value]="dUnit() ?? ''" (valueChange)="onUnit($event)" />
                      @switch (dUnit()) {
                        @case ('platter') {
                          <app-edit-field class="w-24" label="Serves" type="number" density="drawer" [editing]="true" [value]="dServes() !== null ? (dServes() + '') : ''" (valueChange)="onServes($event)" />
                        }
                        @case ('time') {
                          <app-edit-field class="w-32" label="Time unit" type="select" density="drawer" [options]="timeUnitOptions()" [editing]="true" [value]="dTimeUnit() ?? ''" (valueChange)="onTimeUnit($event)" />
                        }
                      }
                    </div>
                  } @else if (dBasePrice() !== null) {
                    <div class="bp-price-large bp-qv2__cost" [style.cursor]="canInlineEdit() ? 'pointer' : null" (click)="openCost()">Cost {{ dBasePrice() | currency: 'GBP' : 'symbol' : '1.0-0' }}@if (priceUnitLabelLive(); as u) { <span class="bp-body-small font-normal text-secondary">&nbsp;{{ u }}</span> }</div>
                  } @else if (priceUnitLabelLive(); as u) {
                    <!-- No cost set, but the unit still describes the offering (e.g. platter serves 10 →
                         "per 10 guests") — show the unit label alone so the basis is visible (Liam 2026-12-15). -->
                    <div class="bp-body-small text-secondary bp-qv2__cost" [style.cursor]="canInlineEdit() ? 'pointer' : null" (click)="openCost()">{{ u }}</div>
                  } @else if (canInlineEdit()) {
                    <button type="button" class="bp-inline-add" (click)="openCost()">
                      <lucide-icon name="plus" [size]="13" /> Add cost
                    </button>
                  }
                  <!-- ── Product sections — FIXED slots, in display order (Liam 2026-12-11): optional
                       services, options, then volume pricing. Each shows a "+" add row while empty
                       (owner), its full block once set; nothing reflows. Changing the option STYLE or
                       adding / removing options is structural → the Edit button. Content only here. ── -->

                  <!-- OPTIONAL SERVICES. Owner editing moved to Advanced Edit (Liam 2026-12-15) — this
                       inline editor is PARKED (installOpen() stays false in Quick Edit; kept so the
                       editor can be re-enabled without rebuilding). Read-only display + shopper opt-in
                       are below. The cost alone decides Included vs Optional. -->
                  @if (installOpen()) {
                    <hr class="bp-qv2__rule" />
                    <div class="flex items-center justify-between">
                      <span class="bp-qv-spec__label"><lucide-icon name="wrench" [size]="13" /> Optional services</span>
                      <button type="button" class="bp-qv2__done" (click)="doneInstall()" aria-label="Done editing optional services"><lucide-icon name="check" [size]="14" /></button>
                    </div>
                    <!-- Same fields as the edit page's Installation section (app-edit-field) — Cost +
                         Unit side by side, the service copy below. £0 ⇒ Included; >£0 ⇒ opt-in extra. -->
                    <div class="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <app-edit-field label="Install Cost (£)" type="number" density="page" [editing]="true"
                                      [value]="dInstallCost() !== null ? (dInstallCost() + '') : ''" (valueChange)="onInstallCost($event)" />
                      <app-edit-field label="Unit" type="select" density="page" [options]="installUnitOptions" [editing]="true"
                                      [value]="dInstallUnit() ?? 'per_item'" (valueChange)="onInstallUnit($event)" />
                    </div>
                    <div class="mt-3">
                      <label class="bp-field-label">Included services</label>
                      <textarea class="bp-store-textarea mt-1" rows="3" [ngModel]="dInstallDescription()" (ngModelChange)="onInstallDesc($event)"
                                placeholder="What the service covers (e.g. install &amp; de-rig)…"></textarea>
                    </div>
                  } @else if (dInstallDescription(); as desc) {
                    <!-- Read-only in Quick Edit — owners manage optional services in Advanced Edit now
                         (Liam 2026-12-15). Shoppers still opt in to a priced service. -->
                    <hr class="bp-qv2__rule" />
                    <div>
                      @if ((dInstallCost() ?? 0) > 0) {
                        <!-- Priced → an OPT-IN extra (adds a cart line for the shopper). -->
                        <span class="bp-qv-spec__label"><lucide-icon name="wrench" [size]="13" /> Optional services</span>
                        <label class="mt-2 flex items-start gap-2.5" [class.cursor-pointer]="!canInlineEdit()">
                          <input type="checkbox" class="bp-check mt-0.5 shrink-0" [checked]="installOptIn()" [disabled]="canInlineEdit()"
                                 (change)="installOptIn.set(!installOptIn())" aria-label="Add the optional service" />
                          <span class="bp-md bp-body-small text-secondary" [innerHTML]="desc | md"></span>
                        </label>
                      } @else {
                        <!-- Free (£0) → INCLUDED, not an opt-in. -->
                        <span class="bp-qv-spec__label"><lucide-icon name="check" [size]="13" /> Included services</span>
                        <div class="mt-2 bp-md bp-body-small text-secondary" [innerHTML]="desc | md"></div>
                      }
                    </div>
                  }

                  <!-- OPTION — chips + per-option edit when set; the "How is this sold?" setup when
                       first adding; a "+ Options" row while empty. -->
                  @if (hasVariantDims()) {
                    <hr class="bp-qv2__rule" />
                    <!-- Owner's section header carries the group label (packages_meta.label, e.g.
                         "Package") + the package icon; the picker's own label row is suppressed below
                         so it isn't shown twice. Shoppers keep the picker's native label (Liam 2026-12-11). -->
                    @if (canInlineEdit()) {
                      <span class="bp-qv-spec__label"><lucide-icon name="package" [size]="13" /> {{ optionGroupLabel() }}</span>
                    }
                    <!-- Owner Quick Edit renders its OWN editable "What's included" below, so the
                         picker's read-only copy is suppressed (no duplicate description). -->
                    <app-item-variant-picker [attributes]="it.attributes ?? null" [variants]="variantChildren()" [basePrice]="it.basePrice"
                                             [parentUnit]="dUnit()" [parentTimeUnit]="dTimeUnit()" [parentServes]="dServes()"
                                             [showPrice]="false" [showWhatsIncluded]="!canInlineEdit()" [editable]="canInlineEdit()" [closeChildEdit]="closeChildEditSeq()"
                                             [showDimLabels]="!canInlineEdit()"
                                             [initialSelection]="preselectVariant()"
                                             (selectionChange)="chosenCombo.set($event)" (optionEdit)="onOptionEdit($event)"
                                             (optionAdd)="onOptionAdd($event)" (optionDelete)="onOptionDelete($event)"
                                             (editStart)="onOptionEditStart($event)" (editCancel)="onOptionEditCancel()" (imageChange)="onVariantImage($event)" />
                    @if (canInlineEdit() && selectedChild(); as sc) {
                      <div class="bp-qv2__child mt-2">
                        <span class="bp-qv-spec__label"><lucide-icon name="circle-check" [size]="13" /> What's included</span>
                        @if (optionEditing() === sc.name) {
                          <!-- The description commits WITH the chip's own blue ✓ (onOptionEdit bundles
                               name + price + this buffer), so no separate Save/Cancel here (Liam 2026-12-16). -->
                          <textarea class="bp-body-small bp-inline-edit mt-1" style="color:#2563eb;caret-color:#2563eb" [ngModel]="childEditBuf()" (ngModelChange)="childEditBuf.set($event)"
                                    placeholder="Describe what's included…" aria-label="What's included"></textarea>
                        } @else if (sc.description) {
                          <div class="bp-body-small text-secondary mt-1">{{ sc.description }}</div>
                        } @else {
                          <div class="bp-body-small text-muted mt-1">No description yet — hit Edit on the option to add one.</div>
                        }
                      </div>
                    }
                  } @else if (canInlineEdit()) {
                    <!-- No options yet → show the "What options can a customer choose from?" setup card
                         by DEFAULT (simple + obvious: no collapsed entry dropdown, no Done tick). The
                         sell editor is hydrated when the dialog opens (see the openOptions effect) so a
                         first pick saves; picking None keeps the item option-less (Liam 2026-12-15). -->
                    <div class="mt-3">
                      <!-- Explicit Save (✓) / Cancel (✕) for the option setup (Liam 2026-12-16): ✓ CONFIRMS
                           the picked options (no server write needed on a draft) and reveals the per-option
                           picker so price/description can be configured; ✕ clears the setup. Only shown once
                           at least one option value exists. -->
                      <div class="flex items-center justify-between">
                        <span class="bp-qv-spec__label"><lucide-icon name="package" [size]="13" /> Options</span>
                        @if (sellPackages().length) {
                          <div class="flex items-center gap-2">
                            <button type="button" class="bp-qv2__done" (click)="confirmOptionsSetup()" aria-label="Confirm options"><lucide-icon name="check" [size]="14" /></button>
                            <button type="button" class="bp-qv2__cancel" (click)="cancelOptionsSetup()" aria-label="Clear options"><lucide-icon name="x" [size]="14" /></button>
                          </div>
                        }
                      </div>
                      <!-- The SAME "How is this sold?" widget as the edit page (pV2-STORE-SELLMODE-
                           EXTRACT-01): one component, one copy of code. The quick-view owns the state
                           (signals) and persists on (changed) via quiet saves — no dialog flash. -->
                      <app-sell-mode-editor
                        [editing]="true"
                        [categoryName]="it.categoryName"
                        forcedPrimary="package"
                        [styleDropdown]="true"
                        currencySuffix=" (£)"
                        [unitOptions]="unitOptions()"
                        [timeUnitOptions]="timeUnitOptions()"
                        [sizeOptions]="sizeOptions()"
                        [variantDims]="0"
                        [isNew]="false"
                        [(packagesMeta)]="sellPackagesMeta"
                        [(packages)]="sellPackages"
                        [(selectedPackage)]="sellSelectedPackage"
                        [(bundleParts)]="sellBundleParts"
                        [(addonsMeta)]="sellAddonsMeta"
                        [(bundleLockDefault)]="sellBundleLock"
                        [(packageDrawerOpen)]="sellPackageDrawer"
                        [unit]="sellUnit()" (unitChange)="onSellUnit($event)"
                        [timeUnit]="sellTimeUnit()" (timeUnitChange)="onSellTimeUnit($event)"
                        (changed)="onSellChanged()" />
                    </div>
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

                  <!-- VOLUME PRICING — a quantity discount, INDEPENDENT of options. Owner editing moved
                       to Advanced Edit (Liam 2026-12-15) — this inline editor is PARKED (showVolume()
                       stays false in Quick Edit; kept for easy re-enable). Read-only tier card is below. -->
                  @if (showVolume()) {
                    <hr class="bp-qv2__rule" />
                    <div class="flex items-center justify-between">
                      <span class="bp-qv-spec__label"><lucide-icon name="tags" [size]="13" /> Volume pricing</span>
                      <button type="button" class="bp-qv2__done" (click)="doneVolume()" aria-label="Done editing volume pricing"><lucide-icon name="check" [size]="14" /></button>
                    </div>
                    <app-volume-tiers-editor [tiers]="volumeTiers()" (tiersChange)="onVolumeTiersChange($event)" />
                  } @else if (tiers().length) {
                    <!-- Read-only in Quick Edit — owners manage volume pricing in Advanced Edit now
                         (Liam 2026-12-15). -->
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

                  <app-item-attribute-cards [attributes]="specAttributes()" />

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
            @if (displayBpin(); as id) {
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
              <lucide-icon name="square-pen" [size]="15" /> Advanced Edit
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
          @if (editable()) {
            <!-- Owner Quick Edit footer (Liam 2026-12-15): Preview toggles the read-only shopper
                 view; Cancel discards (the host drops a brand-new quick-add draft so an abandoned
                 item never lingers); Save keeps + closes (field edits already autosave). -->
            <button type="button" class="bp-btn--secondary" (click)="togglePreview()">
              <lucide-icon [name]="previewMode() ? 'pencil' : 'eye'" [size]="15" /> {{ previewMode() ? 'Back to edit' : 'Preview' }}
            </button>
            <button type="button" class="bp-btn--secondary" (click)="cancel.emit()">Cancel</button>
            <button type="button" class="bp-btn--primary" (click)="onSaveClick()">Save</button>
          } @else {
            <button type="button" class="bp-btn--secondary" (click)="requestClose()">Close</button>
          }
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

    <!-- Main-image editor — the SAME drawer + picker the edit-item page uses (no new drawer).
         Non-modal here: it opens inside the quick-view's own modal dialog, so a second mask
         would linger and trap focus/clicks after close (Liam 2026-12-11). -->
    <app-drawer [(open)]="imageDrawerOpen" [title]="imageDrawerTitle()" [modal]="false">
      @if (imageDrawerOpen()) {
        <app-image-picker
          entityType="item"
          [enabledTabs]="imageTabs"
          [focalStep]="false"
          [searchSeed]="dName()"
          [currentImageUrl]="editCoverUrl()"
          previewAspect="4/3"
          (chosen)="onPickImage($event)"
          (removed)="onRemoveImage()"
          (cancelled)="imageDrawerOpen.set(false)"
        />
      }
    </app-drawer>

    <!-- AI Assist — paste a product web page, review the fields it finds, then fill THIS item.
         Modeled on the bulk "Load Items" panel, stripped to one item (pV2-STORE-EXTRACT-PREVIEW-01). -->
    <app-drawer [(open)]="aiDrawerOpen" title="AI Assist" [modal]="false">
      @if (aiDrawerOpen()) {
        <div class="bp-ai-drawer">
          <div class="bp-ai-drawer__head">
            <lucide-icon name="sparkles" [size]="15" />
            <div>
              <div class="bp-ai-drawer__title">Fill from a web page</div>
              <div class="bp-body-small text-secondary">Paste a product page — or several colours/sizes of the same product to combine into one item with variants.</div>
            </div>
          </div>

          <div class="bp-ai-drawer__urls">
            @for (u of aiUrls(); track $index; let i = $index) {
              <div class="bp-ai-drawer__url">
                <input class="bp-ai-drawer__input" type="url" inputmode="url" [ngModel]="u" (ngModelChange)="setAiUrl(i, $event)"
                       (keydown.enter)="runAiPreview()" [placeholder]="i === 0 ? 'https://…/product-page' : 'https://…/another-colour-or-size'"
                       [attr.aria-label]="'Product page URL ' + (i + 1)" [disabled]="aiBusy()" />
                @if (aiUrls().length > 1) {
                  <button type="button" class="bp-ai-drawer__url-x" (click)="removeAiUrlRow(i)" [disabled]="aiBusy()" [attr.aria-label]="'Remove URL ' + (i + 1)">
                    <lucide-icon name="x" [size]="15" />
                  </button>
                }
              </div>
            }
            <div class="bp-ai-drawer__url-actions">
              @if (aiUrls().length < 8) {
                <button type="button" class="bp-ai-drawer__addurl" (click)="addAiUrlRow()" [disabled]="aiBusy()">
                  <lucide-icon name="plus" [size]="13" /> Add another page
                </button>
              }
              <button type="button" class="bp-btn--secondary" (click)="runAiPreview()" [disabled]="aiBusy() || !aiUrlCount()">
                {{ aiBusy() ? 'Reading…' : (aiUrlCount() > 1 ? 'Combine' : 'Analyse') }}
              </button>
            </div>
          </div>

          @if (aiError()) { <p class="bp-body-small text-warn mt-2">{{ aiError() }}</p> }

          @if (aiBusy()) {
            <p class="bp-body-small text-secondary mt-3">Reading the page — this takes a few seconds.</p>
          } @else if (aiResult(); as r) {
            <div class="bp-ai-drawer__result mt-3">
              <div class="bp-ai-drawer__label">What I found</div>

              @if (r.sources && r.sources.length > 1) {
                <div class="bp-body-small text-secondary mb-1">Combined {{ r.sources.length }} pages into one item.</div>
              }
              @if (r.failed && r.failed.length) {
                <p class="bp-body-small text-warn mb-1">Couldn’t read {{ r.failed.length }} page{{ r.failed.length === 1 ? '' : 's' }} — left out.</p>
              }

              @if (r.images.length) {
                <div class="bp-ai-drawer__imgs">
                  @for (im of r.images; track im.url) { <img class="bp-ai-drawer__img" [src]="im.url" alt="" /> }
                </div>
              }

              <div class="bp-ai-drawer__name">{{ r.name }}</div>
              <div class="bp-ai-drawer__price">
                @if (r.base_price != null) { Cost £{{ r.base_price }} } @else { <span class="text-muted">No price found</span> }
                <span class="text-secondary"> · per {{ r.unit }}</span>
              </div>
              @if (r.description) { <div class="bp-body-small text-secondary mt-2">{{ r.description }}</div> }

              @if (aiGroupRows().length) {
                <div class="bp-ai-drawer__specs mt-3">
                  @for (g of aiGroupRows(); track g.label + g.value) {
                    <div class="bp-ai-drawer__spec"><span class="text-secondary">{{ g.label }}</span><span>{{ g.value }}</span></div>
                  }
                </div>
              }

              @if (aiTiers().length) {
                <div class="bp-ai-drawer__label mt-3">Volume pricing</div>
                <div class="bp-ai-drawer__specs">
                  @for (t of aiTiers(); track t.min) {
                    <div class="bp-ai-drawer__spec">
                      <span class="text-secondary">{{ t.min }}@if (t.max != null) {–{{ t.max }}} @else {+}</span>
                      <span>£{{ t.price }}</span>
                    </div>
                  }
                </div>
              }

              @if (r.options.length) {
                <div class="bp-ai-drawer__label mt-3">{{ r.option_label || 'Options' }} ({{ r.options.length }})</div>
                <div class="bp-ai-drawer__chips">
                  @for (o of r.options; track o.name) {
                    <span class="bp-ai-drawer__chip">{{ o.name }}@if (o.price) { <span class="text-secondary"> £{{ o.price }}</span> }</span>
                  }
                </div>
              }

              <p class="bp-body-small text-muted mt-3">Fills the item’s name, description, price, unit, specs, volume pricing, {{ (r.sources && r.sources.length > 1) ? ('variants (' + (r.option_label || 'Option') + ')') : 'options' }} and photos (replacing what’s there). Rename the group or adjust per-variant prices after.</p>

              <div class="bp-ai-drawer__actions mt-3">
                <button type="button" class="bp-btn--primary" (click)="applyPreview()">Use these details</button>
                <button type="button" class="bp-btn--secondary" (click)="aiDrawerOpen.set(false)">Cancel</button>
              </div>
            </div>
          }
        </div>
      }
    </app-drawer>
  `,
  styles: [
    `
      /* pV2-STORE-GUIDED-CREATE-01 — inline edit (owner, always-on). Editing keeps the field's
         own typography (no resize / no box); the text turns BLUE — the one signal you're editing
         it (blue not red, since the Cost label is already near-red) (Liam 2026-12-11). */
      .bp-inline-edit, .bp-inline-edit:focus, .bp-inline-edit:focus-visible, .bp-inline-edit:hover {
        background: transparent !important; border: 0 !important; border-radius: 0 !important; padding: 0 !important; margin: 0;
        outline: none !important; box-shadow: none !important; appearance: none; -webkit-appearance: none;
        color: #2563eb; -webkit-text-fill-color: #2563eb; caret-color: #2563eb; }
      .bp-inline-edit::placeholder { color: color-mix(in srgb, #2563eb 45%, transparent); -webkit-text-fill-color: color-mix(in srgb, #2563eb 45%, transparent); }
      /* Name + description fill the width; the cost amount stays inline on the "Cost £" row. */
      textarea.bp-inline-edit, input.bp-qv2__name.bp-inline-edit { width: 100%; }
      /* Description edit: auto-fit to content (field-sizing) but start tall enough to show a
         real chunk, cap the growth, and SCROLL the overflow so a long description is fully
         readable/scrollable in edit mode instead of collapsing to a couple of rows (Liam 2026-12-15). */
      textarea.bp-inline-edit { resize: vertical; field-sizing: content; min-height: 8em; max-height: 50vh; overflow-y: auto; }
      input.bp-price-input, input.bp-price-input:focus { font: inherit; width: 5ch; display: inline-block; }
      input.bp-price-input::-webkit-outer-spin-button, input.bp-price-input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
      /* Cost / Unit / Serves read blue while editing, matching the blue name + description, so the
         whole header clearly signals "editable" (Liam 2026-12-15). Pierces app-edit-field. */
      .bp-qv2__cost-fields ::ng-deep input, .bp-qv2__cost-fields ::ng-deep select {
        color: #2563eb; -webkit-text-fill-color: #2563eb; }
      /* "+" add-section rows (owner, empty sections). A plus, then the section's own label/icon;
         the whole row is the add affordance. */
      .bp-qv2__add-row { display: flex; align-items: center; gap: 0.6rem; width: 100%; padding: 0.35rem 0; margin-top: 0.1rem;
        background: transparent; border: 0; cursor: pointer; text-align: left; color: var(--color-text-secondary); }
      .bp-qv2__add-row:hover { color: var(--theme-accent); }
      .bp-qv2__add-row:hover .bp-qv-spec__label { color: var(--theme-accent); }
      .bp-qv2__add-plus { flex: 0 0 auto; }
      /* Collapsed "Options" entry — label + the None-default style dropdown on one row (Liam 2026-12-15). */
      .bp-qv2__opt-entry { display: flex; align-items: center; gap: 0.75rem; padding: 0.35rem 0; margin-top: 0.1rem; }
      /* Name row — the name grows, the edit toggle sits at the end of the SAME row. Reuses the
         Volume-pricing affordances: a muted pencil in view mode, the circular .bp-qv2__done tick
         while editing (Liam 2026-12-11). */
      .bp-qv2__name-row { display: flex; align-items: center; gap: 0.5rem; }
      .bp-qv2__name-row .bp-qv2__name { flex: 1 1 auto; min-width: 0; }
      .bp-qv2__edit-pencil { background: transparent; border: 0; cursor: pointer; padding: 0.3rem; color: var(--color-text-secondary); }
      .bp-qv2__edit-pencil:hover { color: var(--theme-accent); }
      /* Read-only cost reads in accent pink (owner view mode + shopper). */
      .bp-qv2__cost { color: var(--theme-accent); }
      /* Section-editor "Done" — the same circular tick the option chips use, not a text button. */
      .bp-qv2__done { display: inline-flex; align-items: center; justify-content: center; width: 1.6rem; height: 1.6rem;
        border-radius: 999px; border: 1px solid #2563eb; background: var(--color-surface); color: #2563eb; cursor: pointer;
        transition: background 0.12s ease, color 0.12s ease; }
      .bp-qv2__done:hover { background: #2563eb; color: #fff; }
      /* Cancel cross — same circular shape as Done, neutral (grey) so it reads "discard", not alarm. */
      .bp-qv2__cancel { display: inline-flex; align-items: center; justify-content: center; width: 1.6rem; height: 1.6rem;
        border-radius: 999px; border: 1px solid var(--color-border-hairline); background: var(--color-surface);
        color: var(--color-text-secondary); cursor: pointer; transition: background 0.12s ease, color 0.12s ease; }
      .bp-qv2__cancel:hover { background: var(--color-surface-sunken, #f1f5f9); color: var(--color-text); }
      .bp-inline-add { display: inline-flex; align-items: center; gap: 0.3rem; font-size: var(--text-sm, 0.85rem); color: var(--color-text-secondary); border: 1px dashed var(--color-border, rgba(0,0,0,0.2)); border-radius: 0.5rem; padding: 0.3rem 0.6rem; }
      /* Name shown as a dashed "box" on an unnamed draft — same affordance as the inline "+ Add …"
         fields, so a fresh item has an obvious place to type its name (Liam 2026-12-15). */
      input.bp-qv2__name-box { border: 1px dashed var(--color-border, rgba(0,0,0,0.25)) !important;
        border-radius: 0.6rem !important; padding: 0.3rem 0.65rem !important; box-sizing: border-box; }
      .bp-inline-add:hover { color: var(--theme-accent); border-color: var(--theme-accent); }
      /* "Add a section" chip under the cost — muted uppercase label, revealed on hover of the
         zone below the price (Liam 2026-12-11). */
      .bp-section-chip { display: inline-flex; align-items: center; gap: 0.4rem; background: transparent; border: none; padding: 0.15rem 0;
        font-size: 0.72rem; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--color-text-secondary); cursor: pointer; }
      .bp-section-chip:hover { color: var(--theme-accent); }
      .bp-qv2__add-zone { min-height: 2.25rem; display: flex; flex-direction: column; align-items: flex-start; gap: 0.3rem; margin-top: 0.25rem; }
      /* The selected option's editable "What's included" (owner Quick Edit) — label + the
         description, inline-editable in place. */
      .bp-qv2__child { display: flex; flex-direction: column; gap: 0.25rem; }
      .bp-qv2__add-zone .bp-section-chip { opacity: 0; transition: opacity .12s; }
      .bp-qv2__add-zone:hover .bp-section-chip, .bp-qv2__add-zone:focus-within .bp-section-chip { opacity: 1; }
      /* Owner's edit button over the hero image — the SAME small circular hover-pencil as the
         option chips (bottom-right, clear of the centred nav arrows), so the whole Quick Edit
         surface uses one affordance (Liam 2026-12-11). */
      .bp-qv2__hero-wrap { position: relative; }
      .bp-qv2__img-edit { position: absolute; right: 0.6rem; bottom: 0.6rem; z-index: 2; display: inline-flex; align-items: center; justify-content: center;
        width: 1.9rem; height: 1.9rem; border-radius: 999px; border: 1px solid var(--color-border-hairline);
        background: var(--color-surface); color: var(--color-text-secondary); cursor: pointer;
        opacity: 0; transition: opacity 0.12s ease, color 0.12s ease, border-color 0.12s ease; }
      .bp-qv2__hero-wrap:hover .bp-qv2__img-edit { opacity: 0.85; }
      .bp-qv2__img-edit:hover { opacity: 1; color: var(--theme-accent); border-color: var(--theme-accent); }
      /* Hero name watermark (owner) — which item (parent / selected child) the image belongs to.
         Bottom-left, clear of the edit button bottom-right; non-interactive (Liam 2026-12-15). */
      .bp-qv2__hero-tag { position: absolute; left: 0.6rem; bottom: 0.6rem; z-index: 2; max-width: calc(100% - 3.4rem);
        padding: 0.2rem 0.65rem; border-radius: 999px; background: rgba(0, 0, 0, 0.5); color: #fff;
        font-size: 0.78rem; font-weight: 600; letter-spacing: 0.01em; backdrop-filter: blur(3px);
        pointer-events: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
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
      /* Empty placeholder matches the filled hero's footprint (4/3) so adding a photo
         doesn't resize the dialog (Liam 2026-12-11). */
      .bp-qv2__hero--empty {
        width: 100%;
        aspect-ratio: 4 / 3;
        height: auto;
        background: var(--color-fill);
        border-radius: var(--radius-card);
        /* Centre the icon + label. Must live here (not on Tailwind flex utils in
           the template): .bp-qv2__hero sets display:block, and this component's
           unlayered CSS beats Tailwind's layered .flex — so the utilities were
           dead and the icon pinned top-left (Liam 2026-12-15). */
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
      }
      .bp-qv2__thumbs { display: flex; flex-wrap: wrap; gap: 0.5rem; }
      /* Reserved "add image" placeholder tiles (owner), so the thumb row holds its space. */
      .bp-qv2__thumb--add { display: inline-flex; align-items: center; justify-content: center; color: var(--color-text-secondary);
        border-style: dashed; background: transparent; }
      .bp-qv2__thumb--add:hover { color: var(--theme-accent); border-color: var(--theme-accent); }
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
      /* Quick drop zone — grows to fill the gap after the add tiles (≈ double a thumb). */
      .bp-qv2__drop { flex: 1 1 120px; min-width: 120px; width: auto; display: inline-flex; align-items: center;
        justify-content: center; gap: 0.4rem; border-style: dashed; background: transparent;
        color: var(--color-text-secondary); }
      .bp-qv2__drop:hover { color: var(--theme-accent); border-color: var(--theme-accent); }
      .bp-qv2__drop--over { color: var(--theme-accent); border-color: var(--theme-accent); background: var(--color-fill); }
      .bp-qv2__drop-hint { flex: 0 1 auto; align-self: center; }
      /* Single column on narrow viewports — the detail flows below the image
         (no internal scroll; the whole dialog scrolls instead). */
      @media (max-width: 720px) {
        .bp-qv2 { grid-template-columns: 1fr; gap: 1.25rem; }
        .bp-qv2__side { height: auto; max-height: none; overflow: visible; padding-right: 0; }
      }
      /* AI Assist chip + review drawer (pV2-STORE-EXTRACT-PREVIEW-01). */
      .bp-ai-chip { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.25rem 0.6rem; border-radius: 999px;
                    font-size: 0.75rem; font-weight: 600; color: var(--theme-accent); background: color-mix(in srgb, var(--theme-accent) 10%, transparent);
                    border: 1px solid color-mix(in srgb, var(--theme-accent) 25%, transparent); cursor: pointer; }
      .bp-ai-chip:hover { background: color-mix(in srgb, var(--theme-accent) 18%, transparent); }
      .bp-ai-drawer { padding: 0.25rem 0.25rem 1rem; }
      .bp-ai-drawer__head { display: flex; align-items: flex-start; gap: 0.5rem; color: var(--theme-accent); }
      .bp-ai-drawer__title { font-weight: 700; color: var(--color-text); }
      .bp-ai-drawer__urls { display: flex; flex-direction: column; gap: 0.4rem; margin-top: 0.85rem; }
      .bp-ai-drawer__url { display: flex; gap: 0.5rem; align-items: center; }
      .bp-ai-drawer__input { flex: 1 1 auto; min-width: 0; padding: 0.5rem 0.7rem; border-radius: 0.6rem;
                             border: 1px solid var(--color-border, #e2e8f0); background: var(--color-surface, #fff); font-size: 0.85rem; }
      .bp-ai-drawer__input:focus { outline: none; border-color: var(--theme-accent); }
      .bp-ai-drawer__url-x { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center;
                             width: 1.9rem; height: 1.9rem; border-radius: 0.5rem; color: var(--color-text-muted, #94a3b8);
                             border: 1px solid var(--color-border, #e2e8f0); background: var(--color-surface, #fff); cursor: pointer; }
      .bp-ai-drawer__url-x:hover { color: var(--color-text); border-color: var(--color-text-muted, #94a3b8); }
      .bp-ai-drawer__url-actions { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; margin-top: 0.15rem; }
      .bp-ai-drawer__addurl { display: inline-flex; align-items: center; gap: 0.3rem; font-size: 0.8rem; font-weight: 600;
                              color: var(--theme-accent); background: none; border: none; padding: 0.2rem 0; cursor: pointer; }
      .bp-ai-drawer__addurl:disabled { opacity: 0.5; cursor: default; }
      .bp-ai-drawer__label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.04em; font-weight: 700; color: var(--color-text-muted, #94a3b8); }
      .bp-ai-drawer__imgs { display: flex; gap: 0.4rem; margin: 0.5rem 0 0.75rem; flex-wrap: wrap; }
      .bp-ai-drawer__img { width: 4.5rem; height: 4.5rem; object-fit: cover; border-radius: 0.5rem; border: 1px solid var(--color-border, #e2e8f0); }
      .bp-ai-drawer__name { font-weight: 700; color: var(--color-text); margin-top: 0.25rem; }
      .bp-ai-drawer__price { color: var(--color-price, #be185d); font-weight: 600; font-size: 0.9rem; }
      .bp-ai-drawer__specs { display: flex; flex-direction: column; gap: 0.25rem; }
      .bp-ai-drawer__spec { display: flex; justify-content: space-between; gap: 1rem; font-size: 0.8rem;
                            padding: 0.25rem 0; border-bottom: 1px solid var(--color-border, #f1f5f9); }
      .bp-ai-drawer__actions { display: flex; gap: 0.5rem; }
      .bp-ai-drawer__chips { display: flex; flex-wrap: wrap; gap: 0.35rem; margin-top: 0.4rem; }
      .bp-ai-drawer__chip { font-size: 0.78rem; padding: 0.2rem 0.55rem; border-radius: 999px;
                            background: var(--color-surface-sunken, #f1f5f9); border: 1px solid var(--color-border, #e2e8f0); }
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
    return unitLabelFor(it.unit, it.timeUnit, it.serves);
  }
  /** The price-line unit suffix with the OPTIMISTIC unit/time/serves layered on — so a
   *  unit the owner just set in edit mode shows in the pink view immediately, before the host read
   *  model refreshes (patchFields is quiet; `it` wouldn't carry it yet) (Liam 2026-12-11). */
  protected readonly priceUnitLabelLive = computed<string>(() => {
    const it = this.displayItem();
    if (!it) return '';
    const unit = this.dUnit();
    const timeUnit = this.dTimeUnit();
    if (unit === 'time' && timeUnit === 'standard') {
      return hirePeriodLabel(it.supplierHireMinDays, it.supplierHireMaxDays) || 'per hire';
    }
    return unitLabelFor(unit, timeUnit, this.dServes());
  });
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

  // ── pV2-STORE-GUIDED-CREATE-01 — inline edit (owner, always-on) ───────────
  /** When true, an owner editing their OWN item can click the DESCRIPTION to edit it in place
   *  (starting simple — just description for now). A real item (has id) saves a partial PUT via
   *  `store.patchFields`; an id-less draft (guided create) emits `patch`. Off = read-only peek. */
  readonly editable = input<boolean>(false);
  readonly patch = output<Record<string, unknown>>();
  /** Owner Quick Edit footer actions (pV2-STORE-QUICKEDIT-CANCEL-01, Liam 2026-12-15):
   *  `commit` = Save (keep + close), `cancel` = Cancel (discard — the host drops a brand-new
   *  quick-add draft so an abandoned item never lingers as "Untitled item N"). `edited` fires on
   *  the first real change so the host knows a draft is no longer empty (keep it even on a plain X). */
  readonly commit = output<void>();
  readonly cancel = output<void>();
  /** pV2-STORE-GUIDED-CREATE-01 — a brand-new (id-less) item's OPTION setup, emitted on Save so the
   *  host can persist it: `attributes` (packages_meta) + `unit`/`timeUnit` fold into the create body,
   *  and the `variants` / `bundleParts` child rows are saved against the new id AFTER create. A draft
   *  can't self-persist options (flushSell needs an id), so without this a new item's options were
   *  dropped on Save (Liam 2026-12-16). */
  readonly draftOptions = output<DraftOptions>();
  /** Which field is mid-edit, and its live buffer. */
  protected readonly editingField = signal<string | null>(null);
  protected readonly editBuf = signal('');
  /** Optimistic overrides layered over the (host-owned) item until it refreshes; resets
   *  whenever the entry item changes. */
  private readonly localEdits = linkedSignal<Record<string, unknown>>(() => { this.item(); return {}; });
  /** Optimistic attributes override — AI Assist "fill from a web page" writes the merged attributes
   *  here so the spec cards reflect the fill immediately (there's no localEdits layer for the
   *  attributes bag). Resets when the entry item changes. (pV2-STORE-EXTRACT-PREVIEW-01) */
  private readonly localAttributes = linkedSignal<Record<string, unknown> | null>(() => { this.item(); return null; });
  /** Preview toggle (owner Quick Edit) — flips the whole surface to the READ-ONLY shopper Quick
   *  View so the owner can see exactly what a buyer sees, then back to edit (Liam 2026-12-15). */
  protected readonly previewMode = signal(false);
  protected togglePreview(): void {
    this.commitName(); this.commitDesc();                         // flush — the fields tear down on toggle (no-op if clean)
    this.editDesc.set(false); this.editCost.set(false);
    this.previewMode.set(!this.previewMode());
  }
  /** Save — flush any in-progress field (closing skips the input's blur), then keep + close. */
  protected async onSaveClick(): Promise<void> {
    this.commitName(); this.commitDesc();                         // flush name + any open description (no-op if clean)
    // Flush any pending (debounced) Options save before closing — there's no "Done" tick on the
    // Options panel any more, so Save is what commits a just-picked style (Liam 2026-12-15).
    if (this.sellSaveTimer) { clearTimeout(this.sellSaveTimer); this.sellSaveTimer = null; }
    const it = this.displayItem();
    if (it?.id) {
      // Real item — self-persists its options via the debounced flush.
      if (this.sellDirty && this.sellHydrated) { await this.flushSell(); }
    } else {
      // Brand-new draft — it has no id yet, so hand the option setup to the host to persist after
      // it creates the row (otherwise the picked options are lost on Save).
      this.draftOptions.emit({
        attributes: { ...((it?.attributes as Record<string, unknown>) ?? {}), packages_meta: this.sellPackagesMeta() },
        unit: this.sellUnit() || null,
        timeUnit: this.sellTimeUnit() || null,
        variants: childRowsToPayload(this.sellPackages()),
        bundleParts: childRowsToPayload(this.sellBundleParts()),
      });
    }
    this.commit.emit();
  }
  /** Inline edit is allowed only on an editable surface AND for the active org's own item — and not
   *  while previewing (the toggle renders the read-only view through the same read paths). */
  protected readonly canInlineEdit = computed(() => this.editable() && !this.previewMode() && !!this.displayItem()?.ownedByActiveOrg);
  // ── Per-section expand (Liam 2026-12-15): a conventional form, not a whole-surface edit flip.
  //    The NAME is always a box for the owner; DESCRIPTION and COST are compact "+ Add …" affordances
  //    that expand INDEPENDENTLY on click (only the section you touched opens) and collapse back on
  //    blur. Both reset when the entry item changes, same as localEdits — so reopening a filled item
  //    shows its summary, not the open fields.
  protected readonly editDesc = linkedSignal<boolean>(() => { void this.item(); return false; });
  protected readonly editCost = linkedSignal<boolean>(() => { void this.item(); return false; });
  protected readonly dName = computed(() => (this.localEdits()['name'] as string | undefined) ?? this.displayItem()?.name ?? '');
  protected readonly dDescription = computed<string | null>(() => (this.localEdits()['description'] as string | null | undefined) ?? this.displayItem()?.description ?? null);
  protected readonly dBasePrice = computed<number | null>(() => {
    const o = this.localEdits()['base_price'];
    return o !== undefined ? (o as number | null) : (this.displayItem()?.basePrice ?? null);
  });
  /** Live buffers for the name box + the (expandable) description field. */
  protected readonly pName = linkedSignal(() => this.dName());
  protected readonly pDesc = linkedSignal<string>(() => this.dDescription() ?? '');
  /** Bumped to tell the picker to close any open chip edit — only one zone edits at a time. */
  protected readonly closeChildEditSeq = signal(0);
  /** Expand the description field (seed the buffer from the saved value); close any option chip edit
   *  so there's never two edit zones at once (Liam 2026-12-15). */
  protected openDesc(): void {
    if (!this.canInlineEdit()) return;
    this.closeChildEditSeq.update((n) => n + 1);
    this.pDesc.set(this.dDescription() ?? '');
    this.editDesc.set(true);
  }
  /** Expand the cost + unit fields. Stays open until the item is reopened — the Unit dropdown renders
   *  its options outside this box, so collapse-on-blur would close it as you pick (Liam 2026-12-15). */
  protected openCost(): void {
    if (!this.canInlineEdit()) return;
    this.closeChildEditSeq.update((n) => n + 1);
    this.editCost.set(true);
  }
  protected commitName(): void {
    const raw = this.pName().trim();
    if (!raw || raw === this.dName()) return;                   // never blank the title; skip no-ops
    this.localEdits.update((m) => ({ ...m, name: raw }));
    this.persist({ name: raw });
  }
  protected commitDesc(): void {
    const raw = this.pDesc().trim();
    const value: string | null = raw || null;
    if (value === (this.dDescription() ?? null)) return;        // no-op
    this.localEdits.update((m) => ({ ...m, description: value }));
    this.persist({ description: value });
  }
  /** Esc — drop the current buffer edit back to the saved value (stays in edit mode). */
  protected revertParentField(): void {
    this.pName.set(this.dName());
    this.pDesc.set(this.dDescription() ?? '');
  }

  protected startEdit(field: 'name' | 'description' | 'price'): void {
    if (!this.canInlineEdit()) return;
    this.editBuf.set(
      field === 'name' ? this.dName()
      : field === 'description' ? (this.dDescription() ?? '')
      : (this.dBasePrice() !== null ? String(this.dBasePrice()) : ''));
    this.editingField.set(field);
  }
  protected cancelEdit(): void { this.editingField.set(null); }
  protected commitEdit(): void {
    const field = this.editingField();
    if (!field) return;
    this.editingField.set(null);
    if (field === 'price') {
      const t = this.editBuf().trim();
      const num = t === '' ? null : Number(t);
      if (num !== null && (isNaN(num) || num < 0)) return;       // ignore junk
      if (num === this.dBasePrice()) return;                     // no-op
      this.localEdits.update((m) => ({ ...m, base_price: num }));
      this.persist({ base_price: num });
      return;
    }
    const raw = this.editBuf().trim();
    if (field === 'name' && !raw) return;                        // never save a blank title
    const value: string | null = field === 'description' ? (raw || null) : raw;
    const current = field === 'name' ? this.dName() : this.dDescription();
    if (value === current) return;                               // no-op
    this.localEdits.update((m) => ({ ...m, [field]: value }));
    this.persist({ [field]: value });
  }
  /** Save a partial edit: a real item (id) hits the partial PUT; an id-less draft emits
   *  `patch` so the host (guided create) holds it until save. */
  private persist(fields: Record<string, unknown>): void {
    const it = this.displayItem();
    if (it?.id) {
      this.editsMade = true;   // refresh the grid once, on close (patchFields itself is quiet)
      this.store.patchFields(it.id, fields).subscribe({ error: () => { /* keep optimistic; a host refresh reconciles */ } });
    } else {
      this.patch.emit(fields);
    }
  }
  /** Any inline edit saved this session → invalidate the catalogue once on close so the My Shop
   *  grid behind refreshes, WITHOUT flashing the open dialog mid-edit (Liam 2026-12-11). */
  private editsMade = false;

  // ── AI Assist — fill this item from a product web page (pV2-STORE-EXTRACT-PREVIEW-01) ──
  /** Shown for any editable item — a brand-new draft OR an existing one — to Ballpark staff only
   *  (mirrors the AI Assist tab's restriction: canAiAssist implies isPlatformStaff in both its
   *  branches, and the self-serve extract mount's gate), so the button never appears for someone
   *  the server will refuse. On a draft the filled fields ride into the item on Save (via patch). */
  protected readonly canUseAiAssist = computed(() => this.canInlineEdit() && this.auth.isPlatformStaff());
  /** The drawer open flag + the URL box + the in-flight / error / result state. Modeled on the
   *  bulk AI Assist panel, stripped to ONE item: paste → Analyse → review the fields → Use. */
  protected readonly aiDrawerOpen = signal(false);
  /** One or more product-page URLs. Row 0 is the common single-URL path; extra rows let the user
   *  combine same-product colour/size pages into ONE item with a variant dimension (Entry A). */
  protected readonly aiUrls = signal<string[]>(['']);
  protected readonly aiBusy = signal(false);
  protected readonly aiError = signal<string | null>(null);
  protected readonly aiResult = signal<ExtractPreview | null>(null);
  /** How many rows actually have a URL — drives the button label (Analyse vs Combine) + enabled. */
  protected readonly aiUrlCount = computed(() => this.aiUrls().filter((u) => u.trim()).length);
  protected setAiUrl(i: number, v: string): void { this.aiUrls.update((a) => a.map((u, x) => (x === i ? v : u))); }
  protected addAiUrlRow(): void { if (this.aiUrls().length < 8) this.aiUrls.update((a) => [...a, '']); }
  protected removeAiUrlRow(i: number): void { this.aiUrls.update((a) => (a.length > 1 ? a.filter((_, x) => x !== i) : a)); }
  /** The five descriptive groups found, as flat rows for the review list (price_tiers shown
   *  separately, not as a spec row). */
  protected readonly aiGroupRows = computed<Array<{ label: string; value: string }>>(() => {
    const a = this.aiResult()?.attributes ?? {};
    return Object.entries(a)
      .filter(([k, v]) => k !== 'price_tiers' && Array.isArray(v))
      .flatMap(([, v]) => v as Array<{ label: string; value: string }>);
  });
  /** Volume tiers found on the page (guide pricing), for the review list. */
  protected readonly aiTiers = computed<Array<{ min: number; max: number | null; price: number }>>(() => {
    const t = this.aiResult()?.attributes?.['price_tiers'];
    return Array.isArray(t) ? (t as Array<{ min: number; max: number | null; price: number }>) : [];
  });
  protected openAiAssist(): void {
    this.aiError.set(null);
    this.aiResult.set(null);
    this.aiUrls.set(['']);
    this.aiDrawerOpen.set(true);
  }
  /** Analyse the URL(s) → the read-only field set (no write). One URL = a plain preview; several =
   *  a merged item (stem name + a variant dimension), via the same merge-preview endpoint. */
  protected runAiPreview(): void {
    const urls = this.aiUrls().map((u) => u.trim()).filter(Boolean);
    if (!urls.length || this.aiBusy()) return;
    this.aiBusy.set(true);
    this.aiError.set(null);
    this.aiResult.set(null);
    this.extract.mergePreview('/api/organisation/extract', urls).subscribe({
      next: (r) => { this.aiResult.set(r); this.aiBusy.set(false); },
      error: (e: unknown) => {
        this.aiBusy.set(false);
        this.aiError.set((e as { error?: { error?: string } })?.error?.error
          || (urls.length > 1 ? 'Couldn’t read those pages — check they’re product URLs and try again.'
                              : 'Couldn’t read that page — check it’s a product URL and try again.'));
      },
    });
  }
  /** Apply the previewed fields to THIS item (overwrite) — optimistic buffers so the dialog
   *  reflects it at once, then persist (patchFields) + images. Variants/options are not filled
   *  (first pass). The item must exist (existing-item scope). */
  protected applyPreview(): void {
    const r = this.aiResult();
    const it = this.displayItem();
    if (!r || !it) return;   // draft (no id) is fine — persist() emits a patch the host folds into create
    // Only overwrite what the page actually gave — never wipe a price/description the page lacked.
    const scalar: Record<string, unknown> = { name: r.name, unit: r.unit };
    if (r.description != null) scalar['description'] = r.description;
    if (r.base_price != null) scalar['base_price'] = r.base_price;
    // Optimistic display buffers (name / description / price / unit all read localEdits).
    this.localEdits.update((m) => ({ ...m, ...scalar }));
    this.pName.set(r.name);
    if (r.description != null) this.pDesc.set(r.description);
    // Merge the descriptive groups + volume tiers over the item's attributes (fill = overwrite
    // those keys, keep _source / anything else) — optimistic (localAttributes) + persisted.
    const merged = { ...((it.attributes as Record<string, unknown>) ?? {}), ...r.attributes };
    // Options → variant child rows (fill = replace). The dialog's variant model is child rows, so
    // convert the flat {name, price} list (price>0 = upcharge, 0 = included) — the same shape the
    // sell editor produces. Existing item: saveVariants now; draft: carried by draftOptions on Save.
    if (r.options?.length) {
      const rows = r.options.map((o) => ({
        ...blankChildRow(),
        name: o.name,
        cost: o.price ? String(o.price) : '',
        images: (o.images ?? []).map((im, i) => ({ url: im.url, focalX: 50, focalY: 50, is_hero: i === 0 })),
      }));
      this.sellPackages.set(rows);
      this.sellSelectedPackage.set(0);
      this.sellPackagesMeta.update((m) => ({ ...m, label: r.option_label || 'Option' }));
      this.sellHydrated = true;                    // replacing wholesale — no need to fetch current variants
      this.sellDirty = true;
      this.refreshLocalChildren(it.id ?? '');      // picker shows the options immediately
      merged['packages_meta'] = this.sellPackagesMeta();
      if (it.id) {
        firstValueFrom(this.store.saveVariants(it.id, childRowsToPayload(rows)))
          .then((saved) => this.foldChildIds(this.sellPackages, saved))
          .catch(() => { /* keep optimistic; the close-time refresh reconciles */ });
      }
    }
    this.localAttributes.set(merged);
    // The read-only Volume card reads localEdits['price_tiers'] optimistically (tiers computed),
    // so mirror the tiers there too — else the card lags until a reload.
    if (Array.isArray(r.attributes['price_tiers'])) this.localEdits.update((m) => ({ ...m, price_tiers: r.attributes['price_tiers'] }));
    this.persist({ ...scalar, attributes: merged });
    // Photos: only when the page gave some AND the item allows photo edits (approved items lock them).
    const urls = (r.images ?? []).map((im) => im.url).filter(Boolean);
    if (urls.length && this.canEditPhotos()) this.saveImageUrls(urls);
    this.aiDrawerOpen.set(false);
  }

  // ── Image editing — reuses the edit-item page's Main-image drawer + picker ──
  /** Photos edit on a draft/own item only — approved items lock photos (same rule as the
   *  edit page: "duplicate to change them"), so hide the affordance there. */
  protected readonly canEditPhotos = computed(() => this.canInlineEdit() && this.displayItem()?.approvalStatus !== 'approved');
  protected readonly imageDrawerOpen = signal(false);
  /** When the drawer edits a specific OPTION's photo, this holds that option's name (captured at
   *  open, so a selection change mid-drawer can't retarget the save); null = the item gallery. */
  protected readonly imageTarget = signal<string | null>(null);
  /** 'cover' = edit the current hero/cover (the picked image becomes the cover); 'add' = add a NEW
   *  image that KEEPS the existing cover (the pick is appended to the end). The "+" slots open 'add';
   *  the hero image / pencil open 'cover'. Without this every "+" acted as a cover replace. */
  protected readonly imageMode = signal<'cover' | 'add'>('cover');
  protected readonly imageTabs: PickerTab[] = ['upload', 'find'];
  /** The item's image URLs, with any optimistic local edit layered over the read model. */
  protected readonly dImageUrls = computed<string[]>(() => {
    const o = this.localEdits()['image_urls'];
    if (Array.isArray(o)) return o as string[];
    const it = this.displayItem();
    return it?.images?.length ? it.images : (it?.coverUrl ? [it.coverUrl] : []);
  });
  /** The cover currently in focus (hero) — what the picker shows as "current". For an option
   *  target it's that option's current cover; otherwise the hero. */
  protected readonly editCoverUrl = computed<string | null>(() => {
    if (this.imageMode() === 'add') return null;   // adding a NEW image → picker starts empty, not on the cover
    const target = this.imageTarget();
    if (target) return this.optionImageUrls(target)[0] ?? null;
    return this.heroImage();
  });
  /** Drawer title reflects add-vs-cover so a "+" doesn't read as "Main image". */
  protected readonly imageDrawerTitle = computed<string>(() => {
    const t = this.imageTarget();
    if (this.imageMode() === 'add') return t ? `Add ${t} photo` : 'Add image';
    return t ? `${t} photo` : 'Main image';
  });
  /** The option's image URLs (cover first) from the hydrated sell rows, else the display child. */
  private optionImageUrls(name: string): string[] {
    const row = this.sellPackages().find((r) => r.name.trim() === name.trim());
    if (row) return (row.images ?? []).map((im) => im.url).filter((u): u is string => !!u);
    const sc = this.selectedChild();
    return sc && sc.name.trim() === name.trim()
      ? (sc.images ?? []).map((im) => im.url).filter((u): u is string => !!u)
      : [];
  }
  /** Open the image drawer against the selected OPTION (when one is picked) or the item gallery. */
  protected openImageDrawer(kind: 'item' | 'option', mode: 'cover' | 'add' = 'cover'): void {
    this.imageTarget.set(kind === 'option' ? (this.optionEditing() ?? this.selectedChild()?.name ?? null) : null);
    this.imageMode.set(mode);
    this.imageDrawerOpen.set(true);
  }
  /** Set an option's gallery (cover = position 0) and persist via saveVariants; jump the hero. */
  private async applyChildImage(value: string, urls: string[]): Promise<void> {
    const it = this.displayItem();
    if (!it) return;
    await this.ensureSellHydrated();
    const rows = [...this.sellPackages()];
    const idx = rows.findIndex((r) => r.name.trim() === value.trim());
    if (idx < 0) return;
    const images: GalleryImage[] = urls.map((url, i) => ({ url, focalX: 50, focalY: 50, is_hero: i === 0 }));
    rows[idx] = { ...rows[idx], images };
    this.sellPackages.set(rows);
    this.editsMade = true;
    this.refreshLocalChildren(it.id ?? '');                          // option's image now in the gallery
    if (urls[0]) { const i = this.heroGallery().indexOf(urls[0]); if (i >= 0) this.heroIdx.set(i); }
    if (!it.id) return;                                              // draft → local only; the image rides into the item on Save (childRowsToPayload carries images)
    firstValueFrom(this.store.saveVariants(it.id, childRowsToPayload(rows)))
      .then((saved) => this.foldChildIds(this.sellPackages, saved))
      .catch(() => { /* keep optimistic; the close-time refresh reconciles */ });
  }
  /** Owner thumb row: real images first, padded with empty "add" slots so the row keeps a
   *  stable height and shows there's room for more (Liam 2026-12-11). */
  private readonly PHOTO_SLOTS = 4;
  protected readonly photoSlots = computed<(string | null)[]>(() => {
    // While editing an option, the thumb row is that option's own photos; otherwise the item gallery.
    const target = this.optionEditing();
    const urls = target ? this.optionImageUrls(target) : this.dImageUrls();
    const out: (string | null)[] = [...urls];
    while (out.length < this.PHOTO_SLOTS) out.push(null);
    return out;
  });
  /** Persist a new ordered URL list as GalleryImage[] (cover = position 0 / is_hero). */
  private saveImageUrls(urls: string[]): void {
    this.localEdits.update((m) => ({ ...m, image_urls: urls }));          // optimistic
    const images: GalleryImage[] = urls.map((url, i) => ({ url, focalX: 50, focalY: 50, is_hero: i === 0 }));
    this.persist({ images });
  }
  // ── Quick drop-zone upload (thumb row) — drag/browse straight onto the gallery, no drawer ──
  protected readonly quickUploading = signal(false);
  protected readonly quickDragOver = signal(false);
  protected onQuickDrag(e: Event, over: boolean): void { e.preventDefault(); this.quickDragOver.set(over); }
  protected onQuickDrop(e: DragEvent): void {
    e.preventDefault();
    this.quickDragOver.set(false);
    const files = e.dataTransfer?.files;
    if (files?.length) void this.quickUpload(files);
  }
  protected onQuickFiles(e: Event): void {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) void this.quickUpload(input.files);
    input.value = '';                                   // allow re-picking the same file
  }
  /** Upload each dropped/chosen image and APPEND the new URLs to the gallery (option-aware); the
   *  existing cover stays the cover (matches the picker's "add" semantics). */
  private async quickUpload(files: FileList): Promise<void> {
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/') && f.size <= 10 * 1024 * 1024);
    if (!imgs.length) return;
    this.quickUploading.set(true);
    try {
      const urls: string[] = [];
      for (const f of imgs) {
        try { const { url } = await firstValueFrom(this.media.upload(f, 'item')); urls.push(url); }
        catch (err) { console.warn('[quick-view] image upload failed', err); }
      }
      if (!urls.length) return;
      const target = this.optionEditing();
      if (target) {
        await this.applyChildImage(target, [...this.optionImageUrls(target), ...urls]);
      } else {
        this.saveImageUrls([...this.dImageUrls(), ...urls]);
      }
    } finally {
      this.quickUploading.set(false);
    }
  }
  /** Picker chose an image → promote it to cover (position 0), keep the rest. Routes to the option
   *  when the drawer was opened against one (add child image), else the item gallery. */
  protected onPickImage(r: PickerResult): void {
    this.imageDrawerOpen.set(false);
    if (r.type !== 'image' || !r.url) return;
    const adding = this.imageMode() === 'add';   // add = keep the existing cover, append the pick
    const target = this.imageTarget();
    if (target) {
      const others = this.optionImageUrls(target).filter((u) => u !== r.url);
      void this.applyChildImage(target, adding ? [...others, r.url] : [r.url, ...others]);
      return;
    }
    const others = this.dImageUrls().filter((u) => u !== r.url);
    if (adding) {
      this.saveImageUrls([...others, r.url]);     // new image at the END — the current cover stays the cover
    } else {
      this.saveImageUrls([r.url, ...others]);     // editing the cover → the picked image becomes the hero
      this.heroIdx.set(0);
    }
  }
  /** Picker removed the current image → drop the cover; next image (if any) takes over. */
  protected onRemoveImage(): void {
    this.imageDrawerOpen.set(false);
    const target = this.imageTarget();
    if (target) {
      const cover = this.optionImageUrls(target)[0];
      void this.applyChildImage(target, this.optionImageUrls(target).filter((u) => u !== cover));
      return;
    }
    const cover = this.editCoverUrl();
    this.saveImageUrls(this.dImageUrls().filter((u) => u !== cover));
    this.heroIdx.set(0);
  }

  // ── Volume pricing — the same tier grid the edit-item page uses, added inline on click ──
  protected readonly volumeOpen = signal(false);
  /** Existing tiers from the item's attributes (string form for editing); resets per item. */
  private readonly savedTiers = computed<VolumeTier[]>(() => {
    const a = this.displayItem()?.attributes as Record<string, unknown> | null | undefined;
    const t = a?.['price_tiers'];
    if (!Array.isArray(t)) return [];
    return (t as { min?: number; max?: number | null; price?: number }[]).map((r) => ({
      min: r.min != null ? String(r.min) : '',
      max: r.max != null ? String(r.max) : '',
      price: r.price != null ? String(r.price) : '',
    }));
  });
  protected readonly volumeTiers = linkedSignal<VolumeTier[]>(() => this.savedTiers());
  /** The editor is shown only while actively editing; Done collapses it back to the read-only
   *  tier card below (Liam 2026-12-11). */
  protected readonly showVolume = computed(() => this.volumeOpen());
  protected openVolume(): void {
    this.volumeOpen.set(true);
    if (this.volumeTiers().length === 0) this.volumeTiers.set([{ min: '', max: '', price: '' }]);
  }

  // ── Optional services (install) — inline CONTENT editor (Liam 2026-12-11). The cost alone
  //    decides the mode: £0 ⇒ "Included services", >£0 ⇒ an opt-in "Optional services" extra.
  //    Persists install_description / install_cost / install_unit via the quiet patchFields +
  //    an optimistic localEdits layer, so the open dialog updates without a grid reload. ──
  protected readonly installOpen = signal(false);
  /** Same option list + labels as the edit page's Installation section (one wording everywhere). */
  protected readonly installUnitOptions: EditFieldOption[] = [
    { label: 'Per item (× quantity)', value: 'per_item' },
    { label: 'Per order (one-off)', value: 'per_order' },
    { label: 'Percentage of cost', value: 'percentage' },
  ];
  protected readonly dInstallDescription = computed<string | null>(() => {
    const o = this.localEdits()['install_description'];
    return o !== undefined ? (o as string | null) : (this.displayItem()?.installDescription ?? null);
  });
  protected readonly dInstallCost = computed<number | null>(() => {
    const o = this.localEdits()['install_cost'];
    return o !== undefined ? (o as number | null) : (this.displayItem()?.installCost ?? null);
  });
  protected readonly dInstallUnit = computed<string | null>(() => {
    const o = this.localEdits()['install_unit'];
    return o !== undefined ? (o as string | null) : (this.displayItem()?.installUnit ?? null);
  });
  /** The cost's per-unit basis (item_unit) + its unit-driven fields, each with any optimistic local
   *  edit layered over the read model. `unit`, `serves`, `time_unit` are all columns. Mirrors the
   *  edit page's Unit + @switch (Liam 2026-12-11). */
  protected readonly dUnit = computed<string | null>(() => {
    const o = this.localEdits()['unit'];
    return o !== undefined ? (o as string | null) : (this.displayItem()?.unit ?? null);
  });
  protected readonly dServes = computed<number | null>(() => {
    const o = this.localEdits()['serves'];
    return o !== undefined ? (o as number | null) : (this.displayItem()?.serves ?? null);
  });
  protected readonly dTimeUnit = computed<string | null>(() => {
    const o = this.localEdits()['time_unit'];
    return o !== undefined ? (o as string | null) : (this.displayItem()?.timeUnit ?? null);
  });
  /** Normalise a money string typed/pasted by the user — strip thousands separators, spaces and a
   *  £ sign so "5,323.06" parses. Returns the cleaned numeric string (may be ''). (Liam 2026-12-15) */
  private cleanMoney(s: string | null | undefined): string {
    return (s ?? '').replace(/[,\s£]/g, '').trim();
  }
  protected onCost(v: string): void {
    const t = this.cleanMoney(v);
    const n = t === '' ? null : Number(t);
    if (n !== null && (isNaN(n) || n < 0)) return;
    if ((n ?? null) === (this.dBasePrice() ?? null)) return;
    this.localEdits.update((m) => ({ ...m, base_price: n }));
    this.persist({ base_price: n });
  }
  protected onUnit(v: string): void {
    const unit = v || null;
    if ((unit ?? null) === (this.dUnit() ?? null)) return;
    const fields: Record<string, unknown> = { unit };
    if (unit === 'time' && !this.dTimeUnit()) fields['time_unit'] = 'standard';   // mirror the edit page
    this.localEdits.update((m) => ({ ...m, ...fields }));
    // Keep the sell editor's own unit in sync so a later children save doesn't write the OLD unit
    // back over the parent (two writers: cost-block onUnit + sell editor sellUnit) (Liam 2026-12-15).
    this.sellUnit.set(unit ?? '');
    if (fields['time_unit']) this.sellTimeUnit.set(fields['time_unit'] as string);
    this.persist(fields);
    // Quick Edit: the parent's unit basis cascades to the option children (Liam 2026-12-15).
    void this.cascadeBasisToChildren();
  }
  /** Push the parent's whole unit basis — unit + serves + time granularity — onto every option child
   *  so they stay in step (e.g. "per 201 guests" on the parent → the same on each child). Each child's
   *  own PRICE is left alone. Reads the just-updated d* values, so call it after localEdits is set. */
  private async cascadeBasisToChildren(): Promise<void> {
    const it = this.displayItem();
    if (!it?.id) return;
    await this.ensureSellHydrated();
    const rows = this.sellPackages();
    if (!rows.length) return;
    const unit = this.dUnit() ?? '';
    const serves = this.dServes();
    const servesStr = serves != null ? String(serves) : '';
    const tu = unit === 'time' ? (this.dTimeUnit() || 'standard') : '';
    let changed = false;
    const updated = rows.map((r) =>
      r.unit === unit && r.serves === servesStr && r.timeUnit === tu
        ? r
        : (changed = true, { ...r, unit, serves: servesStr, timeUnit: tu }),
    );
    if (!changed) return;
    // Keep the sell editor's parent unit in sync so flushSell writes the CURRENT unit, not the old one.
    this.sellUnit.set(unit);
    this.sellTimeUnit.set(tu);
    this.sellPackages.set(updated);
    this.refreshLocalChildren(it.id);
    this.onSellChanged();                                       // saves children + packages_meta + unit
  }
  protected onServes(v: string): void {
    const n = (v ?? '').trim() === '' ? null : Number(v);
    if (n !== null && (isNaN(n) || n < 1)) return;
    if ((n ?? null) === (this.dServes() ?? null)) return;
    this.localEdits.update((m) => ({ ...m, serves: n }));
    this.persist({ serves: n });
    void this.cascadeBasisToChildren();                         // serves cascades to the children too
  }
  protected onTimeUnit(v: string): void {
    const tu = v || null;
    if ((tu ?? null) === (this.dTimeUnit() ?? null)) return;
    this.localEdits.update((m) => ({ ...m, time_unit: tu }));
    this.persist({ time_unit: tu });
    void this.cascadeBasisToChildren();                         // time granularity cascades too
  }
  protected openInstall(): void { if (this.canInlineEdit()) this.installOpen.set(true); }
  protected doneInstall(): void { this.installOpen.set(false); }
  /** Layer an install edit over the read model + persist it (quiet patchFields), like the edit page. */
  private patchInstall(fields: Record<string, unknown>): void {
    this.localEdits.update((m) => ({ ...m, ...fields }));
    this.persist(fields);
  }
  protected onInstallCost(v: string): void {
    const t = (v ?? '').trim();
    const cost = t === '' ? null : Number(t);
    if (cost !== null && (isNaN(cost) || cost < 0)) return;         // ignore junk
    if ((cost ?? null) !== (this.dInstallCost() ?? null)) this.patchInstall({ install_cost: cost });
  }
  protected onInstallUnit(v: string): void {
    const unit = v || null;
    if ((unit ?? null) !== (this.dInstallUnit() ?? null)) this.patchInstall({ install_unit: unit });
  }
  protected onInstallDesc(v: string): void {
    const desc = (v ?? '').trim() || null;
    if (desc === (this.dInstallDescription() ?? null)) return;
    // Clearing the copy removes the whole service — drop its cost/unit too so no orphan lingers.
    this.patchInstall(desc === null ? { install_description: null, install_cost: null, install_unit: null } : { install_description: desc });
  }
  // ── Options — the SAME app-sell-mode-editor the edit page uses (pV2-STORE-SELLMODE-EXTRACT-01).
  //    The quick-view OWNS the selector state (two-way models below). Option VALUES (Bronze/Silver/
  //    Gold …) are child items; they persist via saveVariants/saveBundleParts — which (unlike the
  //    item save) DON'T bust the catalogue cache — and packages_meta + unit via the quiet patchFields.
  //    So editing never reloads the host grid / flashes the dialog; the grid refreshes once on close
  //    (editsMade). Saves are debounced so a keystroke in the package drawer doesn't thrash the API. ──
  protected readonly optionsOpen = signal(false);
  /** The collapsed "Options" entry is a None-default dropdown (Liam 2026-12-15): None + the package
   *  styles (one shared source). Picking a style opens the editor already landed on it. */
  protected readonly entryStyleOptions: EditFieldOption[] = [
    { value: '', label: 'None' },
    ...PACKAGE_STYLES.map((s) => ({ value: s.code, label: s.label })),
  ];
  /** Pick a style at the collapsed "Options" entry → open the editor ALREADY on that style. We seed
   *  the host's own sell state here (the one shared `seededPackages` + `sellModeSeed` the editor uses),
   *  rather than hand a code to the editor to apply after mount — the post-mount handshake raced and
   *  sometimes left the editor blank ("tried several times", Liam 2026-12-15). Synchronous = reliable. */
  protected async pickEntryOption(code: string): Promise<void> {
    if (!code) return;                       // None → stay collapsed, no options
    await this.openOptions();                // hydrate (fetch any existing rows — none for a fresh item)
    const sc = code as SellModeCode;
    const seed = sellModeSeed(sc);
    this.sellPackagesMeta.set({ ...seed.meta, soldAs: sc });
    this.sellPackages.set(seededPackages(sc));
    this.sellSelectedPackage.set(0);
    // The entry dropdown only shows when the item has NO options yet, so there is nothing to wipe —
    // force the hydrated flag so the picked style persists even if the (empty) variant fetch errored,
    // otherwise onSellChanged's guard silently dropped it ("options doesn't save", Liam 2026-12-15).
    this.sellHydrated = true;
    this.sellDirty = true;
    this.onSellChanged();                    // debounced persist + reflect the new options in the dialog
  }
  /** The group label the owner's OPTION header shows — the saved packages_meta.label (e.g. "Package"),
   *  with any optimistic sell-editor change layered over it; falls back to "Options" (Liam 2026-12-11). */
  protected readonly optionGroupLabel = computed<string>(() => {
    const live = (this.sellPackagesMeta().label ?? '').trim();
    if (this.optionsOpen() && live) return live;
    const attrs = this.displayItem()?.attributes as Record<string, unknown> | null;
    const meta = attrs?.['packages_meta'] as { label?: string } | undefined;
    return (meta?.label ?? '').trim() || 'Options';
  });
  protected readonly sellPackagesMeta = signal<PackagesMeta>({ label: 'Package', presentation: 'buttons', select: 'one', soldAs: '' });
  protected readonly sellPackages = signal<ChildRow[]>([]);
  protected readonly sellSelectedPackage = signal(0);
  protected readonly sellBundleParts = signal<ChildRow[]>([]);
  protected readonly sellAddonsMeta = signal<PackagesMeta>({ label: 'Extra', presentation: 'buttons', select: 'multi', soldAs: '' });
  protected readonly sellBundleLock = signal(true);
  protected readonly sellPackageDrawer = signal(false);
  protected readonly sellUnit = signal('');
  protected readonly sellTimeUnit = signal('');

  /** Codelist option lists — the same sources the edit page feeds the selector. (The backing
   *  `getResource` fields are declared after the `api` inject below, so they're initialized by
   *  the time these computeds are first read.) */
  protected readonly unitOptions = computed<EditFieldOption[]>(() => (this.unitsRes.value() ?? []).map((u) => ({ label: u.label.replace(/\s*\(.*\)\s*$/, '').trim() || u.code, value: u.code })));
  protected readonly timeUnitOptions = computed<EditFieldOption[]>(() => (this.timeUnitsRes.value() ?? []).map((u) => ({ label: u.label, value: u.code })));
  protected readonly sizeOptions = computed<EditFieldOption[]>(() => (this.sizesRes.value() ?? []).map((u) => ({ label: u.label, value: u.code })));

  /** Open the Options editor: hydrate the selector from the item (child rows + packages_meta +
   *  unit), then reveal it. An id-less draft just opens empty (the host holds the state). */
  protected async openOptions(): Promise<void> {
    const it = this.displayItem();
    const attrs = (it?.attributes as Record<string, unknown> | null) ?? {};
    const meta = (attrs['packages_meta'] ?? {}) as Partial<PackagesMeta>;
    this.sellPackagesMeta.set({
      label: meta.label ?? 'Package', presentation: meta.presentation ?? 'buttons',
      select: meta.select ?? 'one', soldAs: meta.soldAs ?? '', pricing: meta.pricing, bundleLock: meta.bundleLock,
    });
    this.sellUnit.set(it?.unit ?? '');
    this.sellTimeUnit.set(it?.timeUnit ?? '');
    this.sellSelectedPackage.set(0);
    this.sellHydrated = !it?.id;      // id-less draft needs no fetch; real items must hydrate first
    this.sellDirty = false;
    if (it?.id) {
      try {
        const [vars, parts] = await Promise.all([
          firstValueFrom(this.store.getVariants(it.id)),
          firstValueFrom(this.store.getBundleParts(it.id)),
        ]);
        this.sellPackages.set(vars.map(variantRowToChildRow));
        this.sellBundleParts.set(parts.map(variantRowToChildRow));
        this.sellHydrated = true;
      } catch { /* leave empty; the user can still author */ }
    }
    this.optionsOpen.set(true);
  }
  /** An edited option row → the read-model child shape, so the picker can render it immediately. */
  private sellRowToChild(p: ChildRow, type: string): VariantChild {
    return {
      id: p.id, bpin: p.bpin ?? null, name: p.name, description: p.description || null,
      cost: p.cost === '' ? null : Number(p.cost), unit: p.unit || null,
      serves: p.serves === '' ? null : Number(p.serves), timeUnit: p.timeUnit || null,
      attributes: {
        color: p.color || null, capacity: p.capacity === '' ? null : Number(p.capacity),
        size: p.size || null, qty: p.qty === '' ? null : Number(p.qty), lock: !!p.lock,
      },
      images: (p.images ?? []).map((im) => ({ url: im.url, is_hero: im.is_hero })),
      type,
    };
  }
  protected onSellUnit(u: string): void { this.sellUnit.set(u); this.onSellChanged(); }
  protected onSellTimeUnit(u: string): void { this.sellTimeUnit.set(u); this.onSellChanged(); }

  /** Any selector change → optimistically reflect packages_meta (so the pills/cost update in place)
   *  and schedule a debounced persist. */
  private sellSaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** A real selector change was made this session (gates the save — see onSaveClick). */
  private sellDirty = false;
  /** The child grids were successfully loaded from the server (or it's a draft) — only then is it
   *  safe to persist them; a failed fetch would otherwise save empty and wipe the options. */
  private sellHydrated = false;
  protected onSellChanged(): void {
    const it = this.displayItem();
    if (!it?.id) return;
    if (!this.sellHydrated) return;   // ignore changes fired before/without a successful hydrate
    this.sellDirty = true;
    this.editsMade = true;
    const attrs = { ...((it.attributes as Record<string, unknown>) ?? {}), packages_meta: this.sellPackagesMeta() };
    this.localEdits.update((m) => ({ ...m, attributes: attrs }));
    if (this.sellSaveTimer) clearTimeout(this.sellSaveTimer);
    this.sellSaveTimer = setTimeout(() => void this.flushSell(), 500);
  }
  /** Persist the selector state: children quietly (no cache bust), then packages_meta + unit via the
   *  quiet patchFields. Minted child ids are folded back by name so the next save UPDATEs, never
   *  re-inserts (parity with item-edit's persistChildren). */
  private async flushSell(): Promise<void> {
    this.sellSaveTimer = null;
    const it = this.displayItem();
    if (!it?.id) return;
    const attrs = { ...((it.attributes as Record<string, unknown>) ?? {}), packages_meta: this.sellPackagesMeta() };
    try {
      const savedVars = await firstValueFrom(this.store.saveVariants(it.id, childRowsToPayload(this.sellPackages())));
      this.foldChildIds(this.sellPackages, savedVars);
      const savedParts = await firstValueFrom(this.store.saveBundleParts(it.id, childRowsToPayload(this.sellBundleParts())));
      this.foldChildIds(this.sellBundleParts, savedParts);
      await firstValueFrom(this.store.patchFields(it.id, {
        attributes: attrs, unit: this.sellUnit() || null, time_unit: this.sellTimeUnit() || null,
      } as Partial<StoreItemWrite>));
    } catch { /* keep optimistic; the close-time grid refresh reconciles */ }
  }
  private foldChildIds(sig: WritableSignal<ChildRow[]>, saved: VariantRow[]): void {
    const byName = new Map(saved.map((r) => [r.name, r.id] as const));
    sig.update((list) => list.map((p) => {
      const rid = byName.get(p.name.trim());
      return rid && rid !== p.id ? { ...p, id: rid } : p;
    }));
  }

  // ── Selected option (child) — display + inline edit, mirroring the parent (Liam 2026-12-11) ──
  /** The child row matching the current picker selection. Single-dimension packages select by the
   *  option NAME (the dimension value), so match the child whose name is the chosen value. */
  protected readonly selectedChild = computed<VariantChild | null>(() => {
    const combo = this.chosenCombo();
    if (!combo) return null;
    const vals = new Set(Object.values(combo.values));
    return this.variantChildren().find((c) => vals.has(c.name)) ?? null;
  });
  /** The attributes the spec cards render. When a child/variant is PICKED, show that child's
   *  own describe-groups (measurements/specs etc.) — it carries a full `attributes` JSONB, same
   *  as when the child is opened directly — so the cards track the selection instead of staying
   *  on the parent. Fall back to the parent when nothing is picked, or when the picked child has
   *  no populated groups of its own (so a bare child still shows the parent's shared specs).
   *  (Liam 2026-12-16 — selecting a child showed only its description, not its details.) */
  protected readonly specAttributes = computed<Record<string, unknown> | null>(() => {
    const childAttrs = (this.selectedChild()?.attributes as Record<string, unknown> | null) ?? null;
    const hasGroups = !!childAttrs && ATTRIBUTE_GROUP_KEYS.some(
      (k) => Array.isArray(childAttrs[k]) && (childAttrs[k] as unknown[]).length > 0,
    );
    return hasGroups ? childAttrs : (this.localAttributes() ?? this.displayItem()?.attributes ?? null);
  });
  /** The Ballpark ID shown in the footer: the SELECTED child's own BPIN when a variant/package is
   *  picked, else the parent's. Opening unselected shows the parent's id (Liam 2026-12-15). */
  protected readonly displayBpin = computed<string | null>(() => this.selectedChild()?.bpin ?? this.displayItem()?.bpin ?? null);
  /** The name shown as a watermark on the hero — the selected child's, else the parent's — so the
   *  owner can see at a glance which item the displayed image/BPIN belongs to (Liam 2026-12-15). */
  protected readonly heroLabel = computed<string>(() => this.selectedChild()?.name ?? this.dName());
  /** The option currently in edit mode (its original name) — drives the blue description textarea
   *  and the option-scoped image column, in step with the chip's name + cost inputs. */
  protected readonly optionEditing = signal<string | null>(null);
  /** The live description buffer while an option is being edited (saved with name + cost on Done). */
  protected readonly childEditBuf = signal('');

  /** Make sure the full ChildRow list is loaded before a child edit — edits MUST go through the
   *  ChildRow shape (which carries describe-groups / lead time / source links), never the display
   *  VariantChild (which drops them), or re-saving would wipe those fields. */
  private async ensureSellHydrated(): Promise<void> {
    const it = this.displayItem();
    if (!it?.id || this.sellHydrated) return;
    try {
      const [vars, parts] = await Promise.all([
        firstValueFrom(this.store.getVariants(it.id)),
        firstValueFrom(this.store.getBundleParts(it.id)),
      ]);
      this.sellPackages.set(vars.map(variantRowToChildRow));
      this.sellBundleParts.set(parts.map(variantRowToChildRow));
      this.sellHydrated = true;
    } catch { /* applyChildEdit aborts if the row can't be resolved */ }
  }
  /** The chip's Edit button opened — seed the description buffer and switch the panel into the
   *  option's edit mode (description textarea blue; image column scoped to this option). */
  protected onOptionEditStart(value: string): void {
    // One edit zone at a time — opening a child edit commits + collapses the parent sections
    // (Liam 2026-12-15).
    this.commitName(); this.commitDesc();
    this.editDesc.set(false); this.editCost.set(false);
    this.optionEditing.set(value);
    // Seed from the child looked up by value — NOT selectedChild(), which flows through an async
    // selectionChange→chosenCombo hop and is still stale at edit-start (Liam 2026-12-15).
    const child = this.variantChildren().find((c) => (c.name ?? '').trim() === value.trim());
    this.childEditBuf.set(child?.description ?? '');
    this.heroIdx.set(0);                          // show the option's own cover (or its empty state)
    void this.ensureSellHydrated();
  }
  /** Esc / cancel — leave edit mode without saving the description. */
  protected onOptionEditCancel(): void { this.optionEditing.set(null); }
  /** Done — the chip emits name + cost; fold in the live description and save them together. */
  protected onOptionEdit(e: { value: string; name: string; price: string }): void {
    const description = this.optionEditing() === e.value ? this.childEditBuf() : undefined;
    this.optionEditing.set(null);
    void this.applyChildEdit(e.value, { name: e.name, price: e.price, description });
  }
  /** "+ Add option" — append a new child row (name + price as typed), then persist through the
   *  SAME path as the sell editor (onSellChanged → flushSell) so the group label + sell mode
   *  (packages_meta) are re-saved too, not just the children (Liam 2026-12-15). */
  protected async onOptionAdd(e: { name: string; price: string }): Promise<void> {
    const it = this.displayItem();
    if (!it) return;
    await this.ensureSellHydrated();
    const name = e.name.trim();
    if (!name) return;
    const rows = [...this.sellPackages()];
    if (rows.some((r) => r.name.trim() === name)) return;      // a same-named option already exists
    rows.push({ ...blankChildRow(), name, cost: this.cleanMoney(e.price) });
    this.sellPackages.set(rows);
    this.refreshLocalChildren(it.id ?? '');
    this.onSellChanged();                                       // real item: saves children + meta + unit; draft: no-op
  }
  /** Delete an option (its current name) — drop the child row; the shared save soft-deletes it while
   *  preserving the group label + sell mode. */
  protected async onOptionDelete(value: string): Promise<void> {
    const it = this.displayItem();
    if (!it) return;
    await this.ensureSellHydrated();
    const rows = this.sellPackages().filter((r) => r.name.trim() !== value.trim());
    this.sellPackages.set(rows);
    this.optionEditing.set(null);
    this.chosenCombo.set(null);                                // the deleted option is gone → parent view
    this.refreshLocalChildren(it.id ?? '');
    this.onSellChanged();                                       // real item: saves children + meta + unit; draft: no-op
  }
  /** Apply an edit to the option whose CURRENT name is `value`: update whichever of name / price /
   *  description were given, on the full ChildRow, then persist (saveVariants) — ONE save for the
   *  chip (name+price together) and the "What's included" block (description). Keyed by name, so a
   *  rename stays matched to the picker selection; the option's other fields (describe-groups, lead
   *  time) are preserved. Both name and price arrive together, so a rename can't lose the reprice. */
  private async applyChildEdit(value: string, changes: { name?: string; price?: string; description?: string }): Promise<void> {
    const it = this.displayItem();
    if (!it) return;
    await this.ensureSellHydrated();
    const rows = [...this.sellPackages()];
    const idx = rows.findIndex((r) => r.name.trim() === value.trim());
    if (idx < 0) return;                                  // can't resolve the row → don't edit
    const row = { ...rows[idx] };
    let changed = false;
    if (changes.name !== undefined) {
      const raw = changes.name.trim();
      if (raw && raw !== row.name) {                      // never blank a name
        const oldName = row.name;
        row.name = raw;
        // Keep the picker selection matched after a rename (combo values are the option names).
        const c = this.chosenCombo();
        if (c) {
          const vals = { ...c.values };
          for (const k of Object.keys(vals)) if (vals[k] === oldName) vals[k] = raw;
          this.chosenCombo.set({ ...c, values: vals });
        }
        changed = true;
      }
    }
    if (changes.price !== undefined) {
      const t = this.cleanMoney(changes.price);                 // strip "5,323.06" → "5323.06"
      if (!(t !== '' && (isNaN(Number(t)) || Number(t) < 0)) && row.cost !== t) {  // ignore junk
        row.cost = t;
        changed = true;
      }
    }
    if (changes.description !== undefined) {
      const raw = changes.description.trim();
      if ((row.description ?? '') !== raw) { row.description = raw; changed = true; }
    }
    if (!changed) return;
    rows[idx] = row;
    this.sellPackages.set(rows);
    this.editsMade = true;
    this.refreshLocalChildren(it.id ?? '');                          // show the edit immediately
    if (!it.id) return;                                              // draft → local only; saved on Save (draftOptions)
    firstValueFrom(this.store.saveVariants(it.id, childRowsToPayload(rows)))
      .then((saved) => this.foldChildIds(this.sellPackages, saved))
      .catch(() => { /* keep optimistic; the close-time refresh reconciles */ });
  }
  /** ✓ on the Options setup card — CONFIRM the picked options so they can be configured. Reflecting
   *  the sell rows into the optimistic children flips hasVariantDims() true, which swaps the "pick
   *  options" card for the per-option picker (price / description, per-chip ✓/✕). A draft has no row,
   *  so nothing is written now — the options ride into the item on Save (draftOptions); a real item
   *  persists immediately via the quiet sell save (Liam 2026-12-16). */
  protected confirmOptionsSetup(): void {
    const it = this.displayItem();
    if (!it) return;
    this.refreshLocalChildren(it.id ?? '');
    if (it.id) this.onSellChanged();
  }
  /** ✕ on the Options setup card — discard the picked options and return to an option-less setup. */
  protected cancelOptionsSetup(): void {
    const it = this.displayItem();
    this.sellPackages.set([]);
    this.sellBundleParts.set([]);
    this.sellPackagesMeta.set({ label: 'Package', presentation: 'buttons', select: 'one', soldAs: '' });
    this.sellSelectedPackage.set(0);
    this.localChildren.set(null);
    this.optionEditing.set(null);
    this.chosenCombo.set(null);
    if (it?.id) this.onSellChanged();
  }
  /** Rebuild the optimistic children override from the current sell state (packages + bundle). */
  private refreshLocalChildren(id: string): void {
    this.localChildren.set({ id, children: [
      ...this.sellPackages().filter((p) => p.name.trim()).map((p) => this.sellRowToChild(p, 'variant')),
      ...this.sellBundleParts().filter((p) => p.name.trim()).map((p) => this.sellRowToChild(p, 'bundle')),
    ] });
  }
  /** Serialise the editable string tiers to the stored numeric shape (drops price-less rows). */
  private serializeTiers(tiers: VolumeTier[]): { min: number; max: number | null; price: number }[] {
    return tiers
      .filter((t) => String(t.price).trim() !== '')
      .map((t) => ({ min: t.min === '' ? 0 : Number(t.min), max: t.max === '' ? null : Number(t.max), price: Number(t.price) }));
  }
  /** Typing only updates local state + the optimistic read-out — NOT the server. Saving on every
   *  keystroke busts the catalogue cache and makes the host refetch, which flashed the dialog and
   *  dropped the section mid-edit (Liam 2026-12-11). We persist once, on Done. */
  protected onVolumeTiersChange(tiers: VolumeTier[]): void {
    this.volumeTiers.set(tiers);
    this.localEdits.update((m) => ({ ...m, price_tiers: this.serializeTiers(tiers) }));
  }
  protected doneVolume(): void {
    // Drop any wholly-empty rows so a cancelled "Add tier" doesn't linger.
    const rows = this.volumeTiers().filter((t) => `${t.min}${t.max}${t.price}`.trim() !== '');
    this.volumeTiers.set(rows);
    const price_tiers = this.serializeTiers(rows);
    this.localEdits.update((m) => ({ ...m, price_tiers }));
    const attrs = { ...((this.displayItem()?.attributes as Record<string, unknown>) ?? {}), price_tiers };
    this.persist({ attributes: attrs });
    this.volumeOpen.set(false);
  }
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
  private readonly extract = inject(CatalogueExtractClient);
  private readonly media = inject(MediaService);
  /** Codelist resources backing the sell-mode editor's unit/size dropdowns (declared after `api`). */
  private readonly unitsRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/item_unit/values');
  private readonly timeUnitsRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/time_unit/values');
  private readonly sizesRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/size/values');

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
    const o = this.localEdits()['price_tiers'];                 // optimistic (own-item edits)
    if (Array.isArray(o)) return o as { min: number; max: number | null; price: number }[];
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
  /** Optimistic children override: after the owner edits Options in-dialog, the saved child rows
   *  are layered here so the option picker appears IMMEDIATELY (the host read-model's `children`
   *  only refreshes when the grid reloads on close). Resets per entry item (Liam 2026-12-11). */
  private readonly localChildren = linkedSignal<{ id: string; children: VariantChild[] } | null>(() => { this.item(); return null; });
  /** The children to render — the optimistic override (only for the item it was captured on, so a
   *  focus-stack hop to a related item never shows the wrong options), else the read-model's. */
  private readonly effectiveChildren = computed<unknown>(() => {
    const lc = this.localChildren();
    const it = this.displayItem();
    return lc && it?.id === lc.id ? lc.children : it?.children;
  });
  protected readonly variantChildren = computed(() => childrenOfType(this.effectiveChildren(), 'variant'));
  protected readonly addonChildren = computed(() => childrenOfType(this.effectiveChildren(), 'addon'));
  /** pV2-STORE-BUNDLE-01 — BUNDLE PARTS (type='bundle'): inclusions that auto-seed the cart. */
  protected readonly bundleChildren = computed(() => childrenOfType(this.effectiveChildren(), 'bundle'));
  /** pV2-STORE-SPACES-01 — SPACES/ROOMS (type='space'): a multi-pick cart group. For now they
   *  ride the add-on picker (same behavior); the distinct type lets them split into their own
   *  labelled group later with no data change. */
  protected readonly spaceChildren = computed(() => childrenOfType(this.effectiveChildren(), 'space'));
  /** The item has an item-cart = it carries bundle parts and/or optional add-ons and/or spaces.
   *  Drives the cart block, the parent cart row, and the footer qty placement. */
  protected readonly hasCart = computed(() => this.addonChildren().length > 0 || this.bundleChildren().length > 0 || this.spaceChildren().length > 0);

  // ── Item image carousel (pV2-STORE-IMAGE-VARIANTS-01) ─────────────────────────
  /** The item's full gallery (cover first) + each variant option's image, deduped —
   *  what the shared carousel pages. Falls back to [coverUrl] when a projection didn't
   *  send the gallery array. */
  protected readonly imageList = computed(() => {
    const it = this.displayItem();
    const gallery = this.dImageUrls();
    // pV2-STORE-PACKAGES-01 — include package/variant covers (variantMatrixFor covers
    // both) so selecting a variant can jump the hero to its cover.
    const m = variantMatrixFor((it?.attributes as Record<string, unknown> | null) ?? null, this.variantChildren());
    // pV2-ADDONS-01 — add-on covers too, so picking an add-on can jump the hero (same as a variant).
    const am = variantMatrixFor(null, this.addonChildren());
    // pV2-STORE-BUNDLE-01 — bundle-part covers too (a bundle mixes a lifestyle render + part shots).
    const bm = variantMatrixFor(null, this.bundleChildren());
    const sm = variantMatrixFor(null, this.spaceChildren());
    // The matrix keeps only each value's COVER, so a variant's extra photos (e.g. a combined
    // colour page's full gallery) never reached the carousel — the item gallery's photos showed
    // in full but a variant contributed just its cover ("the 2nd item doesn't take all the
    // images", Liam 2026-12-16). Fold in every child's FULL gallery so all photos are browsable
    // (this is what allVariantImages' doc already intends — "every distinct variant-value image").
    const childGalleries = [
      ...this.variantChildren(), ...this.addonChildren(), ...this.bundleChildren(), ...this.spaceChildren(),
    ].flatMap((c) => (Array.isArray(c.images) ? c.images : []).map((im) => im?.url));
    const imgs = [...gallery, ...allVariantImages(m), ...allVariantImages(am), ...allVariantImages(bm), ...allVariantImages(sm), ...childGalleries].filter((u): u is string => !!u);
    return [...new Set(imgs)];
  });
  /** The gallery the hero + nav page through. While editing an option, it's scoped to THAT option's
   *  own photos (empty for an option with none → the "Add photos" state); otherwise the full merged
   *  list so browsing jumps the hero to a picked variant's cover (Liam 2026-12-11). */
  protected readonly heroGallery = computed<string[]>(() => {
    const target = this.optionEditing();
    return target ? this.optionImageUrls(target) : this.imageList();
  });
  /** The selected image index into heroGallery() (hero + thumbnail gallery). */
  protected readonly heroIdx = signal(0);
  protected readonly heroImage = computed(() => {
    const imgs = this.heroGallery();
    if (!imgs.length) return null;
    return imgs[Math.min(Math.max(this.heroIdx(), 0), imgs.length - 1)];
  });
  /** Picking a variant option jumps the hero to its image. No selection: a shopper stays put
   *  (Liam), but an OWNER returning to the parent snaps back to the parent cover so the parent
   *  view is whole (Liam 2026-12-15). */
  protected onVariantImage(img: string | null): void {
    if (!img) { if (this.editable()) this.heroIdx.set(0); return; }
    const i = this.heroGallery().indexOf(img);
    if (i >= 0) this.heroIdx.set(i);
  }
  /** Prev / next arrows on the main image — wrap around the gallery. */
  protected heroStep(d: number): void {
    const n = this.heroGallery().length;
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
      // Reset the owner sell/child-edit state so option rows + edits never leak across items.
      this.optionsOpen.set(false);
      this.optionEditing.set(null);
      this.imageTarget.set(null);
      this.sellHydrated = false;
      this.sellDirty = false;
      this.sellPackages.set([]);
      this.sellBundleParts.set([]);
    });

    // Owner Quick Edit shows the Options setup card by default, so hydrate the sell editor when the
    // dialog opens on an editable OWN item — fetches existing option rows (a no-options item just
    // lands empty, with sellHydrated set, so a first pick can save). Keyed to the shown item's
    // identity so it runs once per open, NOT on every option edit (Liam 2026-12-15).
    effect(() => {
      const it = this.displayItem();
      if (it && this.editable() && it.ownedByActiveOrg) void this.openOptions();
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

  /** Every close path routes here so the grid refresh (catalogue.invalidate → itemsRes reloads
   *  → store.items() refreshed) fires whenever inline edits were saved — not only the ESC/backdrop
   *  path. The custom "Close" button clears the host's item(), which drops [visible] programmatically
   *  WITHOUT a visibleChange, so onVisible alone missed it and the reopened dialog read a stale cached
   *  row ("edit doesn't show until I refresh", Liam 2026-12-15). */
  protected requestClose(): void {
    // Flush any in-progress parent edit — closing tears the input down without a blur (Liam 2026-12-15).
    this.commitName(); this.commitDesc();
    if (this.editsMade) { this.catalogue.invalidate(); this.editsMade = false; }
    this.close.emit();
  }
  protected onVisible(visible: boolean): void {
    if (!visible) {
      this.qty.set(1); this.periods.set(1);
      this.requestClose();
    }
  }
}
