import {
  ChangeDetectionStrategy, Component, computed, effect, inject, resource, signal, WritableSignal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom, Observable } from 'rxjs';
import { ToastModule } from 'primeng/toast';
import { ModalComponent } from '../../shared/modal/modal.component';
import { MessageService } from 'primeng/api';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth/auth.service';
import { errorDetail } from '../../core/http-error';
import { StoreItemService, StoreItemWrite, VariantRow, VariantInput } from '../../core/store/store-item.service';
import { AdminOrgService } from '../../core/admin-org.service';
import { ConfirmService } from '../../shared/confirm/confirm.service';
import { CategoryInfo } from '../../shared/catalogue/catalogue.types';
import { canonicalCategoryType, localizeHireRent } from '../../shared/catalogue/category-type';
import { ItemAttributeCardsComponent } from '../../shared/catalogue/item-attribute-cards.component';
import { GalleryImage, PickerResult, PickerTab } from '../../core/media/media.types';
import { MediaService } from '../../core/media/media.service';
import { PageHeroComponent } from '../../shell/page-hero/page-hero.component';
import { SaveStatePillComponent, SaveState } from '../../shared/save-state-pill/save-state-pill.component';
import { EditFieldComponent, EditFieldOption } from '../../shared/edit-field/edit-field.component';
import { MdHelpComponent } from '../../shared/md-help.component';
import { ImageGalleryComponent } from '../../shared/image-gallery/image-gallery.component';
import { ItemChildrenEditorComponent, ChildRow } from './item-children-editor.component';
import { DescribeGroupsComponent, GROUP_DEF, GroupMap } from './describe-groups.component';
import { ImagePickerComponent } from '../../shared/image-picker/image-picker.component';
import { DrawerComponent } from '../../shared/drawer/drawer.component';
import { ItemEditActionsComponent } from './item-edit-actions.component';
import { CollectionsPickerComponent } from './collections-picker.component';
import { BundlePartPickerComponent, BundlePartPick } from './bundle-part-picker.component';
import { ItemVariantsEditorComponent } from './item-variants-editor.component';
import { ItemVariantPickerComponent } from '../../shared/catalogue/item-variant-picker.component';
import { CustomizeDialogComponent } from '../projects/customize-dialog.component';
import { estimateTotal } from '../projects/estimate-total.util';
import { DecimalPipe } from '@angular/common';
import { VariantMatrix, normalizeVariants, variantMatrixFor } from '../../shared/catalogue/variants.util';
import { SellModeCode, ALL_SELL_MODES, sellModeSeed } from './sell-modes';

interface ItemForm {
  name: string;
  category_id: string;
  subcategory_id: string;      // the DEEPEST chosen node (subcat or sub-subcat)
  unit: string;                // item_unit code (each / per_guest / platter / time / size / capacity)
  serves: string;              // v0.2.0 unit-driven: pack size when unit = platter
  time_unit: string;           // v0.2.0 unit-driven: time granularity (time_unit codelist) when unit = time
  size: string;                // v0.2.0 unit-driven: descriptive size (→ attributes.size) when unit = size
  capacity: string;            // pV2-STORE-PACKAGES-01: max capacity guests (→ attributes.capacity) when unit = capacity
  base_price: string;          // "Ballpark cost"
  install_cost: string;        // installation cost (separate line)
  install_unit: string;        // how install_cost applies (per_item/order/percentage)
  install_description: string; // "Included Services"
  location_coverage: string;   // free text
  lead_time_days: string;
  description: string;
  tier: string;                // item_tier codelist code ('' = unset)
  tags: string[];              // items.tags free-text array (incl. "What's Hot")
}

/** A Packages/variant row = the shared ChildRow (same shape the Add Ons tab authors) —
 *  pV2-STORE-VARIANT-CHILDREN-01. The editor UI lives in ItemChildrenEditorComponent. */
type PackageRow = ChildRow;

/** pV2-STORE-PACKAGES-01 — per-group presentation config (attributes.packages_meta):
 *  what the group is called, and how the buyer picks. `select:'multi'` (multipick) is
 *  authored now but its multi-line cart behaviour lands with the add-ons step. */
interface PackagesMeta {
  label: string;                       // group heading + picker dimension name ("Package" / "Space")
  presentation: 'buttons' | 'picklist'; // buyer sees chips (buttons) or a dropdown (picklist)
  select: 'one' | 'multi';             // pick one (built) or multipick (behaviour pending)
  soldAs: SellModeCode | '';           // the chosen "How is this sold?" mode ('' = derive from state)
  // pV2-STORE-PRICING-MODE-01 (Liam 2026-12-04) — how the item/styles are priced, an ORTHOGONAL
  // COST choice, not a sell mode: 'uniform' = one price for all styles; 'volume' = quantity-break
  // tiers (base greys out); 'each' = a price per style (the style grid shows its cost column).
  // Legacy items carry soldAs='volume'; derivePricing() folds that into pricing='volume'.
  pricing?: 'uniform' | 'volume' | 'each';
}

/** The merchandising tag the shopfront's "What's Hot" menu keys on. */
const WHATS_HOT = "What's Hot";

/** pV2-STORE-01 — the product page, ONE definition in three modes: supplier
 *  (editable + Save/Submit), ballpark admin (read-only + Approve/Reject), agent
 *  (?view, read-only + Cancel). Attributes left, the Image Approval Process +
 *  Status panel right (app-item-approval-panel). Pricing = base_price + separate
 *  install_cost, plus install_description + location_coverage. */
