import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { LucideAngularModule } from 'lucide-angular';

/** One label/value row in a describe-group. */
export interface GroupRow { label: string; value: string; }
/** The map keyed by group (measurements/materials/style/features/specifications). */
export type GroupMap = Record<string, GroupRow[]>;

/** The five describe-attribute groups — the item's qualitative detail (pV2-STORE-TAXONOMY-01). */
export const GROUP_DEF: { key: string; title: string; icon: string }[] = [
  { key: 'measurements', title: 'Measurements', icon: 'ruler' },
  { key: 'materials', title: 'Materials', icon: 'package' },
  { key: 'style', title: 'Style', icon: 'palette' },
  { key: 'features', title: 'Features', icon: 'sparkles' },
  { key: 'specifications', title: 'Specifications', icon: 'info' },
];
const MEASURE_SUGGESTIONS = ['Height', 'Width', 'Depth', 'Weight', 'Seat Height', 'Volume', 'Material'];

/** The shared describe-groups editor — the five label/value accordions, extracted from the item
 *  Details tab so an item AND each bundle part (the child drawer) author them the same way
 *  (Liam 2026-11-28). Controlled: `groups` in, `groupsChange` out (the full map); the host owns
 *  the state + save. */
@Component({
  selector: 'app-describe-groups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LucideAngularModule],
  template: `
    <datalist id="measure-suggestions">
      @for (s of measureSuggestions; track s) { <option [value]="s"></option> }
    </datalist>
    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      @for (grp of GROUP_DEF; track grp.key) {
        <div class="bp-qv-spec relative">
          <span class="bp-qv-spec__label"><lucide-icon [name]="grp.icon" [size]="13" /> {{ grp.title }}</span>
          <button type="button" class="absolute right-3 top-3 text-secondary hover:text-text" (click)="addRow(grp.key)" aria-label="Add row">
            <lucide-icon name="plus" [size]="17" />
          </button>
          @for (r of rowsFor(grp.key); track $index) {
            <div class="mt-1.5 flex items-center gap-2">
              <input class="bp-input-field flex-1" [attr.list]="grp.key === 'measurements' ? 'measure-suggestions' : null" placeholder="Label"
                     [value]="r.label" (input)="patchRow(grp.key, $index, 'label', $any($event.target).value)" />
              <input class="bp-input-field flex-1" placeholder="Value" style="background: var(--color-surface);"
                     [value]="r.value" (input)="patchRow(grp.key, $index, 'value', $any($event.target).value)" />
              <button type="button" class="shrink-0 text-muted hover:text-text" (click)="removeRow(grp.key, $index)" aria-label="Remove row">
                <lucide-icon name="trash-2" [size]="15" />
              </button>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class DescribeGroupsComponent {
  readonly groups = input<GroupMap>({});
  readonly groupsChange = output<GroupMap>();

  protected readonly GROUP_DEF = GROUP_DEF;
  protected readonly measureSuggestions = MEASURE_SUGGESTIONS;

  protected rowsFor(key: string): GroupRow[] { return this.groups()[key] ?? []; }

  protected addRow(key: string): void {
    const g = this.groups();
    const rows = g[key] ?? [];
    // Measurements' first Add seeds the common labels (fill-in-the-blanks).
    const next = key === 'measurements' && rows.length === 0
      ? ['Height', 'Width', 'Depth', 'Weight'].map((label) => ({ label, value: '' }))
      : [...rows, { label: '', value: '' }];
    this.groupsChange.emit({ ...g, [key]: next });
  }
  protected removeRow(key: string, i: number): void {
    const g = this.groups();
    this.groupsChange.emit({ ...g, [key]: (g[key] ?? []).filter((_, x) => x !== i) });
  }
  protected patchRow(key: string, i: number, field: 'label' | 'value', val: string): void {
    const g = this.groups();
    this.groupsChange.emit({ ...g, [key]: (g[key] ?? []).map((r, x) => (x === i ? { ...r, [field]: val } : r)) });
  }
}
