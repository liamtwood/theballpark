import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { CatalogueItem } from '../../shared/catalogue/catalogue.types';
import { QuickViewDialogComponent, DraftOptions } from './quick-view-dialog.component';

/**
 * pV2-STORE-QUICKEDIT-01 — the supplier "Quick edit" dialog.
 *
 * Distinct SURFACE from the marketplace Quick View, same IMPLEMENTATION: suppliers get a
 * quick inline editor (name / description / price / photo / options / volume pricing) in a
 * dialog, reached from the My Shop card's pencil, while the full edit page stays reachable
 * (the shared dialog's footer "Edit" pencil routes there). The marketplace Quick View keeps
 * its own entry (the card's "Quick view" pill) and stays read-only.
 *
 * It mounts the shared `app-quick-view-dialog` in edit mode (`editable`, no add-to-ballpark),
 * so there is ONE copy of the item-detail/edit code — no duplication (Liam 2026-12-11).
 */
@Component({
  selector: 'app-quick-edit-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QuickViewDialogComponent],
  template: `
    <app-quick-view-dialog
      [item]="item()"
      [editable]="true"
      [canManage]="true"
      [showAdd]="false"
      (patch)="patch.emit($event)"
      (draftOptions)="draftOptions.emit($event)"
      (commit)="commit.emit()"
      (cancel)="cancel.emit()"
      (close)="close.emit()" />
  `,
})
export class QuickEditDialogComponent {
  readonly item = input<CatalogueItem | null>(null);
  readonly close = output<void>();
  /** An id-less draft's inline edits (guided create holds them); real items self-persist. */
  readonly patch = output<Record<string, unknown>>();
  /** A new draft's option setup (variants/bundle + unit/attributes) — the host persists it on create. */
  readonly draftOptions = output<DraftOptions>();
  /** Save (keep + close). */
  readonly commit = output<void>();
  /** Cancel / dismiss — the host drops a brand-new quick-add draft so it never lingers. */
  readonly cancel = output<void>();
}