@Component({
  selector: 'app-item-edit',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  imports: [
    FormsModule, LucideAngularModule, ToastModule, ModalComponent, PageHeroComponent, EditFieldComponent,
    ImageGalleryComponent, ImagePickerComponent, DrawerComponent,
    ItemEditActionsComponent, ItemAttributeCardsComponent, SaveStatePillComponent, CollectionsPickerComponent,
    ItemVariantsEditorComponent, ItemVariantPickerComponent, ItemChildrenEditorComponent, DescribeGroupsComponent, CustomizeDialogComponent, DecimalPipe, MdHelpComponent,
    BundlePartPickerComponent,
  ],
  providers: [MessageService],
  template: `
    <!-- align="block" + bp-page-body--workspace put the hero, the section header,
         and the form on the SAME --workspace-max column / left edge (project_workspace
         _layout_reference); the old max-w-4xl body used a different width → misaligned. -->
    <app-page-hero align="block" [showBack]="true" [back]="heroBack()" [title]="heroTitle()" [subtitle]="heroSubtitle()" />

    <div class="bp-page-body bp-page-body--workspace">
      @if (loading()) {
        <p class="bp-body-small text-secondary">Loading…</p>
      } @else if (itemRes.error()) {
        <!-- Cross-org / missing id (the API 404/403s) — don't show a blank form. -->
        <p class="bp-body-small text-warn">This item couldn’t be loaded — it may not exist or isn’t yours to view.</p>
      } @else {
        <!-- Narrow, centred single column (Liam 2026-11-24): the editor is a form,
             not a full-width page — cap the width so it doesn't sprawl. -->
        <div class="mx-auto w-full max-w-2xl">
        <!-- pV2-STORE-ITEM-TABS-01 — Listing / Pricing / Details with the "Details saved"
             pill on the SAME line (Liam 2026-11-24); tight above (hero) and below (content). -->
        <div class="relative -mt-2 mb-2 flex items-center justify-center">
          <div class="bp-projnav" role="tablist" aria-label="Item editor sections">
            @for (t of visibleTabs(); track t.key) {
              <button type="button" role="tab" class="bp-projnav-opt"
                      [class.bp-projnav-opt--active]="tab() === t.key"
                      [attr.aria-selected]="tab() === t.key"
                      (click)="setTab(t.key)">
                @if (tab() === t.key) { <lucide-icon name="check" [size]="15" /> }
                <span>{{ t.key === 'options' ? pricingTabLabel() : t.label }}</span>
              </button>
            }
          </div>
          @if ((isEdit || createdId()) && editing() && !isModerator() && !isViewer()) {
            <div class="absolute right-0"><app-save-state-pill [state]="saveState()" [idleShowsSaved]="true" /></div>
          }
        </div>
        <div class="grid grid-cols-1 gap-6">
          <!-- Sections grouped into tabs (Liam 2026-11-24): Listing · Pricing · Details.
               Flex-col gap spaces the cards; the first card per tab sits tight to the tabs
               (no stray top margin). -->
          <div class="flex flex-col gap-4">
          @if (tab() === 'listing') {
          <!-- PRIMARY INFORMATION (open by default) — name + category on one line,
               description, cost. Renamed from "Product" (Liam). -->
          <div class="bp-card bp-edit-section" [class.is-collapsed]="!sectionOpen('primary')">
            <button type="button" class="flex w-full items-center justify-between bp-accordion-toggle" (click)="toggleSection('primary')">
              <h3 class="bp-edit-section-title">{{ isModerator() ? 'Review Product' : (isEdit ? 'Primary Information' : 'Add New Product') }}</h3>
              <lucide-icon [name]="sectionOpen('primary') ? 'chevron-down' : 'chevron-right'" [size]="16" class="text-muted" />
            </button>
            @if (sectionOpen('primary')) {
              <div class="mt-4 flex flex-col gap-5">
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <app-edit-field label="Product Name" density="page" [editing]="editing()" [value]="form().name" (valueChange)="patch({ name: $event })" />
                  <app-edit-field label="Category" type="select" density="page" [filter]="true" [options]="categoryOptions()" [editing]="editing()" [value]="form().category_id" (valueChange)="onCategory($event)" />
                </div>

                @if (editing()) {
                <!-- pV2-STORE-SELLMODE-UX-01 — "How is this sold?" sits on the Listing, below the
                     name and above the description (Liam 2026-12-02): five primaries + a
                     contextual hint; Package fans to its label-templates; Option Levels and
                     Volume are advanced "Options". The chosen mode names + fills the pricing tab.
                     Pure presentation over the sell-mode codes. -->
                <div class="bp-qv-spec">
                  <div class="flex items-center gap-1.5">
                    <span class="bp-qv-spec__label"><lucide-icon name="sparkles" [size]="13" /> How is this sold?</span>
                    <button type="button" class="bp-sellinfo-btn" (click)="sellHelpOpen.set(!sellHelpOpen())" [attr.aria-expanded]="sellHelpOpen()" aria-label="What do these mean?">
                      <lucide-icon name="info" [size]="14" />
                    </button>
                  </div>
                  @if (sellHelpOpen()) {
                    <dl class="bp-sellhelp">
                      @for (p of visiblePrimaries(); track p.key) { <dt>{{ primaryLabel(p) }}</dt><dd>{{ p.hint }}</dd> }
                    </dl>
                  }
                  <div class="bp-sellpills mt-2">
                    @for (p of visiblePrimaries(); track p.key) {
                      <button type="button" class="bp-sellpill" [class.bp-sellpill--on]="activePrimary() === p.key" (click)="selectPrimary(p)">
                        {{ primaryLabel(p) }}@if (p.subs?.length) { <lucide-icon class="bp-sellpill__caret" name="chevron-down" [size]="13" /> }
                      </button>
                    }
                    @if (collapsedHidden().length) {
                      <!-- Advanced sell modes tuck behind the » (Liam 2026-12-04): Venue shows only
                           Venue; Hire/Buy/Service tuck Venue + Many Options. » reveals the rest. -->
                      <button type="button" class="inline-flex items-center px-1.5 text-2xl leading-none text-muted transition-colors hover:text-[var(--theme-accent)]" (click)="sellPrimariesExpanded.set(true)" aria-label="Show all sell modes"><span aria-hidden="true">»</span></button>
                    }
                  </div>
                  @if (sellHint()) { <p class="bp-sellhint">{{ sellHint() }}</p> }
                  @if (activeSubs().length) {
                    <div class="text-sm font-semibold text-text mt-3 mb-1.5">{{ subLead() }}</div>
                    <div class="bp-sellsub">
                      @for (s of activeSubs(); track s.label) {
                        <button type="button" class="bp-sellpill bp-sellpill--sub" [class.bp-sellpill--on]="subActive(s)" (click)="selectSub(s)">{{ s.label }}</button>
                      }
                    </div>
                    @if (activeSubHint()) { <p class="bp-sellhint bp-sellhint--sub">{{ activeSubHint() }}</p> }
                  }
                  <!-- pV2-STORE-SELLMODE-UX-01 — Package styles show their seeded options as
                       removable pills (prune with ✕). No Configure button — the tab bar + the COST
                       note ("Set a price for each … on the … tab") point to the pricing tab
                       (Liam 2026-12-04). -->
                  @if (activePrimary() === 'package') {
                    <div class="text-sm font-semibold text-text mt-3 mb-1.5">{{ styleTitle() }}</div>
                    <div class="bp-optpills">
                      @for (p of packages(); track $index) {
                        @if (p.name.trim()) {
                          <span class="bp-optpill">
                            @if (p.color) { <span class="bp-optpill__sw" [style.background]="p.color"></span> }
                            {{ p.name }}
                            <button type="button" class="bp-optpill__x" (click)="removeChild(packages, selectedPackage, $index)" [attr.aria-label]="'Remove ' + p.name"><lucide-icon name="x" [size]="12" /></button>
                          </span>
                        }
                      }
                    </div>
                  }
                </div>

                <!-- COST — sits directly under "How is this sold?" inside the primary card
                     (Liam 2026-12-03). Child-priced (Package/Venue) + Volume show a note; the
                     parent-priced modes (Single / Many Options / Bundle) show the editable
                     Ballpark Cost + Unit. The mode's own table lives on its Options tab. -->
                @if (soldAs() === 'spaces') {
                <div class="bp-qv-spec">
                  <span class="bp-qv-spec__label"><lucide-icon name="wallet" [size]="13" /> Cost</span>
                  <p class="bp-body-small text-secondary mt-1">No base price — this item is <strong class="text-text">priced per {{ childPriceNoun() }}</strong>. Set each price on the <strong class="text-text">{{ pricingTabLabel() }}</strong> tab.</p>
                </div>
                }
                @if (soldAs() !== 'spaces') {
                <div class="bp-qv-spec">
                  <div class="flex items-center justify-between gap-2">
                    <span class="bp-qv-spec__label"><lucide-icon name="wallet" [size]="13" /> {{ soldAs() === 'bundle' ? bundleTypeLabel() : 'Cost' }}</span>
                    <div class="flex items-center gap-2">
                      @if (isEdit && showBaseCost()) {
                        @if (estimateTotal() !== null) {
                          <span class="bp-body-small tabular-nums text-secondary">Estimate £{{ estimateTotal() | number: '1.0-0' }}</span>
                        }
                        <!-- Complex Scope builds its cost up in the Scope grid, not a component
                             overlay, so hide the build-up opener there (Liam 2026-12-07). -->
                        @if (!(categoryType() === 'setbuild' && soldAs() === 'bundle')) {
                          <button type="button"
                                  class="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-input)] text-muted transition-colors hover:bg-fill hover:text-[var(--theme-accent)]"
                                  title="Build up the cost from components" aria-label="Open cost build-up" (click)="customizeOpen.set(true)">
                            <lucide-icon name="layers" [size]="16" />
                          </button>
                        }
                      }
                    </div>
                  </div>
                  @if (pricingMode() === 'volume') {
                    <p class="bp-caption text-secondary mt-1">Set the price on the <strong class="text-text">Volume pricing</strong> tab.</p>
                  } @else if (pricingMode() === 'each' && usesPackageStyle()) {
                    <p class="bp-caption text-secondary mt-1">Set a price for each <strong class="text-text">{{ packagesMeta().label || 'style' }}</strong> on the <strong class="text-text">{{ pricingTabLabel() }}</strong> tab.</p>
                  } @else if (soldAs() === 'bundle' && !bundleLockDefault()) {
                    <p class="bp-caption text-secondary mt-1">Set costs on the <strong class="text-text">{{ bundleTypeLabel() }}</strong> tab.</p>
                  }
                  <div class="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <!-- Pricing model (orthogonal to the sell mode): drives whether the base
                         cost shows (uniform) or moves to the tiers/style table (volume/each)
                         (Liam 2026-12-04, pV2-STORE-PRICING-MODE-01). -->
                    @if (showPricingDropdown()) {
                      <app-edit-field [label]="pricingLabel()" type="select" density="page" [options]="pricingOptions()" [editing]="editing()" [value]="pricingMode()" (valueChange)="setPricing($event)" />
                    }
                    <!-- Base cost only when 'uniform' (one price) — volume uses tiers, 'each' is per-style (Liam 2026-12-04). -->
                    @if (showBaseCost()) {
                    <div class="flex items-end gap-1">
                      <app-edit-field class="flex-1" [label]="'Ballpark Cost' + currencySuffix()" type="number" density="page" [editing]="editing()" [value]="form().base_price" (valueChange)="patch({ base_price: $event })" />
                      @if (estimateTotal() !== null && editing()) {
                        <button type="button"
                                class="mb-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-input)] text-muted transition-colors hover:bg-fill hover:text-[var(--theme-accent)]"
                                title="Use the estimate as the Ballpark Cost" aria-label="Use the estimate as the Ballpark Cost" (click)="useEstimate()">
                          <lucide-icon name="layers-plus" [size]="16" />
                        </button>
                      }
                    </div>
                    }
                    <app-edit-field label="Unit" type="select" density="page" [options]="unitOptions()" [editing]="editing()" [value]="form().unit" (valueChange)="patch({ unit: $event })" />
                    <!-- 3rd column — the unit-driven field: Serves (platter) / Time unit (time)
                         / Size (size). Exactly one, or none for each/per_guest. -->
                    @switch (form().unit) {
                      @case ('platter') {
                        <app-edit-field label="Serves (guests per unit)" type="number" density="page" [editing]="editing()" [value]="form().serves" (valueChange)="patch({ serves: $event })" />
                      }
                      @case ('time') {
                        <app-edit-field label="Time unit" type="select" density="page" [options]="timeUnitOptions()" [editing]="editing()" [value]="form().time_unit" (valueChange)="patch({ time_unit: $event })" />
                      }
                      @case ('size') {
                        <app-edit-field label="Size" type="select" density="page" [options]="sizeOptions()" [editing]="editing()" [value]="form().size" (valueChange)="patch({ size: $event })" />
                      }
                      @case ('capacity') {
                        <app-edit-field label="Max capacity (guests)" type="number" density="page" [editing]="editing()" [value]="form().capacity" (valueChange)="patch({ capacity: $event })" />
                      }
                    }
                  </div>
                </div>
                }
                }
              </div>
            }
          </div>

          }

          @if (tab() === 'estimate') {
            <!-- Set Build Single Item — the cost build-up (Labor/Hire/Materials → total) as a
                 first-class tab, embedded (no "Back to conversation"). The build-up runs off a
                 saved item id, so show a prompt until the item is first saved. -->
            <div class="bp-card bp-edit-section">
              @if (estimateId()) {
                <app-customize-dialog [itemId]="estimateId()!" [itemName]="form().name" [embedded]="true" />
              } @else {
                <p class="bp-body-small text-muted">Add a name to save this task first — then build up its estimate here.</p>
              }
            </div>
          }

          @if (tab() === 'details') {
          <!-- DETAILS (collapsed by default) — the 5 describe-attribute groups. -->
          <div class="bp-card bp-edit-section" [class.is-collapsed]="!sectionOpen('details')">
            <button type="button" class="flex w-full items-center justify-between bp-accordion-toggle" (click)="toggleSection('details')">
              <h3 class="bp-edit-section-title">Details</h3>
              <lucide-icon [name]="sectionOpen('details') ? 'chevron-down' : 'chevron-right'" [size]="16" class="text-muted" />
            </button>
            @if (sectionOpen('details')) {
              <!-- Ballpark ID (BPIN) + Lead Time share one row, BPIN first. BPIN is
                   immutable/server-generated → readonlyAlways, so it renders in the
                   SAME field format as Lead Time but never enters edit (Liam 2026-11-21,
                   pV2-BPIN-01). location_coverage dropped in 0015. -->
              <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                @if (itemRes.value()?.bpin; as bpin) {
                  <app-edit-field label="Ballpark ID (BPIN)" density="page" [editing]="editing()" [readonlyAlways]="true" [mono]="true" [value]="bpin" />
                }
                <app-edit-field label="Lead Time (days)" type="number" density="page" [editing]="editing()" [value]="form().lead_time_days" (valueChange)="patch({ lead_time_days: $event })" />
              </div>
              @if (editing()) {
                <div class="mt-4"><app-describe-groups [groups]="groupRows()" (groupsChange)="onGroupsChange($event)" /></div>
              } @else {
                <div class="mt-4"><app-item-attribute-cards [attributes]="rawAttributes()" /></div>
              }
            }
          </div>

          }

          @if (tab() === 'addons') {
          <!-- pV2-ADDONS-01 — Add-ons: optional extras offered alongside this item, each a
               type='addon' child authored with the SAME editor as variants. -->
          <div class="bp-card bp-edit-section" [class.is-collapsed]="!sectionOpen('addons')">
            <button type="button" class="flex w-full items-center justify-between bp-accordion-toggle" (click)="toggleSection('addons')">
              <h3 class="bp-edit-section-title">Extras</h3>
              <lucide-icon [name]="sectionOpen('addons') ? 'chevron-down' : 'chevron-right'" [size]="16" class="text-muted" />
            </button>
            @if (sectionOpen('addons')) {
              @if (!isEdit && !createdId()) {
                <p class="bp-body-small text-secondary mt-3">Add a name and category on the Listing tab first — you can add extras once the item is saved.</p>
              } @else {
                <p class="bp-body-small text-secondary mt-3">Optional extras offered alongside this item — each is priced on its own and added as its own line.</p>
                <!-- Group config — same as variants (label + how the buyer picks). -->
                <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <app-edit-field label="Group label" density="page" [editing]="true" [value]="addonsMeta().label" (valueChange)="patchAddonsMeta({ label: $event })" />
                  <app-edit-field label="Show as" type="select" density="page" [options]="presentationOptions" [editing]="true" [value]="addonsMeta().presentation" (valueChange)="patchAddonsMeta({ presentation: $any($event) })" />
                  <app-edit-field label="Selection" type="select" density="page" [options]="selectOptions" [editing]="true" [value]="addonsMeta().select" (valueChange)="patchAddonsMeta({ select: $any($event) })" />
                </div>
                <!-- pV2-ADDONS-BUNDLE-REF-01 — curate a part by referencing one of your items
                     (+ its variant), rather than hand-typing it. Lands as a part row below. -->
                <div class="mt-3 flex justify-end">
                  <button type="button" class="bp-btn-outline bp-body-small" (click)="partPickerOpen.set(true)">
                    <lucide-icon name="layers" [size]="14" /> Add from catalogue
                  </button>
                </div>
                <app-bundle-part-picker [(open)]="partPickerOpen" [supplierId]="bundleOrgId()" [excludeId]="itemId" (picked)="onPickChild(addons, selectedAddon, $event)" />
                <app-item-children-editor
                  [rows]="addons()"
                  [selectedIndex]="selectedAddon()"
                  label="add-on"
                  [presentation]="addonsMeta().presentation"
                  [showColor]="false"
                  [showCost]="true"
                  [currencySuffix]="currencySuffix()"
                  [unitOptions]="unitOptions()"
                  [timeUnitOptions]="timeUnitOptions()"
                  [sizeOptions]="sizeOptions()"
                  (selectRow)="selectedAddon.set($event)"
                  (add)="addChild(addons, selectedAddon)"
                  (remove)="removeChild(addons, selectedAddon, $event)"
                  (patchRow)="patchChild(addons, selectedAddon(), $event.key, $event.value)"
                  (patchAt)="patchChild(addons, $event.index, $event.key, $event.value)"
                  (patchGroups)="patchChildGroups(addons, selectedAddon(), $event)"
                  (reorder)="onChildReorder(addons, selectedAddon, $event)"
                  [imagesTpl]="addonImagesTpl" />
                <ng-template #addonImagesTpl>
                  @if (selectedAddonRow(); as a) {
                    <app-image-gallery
                      entityType="item"
                      [images]="a.images"
                      [primaryUrl]="packageCoverUrl(a)"
                      [showSetCover]="false"
                      [searchSeed]="a.name || form().name"
                      [editable]="true"
                      [columns]="4" [tileAspect]="'1 / 1'" [maxSlots]="6"
                      (imagesChange)="onAddonImagesChange($event)"
                      (primarySet)="onAddonSetCover($event)"
                    />
                    <div class="bp-dropzone bp-dropzone--sm mt-2" [class.bp-dropzone--on]="addonDragOver()"
                         (dragover)="$event.preventDefault(); addonDragOver.set(true)"
                         (dragleave)="addonDragOver.set(false)"
                         (drop)="onAddonDrop($event)"
                         role="button" tabindex="0"
                         (click)="azInput.click()" (keydown.enter)="azInput.click()">
                      <input #azInput type="file" class="hidden" accept="image/*" multiple (change)="onAddonMultiFiles($any($event.target))" />
                      <lucide-icon name="upload" [size]="18" [strokeWidth]="1.5" />
                      <span class="bp-caption mt-1">{{ addonUploadingMulti() ? 'Uploading…' : 'Drop images to add several' }}</span>
                    </div>
                  }
                </ng-template>
              }
            }
          </div>

          <!-- Installation — a built-in add-on (Liam 2026-11-25: "install is an add-on"):
               install cost + included services. -->
          <div class="bp-card bp-edit-section" [class.is-collapsed]="!sectionOpen('installation')">
            <button type="button" class="flex w-full items-center justify-between bp-accordion-toggle" (click)="toggleSection('installation')">
              <h3 class="bp-edit-section-title">Installation</h3>
              <lucide-icon [name]="sectionOpen('installation') ? 'chevron-down' : 'chevron-right'" [size]="16" class="text-muted" />
            </button>
            @if (sectionOpen('installation')) {
              <div class="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <app-edit-field [label]="'Install Cost' + currencySuffix()" type="number" density="page" [editing]="editing()" [value]="form().install_cost" (valueChange)="patch({ install_cost: $event })" />
                <app-edit-field label="Unit" type="select" density="page" [options]="installUnitOptions" [editing]="editing()" [value]="form().install_unit" (valueChange)="patch({ install_unit: $event })" />
              </div>
              <div class="mt-4">
                <label class="bp-field-label">Included services@if (editing()) {<app-md-help class="ml-1.5 align-middle" />}</label>
                <textarea class="bp-store-textarea mt-1" rows="3" [ngModel]="form().install_description" (ngModelChange)="patch({ install_description: $event })" [readonly]="!editing()" placeholder="What the install covers…"></textarea>
              </div>
            }
          </div>
          }

          @if (tab() === 'options') {
          <!-- OPTIONS tab — the mode's pricing table (packages / bundle parts / spaces /
               cascading selector / volume) in a named accordion. The cost for parent-priced
               modes sits under "How is this sold?" on the Listing tab (Liam 2026-12-03). -->
          <!-- Buyer preview (the chips the marketplace renders) — view mode. -->
          @if (!editing() && hasPreview()) {
            <div class="bp-card" style="padding: 1rem 1.15rem;">
              <app-item-variant-picker [attributes]="previewAttributes()" [basePrice]="basePriceNum()" [showPrice]="true" />
            </div>
          }
          @if (editing()) {
            <div class="bp-card bp-edit-section" [class.is-collapsed]="!sectionOpen('extras')">
              <button type="button" class="flex w-full items-center justify-between bp-accordion-toggle" (click)="toggleSection('extras')">
                <h3 class="bp-edit-section-title">{{ pricingTabLabel() }}</h3>
                <lucide-icon [name]="sectionOpen('extras') ? 'chevron-down' : 'chevron-right'" [size]="16" class="text-muted" />
              </button>
              @if (sectionOpen('extras')) {
              <!-- Cascading Selector / Volume summaries — on the Options tab (Liam 2026-12-02). -->
              @if (tab() === 'options' && (soldAs() === 'levels' || pricingMode() === 'volume' || priceTiers().length > 0)) {
              <div class="mt-4 grid grid-cols-1 gap-3">
                <!-- Variants / Option Levels (multi-dimension matrix: base + upcharges).
                     Levels only — a Single package is one price, no variants (Liam 2026-11-25). -->
                @if (soldAs() === 'levels') {
                <div class="bp-qv-spec">
                  <span class="bp-qv-spec__label"><lucide-icon name="layers" [size]="13" /> Many Options</span>
                  @if (variantsSummary(); as vs) {
                    <dl class="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
                      @for (d of vs.dims; track d.name) {
                        <dt class="bp-body-small text-secondary">{{ d.name }}</dt>
                        <dd class="bp-body-small text-text">{{ d.count }} value{{ d.count === 1 ? '' : 's' }}{{ d.pricing ? ' · +£' : ' · free' }}</dd>
                      }
                    </dl>
                  } @else {
                    <p class="bp-qv-spec__val bp-qv-spec__val--soon">No variants</p>
                  }
                  <button type="button" class="bp-btn-outline bp-body-small mt-2" (click)="openVariantsDialog()">
                    <lucide-icon name="pencil" [size]="14" /> Edit options
                  </button>
                </div>
                }

                <!-- Volume pricing — volume mode only; edited inline on this tab (Liam 2026-12-03,
                     was a dialog). One price with quantity-break discounts: a tier per band. -->
                @if (pricingMode() === 'volume' || priceTiers().length > 0) {
                <div class="bp-qv-spec">
                  <span class="bp-qv-spec__label"><lucide-icon name="tags" [size]="13" /> Volume pricing</span>
                  <p class="bp-caption text-secondary mt-1">A tier per quantity band — Min to Max quantity and the unit price at that band. Leave Max blank for "and above".</p>
                  <div class="mt-3 flex flex-col gap-2">
                    <div class="grid grid-cols-[1fr_1fr_1fr_28px] gap-2">
                      <span class="bp-caption text-muted">Min qty</span>
                      <span class="bp-caption text-muted">Max qty</span>
                      <span class="bp-caption text-muted">Unit price{{ currencySuffix() }}</span><span></span>
                    </div>
                    @for (t of priceTiers(); track $index) {
                      <div class="grid grid-cols-[1fr_1fr_1fr_28px] items-center gap-2">
                        <input type="number" class="bp-input-field" placeholder="1" [value]="t.min" (input)="patchTier($index, 'min', $any($event.target).value)" />
                        <input type="number" class="bp-input-field" placeholder="∞" [value]="t.max" (input)="patchTier($index, 'max', $any($event.target).value)" />
                        <input type="number" class="bp-input-field" placeholder="0.00" [value]="t.price" (input)="patchTier($index, 'price', $any($event.target).value)" />
                        <button type="button" class="text-muted hover:text-text" (click)="removeTier($index)" aria-label="Remove tier"><lucide-icon name="trash-2" [size]="16" /></button>
                      </div>
                    }
                    <button type="button" class="bp-btn-outline bp-body-small self-start" (click)="addTier()"><lucide-icon name="plus" [size]="14" /> Add tier</button>
                  </div>
                </div>
                }
              </div>
              }

              @if (tab() === 'options' && (soldAs() === 'bundle' || bundleParts().length > 0)) {
              <!-- Bundle parts = the item's type='bundle' children — a SEPARATE list from the
                   Add-ons tab (type='addon'). These auto-prefill the shopper's cart; LOCK fixes a
                   part's quantity (it is NOT the cart-vs-optional switch). Optional extras live on
                   the Add-ons tab. Same shared grid + catalogue picker as add-ons, different
                   signal/type (pV2-STORE-BUNDLE-01, Liam 2026-11-30). -->
              <div class="bp-qv-spec mt-4">
                <span class="bp-qv-spec__label"><lucide-icon name="layers" [size]="13" /> {{ bundlePartsLabel() }}</span>
                <p class="bp-caption text-secondary mt-1">{{ bundlePartsHint() }}</p>
                <div class="mt-3 flex justify-end">
                  <button type="button" class="bp-btn-outline bp-body-small" (click)="partPickerOpen.set(true)">
                    <lucide-icon name="layers" [size]="14" /> {{ cateringCategory() ? 'Add from your menu' : 'Add from catalogue' }}
                  </button>
                </div>
                <app-bundle-part-picker [(open)]="partPickerOpen" [supplierId]="bundleOrgId()" [excludeId]="itemId" (picked)="onPickChild(bundleParts, selectedBundlePart, $event, bundleLockDefault())" />
                <app-item-children-editor
                  [rows]="bundleParts()"
                  [selectedIndex]="selectedBundlePart()"
                  label="part"
                  presentation="picklist"
                  [showColor]="false"
                  [showCost]="!bundleLockDefault() || categoryType() === 'setbuild'"
                  [estimateEdit]="categoryType() === 'setbuild'"
                  [currencySuffix]="currencySuffix()"
                  [unitOptions]="unitOptions()"
                  [timeUnitOptions]="timeUnitOptions()"
                  [sizeOptions]="sizeOptions()"
                  (selectRow)="selectedBundlePart.set($event)"
                  (openEstimate)="openChildEstimate($event)"
                  (add)="addChild(bundleParts, selectedBundlePart, '', bundleLockDefault())"
                  (remove)="removeChild(bundleParts, selectedBundlePart, $event)"
                  (patchRow)="patchChild(bundleParts, selectedBundlePart(), $event.key, $event.value)"
                  (patchAt)="patchChild(bundleParts, $event.index, $event.key, $event.value)"
                  (patchGroups)="patchChildGroups(bundleParts, selectedBundlePart(), $event)"
                  (reorder)="onChildReorder(bundleParts, selectedBundlePart, $event)"
                  [imagesTpl]="bundlePartImagesTpl" />
                <ng-template #bundlePartImagesTpl>
                  @if (selectedBundlePartRow(); as b) {
                    <app-image-gallery
                      entityType="item"
                      [images]="b.images"
                      [primaryUrl]="packageCoverUrl(b)"
                      [showSetCover]="false"
                      [searchSeed]="b.name || form().name"
                      [editable]="true"
                      [columns]="4" [tileAspect]="'1 / 1'" [maxSlots]="6"
                      (imagesChange)="onChildImagesChange(bundleParts, selectedBundlePart, $event)"
                      (primarySet)="onChildSetCover(bundleParts, selectedBundlePart, $event)"
                    />
                    <div class="bp-dropzone bp-dropzone--sm mt-2" [class.bp-dropzone--on]="bundlePartDragOver()"
                         (dragover)="$event.preventDefault(); bundlePartDragOver.set(true)"
                         (dragleave)="bundlePartDragOver.set(false)"
                         (drop)="onBundlePartDrop($event)"
                         role="button" tabindex="0"
                         (click)="bpzInput.click()" (keydown.enter)="bpzInput.click()">
                      <input #bpzInput type="file" class="hidden" accept="image/*" multiple (change)="onBundlePartMultiFiles($any($event.target))" />
                      <lucide-icon name="upload" [size]="18" [strokeWidth]="1.5" />
                      <span class="bp-caption mt-1">{{ bundlePartUploadingMulti() ? 'Uploading…' : 'Drop images to add several' }}</span>
                    </div>
                  }
                </ng-template>
              </div>
              }
              @if (tab() === 'options' && (soldAs() === 'spaces' || spaces().length > 0)) {
              <!-- pV2-STORE-SPACES-01 — spaces/rooms = type='space' children, a cart group
                   (multi-pick): same shared grid + reconcile as add-ons/bundle, different type.
                   Each room is a pick-and-quantity line in the shopper's cart. Label +
                   presentation ride packagesMeta (soldAs lives there). -->
              <div class="bp-qv-spec mt-4">
                <span class="bp-qv-spec__label"><lucide-icon name="layers" [size]="13" /> {{ packagesMeta().label || 'Space' }}</span>
                <p class="bp-caption text-secondary mt-1">Add the rooms or areas a buyer can book — each becomes a pick-and-quantity line in their cart. Set a capacity per space.</p>
                <div class="mt-3">
                  <app-edit-field label="Group label" density="page" [editing]="true" [value]="packagesMeta().label" (valueChange)="patchPackagesMeta({ label: $event })" />
                </div>
                <app-item-children-editor
                  [rows]="spaces()"
                  [selectedIndex]="selectedSpace()"
                  label="space"
                  presentation="picklist"
                  [showColor]="false"
                  [showCost]="true"
                  [currencySuffix]="currencySuffix()"
                  [unitOptions]="unitOptions()"
                  [timeUnitOptions]="timeUnitOptions()"
                  [sizeOptions]="sizeOptions()"
                  (selectRow)="selectedSpace.set($event)"
                  (add)="addChild(spaces, selectedSpace, 'capacity')"
                  (remove)="removeChild(spaces, selectedSpace, $event)"
                  (patchRow)="patchChild(spaces, selectedSpace(), $event.key, $event.value)"
                  (patchAt)="patchChild(spaces, $event.index, $event.key, $event.value)"
                  (patchGroups)="patchChildGroups(spaces, selectedSpace(), $event)"
                  (reorder)="onChildReorder(spaces, selectedSpace, $event)"
                  [imagesTpl]="spaceImagesTpl" />
                <ng-template #spaceImagesTpl>
                  @if (selectedSpaceRow(); as s) {
                    <app-image-gallery
                      entityType="item"
                      [images]="s.images"
                      [primaryUrl]="packageCoverUrl(s)"
                      [showSetCover]="false"
                      [searchSeed]="s.name || form().name"
                      [editable]="true"
                      [columns]="4" [tileAspect]="'1 / 1'" [maxSlots]="6"
                      (imagesChange)="onChildImagesChange(spaces, selectedSpace, $event)"
                      (primarySet)="onChildSetCover(spaces, selectedSpace, $event)"
                    />
                    <div class="bp-dropzone bp-dropzone--sm mt-2" [class.bp-dropzone--on]="spaceDragOver()"
                         (dragover)="$event.preventDefault(); spaceDragOver.set(true)"
                         (dragleave)="spaceDragOver.set(false)"
                         (drop)="onSpaceDrop($event)"
                         role="button" tabindex="0"
                         (click)="spzInput.click()" (keydown.enter)="spzInput.click()">
                      <input #spzInput type="file" class="hidden" accept="image/*" multiple (change)="onSpaceMultiFiles($any($event.target))" />
                      <lucide-icon name="upload" [size]="18" [strokeWidth]="1.5" />
                      <span class="bp-caption mt-1">{{ spaceUploadingMulti() ? 'Uploading…' : 'Drop images to add several' }}</span>
                    </div>
                  }
                </ng-template>
              </div>
              }
              @if (tab() === 'options' && soldAs() !== 'levels' && soldAs() !== 'bundle' && soldAs() !== 'spaces' && (usesPackageStyle() || packages().length > 0)) {
              <!-- pV2-STORE-PACKAGES-01 — the composition editor: chips + per-row form,
                   seeded by "How is this sold?" above. One mechanism for packages / options /
                   sizes / spaces. (Package + Volume shows this with free-pick/no-cost — Piece B.) -->
              <div class="bp-qv-spec mt-4">
                <span class="bp-qv-spec__label"><lucide-icon name="layers" [size]="13" /> {{ packagesMeta().label || 'Package' }}</span>
                <!-- Group config: what it's called + how the buyer picks (pV2-STORE-PACKAGES-01). -->
                <div class="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <app-edit-field label="Group label" density="page" [editing]="true" [value]="packagesMeta().label" (valueChange)="patchPackagesMeta({ label: $event })" />
                  <app-edit-field label="Show as" type="select" density="page" [options]="presentationOptions" [editing]="true" [value]="packagesMeta().presentation" (valueChange)="patchPackagesMeta({ presentation: $any($event) })" />
                  <app-edit-field label="Selection" type="select" density="page" [options]="selectOptions" [editing]="true" [value]="packagesMeta().select" (valueChange)="patchPackagesMeta({ select: $any($event) })" />
                </div>
                <!-- Chips (one per package) + Add — the SAME chip the buyer sees.
                     Click a chip to edit that package in the form below (pV2-STORE-VARIANT-CHILDREN-01).
                     Variants show colour + serves/capacity; per-style cost shows only when
                     the Pricing model is "All Different" (pricingMode === 'each'). -->
                <app-item-children-editor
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
                  (add)="addChild(packages, selectedPackage, soldAs() === 'spaces' ? 'capacity' : '')"
                  (remove)="removeChild(packages, selectedPackage, $event)"
                  (patchRow)="patchChild(packages, selectedPackage(), $event.key, $event.value)"
                  (patchAt)="patchChild(packages, $event.index, $event.key, $event.value)"
                  (patchGroups)="patchChildGroups(packages, selectedPackage(), $event)"
                  (reorder)="onChildReorder(packages, selectedPackage, $event)"
                  [imagesTpl]="packageImagesTpl" />
                <ng-template #packageImagesTpl>
                  @if (selectedPackageRow(); as p) {
                    <app-image-gallery
                      entityType="item"
                      [images]="p.images"
                      [primaryUrl]="packageCoverUrl(p)"
                      [showSetCover]="false"
                      [searchSeed]="p.name || form().name"
                      [editable]="true"
                      [columns]="4"
                      [tileAspect]="'1 / 1'"
                      [maxSlots]="6"
                      (imagesChange)="onPackageImagesChange($event)"
                      (primarySet)="onPackageSetCover($event)"
                    />
                    <!-- Multi-image drop zone for this variant (Liam 2026-11-24). -->
                    <div class="bp-dropzone bp-dropzone--sm mt-2" [class.bp-dropzone--on]="variantDragOver()"
                         (dragover)="$event.preventDefault(); variantDragOver.set(true)"
                         (dragleave)="variantDragOver.set(false)"
                         (drop)="onVariantDrop($event)"
                         role="button" tabindex="0"
                         (click)="vzInput.click()" (keydown.enter)="vzInput.click()">
                      <input #vzInput type="file" class="hidden" accept="image/*" multiple (change)="onVariantMultiFiles($any($event.target))" />
                      <lucide-icon name="upload" [size]="18" [strokeWidth]="1.5" />
                      <span class="bp-caption mt-1">{{ variantUploadingMulti() ? 'Uploading…' : 'Drop images to add several' }}</span>
                    </div>
                  }
                </ng-template>
              </div>
              }
              }
            </div>
          }
          }

          <!-- Description + Images render only on the Listing tab (Liam 2026-12-02); the Options
               tab holds just the mode's table. -->
          @if (tab() === 'listing') {
          <!-- Description section (Liam 2026-12-03): one container titled "Description",
               headed by the accordion toggle. Inside: the "What's Included" free text first,
               then the images (no separate "Images" header). -->
          <div class="bp-card bp-edit-section" [class.is-collapsed]="!sectionOpen('images')">
            <button type="button" class="flex w-full items-center justify-between bp-accordion-toggle" (click)="toggleSection('images')">
              <h3 class="bp-edit-section-title">Description</h3>
              <lucide-icon [name]="sectionOpen('images') ? 'chevron-down' : 'chevron-right'" [size]="16" class="text-muted" />
            </button>
            @if (sectionOpen('images')) {
              <!-- What's included — free text, always first inside the Description section. -->
              <div class="mt-4">
                <label class="bp-field-label">What's Included@if (editing()) {<app-md-help class="ml-1.5 align-middle" />}</label>
                <textarea class="bp-store-textarea mt-1" rows="4" [ngModel]="form().description" (ngModelChange)="patch({ description: $event })" [readonly]="!editing()" placeholder="Describe the product…"></textarea>
              </div>
              <!-- Left: main + gallery; right: a multi-image drop zone (Liam 2026-11-24). -->
              <div class="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,26rem)_1fr]">
                <div>
                  <label class="bp-field-label block">Cover Image</label>
                  <div
                    class="bp-item-banner mt-2"
                    [class.bp-item-banner--readonly]="!canEditPhotos()"
                    [attr.role]="canEditPhotos() ? 'button' : null"
                    [attr.tabindex]="canEditPhotos() ? 0 : null"
                    (click)="canEditPhotos() && imageDrawer.set(true)"
                    (keydown.enter)="canEditPhotos() && imageDrawer.set(true)"
                  >
                    @if (imageUrl()) {
                      <img [src]="imageUrl()" alt="" />
                    } @else {
                      <span class="bp-caption">{{ canEditPhotos() ? 'Click to upload cover image' : 'No image' }}</span>
                    }
                  </div>
                  @if (editing() && isApproved()) {
                    <p class="bp-caption mt-1 text-secondary">Photos are locked on approved items — duplicate to change them.</p>
                  }
                  <label class="bp-field-label mt-4 block">Gallery Images</label>
                  <div class="mt-2">
                    <app-image-gallery
                      entityType="item"
                      [images]="images()"
                      [primaryUrl]="imageUrl()"
                      [showSetCover]="false"
                      [searchSeed]="form().name"
                      [editable]="canEditPhotos()"
                      [columns]="4"
                      [tileAspect]="'1 / 1'"
                      [maxSlots]="maxImages()"
                      (imagesChange)="onImagesChange($event)"
                      (primarySet)="onSetPrimary($event)"
                    />
                  </div>
                </div>
                @if (canEditPhotos()) {
                  <div class="flex flex-col">
                    <label class="bp-field-label block">Quick upload</label>
                    <div class="bp-dropzone mt-2 flex-1" [class.bp-dropzone--on]="dragOver()"
                         (dragover)="$event.preventDefault(); dragOver.set(true)"
                         (dragleave)="dragOver.set(false)"
                         (drop)="onDrop($event)"
                         role="button" tabindex="0"
                         (click)="dzInput.click()" (keydown.enter)="dzInput.click()">
                      <input #dzInput type="file" class="hidden" accept="image/*" multiple (change)="onMultiFiles($any($event.target))" />
                      <lucide-icon name="upload" [size]="26" [strokeWidth]="1.5" />
                      <span class="bp-body-small mt-2">{{ uploadingMulti() ? 'Uploading…' : 'Drop images here' }}</span>
                      <span class="bp-caption text-secondary mt-1">or click to browse — adds several at once</span>
                    </div>
                  </div>
                }
              </div>
            }
          </div>
          }

          @if (tab() === 'classify') {
          <!-- pV2-STORE-TAXONOMY-01 — Classification tab (Liam 2026-11-25): the item's
               Category cascade → Subcategory → Sub-subcategory, Tier, and Tags. -->
          @if (!isEdit) {
            <div class="bp-card"><p class="bp-body-small text-secondary">Add a name and category on the Listing tab first — you can classify the item once it's saved.</p></div>
          }
          @if (isEdit) {
            <div class="bp-card bp-edit-section" [class.is-collapsed]="!sectionOpen('classification')">
              <button type="button" class="flex w-full items-center justify-between bp-accordion-toggle" (click)="toggleSection('classification')">
                <h3 class="bp-edit-section-title">Classification</h3>
                <lucide-icon [name]="sectionOpen('classification') ? 'chevron-down' : 'chevron-right'" [size]="16" class="text-muted" />
              </button>
              @if (sectionOpen('classification')) {
              <div class="mt-3">
                @if (editing()) {
                  <!-- Top Category — intentionally mirrored here from the Listing tab
                       (Liam 2026-11-25): the SAME control + handler, so classifying in one
                       place reflects in the other. Changing it resets the cascade below. -->
                  <app-edit-field label="Category" type="select" density="page" [filter]="true"
                    [options]="categoryOptions()" [editing]="true" [value]="form().category_id" (valueChange)="onCategory($event)" />
                  <!-- Classify: cascade under the chosen Category — Subcategory, then
                       Sub-subcategory when the picked subcategory has children. The
                       DEEPEST pick is stored as subcategory_id. -->
                  <div class="mt-3">
                    <app-edit-field label="Subcategory" type="select" density="page" [filter]="true"
                      [options]="subL2Options()" [editing]="true" [value]="subL2()" (valueChange)="onSubL2($event)" />
                  </div>
                  @if (subL3Options().length) {
                    <div class="mt-3">
                      <app-edit-field label="Sub-subcategory" type="select" density="page" [filter]="true"
                        [options]="subL3Options()" [editing]="true" [value]="subL3()" (valueChange)="onSubL3($event)" />
                    </div>
                  }
                  @if (subcategoryLabel(); as sc) { <div class="bp-caption text-muted mt-2">Currently: {{ sc }}</div> }
                } @else {
                  <div class="bp-field-label">Category</div>
                  <div class="bp-body-small text-text">{{ topCategoryName() || 'Not set' }}</div>
                  <div class="bp-field-label mt-3">Subcategory</div>
                  @if (subcategoryLabel(); as sc) {
                    <div class="bp-body-small text-text">{{ sc }}</div>
                  } @else {
                    <div class="bp-body-small text-muted">Not yet classified</div>
                  }
                }
              </div>
              <!-- Tier (item_tier codelist) — quality/merchandising band. -->
              <div class="mt-4">
                @if (editing()) {
                  <app-edit-field label="Tier" type="select" density="page"
                    [options]="tierOptions()" [editing]="true" [value]="form().tier" (valueChange)="patch({ tier: $event })" />
                } @else {
                  <div class="bp-field-label">Tier</div>
                  @if (form().tier) { <div class="bp-body-small text-text capitalize">{{ form().tier }}</div> }
                  @else { <div class="bp-body-small text-muted">Not set</div> }
                }
              </div>

              <!-- Tags (item_tags → vocab) — v2dev supports ONE tag for now: a
                   one-click What's Hot toggle (pV2-STORE-WHATS-HOT-01). The shopfront
                   features "What's Hot" items. Free-text tags return with the full
                   tags sub-slice. -->
              <div class="mt-4">
                <div class="bp-field-label">Tags</div>
                @if (editing()) {
                  <button type="button" class="bp-btn-outline bp-body-small mt-1"
                    [class.bp-btn-grad]="hasWhatsHot()" (click)="toggleWhatsHot()">
                    <lucide-icon name="flame" [size]="14" /> {{ hasWhatsHot() ? "What's Hot ✓" : "Mark What's Hot" }}
                  </button>
                } @else if (hasWhatsHot()) {
                  <div class="mt-1"><span class="bp-tag-chip inline-flex items-center gap-1"><lucide-icon name="flame" [size]="12" /> What's Hot</span></div>
                } @else {
                  <div class="bp-body-small text-muted">No tags</div>
                }
              </div>

              <!-- pV2-ADDONS-02 — Collections (membership: this item belongs to them) then
                   Related items (this item points at a collection it is NOT a member of, so
                   that collection's members show as its related complements). Same picker. -->
              @if (itemId) {
                <app-collections-picker [itemId]="itemId" [editing]="editing()" />
                <app-collections-picker [itemId]="itemId" [editing]="editing()" variant="related" />
              }

              <!-- Auto tags (supplier_item_tag) — the classifier's dimension tags,
                   read-only (colour/material/style…). Distinct from the free-text tags. -->
              @if (classificationTags().length) {
                <div class="mt-4">
                  <div class="bp-field-label">Auto tags</div>
                  <div class="mt-1 flex flex-col gap-2">
                    @for (g of classificationTags(); track g.dimension) {
                      <div class="flex flex-wrap items-baseline gap-1.5">
                        <span class="bp-caption w-20 shrink-0 text-muted">{{ g.dimension }}</span>
                        @for (label of g.labels; track label) {
                          <span class="bp-tag-chip">{{ label }}</span>
                        }
                      </div>
                    }
                  </div>
                </div>
              }
              }
            </div>
          }
          }

          <app-item-edit-actions
            [autosave]="true"
            [isModerator]="isModerator()" [isViewer]="isViewer()" [isApproved]="isApproved()"
            [currentStatus]="currentStatus()" [deciding]="deciding()" [saving]="saving()"
            [canDelete]="canDelete()" [deleting]="deleting()"
            (approve)="decide('approve')" (reject)="decide('reject')" (cancel)="cancel()"
            (saveApproved)="saveApproved()" (saveDraft)="save('draft')" (submit)="save('pending')"
            (cancelRequest)="cancelRequest()" (deleteRequested)="onDelete()" />
          </div>
        </div>
        </div>

        <!-- pV2-BUILDUP-03 — the supplier-side "Options & build-up" (Customize)
             entry is intentionally hidden for now (kept simple for the demo).
             The composition code + endpoints remain; only this entry is removed. -->
      }
    </div>

    <app-drawer [(open)]="imageDrawer" title="Main image">
      <!-- Mount a fresh picker per open (projected content survives drawer close
           otherwise, so it would reopen on its last stage/pick). -->
      @if (imageDrawer()) {
        <app-image-picker
          entityType="item"
          [enabledTabs]="imageTabs"
          [focalStep]="false"
          [searchSeed]="form().name"
          [currentImageUrl]="imageUrl()"
          previewAspect="4/3"
          (chosen)="onPickImage($event)"
          (removed)="onRemoveImage()"
          (cancelled)="imageDrawer.set(false)"
        />
      }
    </app-drawer>

    <!-- Variants (multi-dimension matrix) — draft edited in the dialog, committed on
         Done (same pattern as Options/Volume). Wider — the combo table needs room. -->
    <app-modal [title]="soldAs() === 'levels' ? 'Many Options' : 'Variants'" [open]="variantsDialogOpen()" (close)="cancelVariantsDialog()" width="760px" maxWidth="96vw">
      <app-item-variants-editor [variants]="variantsSeed()" (variantsChange)="variantsDraft.set($event)" />
      <button modalFooter type="button" class="bp-btn--secondary" (click)="cancelVariantsDialog()">Cancel</button>
      <button modalFooter type="button" class="bp-btn--primary" (click)="saveVariantsDialog()">Done</button>
    </app-modal>

    <!-- pV2-BUILDUP-03 — cost build-up / estimate (item mode) as a full-screen
         overlay; the panel runs off itemId and provides its own close (cancel). -->
    @if (customizeOpen() && itemId) {
      <div class="fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface">
        <div class="relative shrink-0">
          <app-page-hero align="block" [title]="'Estimate for ' + (form().name || 'this item')" subtitle="Cost build-up"
                         [rightEyebrow]="itemEstimateLive() != null ? 'Total' : ''"
                         [rightTitle]="itemEstimateLive() != null ? gbp(itemEstimateLive()!) : ''" />
          <button type="button" (click)="customizeOpen.set(false)" aria-label="Close estimate"
                  class="absolute right-6 top-6 inline-flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-fill hover:text-text">
            <lucide-icon name="x" [size]="20" />
          </button>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <div class="bp-page-body--workspace pb-12">
          <!-- Estimate = the component build-up ONLY. The item's base price is
               deliberately NOT fed in (that caused an entered Ballpark Cost to
               inflate the estimate); base/add-ons come later. The user copies the
               estimate into Ballpark Cost via the Use button (one-shot, not linked). -->
          <app-customize-dialog
            [itemId]="itemId"
            [itemName]="form().name"
            [chromeless]="true"
            (totalChange)="itemEstimateLive.set($event)"
            (cancel)="closeEstimate()"
            (saved)="closeEstimate()" />
          </div>
        </div>
      </div>
    }

    <!-- Set Build scope — the SAME full-screen cost build-up, but opened for a specific
         scope child (phase/object) off its own child id. On close we reload the parts so the
         scope table's Cost column reflects any change the build-up made to that child. -->
    @if (childEstimateId()) {
      <div class="fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface">
        <div class="relative shrink-0">
          <app-page-hero align="block" [title]="'Estimate for ' + (childEstimateName() || 'this part')" subtitle="Cost build-up"
                         [rightEyebrow]="childEstimateLive() != null ? 'Total' : ''"
                         [rightTitle]="childEstimateLive() != null ? gbp(childEstimateLive()!) : ''" />
          <button type="button" (click)="closeChildEstimate()" aria-label="Close estimate"
                  class="absolute right-6 top-6 inline-flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-fill hover:text-text">
            <lucide-icon name="x" [size]="20" />
          </button>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <div class="bp-page-body--workspace pb-12">
            <app-customize-dialog
              [itemId]="childEstimateId()!"
              [itemName]="childEstimateName()"
              [embedded]="true"
              [chromeless]="true"
              (totalChange)="childEstimateLive.set($event)"
              (cancel)="closeChildEstimate()"
              (saved)="closeChildEstimate()" />
          </div>
        </div>
      </div>
    }

    <p-toast position="bottom-right" styleClass="bp-toast" />
  `,
})
export class ItemEditComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly store = inject(StoreItemService);
  private readonly admin = inject(AdminOrgService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(MessageService);

  protected readonly itemId = this.route.snapshot.paramMap.get('id');
  protected readonly isEdit = !!this.itemId;

  /** pV2-STORE-ITEM-TABS-01 — editor tabs. The 'options' tab holds the mode's table
   *  (packages / bundle parts / spaces / cascading selector / volume) and is named for it;
   *  it's hidden for a plain Single item, which has no table (Liam 2026-12-02). */
  protected readonly TABS = [
    { key: 'listing', label: 'Listing' },
    { key: 'options', label: 'Options' },
    { key: 'estimate', label: 'Estimate' },
    { key: 'addons', label: 'Extras' },
    { key: 'details', label: 'Details' },
    { key: 'classify', label: 'Classify' },
  ] as const;
  protected readonly tab = signal<'listing' | 'options' | 'estimate' | 'addons' | 'details' | 'classify'>('listing');
  protected setTab(k: 'listing' | 'options' | 'estimate' | 'addons' | 'details' | 'classify'): void { this.tab.set(k); }
  /** The Options tab is hidden when a plain Single item has no table to configure. It shows for
   *  the current mode (anything but plain Single) OR whenever stranded data exists — volume tiers,
   *  variants, bundle parts or spaces left behind by a sell-mode switch. We never auto-clear on
   *  switch; instead we keep the data reachable so the author can sort it out, never boxed into a
   *  corner where it's invisible here yet still renders in the marketplace (Liam 2026-12-04). */
  protected readonly optionsTabActive = computed(() =>
    this.soldAs() !== 'single'
    || this.pricingMode() === 'volume'
    || this.packages().length > 0
    || this.bundleParts().length > 0
    || this.spaces().length > 0
    || this.priceTiers().length > 0);
  /** The Estimate tab (the cost build-up) is a first-class tab for a Set Build Single Item — a
   *  bespoke deliverable priced by its own component build-up (Labor/Hire/Materials → total).
   *  A Project (bundle) prices per-phase instead, so no top-level Estimate tab. Needs a saved id. */
  protected readonly estimateId = computed(() => this.itemId ?? this.createdId());
  protected readonly estimateTabActive = computed(() =>
    this.categoryType() === 'setbuild' && this.soldAs() === 'single');
  protected readonly visibleTabs = computed(() => this.TABS.filter((t) =>
    (t.key !== 'options' || this.optionsTabActive())
    && (t.key !== 'estimate' || this.estimateTabActive())));
  /** If a conditional tab is showing but its content no longer applies, fall back to Listing. */
  private readonly _optionsTabGuard = effect(() => {
    if (this.tab() === 'options' && !this.optionsTabActive()) this.tab.set('listing');
    if (this.tab() === 'estimate' && !this.estimateTabActive()) this.tab.set('listing');
  });

  /** pV2-STORE-PACKAGES-01 — presentation follows the option count (Liam 2026-12-03):
   *  ≤5 options show as buttons (chips), >5 collapse to a picklist. Only fires when the
   *  count CROSSES the threshold, so a manual "Show as" pick still sticks between crossings.
   *  Spaces/bundle force picklist in-template; single/volume/levels have no package grid. */
  private _prevPkgCount = -1;
  private readonly _packagePresentationGuard = effect(() => {
    const n = this.packages().length;
    const prev = this._prevPkgCount;
    this._prevPkgCount = n;
    if (n === prev) return; // a meta-only change — leave the current choice alone
    if (n > 5 && prev <= 5) this.packagesMeta.update((m) => ({ ...m, presentation: 'picklist' }));
    else if (n <= 5 && prev > 5) this.packagesMeta.update((m) => ({ ...m, presentation: 'buttons' }));
  });

  // pV2-BUILDUP-03 — the "Cost build-up / estimate" composition editor. The panel
  // (app-customize-dialog) runs in ITEM mode off itemId (loads/saves the item's own
  // components); re-exposed via an icon on the Cost row (Liam 2026-11-11).
  protected readonly customizeOpen = signal(false);
  /** The item's own cost build-up, loaded so the estimate total shows inline next
   *  to the build-up icon. Reloads when the panel closes (it autosaves). */
  private readonly estimateReload = signal(0);
  private readonly componentsRes = resource({
    params: () => (this.isEdit && this.itemId ? { id: this.itemId, r: this.estimateReload() } : undefined),
    loader: ({ params }) => firstValueFrom(this.store.getComponents(params.id)),
  });
  /** The %-aware roll-up of the item's components (null when there's no build-up). For a Set
   *  Build Complex Scope the "estimate" IS the scope itself — the sum of its phases/objects — so
   *  the Cost row's inline total + "use the estimate" button offer that sum, exactly as a single
   *  item offers its component build-up. They still type their own From £ or pull it in (Liam 2026-12-07). */
  protected readonly estimateTotal = computed(() => {
    if (this.categoryType() === 'setbuild' && this.soldAs() === 'bundle') {
      const parts = this.bundleParts();
      if (!parts.length) return null;
      return estimateTotal(parts.map((p) => ({ cost: Number(p.cost) || 0, qty: Number(p.qty) || 1, unit: p.unit ?? '' })));
    }
    const comps = this.componentsRes.value()?.components ?? [];
    if (!comps.length) return null;
    return estimateTotal(comps.map((c) => ({ cost: c.base_price, qty: c.quantity, unit: c.unit })));
  });
  /** Close the build-up panel and refresh the inline estimate total. */
  protected closeEstimate(): void { this.customizeOpen.set(false); this.itemEstimateLive.set(null); this.estimateReload.update((v) => v + 1); }

  // Set Build scope — the SAME build-up opened for a specific scope child (phase/object)
  // off its own child id, so each phase is costed up in its own estimate (Liam 2026-12-04).
  protected readonly childEstimateId = signal<string | null>(null);
  protected readonly childEstimateName = signal<string>('');
  /** Live build-up totals mirrored out of the chromeless estimate panels → shown in each
   *  overlay's page-hero right meta (so the hero owns the Total, like the edit page). */
  protected readonly childEstimateLive = signal<number | null>(null);
  protected readonly itemEstimateLive = signal<number | null>(null);
  /** House GBP for the hero meta — whole £, thousands-separated. */
  protected gbp(n: number): string { return '£' + Math.round(n).toLocaleString('en-GB'); }
  /** Open the scope row's own estimate build-up. The child must be saved first (the panel
   *  runs off a persisted item id) — prompt if it isn't yet. */
  protected openChildEstimate(index: number): void {
    const row = this.bundleParts()[index];
    if (!row) return;
    if (!row.id) {
      this.toast.add({ severity: 'info', summary: 'Save first', detail: 'Save the custom build, then build up this part’s estimate.' });
      return;
    }
    this.childEstimateLive.set(null);
    this.childEstimateName.set(row.name?.trim() || 'this part');
    this.childEstimateId.set(row.id);
  }
  /** Close the scope child's build-up and reload the parts so the Cost column reflects it. */
  protected closeChildEstimate(): void {
    this.childEstimateId.set(null);
    this.childEstimateLive.set(null);
    void this.reloadBundleParts();
  }
  /** Re-fetch the bundle/scope children so a child's updated cost shows in the grid. */
  private async reloadBundleParts(): Promise<void> {
    if (!this.itemId) return;
    try {
      const kids = await firstValueFrom(this.store.getBundleParts(this.itemId));
      this.hadBundleRows.set(kids.length > 0);
      this.bundleParts.set(kids.map((v) => this.childToPackageRow(v)));
    } catch { /* keep the current rows on a transient failure */ }
  }
  /** Copy the current estimate into Ballpark Cost (one-shot — NOT a live link).
   *  patch() debounce-saves it like any field edit. */
  protected useEstimate(): void {
    const t = this.estimateTotal();
    if (t != null) this.patch({ base_price: String(Math.round(t * 100) / 100) });
  }

  /** pV2-ADMIN-ORG-ITEM-CREATE-01 — admin editing ANOTHER org's item, scoped by
   *  the /admin/orgs/:orgId/items route param. When set, load/save go through the
   *  admin org-scoped endpoints and the page is a normal editor (not moderation). */
  protected readonly targetOrgId = this.route.snapshot.paramMap.get('orgId');

  /** Moderation mode — a ballpark admin VIEWING an existing item they don't act as
   *  the owner of (Approve/Reject, read-only). Covers BOTH the review route and the
   *  admin → Orgs item route: a system admin edits an org's items only by holding a
   *  seat and using "Switch to" (then they act AS the supplier → activeOrgType is no
   *  longer 'ballpark' → this is false → normal editor). Without a seat it stays
   *  read-only + moderate, matching the Profile tab (pV2-ADMIN-ORG-EDIT-01 reverted
   *  to the seat-scoped model, Liam 2026-11-23). Create (isEdit false) is unaffected.
   *  Suppliers never see moderation. */
  protected readonly isModerator = computed(
    () => this.isEdit && this.auth.user()?.activeOrgType === 'ballpark'
  );
  /** Pure view (read-only, Cancel only) — opened with ?view=1 (e.g. an agent
   *  from the marketplace). Ownership-agnostic: the entry point signals intent,
   *  so a supplier viewing someone else's item lands here too. Moderator wins. */
  private readonly viewParam = this.route.snapshot.queryParamMap.get('view') === '1';
  protected readonly isViewer = computed(() => this.viewParam && !this.isModerator());
  /** Fields are editable for the owning supplier (incl. approved items —
   *  Liam 2026-07-08: approved items CAN be edited). Moderators/viewers are
   *  read-only. */
  protected readonly editing = computed(
    () => !this.isModerator() && !this.isViewer()
  );
  /** Photos are the one exception: you can't ADD/change photos on an approved
   *  (live) item — new images need moderation. Editable only on non-approved. */
  protected readonly canEditPhotos = computed(() => this.editing() && !this.isApproved());
  protected readonly deciding = signal(false);
  /** Delete shows for the OWNER (own item) and the PLATFORM ADMIN via the admin-
   *  edit route (targetOrgId) — never the review route (moderator) or a viewer. */
  protected readonly canDelete = computed(() => this.isEdit && !this.isViewer() && !this.isModerator());
  protected readonly deleting = signal(false);

  protected readonly form = signal<ItemForm>({
    name: '', category_id: '', subcategory_id: '', unit: '', serves: '', time_unit: '', size: '', capacity: '', base_price: '', install_cost: '', install_unit: '',
    install_description: '', location_coverage: '', lead_time_days: '', description: '', tier: '', tags: [],
  });
  protected readonly imageUrl = signal<string | null>(null);
  protected readonly images = signal<GalleryImage[]>([]);
  protected readonly saving = signal(false);
  protected readonly imageDrawer = signal(false);
  protected readonly imageTabs: PickerTab[] = ['upload', 'find'];
  // pV2-STORE-MEDIA-DROPZONE-01 — multi-image drag/drop upload into the gallery.
  private readonly media = inject(MediaService);
  protected readonly dragOver = signal(false);
  protected readonly uploadingMulti = signal(false);
  protected onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragOver.set(false);
    void this.onMultiUpload(e.dataTransfer?.files ?? null);
  }
  protected onMultiFiles(input: HTMLInputElement): void {
    void this.onMultiUpload(input.files);
    input.value = ''; // allow re-selecting the same files
  }
  // Per-variant gallery drop zone — uploads into the SELECTED variant's images.
  protected readonly variantDragOver = signal(false);
  protected readonly variantUploadingMulti = signal(false);
  protected onVariantDrop(e: DragEvent): void {
    e.preventDefault();
    this.variantDragOver.set(false);
    void this.childMultiUpload(this.packages, this.selectedPackage, this.variantUploadingMulti, e.dataTransfer?.files ?? null);
  }
  protected onVariantMultiFiles(input: HTMLInputElement): void {
    void this.childMultiUpload(this.packages, this.selectedPackage, this.variantUploadingMulti, input.files);
    input.value = '';
  }
  protected onAddonDrop(e: DragEvent): void {
    e.preventDefault();
    this.addonDragOver.set(false);
    void this.childMultiUpload(this.addons, this.selectedAddon, this.addonUploadingMulti, e.dataTransfer?.files ?? null);
  }
  protected onAddonMultiFiles(input: HTMLInputElement): void {
    void this.childMultiUpload(this.addons, this.selectedAddon, this.addonUploadingMulti, input.files);
    input.value = '';
  }
  // Bundle-part + space drawers share the same image upload as variants/add-ons (Liam 2026-12-03).
  protected readonly bundlePartDragOver = signal(false);
  protected readonly bundlePartUploadingMulti = signal(false);
  protected readonly spaceDragOver = signal(false);
  protected readonly spaceUploadingMulti = signal(false);
  protected onBundlePartDrop(e: DragEvent): void {
    e.preventDefault();
    this.bundlePartDragOver.set(false);
    void this.childMultiUpload(this.bundleParts, this.selectedBundlePart, this.bundlePartUploadingMulti, e.dataTransfer?.files ?? null);
  }
  protected onBundlePartMultiFiles(input: HTMLInputElement): void {
    void this.childMultiUpload(this.bundleParts, this.selectedBundlePart, this.bundlePartUploadingMulti, input.files);
    input.value = '';
  }
  protected onSpaceDrop(e: DragEvent): void {
    e.preventDefault();
    this.spaceDragOver.set(false);
    void this.childMultiUpload(this.spaces, this.selectedSpace, this.spaceUploadingMulti, e.dataTransfer?.files ?? null);
  }
  protected onSpaceMultiFiles(input: HTMLInputElement): void {
    void this.childMultiUpload(this.spaces, this.selectedSpace, this.spaceUploadingMulti, input.files);
    input.value = '';
  }
  /** Shared multi-image upload into a child row's gallery (variants AND add-ons). */
  private async childMultiUpload(rows: WritableSignal<PackageRow[]>, sel: WritableSignal<number>, uploading: WritableSignal<boolean>, files: FileList | null): Promise<void> {
    const i = sel();
    if (!files?.length || !rows()[i]) return;
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    uploading.set(true);
    try {
      for (const f of imgs) {
        const { url } = await firstValueFrom(this.media.upload(f, 'item'));
        const cur = rows()[sel()]?.images ?? [];
        this.patchChildImages(rows, sel(), [...cur, { url, focalX: 50, focalY: 50, is_hero: cur.length === 0 }]);
      }
    } catch (e) {
      this.toast.add({ severity: 'error', summary: "Couldn't upload some images", detail: errorDetail(e), life: 4000 });
    } finally {
      uploading.set(false);
    }
  }
  private async onMultiUpload(files: FileList | null): Promise<void> {
    if (!files?.length || !this.canEditPhotos()) return;
    const imgs = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) return;
    this.uploadingMulti.set(true);
    try {
      for (const f of imgs) {
        const { url } = await firstValueFrom(this.media.upload(f, 'item'));
        this.images.update((cur) => [...cur, { url, focalX: 50, focalY: 50, is_hero: cur.length === 0 }]);
        if (!this.imageUrl()) this.imageUrl.set(url);
      }
      this.scheduleSave();
    } catch (e) {
      this.toast.add({ severity: 'error', summary: "Couldn't upload some images", detail: errorDetail(e), life: 4000 });
    } finally {
      this.uploadingMulti.set(false);
    }
  }

  // pV2-STORE-ATTRIBUTE-GROUPS-01 — the 5 canonical descriptive groups (fixed
  // order + keys), each editable as [{label,value}] rows. `rawAttributes` keeps
  // the keys we don't manage (options, _source, price_tiers) across save.
  // The five describe-groups now live in the shared describe-groups component (re-exported here
  // for the save/hydrate helpers that iterate them).
  readonly GROUP_DEF = GROUP_DEF;
  protected readonly groupRows = signal<Record<string, { label: string; value: string }[]>>({
    specifications: [], features: [], style: [], measurements: [], materials: [],
  });
  protected readonly priceTiers = signal<{ min: string; max: string; price: string }[]>([]);
  // pV2-STORE-PACKAGES-01 — Packages rows (child "variant" items). Authored as chips
  // (one per row) + a form for the selected one; selectedPackage is its index.
  protected readonly packages = signal<PackageRow[]>([]);
  protected readonly selectedPackage = signal(0);
  protected readonly selectedPackageRow = computed<PackageRow | null>(() => this.packages()[this.selectedPackage()] ?? null);
  // pV2-ADDONS-01 — Add-ons = the SAME child rows, type='addon' (Add Ons tab). Same editor.
  protected readonly addons = signal<PackageRow[]>([]);
  protected readonly selectedAddon = signal(0);
  protected readonly selectedAddonRow = computed<PackageRow | null>(() => this.addons()[this.selectedAddon()] ?? null);
  protected readonly addonDragOver = signal(false);
  protected readonly addonUploadingMulti = signal(false);
  private readonly hadAddonRows = signal(false);
  // pV2-STORE-BUNDLE-01 — bundle parts (type='bundle'): a SEPARATE list from add-ons. These
  // auto-prefill the shopper's cart; add-ons are optional. Same row shape + editor.
  protected readonly bundleParts = signal<PackageRow[]>([]);
  protected readonly selectedBundlePart = signal(0);
  protected readonly selectedBundlePartRow = computed<PackageRow | null>(() => this.bundleParts()[this.selectedBundlePart()] ?? null);
  private readonly hadBundleRows = signal(false);
  // pV2-STORE-SPACES-01 — spaces/rooms (type='space'): a SEPARATE cart collection, same
  //    engine + editor as add-ons/bundle, just a different type so it can diverge later.
  //    Its own grid when soldAs='spaces'; reuses packagesMeta for the group label +
  //    presentation (Liam 2026-12-01, "shared code, same behavior across these types").
  protected readonly spaces = signal<PackageRow[]>([]);
  protected readonly selectedSpace = signal(0);
  protected readonly selectedSpaceRow = computed<PackageRow | null>(() => this.spaces()[this.selectedSpace()] ?? null);
  private readonly hadSpaceRows = signal(false);
  // pV2-STORE-PACKAGES-01 — group presentation config.
  protected readonly packagesMeta = signal<PackagesMeta>({ label: 'Package', presentation: 'buttons', select: 'one', soldAs: '' });
  protected patchPackagesMeta(p: Partial<PackagesMeta>): void { this.packagesMeta.update((m) => ({ ...m, ...p })); this.scheduleSave(); }
  // pV2-ADDONS-01 — add-ons group config (same controls as packages; buyer multi-picks).
  protected readonly addonsMeta = signal<PackagesMeta>({ label: 'Extra', presentation: 'buttons', select: 'multi', soldAs: '' });
  protected patchAddonsMeta(p: Partial<PackagesMeta>): void { this.addonsMeta.update((m) => ({ ...m, ...p })); this.scheduleSave(); }
  // pV2-ADDONS-BUNDLE-REF-01 — the "Add from catalogue" part picker (bundle authoring).
  protected readonly partPickerOpen = signal(false);
  /** The org whose catalogue the picker lists — the bundle's own org (admin edit route,
   *  the loaded item, else the viewer's active org). You bundle your own kit. */
  protected readonly bundleOrgId = computed<string | null>(() =>
    this.targetOrgId ?? this.itemRes.value()?.org_id ?? this.auth.user()?.activeOrgId ?? null);

  // ── "How is this sold?" — category-driven sell modes (sell-modes.ts) ──────
  /** The item's TOP category name (form.category_id → the categories list). */
  protected readonly topCategoryName = computed<string | null>(() =>
    (this.categoriesRes.value() ?? []).find((c) => c.id === this.form().category_id)?.name ?? null,
  );
  /** The selected top category's canonical type (Rent/Hire folded) — drives category presets. */
  protected readonly categoryType = computed(() =>
    canonicalCategoryType((this.categoriesRes.value() ?? []).find((c) => c.id === this.form().category_id)?.type),
  );
  /** A Catering category — the Bundle reads as a "Set Menu" built from menu items (Liam 2026-12-03). */
  protected readonly cateringCategory = computed(() => this.categoryType() === 'catering');
  /** Which primaries are tucked behind the » — reachable on expand, not removed (Liam 2026-12-04).
   *  A profile sets its own collapsePrimaries (Venue → show only Venue; Buy → hide only Venue);
   *  Catering fully HIDES Venue + Many Options via hidePrimaries, so nothing is left to collapse;
   *  every other category (Hire/Service/…) tucks Venue + Many Options behind the ». */
  private readonly collapsedKeys = computed<string[]>(() => {
    const prof = this.sellProfile();
    if (prof.collapsePrimaries) return prof.collapsePrimaries;
    if (prof.hidePrimaries?.length) return [];
    return ['venue', 'levels'];
  });
  /** The collapsed primaries still hidden right now: none when expanded, and the ACTIVE primary
   *  always stays visible (so an existing Many-Options item keeps showing Many Options). */
  protected readonly collapsedHidden = computed<string[]>(() => {
    if (this.sellPrimariesExpanded()) return [];
    const active = this.activePrimary();
    return this.collapsedKeys().filter((k) => k !== active);
  });
  /** The primaries to show: profile-hidden ones drop out entirely (e.g. Catering hides Venue +
   *  Many Options); collapsed ones tuck behind the » until it's expanded. */
  protected readonly visiblePrimaries = computed(() => {
    const hide = this.sellProfile().hidePrimaries;
    let list = hide?.length ? this.sellPrimaries.filter((p) => !hide.includes(p.key)) : this.sellPrimaries;
    const hidden = this.collapsedHidden();
    if (hidden.length) list = list.filter((p) => !hidden.includes(p.key));
    return list;
  });
  // pV2-STORE-SELLMODE-UX-01 — the compact selector groups the eight codes into FIVE
  // primaries (Liam 2026-12-02). Package fans out to its three label-templates (which
  // differ only in seeded option NAMES — sell-modes.ts); Venue = spaces. Volume is an
  // orthogonal Options pill. A primary applies its default code; the derived helpers
  // below drive highlight / hint / the "priced per …" note. Pure presentation.
  protected readonly sellPrimaries: { key: string; label: string; hint: string; code: SellModeCode; subs?: { code: SellModeCode; label: string; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; hint?: string }[] }[] = [
    { key: 'single', label: 'Single', hint: 'One offering at one price', code: 'single' },
    { key: 'package', label: 'Package', hint: 'Pick one — good/better/best, sizes, or your own list', code: 'tiers',
      subs: [
        { code: 'tiers', label: 'Tier' },
        { code: 'sizes', label: 'Size' },
        { code: 'colours', label: 'Colour' },
        { code: 'shapes', label: 'Shape' },
        { code: 'custom', label: 'Custom' },
      ] },
    { key: 'bundle', label: 'Bundle', hint: 'A base plus its parts, sold as one', code: 'bundle',
      subs: [
        { code: 'bundle', label: 'Fixed Price', lock: true, hint: 'Pick several items and set their quantities — sold together for one fixed price.' },
        { code: 'bundle', label: 'Custom', lock: false, hint: 'Pick several items; the shopper chooses how many of each, and we total each item\'s cost.' },
      ] },
    { key: 'venue', label: 'Venue', hint: 'For venues with rooms or areas to book', code: 'spaces',
      subs: [
        // Single Space = one editable price, per day, no table (Liam 2026-12-02) → it's a
        // 'single' item; the picked-primary tracking keeps the Venue pill highlighted.
        { code: 'single', label: 'Single Space', unit: 'time', timeUnit: 'day' },
        { code: 'spaces', label: 'Many Spaces', select: 'multi' },
      ] },
    { key: 'levels', label: 'Many Options', hint: 'A base plus nested options — pick each, the price adds up', code: 'levels' },
  ];
  /** Per category-type sell-mode overrides (Liam 2026-12-03): which primaries to hide and the
   *  relabelled primaries / sub-row leads / sub pills. Keyed by canonical categories.type.
   *  Catering: Menu Item / Tier+Size packages / Set Menu (Fixed Price · À la carte); no Venue/Many Options. */
  private readonly sellProfiles: Record<string, {
    hidePrimaries?: string[];
    collapsePrimaries?: string[];                        // tuck behind the » (reachable on expand); omit = default Venue + Many Options
    primaryLabels?: Record<string, string>;
    subLeads?: Record<string, string>;
    onlySubs?: Record<string, string[]>;                // keep ONLY these sub labels (matched on the default label)
    subLabels?: Record<string, Record<string, string>>; // default label → shown label
    subHints?: Record<string, Record<string, string>>;  // default label → shown hint (overrides the base sub's)
    // Inject sub-pills a primary has none of in the base list (e.g. Set Build Single Item →
    // Sell / Hire, which only flip the unit). Replaces that primary's subs for this type.
    subsByPrimary?: Record<string, { code: SellModeCode; label: string; unit?: string; timeUnit?: string; byUnit?: boolean; forceUnit?: boolean; hint?: string }[]>;
    styleSeed?: { label: string; rows: string[] };      // Package style: name + preset rungs (e.g. Staffing → Experience Level: Junior…Lead)
  }> = {
    // Venue: show only the Venue primary; the » reveals the rest (Liam 2026-12-04).
    venue: { collapsePrimaries: ['single', 'package', 'bundle', 'levels'] },
    catering: {
      hidePrimaries: ['venue', 'levels'],
      primaryLabels: { single: 'Menu Item', bundle: 'Set Menu' },
      subLeads: { bundle: 'Type' },
      onlySubs: { package: ['Tier', 'Size'] },
      subLabels: {
        bundle: { Custom: 'À la carte' }, // Fixed Price is the base label now; Catering renames Custom
      },
    },
    // Hire/Buy/Service: a Custom bundle reads as "Mix & Match" (Liam 2026-12-04). Hire + Service
    // tuck Venue + Many Options behind the » (the default); Buy shows Many Options, tucking only Venue.
    hire: { subLabels: { bundle: { Custom: 'Mix & Match' } } },
    buy: { collapsePrimaries: ['venue'], subLabels: { bundle: { Custom: 'Mix & Match' } } },
    // Service (Set Build): day/person rates, packages (bronze/silver/gold) and service
    // bundles; same standard shape as Hire. Unit defaults to Time (per day) in applyCategoryPreset.
    service: { subLabels: { bundle: { Custom: 'Mix & Match' } } },
    // Staffing (Liam 2026-12-04): sells three ways only — Single · Staff · Crew (Venue + Many
    // Options hidden). "Staff" = the Package primary showing one style, "Level", seeded with the
    // Junior→Lead rungs (pick one, each its own rate); "Level" also names the pricing tab. "Crew"
    // = a Bundle of roles: a Fixed Crew (one price) or a Custom Crew (shopper picks qty, we total).
    staffing: {
      hidePrimaries: ['venue', 'levels'],
      primaryLabels: { package: 'Staff', bundle: 'Crew' },
      onlySubs: { package: ['Tier'] },
      subLabels: {
        package: { Tier: 'Level' },
        bundle: { 'Fixed Price': 'Fixed Crew', Custom: 'Custom Crew' },
      },
      styleSeed: { label: 'Level', rows: ['Junior', 'Standard', 'Senior', 'Lead'] },
    },
    // Set Build (Liam 2026-12-04): a bespoke build sold two ways — Single Item (one deliverable,
    // priced by its own cost build-up on the Estimate tab) or Custom Build (a Bundle of locked
    // phases: Pre-Production, Sofa, Install…, each phase built up on its own Estimate). Package /
    // Venue / Many Options hidden; Bundle defaults to a fixed (locked) set of all-included phases.
    setbuild: {
      hidePrimaries: ['package', 'venue', 'levels'],
      primaryLabels: { single: 'Single Item', bundle: 'Custom Build' },
      // Single Item is a finished prop they offer in the marketplace — Sell it (per each) or
      // Hire it (per day). Both pills ONLY flip the unit; nothing else changes (Liam 2026-12-07).
      subsByPrimary: {
        single: [
          { code: 'single', label: 'Sell', unit: 'each', byUnit: true, forceUnit: true, hint: 'Sold outright — priced per item.' },
          { code: 'single', label: 'Hire', unit: 'time', timeUnit: 'day', byUnit: true, forceUnit: true, hint: 'Hired out — priced per day.' },
        ],
      },
      // Custom Build is always a fixed scope of phases — drop the unlocked "Custom" sub and
      // relabel the remaining one "Complex Scope" (Liam 2026-12-07).
      onlySubs: { bundle: ['Fixed Price'] },
      subLabels: { bundle: { 'Fixed Price': 'Complex Scope' } },
      subHints: { bundle: { 'Fixed Price': 'For complex projects with multiple phases and items to develop, you can scope the project and create a separate estimate for each item and phase.' } },
    },
  };
  /** The active category's sell-mode profile (empty when its type has none). */
  protected readonly sellProfile = computed(() => this.sellProfiles[this.categoryType() ?? ''] ?? {});
  /** A primary's shown label, with any category-type override (e.g. Bundle → "Set Menu"). */
  protected primaryLabel(p: { key: string; label: string }): string { return this.sellProfile().primaryLabels?.[p.key] ?? p.label; }
  // pV2-STORE-PRICING-MODE-01 — pricing is an orthogonal COST choice, not a sell mode (Liam 2026-12-04).
  /** The package-STYLE modes (a chosen style dimension: Colour/Size/Tier/Shape/Custom). */
  protected readonly usesPackageStyle = computed(() =>
    ['tiers', 'sizes', 'colours', 'shapes', 'custom'].includes(this.soldAs()));
  /** The effective pricing: an explicit packagesMeta.pricing wins; a legacy soldAs='volume' folds to
   *  'volume'; else default by shape (a style → per-style 'each', a plain item → 'uniform'). */
  protected readonly pricingMode = computed<'uniform' | 'volume' | 'each'>(() => {
    const p = this.packagesMeta().pricing;
    if (p) return p;
    if (this.soldAs() === 'volume') return 'volume';
    return this.usesPackageStyle() ? 'each' : 'uniform';
  });
  /** Set the pricing from the COST dropdown. Never stores soldAs='volume' (volume is a pricing
   *  value now): a legacy volume item moves to soldAs='single' + the chosen pricing. */
  protected setPricing(mode: string): void {
    const p = (mode === 'uniform' || mode === 'volume' || mode === 'each') ? mode : 'uniform';
    if (this.soldAs() === 'volume') this.patchPackagesMeta({ soldAs: 'single', pricing: p });
    else this.patchPackagesMeta({ pricing: p });
  }
  /** The Pricing dropdown LABEL: "Cost of Colours / Tiers" for a styled item, else "Pricing" (Liam 2026-12-04). */
  protected readonly pricingLabel = computed(() => this.usesPackageStyle() ? `Cost of ${this.packagesMeta().label || 'Style'}s` : 'Pricing');
  /** The chips-row title = the picked style, pluralised (Colour → Colours). Follows the group
   *  label, which selectSub names from the style (Liam 2026-12-04). */
  protected readonly styleTitle = computed<string>(() => {
    const l = this.packagesMeta().label || 'Option';
    return /s$/i.test(l) ? l : l + 's';
  });
  /** The Pricing dropdown options — short + clear (Liam 2026-12-04): All Same · All Different · Volume. */
  protected readonly pricingOptions = computed<EditFieldOption[]>(() => {
    if (this.usesPackageStyle()) return [
      { label: 'All Same', value: 'uniform' },
      { label: 'All Different', value: 'each' },
      { label: 'Volume Pricing', value: 'volume' },
    ];
    return [{ label: 'One Cost', value: 'uniform' }, { label: 'Volume Pricing', value: 'volume' }];
  });
  /** Show the editable base cost? Levels/bundle always; a single/package item only when 'uniform'
   *  (one price). Hidden for volume (tiers) and 'each' (per-style) (Liam 2026-12-04). */
  protected readonly showBaseCost = computed(() => {
    const s = this.soldAs();
    if (s === 'levels') return true;
    // A Fixed-Price set menu has one base cost; an À la carte bundle is priced from the parts
    // the customer picks, so it has no base (Liam 2026-12-04).
    if (s === 'bundle') return this.bundleLockDefault();
    return this.pricingMode() === 'uniform';
  });
  /** Show the Pricing dropdown? Single + package styles only (levels/bundle/venue/spaces price their own way). */
  protected readonly showPricingDropdown = computed(() =>
    this.soldAs() === 'single' || this.soldAs() === 'volume' || this.usesPackageStyle());
  /** Bundle sub-mode default (Liam 2026-12-02): Fixed = parts LOCKED (you set the qty, fixed
   *  cost); Custom = parts UNLOCKED (the shopper sets how many of each). Stamped onto the parts. */
  protected readonly bundleLockDefault = signal(true);
  /** Venue category simplifies the "How is this sold?" row (Liam 2026-12-03): it shows just the
   *  Venue option; the » reveals the other sell modes (Single/Package/Bundle/Many Options). */
  protected readonly sellPrimariesExpanded = signal(false);
  /** The codes each primary can resolve to — used to disambiguate a shared code (e.g. 'single'
   *  is both the Single primary's One Cost AND Venue's Single Space). */
  private readonly PRIMARY_CODES: Record<string, SellModeCode[]> = {
    single: ['single', 'volume'],
    package: ['tiers', 'sizes', 'colours', 'shapes', 'custom'],
    bundle: ['bundle'],
    venue: ['spaces', 'single'],
    levels: ['levels'],
  };
  /** The primary the user last clicked — disambiguates a shared code (Venue > Single Space uses
   *  'single' too). Transient (not persisted): on an edit reload, a single-price venue derives
   *  to the Single primary, which is functionally identical (Liam 2026-12-02). */
  protected readonly pickedPrimary = signal<string | null>(null);
  /** The primary key for the current mode. Honours the picked primary when its code set still
   *  matches; otherwise derives (Single/Volume → Single; package styles → package; spaces →
   *  venue; bundle / levels are their own). */
  protected readonly activePrimary = computed<string | null>(() => {
    const s = this.soldAs();
    const picked = this.pickedPrimary();
    if (picked && this.PRIMARY_CODES[picked]?.includes(s)) return picked;
    if (s === 'tiers' || s === 'sizes' || s === 'colours' || s === 'shapes' || s === 'custom') return 'package';
    if (s === 'spaces') return 'venue';
    if (s === 'single' || s === 'volume') return 'single';
    return s; // bundle | levels
  });
  /** The sub-templates of the active primary (Single → One Cost / Volume; Package → its
   *  label-templates) — the reveal row. Honours the category-type profile: keep-only + relabel
   *  (e.g. Catering packages = Tier/Size only; Bundle subs = Fixed Price / À la carte). */
  protected readonly activeSubs = computed(() => {
    const primary = this.activePrimary();
    const prof = this.sellProfile();
    // A profile may inject the subs for a primary that has none in the base list (Set Build
    // Single Item → Sell / Hire); otherwise use the base primary's own subs.
    let subs = (primary ? prof.subsByPrimary?.[primary] : undefined)
      ?? this.sellPrimaries.find((p) => p.key === primary)?.subs ?? [];
    const only = primary ? prof.onlySubs?.[primary] : undefined;
    if (only) subs = subs.filter((s) => only.includes(s.label));
    const relabel = primary ? prof.subLabels?.[primary] : undefined;
    const hints = primary ? prof.subHints?.[primary] : undefined;
    if (relabel || hints) subs = subs.map((s) => ({
      ...s,
      label: relabel?.[s.label] ?? s.label,       // keyed on the BASE label (before relabel)
      hint: hints?.[s.label] ?? s.hint,
    }));
    return subs;
  });
  /** The tip for the active SUB (e.g. Fixed Price / Custom), shown below the type pills when they
   *  pick one (Liam 2026-12-04). Only subs that carry a hint show one. */
  protected readonly activeSubHint = computed<string>(() => {
    const active = this.activeSubs().find((s) => this.subActive(s));
    return active?.hint ?? '';
  });
  /** The one-line hint for the current selection. */
  protected readonly sellHint = computed<string>(() => {
    if (this.soldAs() === 'volume') return 'One price with quantity-break discounts for larger quantities.';
    return this.sellPrimaries.find((p) => p.key === this.activePrimary())?.hint ?? '';
  });
  /** Pick a primary → remember it (disambiguates shared codes) + apply its first sub (so Venue
   *  lands on the simple Single Space, Package on Tier, etc.), or its bare code when it has none. */
  protected selectPrimary(p: { key: string; code: SellModeCode; subs?: { code: SellModeCode; label: string; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; byUnit?: boolean; forceUnit?: boolean }[] }): void {
    this.pickedPrimary.set(p.key);
    // Honour a profile-injected sub list (Set Build Single Item → Sell / Hire) when the base
    // primary carries none, so clicking the primary lands on its first sub.
    const first = (this.sellProfile().subsByPrimary?.[p.key] ?? p.subs)?.[0];
    if (first) this.selectSub(first);
    else void this.applySellMode(p.code);
  }
  /** The lead label for the sub-row, by primary — with any profile override (Catering: Bundle → "Type"). */
  protected readonly subLead = computed<string>(() => {
    const primary = this.activePrimary();
    const override = primary ? this.sellProfile().subLeads?.[primary] : undefined;
    if (override) return override;
    switch (primary) {
      case 'package': return 'Style';
      case 'venue': return 'Spaces';
      case 'bundle': return 'Parts';
      case 'single': return 'Pricing';
      default: return '';
    }
  });
  /** Is a sub the active one? Package/Single subs differ by CODE; Venue subs by multi-pick
   *  (select); Bundle subs by the lock default. */
  protected subActive(s: { code: SellModeCode; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; byUnit?: boolean }): boolean {
    if (s.select) return this.soldAs() === s.code && this.packagesMeta().select === s.select;
    if (s.lock !== undefined) return this.soldAs() === s.code && this.bundleLockDefault() === s.lock;
    // Unit-discriminated subs (Set Build Sell / Hire): same code, told apart by the unit they set.
    if (s.byUnit) return this.soldAs() === s.code && this.form().unit === s.unit
      && (!s.timeUnit || this.form().time_unit === s.timeUnit);
    return this.soldAs() === s.code;
  }
  /** Pick a sub. Switches mode if the code differs, then applies the sub's config — multi-pick
   *  (Venue) or the lock default (Bundle, re-stamped onto existing parts). */
  protected selectSub(s: { code: SellModeCode; label?: string; select?: 'one' | 'multi'; lock?: boolean; unit?: string; timeUnit?: string; forceUnit?: boolean }): void {
    const apply = (): void => {
      if (s.select) this.patchPackagesMeta({ select: s.select });
      if (s.lock !== undefined) {
        this.bundleLockDefault.set(s.lock);
        this.bundleParts.update((rows) => rows.map((r) => ({ ...r, lock: s.lock! })));
        this.scheduleSave();
      }
      if (s.forceUnit) {
        // Set Build Sell / Hire exist ONLY to flip the unit, so always re-stamp it (and clear a
        // stale time_unit when switching to a non-time unit) (Liam 2026-12-07).
        if (s.unit) this.patch({ unit: s.unit });
        this.patch({ time_unit: s.timeUnit ?? '' });
      } else {
        // Single Space → a per-day unit by default (editable). Only stamps when the item has no
        // unit yet, so a supplier's own choice isn't overwritten on a re-click.
        if (s.unit && !this.form().unit) this.patch({ unit: s.unit });
        if (s.timeUnit && !this.form().time_unit) this.patch({ time_unit: s.timeUnit });
      }
      // Picking a package STYLE names the group, so the chips read "Colours" and the Cost dropdown
      // "Cost of Colours" — not the generic "Packages" (Liam 2026-12-04). Only overwrites a default/
      // style label, never a custom name the supplier typed. Custom keeps whatever's there.
      if (this.activePrimary() === 'package' && s.label && s.label !== 'Custom'
          && ['Package', '', 'Tier', 'Size', 'Colour', 'Shape'].includes(this.packagesMeta().label)) {
        this.patchPackagesMeta({ label: s.label });
      }
    };
    if (this.soldAs() !== s.code) void this.applySellMode(s.code).then(apply);
    else apply();
  }
  /** Does the parent carry a price (Single/Volume/Levels/Bundle) or is it child-priced
   *  (Package/Venue — each option/space sets its own)? Drives the cost display. */
  protected readonly parentPriced = computed(() => ['single', 'volume', 'levels', 'bundle'].includes(this.soldAs()));
  /** The noun for the "priced per …" note when the parent has no price. */
  protected readonly childPriceNoun = computed(() => (this.soldAs() === 'spaces' ? 'space' : 'option'));
  /** The active Bundle "Type" label (Fixed / Custom), with the category-type relabel applied
   *  (Catering: Fixed Price / À la carte). Drives the bundle Cost heading + tab name so they
   *  read as the Type, not the generic "Bundle" (Liam 2026-12-04). */
  protected readonly bundleTypeLabel = computed<string>(() => {
    const subs = this.sellPrimaries.find((p) => p.key === 'bundle')?.subs ?? [];
    const active = subs.find((s) => s.lock === this.bundleLockDefault());
    const base = active?.label ?? 'Bundle';
    return this.sellProfile().subLabels?.['bundle']?.[base] ?? base;
  });
  /** Heading + helper for the bundle-parts section, by category type: catering = a Set Menu of
   *  dishes, set build = a Project's scope (phases/objects), else a cart bundle (Liam 2026-12-04). */
  protected readonly bundlePartsLabel = computed<string>(() => {
    if (this.cateringCategory()) return 'Set Menu';
    if (this.categoryType() === 'setbuild') return 'Project scope';
    return 'Bundle Parts';
  });
  protected readonly bundlePartsHint = computed<string>(() => {
    if (this.cateringCategory()) return 'Add many items from your menu (or new items) and set how many of each — these make up the set menu. Lock an item to fix its quantity. Optional extras go on the Extras tab.';
    if (this.categoryType() === 'setbuild') return 'Add the phases of the build (e.g. Design, Fabrication, Testing) — or the objects you need to build (Platform, Tower, Backdrop). Cost each one up in its own estimate; the project total is their sum.';
    return 'Add the items this bundle includes and set how many of each — these are auto-added to the shopper\'s cart. Lock a part to fix its quantity. Optional extras go on the Extras tab.';
  });
  /** The pricing tab + section label, named for HOW the item is sold (Liam 2026-12-02):
   *  Packages / Bundle / Spaces / Option Levels / Volume, else Pricing. */
  protected readonly pricingTabLabel = computed<string>(() => {
    // Priced by volume → the tab IS the Volume pricing surface, whatever the sell mode
    // (so the Listing-tab note "Set the price on the Volume pricing tab" points to a real
    // tab). Styled items still author their styles there too (Liam 2026-12-04).
    if (this.pricingMode() === 'volume') return 'Volume pricing';
    switch (this.soldAs()) {
      // A named package style titles its own tab (Staffing → "Level"); generic/placeholder
      // labels fall back to "Packages" (Liam 2026-12-04).
      case 'tiers': case 'sizes': case 'custom': {
        const l = this.packagesMeta().label;
        return l && l !== 'Package' && l !== 'Option' ? l : 'Packages';
      }
      case 'colours': return 'Colours';
      case 'shapes': return 'Shapes';
      case 'bundle': return this.categoryType() === 'setbuild' ? 'Scope' : this.bundleTypeLabel();
      case 'spaces': return 'Spaces';
      case 'levels': return 'Many Options';
      case 'volume': return 'Volume pricing';
      default: return 'Pricing';
    }
  });
  /** The "what does each mean?" info panel toggle for the sell-mode selector. */
  protected readonly sellHelpOpen = signal(false);
  /** The current mode — stored, else derived. A legacy item carrying the old
   *  attributes.variants matrix (no stored soldAs, no child rows) opens in Option Levels
   *  so its existing variants show without a manual mode switch (Liam 2026-11-26 — the
   *  pre-child-row items). Then packages present → custom, else single. */
  protected readonly soldAs = computed<SellModeCode>(() => {
    const s = this.packagesMeta().soldAs;
    if (s) return s;
    if ((this.variantsState()?.dimensions?.length ?? 0) > 0) return 'levels';
    return this.packages().length ? 'custom' : 'single';
  });
  /** Pick a sell mode — seeds the composition; confirms before replacing edited rows. */
  protected async applySellMode(code: SellModeCode): Promise<void> {
    if (code === this.soldAs() && this.packagesMeta().soldAs) return;
    const seed = sellModeSeed(code);
    // Only warn once the USER has actually entered option data — a cost, a description or
    // an image. Freshly SEEDED rows (Bronze/Silver/Gold names only, no price) don't count,
    // so picking a mode then switching on an untouched item never nags (Liam 2026-12-02).
    const hasRows = this.packages().some((p) => String(p.cost ?? '') !== '' || (p.description ?? '').trim() !== '' || (p.images?.length ?? 0) > 0);
    // single clears options; tiers/sizes/colours/shapes/custom seed a named set → all REPLACE
    // existing rows (Custom seeds its own generic Option 1/Option 2 rather than inheriting the
    // previous style's names — Liam 2026-12-03). spaces starts clean too (a room/area set —
    // Bronze/Silver/Gold are nonsense as spaces, Liam 2026-11-25): it seeds no rows, so
    // "replace" clears to an empty capacity-unit set. The warn below only fires when the user
    // entered real data (a cost/description/image), so swapping unpriced seeds never nags.
    // 'bundle' clears the packages grid too (Liam 2026-12-03): a bundle authors its parts in the
    // bundleParts list, never the packages grid — leaving package rows behind made an ex-Package
    // bundle show stale Bronze/Silver/Gold in the quick-view + cost build-up. (Volume/levels KEEP
    // their packages — e.g. volume's colour variants are legitimate, so they're not cleared here.)
    const willReplaceRows = code === 'single' || code === 'spaces' || code === 'bundle' || seed.rows.length > 0;
    if (hasRows && willReplaceRows) {
      const ok = await this.confirm.ask({
        title: 'Change how this is sold?',
        message: 'This replaces the current options with a fresh set — your edits to them will be lost.',
        confirmLabel: 'Replace',
        danger: true,
      });
      if (!ok) return;
    }
    // A category profile can preset a Package style's name + rungs (e.g. Staffing → "Experience
    // Level": Junior/Standard/Senior/Lead), so picking Staff seeds that ladder instead of the
    // generic Bronze/Silver/Gold (Liam 2026-12-04). Only for the package-style codes.
    const styleSeed = ['tiers', 'sizes', 'colours', 'shapes', 'custom'].includes(code)
      ? this.sellProfile().styleSeed : undefined;
    this.packagesMeta.set({ ...seed.meta, soldAs: code, ...(styleSeed ? { label: styleSeed.label } : {}) });
    // Bundle authors its PARTS as add-on child rows in the grid — flip the Add Ons
    // presentation to the picklist grid so the supplier builds parts there.
    if (code === 'bundle') this.addonsMeta.update((m) => ({ ...m, presentation: 'picklist' }));
    if (willReplaceRows) {
      const rows = styleSeed ? styleSeed.rows.map((name) => ({ name, color: '' })) : seed.rows;
      this.packages.set(rows.map((r) => ({ name: r.name, description: '', cost: '', qty: '1', lock: false, leadTime: '', groups: {}, unit: seed.rowUnit, serves: '', capacity: '', timeUnit: '', size: '', images: [], color: r.color ?? '' })));
      this.selectedPackage.set(0);
    }
    this.scheduleSave();
  }
  protected readonly presentationOptions: EditFieldOption[] = [{ label: 'Buttons', value: 'buttons' }, { label: 'Picklist', value: 'picklist' }];
  protected readonly selectOptions: EditFieldOption[] = [{ label: 'Pick one', value: 'one' }, { label: 'Multipick', value: 'multi' }];
  protected readonly rawAttributes = signal<Record<string, unknown>>({});

  // pV2-STORE-VARIANTS-EDIT-01 — the variant matrix (attributes.variants), edited in
  // its own dialog (consistent with Options/Volume). `variantsState` is committed;
  // `variantsSeed` is the stable input the dialog opens with; `variantsDraft` captures
  // live edits and is committed to state on Done.
  protected readonly variantsState = signal<VariantMatrix | null>(null);
  protected readonly variantsSeed = signal<VariantMatrix | null>(null);
  protected readonly variantsDraft = signal<VariantMatrix | null>(null);
  protected readonly variantsDialogOpen = signal(false);
  /** Preview-card summary — one row per dimension (value count + whether any value
   *  carries an upcharge, i.e. it affects price vs a free pick). */
  protected readonly variantsSummary = computed(() => {
    const v = this.variantsState();
    if (!v || !v.dimensions?.length) return null;
    return {
      dims: v.dimensions.map((d) => ({
        name: d.name,
        count: d.values?.length ?? 0,
        pricing: (d.values ?? []).some((x) => x.mode !== 'none'),
      })),
    };
  });
  protected openVariantsDialog(): void { this.variantsSeed.set(this.variantsState()); this.variantsDraft.set(this.variantsState()); this.variantsDialogOpen.set(true); }
  protected cancelVariantsDialog(): void { this.variantsDialogOpen.set(false); }
  protected saveVariantsDialog(): void { this.variantsState.set(this.variantsDraft()); this.variantsDialogOpen.set(false); this.scheduleSave(); }

  // pV2-STORE-PACKAGES-01 — buyer preview: a synthetic attributes bag from the LIVE
  // editor state (packages table / variants), fed to the same picker the marketplace
  // quick-view uses, so the item page shows the exact chips buyers see.
  protected readonly previewAttributes = computed<Record<string, unknown>>(() => ({
    ...(this.variantsState() ? { variants: this.variantsState() } : {}),
    packages: this.packages()
      .filter((p) => p.name.trim() !== '')
      .map((p) => ({ name: p.name.trim(), description: p.description.trim() || null, cost: p.cost === '' ? null : Number(p.cost), images: p.images, color: p.color || null })),
    packages_meta: this.packagesMeta(),
  }));
  protected readonly hasPreview = computed(() => !!variantMatrixFor(this.previewAttributes())?.dimensions.length);
  protected readonly basePriceNum = computed<number | null>(() => {
    const v = this.form().base_price;
    if (v === '' || v == null) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  });

  /** Rows with BOTH a label and a value, for one group — what saves on submit. */
  protected filledFor(key: string): { label: string; value: string }[] {
    return (this.groupRows()[key] ?? []).filter((r) => r.label.trim() !== '' && r.value.trim() !== '');
  }

  // ── Group row editing (generic across the 5 groups) ──────────────────────
  /** The shared describe-groups editor emits the full map; store it + autosave. */
  protected onGroupsChange(groups: GroupMap): void {
    this.groupRows.set(groups);
    this.scheduleSave();
  }

  /** The 5 groups as filled [{label,value}] arrays — written to attributes on save. */
  private filledGroups(): Record<string, { label: string; value: string }[]> {
    const out: Record<string, { label: string; value: string }[]> = {};
    for (const { key } of this.GROUP_DEF) out[key] = this.filledFor(key);
    return out;
  }

  /** rawAttributes minus the keys the editors rewrite (legacy `dimensions`, the 5
   *  groups, `options`, `price_tiers`) — keeps _source + anything else untouched. */
  private strippedRawAttributes(): Record<string, unknown> {
    const { dimensions: _legacy, specifications: _s, features: _f, style: _st,
      measurements: _m, materials: _mt, options: _o, price_tiers: _pt, variants: _v, size: _sz, packages: _pk, packages_meta: _pm, capacity: _cap, ...rest } = this.rawAttributes();
    void _legacy; void _s; void _f; void _st; void _m; void _mt; void _o; void _pt; void _v; void _sz; void _pk; void _pm; void _cap;
    return rest;
  }

  /** Current persisted approval status — drives the status pill. A new product
   *  is a draft until first saved. */
  protected readonly currentStatus = computed(() => this.itemRes.value()?.approval_status ?? 'draft');
  /** Approved items are locked from editing (owner duplicates to change). */
  protected readonly isApproved = computed(() => this.currentStatus() === 'approved');

  /** When the current status was last set (best proxy = the row's updated_at,
   *  else created_at). Null for an unsaved product. */
  protected readonly statusAt = computed(() => {
    const item = this.itemRes.value();
    const iso = item?.updated_at ?? item?.created_at;
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  });

  protected readonly heroTitle = computed(() =>
    // Any EXISTING item (edit / view / approved / moderate) shows its own name — the
    // status is carried by the subtitle + pill, not the title. Only the role label
    // stands in while the form is still loading (name empty). Create = 'Add product'.
    this.isEdit || this.isViewer()
      ? (this.form().name?.trim() || (this.isModerator() ? 'Review product' : 'Product'))
      : 'Add product'
  );
  protected readonly heroSubtitle = computed(() =>
    this.isModerator() ? 'Approve or reject this submission.'
    : this.isApproved() ? 'Approved — duplicate to make changes.'
    : this.isViewer() ? 'Product details.'
    : this.isEdit ? 'Update your product details.'
    : 'Add a product to your store.'
  );
  /** Standard back: reads "Back" + sticky history-back (returns to wherever they
   *  came from), with a sensible fallback href when there's no history to pop —
   *  marketplace for moderators/viewers, the store for suppliers. */
  protected readonly heroBack = computed(() => ({
    label: 'Back',
    href: this.isModerator() || this.isViewer() ? '/marketplace' : '/store',
    history: true,
  }));

  /** Currency suffix for the cost labels — the item's currency (defaults to the
   *  supplier's org currency server-side; GBP until a saved value loads). */
  protected readonly currencySuffix = computed(() => {
    const c = this.itemRes.value()?.currency ?? 'GBP';
    const sym = c === 'GBP' ? '£' : c === 'USD' ? '$' : c === 'EUR' ? '€' : c;
    return ` (${sym})`;
  });

  private readonly categoriesRes = this.api.getResource<CategoryInfo[]>('/api/marketplace/categories');
  protected readonly categoryOptions = computed<EditFieldOption[]>(() => {
    // Hire/Rent wording follows the market: "… - Hire" shows as "… - Rent" in $ markets (Liam 2026-12-03).
    const cur = this.itemRes.value()?.currency ?? 'GBP';
    return (this.categoriesRes.value() ?? []).map((c) => ({ label: localizeHireRent(c.name, cur), value: c.id }));
  });

  // pV2-STORE-TAXONOMY-01 — manual Classify: cascade under the chosen Category.
  // subL2 = the picked subcategory, subL3 = the picked sub-subcategory (shown only
  // when subL2 has children). The DEEPEST pick becomes form.subcategory_id.
  protected readonly subL2 = signal('');
  protected readonly subL3 = signal('');
  protected readonly subL2Options = signal<EditFieldOption[]>([]);
  protected readonly subL3Options = signal<EditFieldOption[]>([]);

  /** Collapsible sections — all minimised by default except Primary Information +
   *  Images (Liam). A key in the set is COLLAPSED. */
  // All sections expanded by default (Liam 2026-11-24) — empty collapsed set.
  protected readonly collapsed = signal<Set<string>>(new Set());
  protected sectionOpen(key: string): boolean { return !this.collapsed().has(key); }
  protected toggleSection(key: string): void {
    const next = new Set(this.collapsed());
    next.has(key) ? next.delete(key) : next.add(key);
    this.collapsed.set(next);
  }
  private async childOptions(parentId: string): Promise<EditFieldOption[]> {
    if (!parentId) return [];
    try {
      const kids = await firstValueFrom(this.api.get<CategoryInfo[]>(`/api/marketplace/categories/${parentId}/subcategories`));
      return kids.map((c) => ({ label: c.name, value: c.id }));
    } catch { return []; }
  }
  /** Rebuild the Category ▸ Subcategory ▸ Sub-subcategory cascade from the single
   *  saved category_id at any depth (0015). Fetches the node's ancestor path
   *  (root→leaf) and sets the top Category + each cascade level so the saved
   *  classification shows on reopen — without this a deep node loaded BLANK because
   *  the top dropdown only lists top-level nodes (a sub-level id matched nothing).
   *  form.category_id = top-level ancestor; form.subcategory_id = the deepest node. */
  private async initCascadeFromLeaf(leafId: string): Promise<void> {
    this.subL2.set(''); this.subL3.set(''); this.subL2Options.set([]); this.subL3Options.set([]);
    if (!leafId) { this.patch({ category_id: '', subcategory_id: '' }); return; }
    let path: CategoryInfo[] = [];
    try {
      path = await firstValueFrom(this.api.get<CategoryInfo[]>(`/api/marketplace/categories/${leafId}/path`));
    } catch { path = []; }
    if (!path.length) {
      // Path unavailable → treat the saved id as a top-level pick (best effort).
      this.patch({ category_id: leafId, subcategory_id: '' });
      this.subL2Options.set(await this.childOptions(leafId));
      return;
    }
    const top = path[0];
    const leaf = path[path.length - 1];
    this.patch({ category_id: top.id, subcategory_id: path.length > 1 ? leaf.id : '' });
    this.subL2Options.set(await this.childOptions(top.id));
    if (path.length > 1) {
      this.subL2.set(path[1].id);
      this.subL3Options.set(await this.childOptions(path[1].id));
    }
    if (path.length > 2) this.subL3.set(path[2].id);
  }
  /** Category changed (top field): reset the cascade + reload its subcategories. */
  protected async onCategory(categoryId: string): Promise<void> {
    this.patch({ category_id: categoryId, subcategory_id: '' });
    this.subL2.set(''); this.subL3.set(''); this.subL3Options.set([]);
    this.subL2Options.set(await this.childOptions(categoryId));
    this.sellPrimariesExpanded.set(false); // fresh collapse state per category pick
    this.applyCategoryPreset(categoryId);
  }
  /** Category-type preset (Liam 2026-12-03): picking a category whose categories.type maps to
   *  a sell-mode defaults the item to it — a PRESET, the supplier can still change it. Venue is
   *  the only unique one today (type='venue' → the Venue primary / Single Space). Only fires when
   *  the item isn't already on that mode, so re-picking the category doesn't thrash. */
  private applyCategoryPreset(categoryId: string): void {
    // Fold the raw type so Rent/Hire (and any casing) resolve the same (Liam 2026-12-03).
    const type = canonicalCategoryType((this.categoriesRes.value() ?? []).find((c) => c.id === categoryId)?.type);
    if (type === 'venue' && this.activePrimary() !== 'venue') {
      const venue = this.sellPrimaries.find((p) => p.key === 'venue');
      if (venue) this.selectPrimary(venue);
    }
    // Hire/Rent: things are rented per time, so default the unit to time (Liam 2026-12-04). Only
    // when the item has no unit yet — never stomp a supplier's own pick on a re-select.
    if (type === 'hire' && !this.form().unit) {
      this.patch({ unit: 'time', time_unit: this.form().time_unit || 'day' });
    }
    // Buy/Sell: products are sold per item, so default the unit to each (Liam 2026-12-04).
    if (type === 'buy' && !this.form().unit) {
      this.patch({ unit: 'each' });
    }
    // Catering: priced per head, so default the unit to per guest (Liam 2026-12-04).
    if (type === 'catering' && !this.form().unit) {
      this.patch({ unit: 'per_guest' });
    }
    // Service / Staffing (crews): day/person rates, so default the unit to Time (per day).
    if ((type === 'service' || type === 'staffing') && !this.form().unit) {
      this.patch({ unit: 'time', time_unit: this.form().time_unit || 'day' });
    }
    // Set Build: a task/build is priced as one deliverable (its estimate), so default unit to each.
    if (type === 'setbuild' && !this.form().unit) {
      this.patch({ unit: 'each' });
    }
  }
  protected async onSubL2(id: string): Promise<void> {
    this.subL2.set(id); this.subL3.set(''); this.subL3Options.set([]);
    this.patch({ subcategory_id: id || '' }); // deepest pick so far
    if (id) this.subL3Options.set(await this.childOptions(id));
  }
  protected onSubL3(id: string): void {
    this.subL3.set(id);
    this.patch({ subcategory_id: id || this.subL2() || '' });
  }

  private readonly unitsRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/item_unit/values');
  // Dropdown shows the unit TYPE only — strip the "(serves N)" template suffix so
  // 'platter' reads "Package", not "Package (serves N)" (Liam 2026-11-24). Surfaces
  // that fill the N (quick view / inbox) use unitServesLabel and are unaffected.
  protected readonly unitOptions = computed<EditFieldOption[]>(() => (this.unitsRes.value() ?? []).map((u) => ({ label: u.label.replace(/\s*\(.*\)\s*$/, '').trim() || u.code, value: u.code })));

  // v0.2.0 unit-driven reveals (item_unit.meta.needs): time → time_unit picker,
  // size → size picker. Both ballpark codelists; lists admin-editable in Settings.
  private readonly timeUnitsRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/time_unit/values');
  protected readonly timeUnitOptions = computed<EditFieldOption[]>(() => (this.timeUnitsRes.value() ?? []).map((u) => ({ label: u.label, value: u.code })));
  private readonly sizesRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/size/values');
  protected readonly sizeOptions = computed<EditFieldOption[]>(() => (this.sizesRes.value() ?? []).map((u) => ({ label: u.label, value: u.code })));

  // pV2-STORE-WHATS-HOT-01 — item quality/merchandising tier (tier codelist:
  // budget…luxury + bronze/silver/gold). '—' clears it (tier is optional).
  private readonly tiersRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/tier/values');
  protected readonly tierOptions = computed<EditFieldOption[]>(() => [
    { label: '—', value: '' },
    ...(this.tiersRes.value() ?? []).map((t) => ({ label: t.label, value: t.code })),
  ]);

  /** Max gallery images per item (incl. the cover) — admin-editable via the
   *  item_media_limits reference codelist (value code='max_images'; its label is
   *  the number). Clamped to the server contract (≤20); falls back to 8. The
   *  gallery reveals rows of 4, so 8 = two lines. */
  private readonly mediaLimitsRes = this.api.getResource<{ code: string; label: string }[]>('/api/codelists/item_media_limits/values');
  protected readonly maxImages = computed<number>(() => {
    const n = parseInt((this.mediaLimitsRes.value() ?? []).find((v) => v.code === 'max_images')?.label ?? '', 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 20) : 8;
  });

  /** Free-text tag editor state (items.tags). The "What's Hot" quick toggle + the
   *  add-input write here; save persists via buildBody. */
  protected readonly tagInput = signal('');
  protected readonly WHATS_HOT = WHATS_HOT;
  protected readonly hasWhatsHot = computed(() => this.form().tags.includes(WHATS_HOT));
  protected addTag(raw: string): void {
    const t = raw.trim();
    if (!t) return;
    if (!this.form().tags.some((x) => x.toLowerCase() === t.toLowerCase())) {
      this.patch({ tags: [...this.form().tags, t] });
    }
    this.tagInput.set('');
  }
  protected removeTag(tag: string): void {
    this.patch({ tags: this.form().tags.filter((t) => t !== tag) });
  }
  protected toggleWhatsHot(): void {
    this.hasWhatsHot() ? this.removeTag(WHATS_HOT) : this.addTag(WHATS_HOT);
  }

  /** How install_cost applies (fixed set — not a codelist). */
  protected readonly installUnitOptions: EditFieldOption[] = [
    { label: 'Per item (× quantity)', value: 'per_item' },
    { label: 'Per order (one-off)', value: 'per_order' },
    { label: 'Percentage of cost', value: 'percentage' },
  ];

  protected readonly itemRes = resource({
    params: () => this.itemId ?? undefined,
    loader: async ({ params }) => {
      // Read path by mode: moderator → admin, viewer → public, owner → own.
      // Mode is read here (NOT in params) on purpose — it's stable for the
      // page's lifetime (role/org switch reloads; ?view re-navigates), so it's
      // intentionally not a reactive dep.
      const item = await firstValueFrom(
        this.targetOrgId ? this.store.getForOrg(this.targetOrgId, params)
        : this.isModerator() ? this.store.getForReview(params)
        : this.isViewer() ? this.store.getPublic(params)
        : this.store.get(params)
      );
      const base = item.base_price != null ? Number(item.base_price) : null;
      const install = item.install_cost != null ? Number(item.install_cost) : null;
      this.form.set({
        name: item.name ?? '',
        // ONE category_id at any depth — the cascade is rebuilt from the saved node's
        // ancestor path by initCascadeFromLeaf() below (which patches these two).
        category_id: '',
        subcategory_id: '',
        unit: item.unit ?? '',
        serves: item.serves != null ? String(item.serves) : '',
        time_unit: item.time_unit ?? '',
        size: ((item.attributes as Record<string, unknown> | null)?.['size'] as string) ?? '',
        capacity: (() => { const c = (item.attributes as Record<string, unknown> | null)?.['capacity']; return c == null ? '' : String(c); })(),
        base_price: base != null ? String(base) : '',
        install_cost: install != null ? String(install) : '',
        install_unit: item.install_unit ?? '',
        install_description: item.install_description ?? '',
        location_coverage: '',
        lead_time_days: item.lead_time_days != null ? String(item.lead_time_days) : '',
        description: item.description ?? '',
        tier: item.tier ?? '',
        tags: Array.isArray(item.tags) ? [...item.tags] : [],
      });
      await this.initCascadeFromLeaf(item.category_id ?? '');
      this.imageUrl.set(item.image_url ?? null);
      this.images.set(item.images ?? []);
      // pV2-STORE-ITEM-MEASURE-VOLUME-01 — hydrate the attributes editors.
      const attrs = (item.attributes ?? {}) as Record<string, unknown>;
      this.rawAttributes.set(attrs);
      // pV2-STORE-ATTRIBUTE-GROUPS-01 — hydrate all 5 group editors. Measurements
      // REPLACES the legacy `dimensions` key — alias it so pre-migration items
      // still show (never "No dimensions" for extracted data).
      const nextGroups: Record<string, { label: string; value: string }[]> = {
        specifications: [], features: [], style: [], measurements: [], materials: [],
      };
      for (const { key } of this.GROUP_DEF) {
        let src = Array.isArray(attrs[key]) ? attrs[key] : [];
        if (key === 'measurements' && !src.length && Array.isArray(attrs['dimensions'])) src = attrs['dimensions'];
        nextGroups[key] = (src as { label?: string; value?: string }[]).map((d) => ({ label: d?.label ?? '', value: d?.value ?? '' }));
      }
      this.groupRows.set(nextGroups);
      const tiers = Array.isArray(attrs['price_tiers']) ? (attrs['price_tiers'] as { min?: number; max?: number | null; price?: number }[]) : [];
      this.priceTiers.set(tiers.map((t) => ({
        min: t.min == null ? '' : String(t.min),
        max: t.max == null ? '' : String(t.max),
        price: t.price == null ? '' : String(t.price),
      })));
      // pV2-STORE-VARIANTS-UPCHARGE-01 — hydrate the variant matrix (upcharge shape;
      // legacy combos normalised to per-value upcharges).
      this.variantsState.set(normalizeVariants(attrs['variants']));
      // pV2-STORE-VARIANT-CHILDREN-01 — PREFER real variant child items (type='variant').
      // Fall back to the transitional attributes.packages JSON when an item has no child
      // rows yet (existing items; Liam migrates those himself). Owner edit path only — the
      // moderator/viewer/admin-org reads use the marketplace projection, not this endpoint.
      let kids: VariantRow[] = [];
      if (!this.targetOrgId && !this.isModerator() && !this.isViewer()) {
        try { kids = await firstValueFrom(this.store.getVariants(params)); } catch { kids = []; }
      }
      this.hadChildRows.set(kids.length > 0);
      if (kids.length) {
        this.packages.set(kids.map((v) => this.childToPackageRow(v)));
      } else {
        const pkgs = Array.isArray(attrs['packages']) ? (attrs['packages'] as Record<string, unknown>[]) : [];
        this.packages.set(pkgs.map((p) => ({
          name: typeof p['name'] === 'string' ? p['name'] : '',
          description: typeof p['description'] === 'string' ? p['description'] : '',
          cost: p['cost'] == null ? '' : String(p['cost']),
          qty: p['qty'] == null ? '1' : String(p['qty']),
          lock: p['lock'] === true,
          leadTime: '',
          groups: {},
          unit: typeof p['unit'] === 'string' ? p['unit'] : '',
          serves: p['serves'] == null ? '' : String(p['serves']),
          capacity: p['capacity'] == null ? '' : String(p['capacity']),
          timeUnit: typeof p['timeUnit'] === 'string' ? p['timeUnit'] : (typeof p['time_unit'] === 'string' ? p['time_unit'] : ''),
          size: typeof p['size'] === 'string' ? p['size'] : '',
          images: Array.isArray(p['images']) ? (p['images'] as GalleryImage[]) : [],
          color: typeof p['color'] === 'string' ? p['color'] : '',
        })));
      }
      // pV2-ADDONS-01 — load add-on child rows (type='addon'), same owner path.
      let addonKids: VariantRow[] = [];
      if (!this.targetOrgId && !this.isModerator() && !this.isViewer()) {
        try { addonKids = await firstValueFrom(this.store.getAddons(params)); } catch { addonKids = []; }
      }
      this.hadAddonRows.set(addonKids.length > 0);
      this.addons.set(addonKids.map((v) => this.childToPackageRow(v)));
      // pV2-STORE-BUNDLE-01 — load bundle-part child rows (type='bundle'), SEPARATE from add-ons.
      let bundleKids: VariantRow[] = [];
      if (!this.targetOrgId && !this.isModerator() && !this.isViewer()) {
        try { bundleKids = await firstValueFrom(this.store.getBundleParts(params)); } catch { bundleKids = []; }
      }
      this.hadBundleRows.set(bundleKids.length > 0);
      this.bundleParts.set(bundleKids.map((v) => this.childToPackageRow(v)));
      // pV2-STORE-SPACES-01 — load space/room child rows (type='space'), SEPARATE cart group.
      let spaceKids: VariantRow[] = [];
      if (!this.targetOrgId && !this.isModerator() && !this.isViewer()) {
        try { spaceKids = await firstValueFrom(this.store.getSpaces(params)); } catch { spaceKids = []; }
      }
      this.hadSpaceRows.set(spaceKids.length > 0);
      this.spaces.set(spaceKids.map((v) => this.childToPackageRow(v)));
      const am = (attrs['addons_meta'] ?? {}) as Partial<PackagesMeta>;
      this.addonsMeta.set({
        label: typeof am.label === 'string' && am.label.trim() ? am.label : 'Extra',
        presentation: am.presentation === 'picklist' ? 'picklist' : 'buttons',
        select: am.select === 'one' ? 'one' : 'multi',
        soldAs: '',
      });
      const meta = (attrs['packages_meta'] ?? {}) as Partial<PackagesMeta>;
      const soldAsRaw = meta.soldAs;
      const soldAsOk = ALL_SELL_MODES.includes(soldAsRaw as SellModeCode);
      let soldAsVal: SellModeCode | '' = soldAsOk ? (soldAsRaw as SellModeCode) : '';
      const pricingRaw = meta.pricing;
      let pricingVal: 'uniform' | 'volume' | 'each' | undefined =
        pricingRaw === 'uniform' || pricingRaw === 'volume' || pricingRaw === 'each' ? pricingRaw : undefined;
      // pV2-STORE-PRICING-MODE-01 (Liam 2026-12-04) — 'volume' is no longer a sell mode; it's the
      // orthogonal Pricing model. Map a legacy soldAs='volume' onto the pricing flag: an item with
      // variant rows (e.g. Lush's colours) is a Package priced by volume (colours free, one tier
      // ladder); a plain one is Single priced by volume.
      if (!pricingVal && soldAsVal === 'volume') {
        pricingVal = 'volume';
        soldAsVal = this.packages().length ? 'colours' : 'single';
      }
      this.packagesMeta.set({
        label: typeof meta.label === 'string' && meta.label.trim() ? meta.label : 'Package',
        presentation: meta.presentation === 'picklist' ? 'picklist' : 'buttons',
        select: meta.select === 'multi' ? 'multi' : 'one',
        soldAs: soldAsVal,
        pricing: pricingVal,
      });
      // A BUNDLE never carries package/variant rows. A legacy item switched from a package style
      // into bundle before the clear-on-switch fix can still hold stale variants (Bronze/Silver/Gold);
      // drop them so they don't show in the quick-view / cost build-up. The next save deletes the
      // server-side variant children via persistChildren(empty) (Liam 2026-12-03). Scoped to bundle,
      // so volume's legitimate colour variants are untouched.
      if (soldAsOk && (soldAsRaw as SellModeCode) === 'bundle') {
        this.packages.set([]);
      }
      return item;
    },
  });

  protected readonly loading = computed(() => this.isEdit && this.itemRes.isLoading());

  /** pV2-STORE-ITEM-INDEX-VIEW-01 — read-only classification. Breadcrumb
   *  "{category} › {subcategory}" (or just the subcat), null when unclassified. */
  protected readonly subcategoryLabel = computed(() => {
    const item = this.itemRes.value();
    if (!item?.subcategory_name) return null;
    return item.category_name ? `${item.category_name} › ${item.subcategory_name}` : item.subcategory_name;
  });
  /** Structured dimension tags grouped by dimension (colour/material/…). */
  protected readonly classificationTags = computed(() => {
    const groups = new Map<string, string[]>();
    for (const t of this.itemRes.value()?.item_tags ?? []) {
      // Collections + merchandising (What's Hot) have their OWN sections — don't repeat
      // them under "Auto tags" (which is the classifier's colour/material/style dims).
      if (t.dimension === 'collection' || t.dimension === 'merchandising') continue;
      if (!groups.has(t.dimension)) groups.set(t.dimension, []);
      groups.get(t.dimension)!.push(t.label);
    }
    return [...groups.entries()].map(([dimension, labels]) => ({ dimension, labels }));
  });

  protected patch(p: Partial<ItemForm>): void {
    this.form.update((f) => ({ ...f, ...p }));
    this.scheduleSave();
  }

  // ── Volume pricing + Options — preview cards + inline tier editor ───
  protected readonly filledTiers = computed(() => this.priceTiers().filter((t) => String(t.price).trim() !== ''));

  // Volume tiers — edited inline on the Volume pricing tab (Liam 2026-12-03, was a dialog):
  // mutate priceTiers directly and autosave, same as the rest of the editor.
  protected addTier(): void { this.priceTiers.update((d) => [...d, { min: '', max: '', price: '' }]); this.scheduleSave(); }
  protected removeTier(i: number): void { this.priceTiers.update((d) => d.filter((_, x) => x !== i)); this.scheduleSave(); }

  // ── Child lists (packages / add-ons / bundle parts) — ONE set of operations over a
  //    (list, selection) signal pair; each grid in the template wires its own signals in,
  //    exactly like onChildReorder. Factored from the per-list handlers (pV2-STORE-BUNDLE-01,
  //    2026-11-30). Packages are type='variant' rows, add-ons type='addon', bundle type='bundle'
  //    — the row shape + editing are identical; only the list + persist target differ. ──
  /** A fresh, empty child row (spaces packages pass unit='capacity'). */
  private blankChildRow(unit = ''): PackageRow {
    return { name: '', description: '', cost: '', qty: '1', lock: false, leadTime: '', groups: {}, unit, serves: '', capacity: '', timeUnit: '', size: '', images: [], color: '' };
  }
  protected addChild(rows: WritableSignal<PackageRow[]>, sel: WritableSignal<number>, unit = '', lock = false): void {
    // New bundle parts inherit the Fixed/À la carte lock default, so a Fixed-Price set menu locks
    // every part — present and newly added (Liam 2026-12-03).
    rows.update((l) => [...l, { ...this.blankChildRow(unit), lock }]);
    sel.set(rows().length - 1); // edit the new one
    this.scheduleSave();
  }
  /** A catalogue item (+ variant) was picked: fold it into the grid as a row seeded from the
   *  item (name/cost/unit/image snapshot) + back-linked via source_item_id/variant_id
   *  (pV2-ADDONS-BUNDLE-REF-01). Qty comes from the picker; `lock` inherits the Fixed/À la carte
   *  default for bundle parts, reprice set in the grid after. */
  protected onPickChild(rows: WritableSignal<PackageRow[]>, sel: WritableSignal<number>, p: BundlePartPick, lock = false): void {
    rows.update((l) => [...l, {
      ...this.blankChildRow(p.unit), lock,
      name: p.name, cost: p.cost, qty: p.qty || '1', serves: p.serves, timeUnit: p.timeUnit,
      images: p.images, color: p.color, sourceItemId: p.sourceItemId, variantId: p.variantId,
    }]);
    sel.set(rows().length - 1);
    this.scheduleSave();
  }
  protected removeChild(rows: WritableSignal<PackageRow[]>, sel: WritableSignal<number>, i: number): void {
    rows.update((l) => l.filter((_, x) => x !== i));
    sel.set(Math.max(0, Math.min(sel(), rows().length - 1)));
    this.scheduleSave();
  }
  protected patchChild(rows: WritableSignal<PackageRow[]>, i: number, key: keyof PackageRow, val: string): void {
    rows.update((l) => l.map((r, x) => (x === i ? { ...r, [key]: key === 'lock' ? val === 'true' : val } : r)));
    this.scheduleSave();
  }
  /** The selected row's describe-groups changed (per-part Details) — store the map + autosave. */
  protected patchChildGroups(rows: WritableSignal<PackageRow[]>, i: number, groups: GroupMap): void {
    rows.update((l) => l.map((r, x) => (x === i ? { ...r, groups } : r)));
    this.scheduleSave();
  }

  /** Drag-to-reorder a child list (variants or add-ons) — the editor emits {from,to}; we
   *  move the row, keep it selected, and save (sort_order is written server-side so the
   *  buyer/card/drill order matches). Shared by both tabs (pV2-STORE-VARIANT-CHILDREN-01). */
  protected onChildReorder(rows: WritableSignal<PackageRow[]>, sel: WritableSignal<number>, e: { from: number; to: number }): void {
    rows.update((list) => {
      const next = [...list];
      const [moved] = next.splice(e.from, 1);
      next.splice(e.to, 0, moved);
      return next;
    });
    sel.set(e.to);
    this.scheduleSave();
  }
  protected patchTier(i: number, key: 'min' | 'max' | 'price', val: string): void {
    this.priceTiers.update((d) => d.map((r, x) => (x === i ? { ...r, [key]: val } : r)));
    this.scheduleSave();
  }

  /** Make `url` the cover: mark it is_hero, move it to the FRONT, and clear the
   *  flag on the rest. images[] is the ONLY persisted store (0015 dropped the
   *  image_url column — the cover rides as is_hero, else images[0], derived
   *  server-side). A url not already in the gallery (picked via the Main Image
   *  drawer) is prepended; focal/attribution are preserved when supplied. */
  private promoteHero(img: Partial<GalleryImage> & { url: string }): void {
    const rest = this.images().filter((i) => i.url !== img.url).map((i) => ({ ...i, is_hero: false }));
    const existing = this.images().find((i) => i.url === img.url);
    const hero: GalleryImage = existing
      ? { ...existing, is_hero: true }
      : { url: img.url, focalX: img.focalX ?? 50, focalY: img.focalY ?? 50, attribution: img.attribution, is_hero: true };
    this.images.set([hero, ...rest]);
    this.imageUrl.set(img.url);
  }

  protected onPickImage(r: PickerResult): void {
    if (r.type === 'image') this.promoteHero(r);
    this.imageDrawer.set(false);
    this.scheduleSave();
  }
  // pV2-STORE-PACKAGES-01 — the variant's own gallery (standard app-image-gallery).
  protected packageCoverUrl(p: PackageRow): string | null {
    return p.images.find((i) => i.is_hero)?.url ?? p.images[0]?.url ?? null;
  }
  /** Shared core — write child row `i`'s images + save (variants AND add-ons). */
  private patchChildImages(rows: WritableSignal<PackageRow[]>, i: number, images: GalleryImage[]): void {
    rows.update((list) => list.map((r, x) => (x === i ? { ...r, images } : r)));
    this.scheduleSave();
  }
  private patchPackageImages(images: GalleryImage[]): void { this.patchChildImages(this.packages, this.selectedPackage(), images); }
  private patchAddonImages(images: GalleryImage[]): void { this.patchChildImages(this.addons, this.selectedAddon(), images); }
  protected onPackageImagesChange(imgs: GalleryImage[]): void {
    // Cover = first (mirrors the main gallery: position 0 is the hero).
    this.patchPackageImages(imgs.map((img, idx) => ({ ...img, is_hero: idx === 0 })));
  }
  protected onPackageSetCover(img: GalleryImage): void {
    const cur = this.selectedPackageRow()?.images ?? [];
    const rest = cur.filter((i) => i.url !== img.url).map((i) => ({ ...i, is_hero: false }));
    this.patchPackageImages([{ ...img, is_hero: true }, ...rest]);
  }
  protected onAddonImagesChange(imgs: GalleryImage[]): void {
    this.patchAddonImages(imgs.map((img, idx) => ({ ...img, is_hero: idx === 0 })));
  }
  protected onAddonSetCover(img: GalleryImage): void {
    const cur = this.selectedAddonRow()?.images ?? [];
    const rest = cur.filter((i) => i.url !== img.url).map((i) => ({ ...i, is_hero: false }));
    this.patchAddonImages([{ ...img, is_hero: true }, ...rest]);
  }
  // Generic image handlers over any (rows, sel) pair — so bundle parts + spaces share the SAME
  // drawer image section as variants/add-ons (Liam 2026-12-03), no per-list copies.
  protected onChildImagesChange(rows: WritableSignal<PackageRow[]>, sel: WritableSignal<number>, imgs: GalleryImage[]): void {
    this.patchChildImages(rows, sel(), imgs.map((img, idx) => ({ ...img, is_hero: idx === 0 })));
  }
  protected onChildSetCover(rows: WritableSignal<PackageRow[]>, sel: WritableSignal<number>, img: GalleryImage): void {
    const cur = rows()[sel()]?.images ?? [];
    const rest = cur.filter((i) => i.url !== img.url).map((i) => ({ ...i, is_hero: false }));
    this.patchChildImages(rows, sel(), [{ ...img, is_hero: true }, ...rest]);
  }
  protected onRemoveImage(): void {
    // Drop the current cover from the gallery; the next image (if any) becomes
    // the cover (is_hero on the new first entry).
    const url = this.imageUrl();
    const rest = this.images().filter((i) => i.url !== url).map((i, idx) => ({ ...i, is_hero: idx === 0 }));
    this.images.set(rest);
    this.imageUrl.set(rest.length ? rest[0].url : null);
    this.imageDrawer.set(false);
    this.scheduleSave();
  }
  protected onSetPrimary(img: GalleryImage): void {
    this.promoteHero(img);
    this.scheduleSave();
  }
  /** Gallery images changed (add / remove / drag-reorder) — persist. The item
   *  cover is the FIRST image (0015): keep is_hero + the Main Image banner synced
   *  to position 0, so dragging an image to the front makes it the cover. */
  protected onImagesChange(imgs: GalleryImage[]): void {
    const next = imgs.map((img, idx) => ({ ...img, is_hero: idx === 0 }));
    this.images.set(next);
    this.imageUrl.set(next[0]?.url ?? null);
    this.scheduleSave();
  }

  protected save(status: 'draft' | 'pending'): Promise<void> {
    return this.persist(status, status === 'pending' ? 'Submitted for approval.' : 'Draft saved.');
  }

  /** Owner edits an already-approved item — field changes persist and it stays
   *  live (photos are locked separately). */
  protected saveApproved(): Promise<void> {
    return this.persist('approved', 'Changes saved.');
  }

  /** Supplier withdraws a pending submission — reverts the item to draft so the
   *  approval queue no longer holds it (the Submit button becomes this). */
  protected cancelRequest(): Promise<void> {
    return this.persist('draft', 'Approval request cancelled.');
  }

  /** Cancel out of the view (read-only) page — back where they came from. */
  protected cancel(): void {
    void this.router.navigateByUrl(this.heroBack().href);
  }

  /** The full write body from the form + attribute editors. `status` drives
   *  approval_status (omitted for 'approved' — the server keeps it live). */
  private buildBody(status: 'draft' | 'pending' | 'approved'): StoreItemWrite {
    const f = this.form();
    return {
      name: f.name.trim(),
      // ONE home category at any depth (0015): the DEEPEST pick wins; when the
      // cascade is untouched this falls back to the item's preserved category_id.
      category_id: f.subcategory_id || f.category_id,
      unit: f.unit || null,
      serves: f.unit === 'platter' && f.serves !== '' ? Number(f.serves) : null,
      time_unit: f.unit === 'time' && f.time_unit !== '' ? f.time_unit : null,
      description: f.description.trim() || null,
      base_price: f.base_price === '' ? null : Number(f.base_price),
      install_cost: f.install_cost === '' ? null : Number(f.install_cost),
      install_unit: f.install_unit || null,
      install_description: f.install_description.trim() || null,
      lead_time_days: f.lead_time_days === '' ? null : Number(f.lead_time_days),
      tier: f.tier || null,
      tags: f.tags,
      image_url: this.imageUrl(),
      images: this.images(),
      attributes: {
        ...this.strippedRawAttributes(),
        ...this.filledGroups(),
        price_tiers: this.priceTiers()
          .filter((t) => String(t.price).trim() !== '')
          .map((t) => ({ min: t.min === '' ? 0 : Number(t.min), max: t.max === '' ? null : Number(t.max), price: Number(t.price) })),
        // pV2-STORE-VARIANTS-EDIT-01 — write the matrix only when present, so
        // non-variant items keep a clean attributes bag (no empty `variants` key).
        ...(this.variantsState() ? { variants: this.variantsState() } : {}),
        // pV2-STORE-PACKAGES-01 — transitional store; only named rows persist.
        // Next step writes each as a type='variant' child item (parent_item_id).
        ...(this.packages().some((p) => p.name.trim() !== '')
          ? {
              packages: this.packages()
                .filter((p) => p.name.trim() !== '')
                .map((p) => ({
                  name: p.name.trim(),
                  description: p.description.trim(),
                  cost: p.cost === '' ? null : Number(p.cost),
                  unit: p.unit || null,
                  serves: p.serves === '' ? null : Number(p.serves),
                  capacity: p.capacity === '' ? null : Number(p.capacity),
                  images: p.images,
                  color: p.color || null,
                })),
              packages_meta: this.packagesMeta(),
            }
          // A bundle (and any mode whose parts aren't package rows) has NO packages but still
          // needs its sell-mode persisted — else soldAs is lost and the item reopens as 'single'
          // and the bundle cart never auto-includes (pV2-ADDONS-02). Write packages_meta alone.
          : this.packagesMeta().soldAs
            ? { packages_meta: this.packagesMeta() }
            : {}),
        // pV2-ADDONS-01 — the add-on group config (label + presentation + selection), so
        // the buyer quick-view renders add-ons with the supplier's wording.
        ...(this.addons().some((a) => a.name.trim() !== '') ? { addons_meta: this.addonsMeta() } : {}),
        // v0.2.0 unit-driven: size is a descriptive label living in attributes
        // (never a column — item_unit.meta.needs = 'size'). Only when unit = size.
        ...(f.unit === 'size' && f.size ? { size: f.size } : {}),
        // pV2-STORE-PACKAGES-01 — max capacity (guests) lives in attributes (like size),
        // never a column. Only when unit = capacity.
        ...(f.unit === 'capacity' && f.capacity !== '' ? { capacity: Number(f.capacity) } : {}),
      },
      ...(status === 'approved' ? {} : { approval_status: status }),
    };
  }

  private async persist(status: 'draft' | 'pending' | 'approved', successMsg: string): Promise<void> {
    const f = this.form();
    if (!f.name.trim()) {
      this.toast.add({ severity: 'warn', summary: 'Product Name is required', life: 3000 });
      return;
    }
    if (!f.category_id) {
      this.toast.add({ severity: 'warn', summary: 'Pick a category', life: 3000 });
      return;
    }
    // Cancel any PENDING autosave, then wait out any RUNNING one so its minted id is
    // visible here — otherwise this save reads a null id and CREATES a second row
    // (duplicate-name violation). The in-flight autosave sets createdId before it clears
    // the lock, so effectiveId() is correct once we're through.
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    for (let i = 0; i < 100 && this.saveBusy; i++) await new Promise((r) => setTimeout(r, 50));
    const body = this.buildBody(status);
    this.saving.set(true);
    this.saveBusy = true;
    const id = this.effectiveId();
    try {
      let savedId = id;
      if (this.targetOrgId) {
        if (id) await firstValueFrom(this.store.updateForOrg(this.targetOrgId, id, body));
        else await firstValueFrom(this.store.createForOrg(this.targetOrgId, body));
      } else if (id) {
        await firstValueFrom(this.store.update(id, body));
      } else {
        const saved = await firstValueFrom(this.store.create(body));
        savedId = saved.id;
      }
      // pV2-STORE-VARIANT-CHILDREN-01 / pV2-ADDONS-01 — persist variants + add-ons as child
      // items (owner path).
      if (savedId && !this.targetOrgId) { await this.persistVariants(savedId); await this.persistAddons(savedId); await this.persistBundleParts(savedId); await this.persistSpaces(savedId); }
      // Mint the id locally too, so a later autosave UPDATEs instead of re-creating.
      if (!id && savedId) this.createdId.set(savedId);
      this.toast.add({ severity: 'success', summary: successMsg, life: 3000 });
      if (this.targetOrgId) {
        void this.router.navigate(['/suppliers', this.targetOrgId], { queryParams: { tab: 'store' } });
      } else {
        const orgId = this.auth.user()?.activeOrgId;
        void this.router.navigate(orgId ? ['/suppliers', orgId] : ['/store']);
      }
    } catch (e) {
      // A unique-name clash (items_org_name_uidx) is a user-actionable case, not a
      // generic failure — name it so they can rename instead of retrying blindly.
      const err = e as { status?: number; error?: { error?: string } } | null;
      const dup = err?.status === 409 && err?.error?.error === 'name_taken'
        || /items_org_name_uidx|duplicate key|name_taken/i.test(`${errorDetail(e)} ${JSON.stringify(e ?? '')}`);
      this.toast.add(dup
        ? { severity: 'warn', summary: 'That name is already taken', detail: `You already have an item called “${f.name.trim()}”. Give this one a different name to save.`, life: 6000 }
        : { severity: 'error', summary: "Couldn't save — please try again.", detail: errorDetail(e), life: 5000 });
    } finally {
      this.saving.set(false);
      this.saveBusy = false;
    }
  }

  // ── Save-on-blur (existing items) — the shared "Details saved" pill, like the
  //    profile pages. Keeps the item's CURRENT status (never auto-submits). New
  //    items (no id) fall back to the explicit Create/Submit buttons. ───────────
  protected readonly saveState = signal<SaveState>('idle');
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** One-save-at-a-time lock shared by autosave + the explicit Save/Submit path, so a
   *  create can never overlap another create (the duplicate-name race). */
  private saveBusy = false;
  /** pV2-STORE-ITEM-AUTOSAVE-CREATE-01 — a NEW item has no route id; the first
   *  autosave (once name + category are set) CREATES it and stashes the minted id
   *  here, so every later save updates it. `effectiveId` is "the id to save against":
   *  the route's item, else the one the first autosave minted. */
  protected readonly createdId = signal<string | null>(null);
  private effectiveId(): string | null { return this.itemId ?? this.createdId(); }
  /** Autosave when the owner/admin is editing and the required fields are present.
   *  New items qualify too — the first save mints the id (create-on-first-valid). */
  private autosaveEligible(): boolean {
    const f = this.form();
    return this.editing() && !this.isModerator() && !this.isViewer()
      && !!f.name.trim() && !!f.category_id;
  }
  /** Debounced trigger — call from any edit handler; collapses rapid edits. */
  protected scheduleSave(): void {
    if (!this.autosaveEligible()) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.autosaveNow(), 700);
  }
  private async autosaveNow(): Promise<void> {
    if (!this.autosaveEligible()) return;
    // Never overlap another save — a second create while the first is in flight both
    // read a null id and insert the same name (duplicate-name violation). The running
    // save sets createdId before releasing, so a dropped tick is already covered.
    if (this.saveBusy) return;
    this.saveBusy = true;
    const id = this.effectiveId();
    const cs = this.currentStatus();
    // New items (no id yet) are born as drafts; existing items keep their status.
    const status: 'draft' | 'pending' | 'approved' = !id ? 'draft' : cs === 'approved' ? 'approved' : cs === 'pending' ? 'pending' : 'draft';
    const body = this.buildBody(status);
    this.saveState.set('saving');
    try {
      if (this.targetOrgId) {
        const saved = id ? await firstValueFrom(this.store.updateForOrg(this.targetOrgId, id, body))
                         : await firstValueFrom(this.store.createForOrg(this.targetOrgId, body));
        if (!id) this.createdId.set(saved.id);
      } else {
        const saved = id ? await firstValueFrom(this.store.update(id, body))
                         : await firstValueFrom(this.store.create(body));
        if (!id) this.createdId.set(saved.id);
      }
      const savedId = id ?? this.createdId();
      if (savedId && !this.targetOrgId) { await this.persistVariants(savedId); await this.persistAddons(savedId); await this.persistBundleParts(savedId); await this.persistSpaces(savedId); }
      this.saveState.set('saved');
    } catch (e) {
      console.warn('[ItemEdit] autosave failed', e);
      this.saveState.set('error');
    } finally {
      this.saveBusy = false;
    }
  }

  // ── pV2-STORE-VARIANT-CHILDREN-01 — variants persist as real child items
  //    (type='variant', parent_item_id). The parent's attributes.packages JSON is
  //    still written by buildBody as a transitional mirror (existing items keep
  //    rendering through it until Liam migrates them); the child rows are the new
  //    source the picker/card prefer. Owner edit path only — admin cross-org variant
  //    endpoints land with that surface. ─────────────────────────────────────────
  /** True once an item is known to carry child variant rows (loaded or saved), so a
   *  later save that empties the table still POSTs [] to reconcile the soft-delete. */
  private readonly hadChildRows = signal(false);

  /** A child list (variants OR add-ons) → the child-item payload (named rows only). */
  private childPayload(rows: WritableSignal<PackageRow[]>): VariantInput[] {
    return rows()
      .filter((p) => p.name.trim() !== '')
      .map((p) => ({
        id: p.id,
        name: p.name.trim(),
        description: p.description.trim() || null,
        cost: p.cost === '' ? null : Number(p.cost),
        qty: p.qty === '' ? null : Number(p.qty),
        lock: !!p.lock,
        leadTime: p.leadTime === '' ? null : Number(p.leadTime),
        groups: this.childFilledGroups(p.groups),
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

  /** A loaded CHILD row (variant or add-on) → the editable table row (carries its id). */
  /** Read a child's describe-groups out of its attributes (the 5 keys → label/value arrays). */
  private childGroups(attrs: VariantRow['attributes']): GroupMap {
    const src = (attrs as Record<string, unknown> | null) ?? {};
    const out: GroupMap = {};
    for (const { key } of GROUP_DEF) {
      const v = src[key];
      out[key] = Array.isArray(v) ? (v as { label?: string; value?: string }[]).map((r) => ({ label: r?.label ?? '', value: r?.value ?? '' })) : [];
    }
    return out;
  }
  /** The child's groups as FILLED arrays (drop blank rows) — written to its attributes on save. */
  private childFilledGroups(groups: GroupMap): Record<string, { label: string; value: string }[]> {
    const out: Record<string, { label: string; value: string }[]> = {};
    for (const { key } of GROUP_DEF) {
      const rows = (groups[key] ?? []).filter((r) => r.label.trim() !== '' || r.value.trim() !== '');
      if (rows.length) out[key] = rows;
    }
    return out;
  }

  private childToPackageRow(v: VariantRow): PackageRow {
    return {
      id: v.id,
      bpin: v.bpin ?? '',
      name: v.name ?? '',
      description: v.description ?? '',
      cost: v.base_price == null ? '' : String(v.base_price),
      qty: v.attributes?.qty == null ? '1' : String(v.attributes.qty),
      lock: v.attributes?.lock === true,
      leadTime: v.lead_time_days == null ? '' : String(v.lead_time_days),
      groups: this.childGroups(v.attributes),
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

  /** Reconcile a child list for the saved parent, then fold the minted ids back so the
   *  next save UPDATEs (never re-inserts). Skips the request for a list that's empty and
   *  never had rows. Shared by variants + add-ons (pV2-STORE-VARIANT-CHILDREN-01). */
  private async persistChildren(
    itemId: string,
    rows: WritableSignal<PackageRow[]>,
    had: WritableSignal<boolean>,
    save: (id: string, payload: VariantInput[]) => Observable<VariantRow[]>,
  ): Promise<void> {
    const payload = this.childPayload(rows);
    if (!payload.length && !had()) return;
    const saved = await firstValueFrom(save(itemId, payload));
    had.set(saved.length > 0);
    const byName = new Map(saved.map((r) => [r.name, r.id] as const));
    rows.update((list) => list.map((p) => {
      const rid = byName.get(p.name.trim());
      return rid && rid !== p.id ? { ...p, id: rid } : p;
    }));
  }
  private persistVariants(itemId: string): Promise<void> {
    return this.persistChildren(itemId, this.packages, this.hadChildRows, (id, p) => this.store.saveVariants(id, p));
  }
  private persistAddons(itemId: string): Promise<void> {
    return this.persistChildren(itemId, this.addons, this.hadAddonRows, (id, p) => this.store.saveAddons(id, p));
  }
  private persistBundleParts(itemId: string): Promise<void> {
    return this.persistChildren(itemId, this.bundleParts, this.hadBundleRows, (id, p) => this.store.saveBundleParts(id, p));
  }
  private persistSpaces(itemId: string): Promise<void> {
    return this.persistChildren(itemId, this.spaces, this.hadSpaceRows, (id, p) => this.store.saveSpaces(id, p));
  }

  /** Ballpark-admin moderation — approve (publish) or reject (hide), then back
   *  to the approval queue. */
  protected async decide(decision: 'approve' | 'reject'): Promise<void> {
    if (!this.itemId) return;
    this.deciding.set(true);
    try {
      await firstValueFrom(this.store.decide(this.itemId, decision));
      this.toast.add({
        severity: 'success',
        summary: decision === 'approve' ? 'Item approved.' : 'Item rejected.',
        life: 3000,
      });
      void this.router.navigate(['/marketplace'], { queryParams: { status: 'pending' } });
    } catch (e) {
      this.toast.add({ severity: 'error', summary: "Couldn't update — please try again.", detail: errorDetail(e), life: 5000 });
    } finally {
      this.deciding.set(false);
    }
  }

  /** Delete this item (owner → own; platform admin → the targeted org). Confirms
   *  first; server soft-deletes + cascades to option children. Then back to the
   *  supplier Shop grid. */
  protected async onDelete(): Promise<void> {
    if (!this.itemId || this.deleting()) return;
    const ok = await this.confirm.ask({
      title: 'Delete this item?',
      message: "It'll be removed from the shop. This can't be undone here.",
      confirmLabel: 'Delete',
      danger: true,
      icon: 'trash-2',
    });
    if (!ok) return;
    this.deleting.set(true);
    try {
      if (this.targetOrgId) await firstValueFrom(this.admin.deleteForOrg(this.targetOrgId, this.itemId));
      else await firstValueFrom(this.store.remove(this.itemId));
      this.toast.add({ severity: 'success', summary: 'Item deleted.', life: 3000 });
      const orgId = this.targetOrgId || this.auth.user()?.activeOrgId;
      void this.router.navigate(orgId ? ['/suppliers', orgId] : ['/store'], { queryParams: { tab: 'store' } });
    } catch (e) {
      this.toast.add({ severity: 'error', summary: "Couldn't delete — please try again.", detail: errorDetail(e), life: 5000 });
    } finally {
      this.deleting.set(false);
    }
  }
}
