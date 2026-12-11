import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { LucideAngularModule } from 'lucide-angular';

/** An editable volume tier (string-form while editing; the consumer serialises to
 *  `{min:number, max:number|null, price:number}` for `attributes.price_tiers`). */
export interface VolumeTier {
  min: string;
  max: string;
  price: string;
}

/**
 * pV2-STORE-GUIDED-CREATE-01 — the quantity-break tier grid (Min / Max / Unit price + add/remove).
 * Extracted from item-edit so the edit-item page AND the quick-view inline editor share ONE
 * definition (no duplicated markup). Dumb/controlled: binds `tiers`, emits the new array on
 * every change; the consumer owns persistence.
 */
@Component({
  selector: 'app-volume-tiers-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LucideAngularModule],
  template: `
    <div class="mt-3 flex flex-col gap-2">
      <div class="grid grid-cols-[1fr_1fr_1fr_28px] gap-2">
        <span class="bp-caption text-muted">Min qty</span>
        <span class="bp-caption text-muted">Max qty</span>
        <span class="bp-caption text-muted">Unit price{{ currencySuffix() }}</span><span></span>
      </div>
      @for (t of tiers(); track $index) {
        <div class="grid grid-cols-[1fr_1fr_1fr_28px] items-center gap-2">
          <input type="number" class="bp-input-field" placeholder="1" [value]="t.min" (input)="patch($index, 'min', $any($event.target).value)" />
          <input type="number" class="bp-input-field" placeholder="∞" [value]="t.max" (input)="patch($index, 'max', $any($event.target).value)" />
          <input type="number" class="bp-input-field" placeholder="0.00" [value]="t.price" (input)="patch($index, 'price', $any($event.target).value)" />
          <button type="button" class="text-muted hover:text-text" (click)="remove($index)" aria-label="Remove tier"><lucide-icon name="trash-2" [size]="16" /></button>
        </div>
      }
      <button type="button" class="bp-btn-outline bp-body-small self-start" (click)="add()"><lucide-icon name="plus" [size]="14" /> Add tier</button>
    </div>
  `,
})
export class VolumeTiersEditorComponent {
  readonly tiers = input<VolumeTier[]>([]);
  /** e.g. " (£)" — appended to the Unit price header. */
  readonly currencySuffix = input<string>('');
  readonly tiersChange = output<VolumeTier[]>();

  protected add(): void {
    this.tiersChange.emit([...this.tiers(), { min: '', max: '', price: '' }]);
  }
  protected remove(i: number): void {
    this.tiersChange.emit(this.tiers().filter((_, x) => x !== i));
  }
  protected patch(i: number, key: keyof VolumeTier, val: string): void {
    this.tiersChange.emit(this.tiers().map((r, x) => (x === i ? { ...r, [key]: val } : r)));
  }
}
