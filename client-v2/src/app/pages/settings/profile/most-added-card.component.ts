import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { ApiService } from '../../../core/api.service';

/** One row of the supplier's "Most Added This Month" demand (pV2-SUPPLIER-CART-
 *  DEMAND-01). Both metrics travel together so the Most added / Most valuable
 *  flip is a client re-sort, never a refetch. */
interface CartDemandRow {
  itemId: string;
  name: string;
  bpin: string | null;
  imageUrl: string | null;
  inCarts: number;
  cartValue: number;
}

/** pV2-SUPPLIER-CART-DEMAND-01 — profile card: how many project carts
 *  ("ballparks") each of the caller's OWN items was added to THIS calendar month.
 *  Self-contained: fetches /api/store/items/cart-demand (self-scoped server-side
 *  to the caller's org), ranks the top items, and flips between count ("Most
 *  added") and list-value ("Most valuable"). Count is the default view.
 *  Row list with hairline separators (not a carousel) — the item-card carousel is
 *  a parked follow-up. */
@Component({
  selector: 'app-most-added-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CurrencyPipe, LucideAngularModule],
  template: `
    <div class="ed-card p-6">
      <h2 class="bp-card-title">What producers are adding</h2>

      @if (demand.isLoading()) {
        <p class="bp-body-small text-secondary mt-3">Loading…</p>
      } @else if (demand.error()) {
        <p class="bp-body-small text-secondary mt-3">Couldn't load demand just now.</p>
      } @else if (!rows().length) {
        <p class="bp-caption mt-3">No adds yet — they'll appear here as producers add your items to their ballparks.</p>
      } @else {
        <div class="mt-3 flex justify-center">
          <div class="bp-metric-toggle" role="tablist" aria-label="Rank by">
            <button type="button" role="tab" [attr.aria-selected]="metric() === 'count'"
                    [class.is-active]="metric() === 'count'" (click)="metric.set('count')">Most added</button>
            <button type="button" role="tab" [attr.aria-selected]="metric() === 'value'"
                    [class.is-active]="metric() === 'value'" (click)="metric.set('value')">Most valuable</button>
          </div>
        </div>

        <div class="bp-ma-panel mt-3">
          <p class="bp-ma-eyebrow"><lucide-icon name="arrow-up-right" [size]="12" /> This month</p>

          <!-- #1 — the most-added item, featured larger at the top. -->
          @if (topRow(); as top) {
            <div class="bp-ma-hero" [class.has-rest]="restRows().length">
              <span class="bp-ma-hero-rank">#1</span>
              <span class="bp-ma-hero-thumb">
                @if (top.imageUrl) {
                  <img [src]="top.imageUrl" [alt]="top.name" loading="lazy" />
                } @else {
                  <lucide-icon name="image" [size]="20" />
                }
              </span>
              <span class="bp-ma-hero-name">{{ top.name }}</span>
              <span class="bp-ma-hero-metric">
                @if (metric() === 'count') {
                  <lucide-icon name="shopping-cart" [size]="18" /> {{ top.inCarts }}
                } @else {
                  {{ top.cartValue | currency: 'GBP' : 'symbol' : '1.0-0' }}
                }
              </span>
            </div>
          }

          @if (restRows().length) {
            <ul class="bp-ma-list mt-1">
              @for (row of restRows(); track row.itemId) {
                <li class="bp-ma-row">
                  <span class="bp-ma-rank">#{{ $index + 2 }}</span>
                  <span class="bp-ma-thumb">
                    @if (row.imageUrl) {
                      <img [src]="row.imageUrl" [alt]="row.name" loading="lazy" />
                    } @else {
                      <lucide-icon name="image" [size]="15" />
                    }
                  </span>
                  <span class="bp-ma-name">{{ row.name }}</span>
                  <span class="bp-ma-metric">
                    @if (metric() === 'count') {
                      <lucide-icon name="shopping-cart" [size]="14" /> {{ row.inCarts }}
                    } @else {
                      {{ row.cartValue | currency: 'GBP' : 'symbol' : '1.0-0' }}
                    }
                  </span>
                </li>
              }
            </ul>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .bp-ma-eyebrow {
      display: flex; align-items: center; gap: 0.3rem; margin-bottom: 0.1rem;
      font-size: var(--text-xs, 0.75rem); font-weight: 600; letter-spacing: 0.06em;
      text-transform: uppercase; color: var(--secondary);
    }
    .bp-metric-toggle {
      display: inline-flex; flex-shrink: 0; gap: 2px; padding: 2px;
      border: 1px solid var(--card-border); border-radius: 999px; background: color-mix(in srgb, var(--muted) 40%, transparent);
    }
    .bp-metric-toggle button {
      padding: 3px 10px; border-radius: 999px; font-size: var(--text-xs, 0.75rem);
      color: var(--secondary); white-space: nowrap; transition: background .12s, color .12s;
    }
    .bp-metric-toggle button.is-active { background: var(--theme-accent); color: #fff; }

    .bp-ma-panel {
      border: 1px solid var(--card-border); border-radius: 0.75rem; padding: 0.75rem 1.1rem 0.9rem;
    }

    /* Rank column — aligned left across the hero and the rest. */
    .bp-ma-hero-rank {
      flex-shrink: 0; width: 2.25rem; font-size: var(--text-xl, 1.25rem); font-weight: 700;
      color: var(--theme-accent); line-height: 1;
    }
    .bp-ma-rank {
      flex-shrink: 0; width: 2.25rem; font-size: var(--text-sm, 0.875rem); font-weight: 600;
      color: var(--secondary);
    }

    /* #1 — featured larger at the top of the panel. */
    .bp-ma-hero { display: flex; align-items: center; gap: 0.85rem; margin-inline: 0.25rem; padding: 0.35rem 0 0.15rem; }
    .bp-ma-hero.has-rest { padding-bottom: 0.7rem; border-bottom: 1px solid var(--card-border); }
    .bp-ma-hero-thumb {
      flex-shrink: 0; display: grid; place-items: center; width: 3.25rem; height: 3.25rem;
      border-radius: 999px; overflow: hidden; background: var(--muted); color: var(--secondary);
    }
    .bp-ma-hero-thumb img { width: 100%; height: 100%; object-fit: cover; }
    .bp-ma-hero-name {
      min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: var(--text-base, 1rem); font-weight: 600; color: var(--text);
    }
    .bp-ma-hero-metric {
      flex-shrink: 0; display: inline-flex; align-items: center; gap: 0.35rem;
      font-size: var(--text-lg, 1.125rem); font-weight: 700; color: var(--theme-accent);
    }

    .bp-ma-list { display: flex; flex-direction: column; }
    .bp-ma-row {
      display: flex; align-items: center; gap: 0.75rem; margin-inline: 0.25rem; padding: 0.65rem 0;
      border-bottom: 1px solid var(--card-border);
    }
    .bp-ma-row:last-child { border-bottom: 0; padding-bottom: 0; }
    .bp-ma-thumb {
      flex-shrink: 0; display: grid; place-items: center; width: 2rem; height: 2rem;
      border-radius: 999px; overflow: hidden; background: var(--muted); color: var(--secondary);
    }
    .bp-ma-thumb img { width: 100%; height: 100%; object-fit: cover; }
    .bp-ma-name {
      min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: var(--text-sm, 0.875rem); color: var(--text);
    }
    .bp-ma-metric {
      flex-shrink: 0; display: inline-flex; align-items: center; gap: 0.3rem;
      font-size: var(--text-sm, 0.875rem); font-weight: 600; color: var(--secondary); white-space: nowrap;
    }
  `],
})
export class MostAddedCardComponent {
  private readonly api = inject(ApiService);

  /** Signal-native fetch into state (v2 standard). Self-scoped server-side. */
  protected readonly demand = this.api.getResource<CartDemandRow[]>('/api/store/items/cart-demand');

  /** 'count' = Most added (default) · 'value' = Most valuable. */
  protected readonly metric = signal<'count' | 'value'>('count');

  protected readonly rows = computed<CartDemandRow[]>(() => this.demand.value() ?? []);

  /** Re-sort for the active metric; ties break on the other metric, then name. */
  protected readonly ranked = computed<CartDemandRow[]>(() => {
    const list = [...this.rows()];
    return this.metric() === 'value'
      ? list.sort((a, b) => b.cartValue - a.cartValue || b.inCarts - a.inCarts || a.name.localeCompare(b.name))
      : list.sort((a, b) => b.inCarts - a.inCarts || b.cartValue - a.cartValue || a.name.localeCompare(b.name));
  });

  /** #1 (featured larger at the top) + the remainder (compact rows below). */
  protected readonly topRow = computed<CartDemandRow | null>(() => this.ranked()[0] ?? null);
  protected readonly restRows = computed<CartDemandRow[]>(() => this.ranked().slice(1));
}
