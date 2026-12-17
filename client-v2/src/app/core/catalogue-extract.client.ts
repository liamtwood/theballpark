import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from './api.service';
import { AnalyseJobStart, ExtractReport, MappingRow, PrepareResult, PullJob, PullStart } from './admin-org.service';

/** pV2-STORE-EXTRACT-PREVIEW-01 — one product page's mappable fields, for the
 *  Quick Edit "fill from a web page" drawer. Writes nothing (no create/approvals). */
export interface ExtractPreviewImage { url: string; is_hero?: boolean }
export interface PriceTier { min: number; max: number | null; price: number }
/** A variant value. For a single page's selectable choices `price` is an additive delta (0 = included)
 *  and there are no images; for a MERGED set each value is a whole page, so it carries that page's
 *  own price and images. */
export interface ExtractPreviewOption { name: string; price: number; images?: ExtractPreviewImage[] }
export interface ExtractPreview {
  name: string;
  description: string | null;
  base_price: number | null;
  unit: string;
  /** Descriptive groups ([{label,value}]) plus an optional `price_tiers` ([{min,max,price}]). */
  attributes: Record<string, unknown>;
  /** Selectable choices (single page) OR the variant VALUES of a merged set → one variant dimension. */
  options: ExtractPreviewOption[];
  /** The variant dimension name for a merged set ("Colour"/"Option"); null for a single page. */
  option_label?: string | null;
  images: ExtractPreviewImage[];
  source_url?: string;
  /** Merged sets only: the pages that were combined, and any that couldn't be read. */
  sources?: Array<{ url: string; name: string }>;
  failed?: Array<{ url: string; error: string }>;
}

/** pV2-STORE-EXTRACT-01 — the catalogue extractor's HTTP calls, keyed by a BASE
 *  path so the one client serves both mounts without duplication:
 *    • admin cross-org : `/api/admin/orgs/${orgId}/extract`
 *    • self-serve own  : `/api/organisation/extract`
 *  The caller (website-import-panel) picks the base from its mode; the server
 *  shares the same handlers behind each (routes/extract-routes.js). */
@Injectable({ providedIn: 'root' })
export class CatalogueExtractClient {
  private readonly api = inject(ApiService);

  /** ANALYSE — section/product URL → report sync; HOMEPAGE → { jobId, async } job. */
  analyse(base: string, url: string): Observable<ExtractReport | AnalyseJobStart> {
    return this.api.post<ExtractReport | AnalyseJobStart>(`${base}/analyse`, { url });
  }

  /** PREVIEW — read ONE product page → its mappable fields, for the Quick Edit
   *  fill drawer. No create. (pV2-STORE-EXTRACT-PREVIEW-01) */
  preview(base: string, url: string): Observable<ExtractPreview> {
    return this.api.post<ExtractPreview>(`${base}/preview`, { url });
  }

  /** MERGE-PREVIEW — read 1-8 SAME-product pages → one merged preview (stem name, shared
   *  attributes, and the pages as a variant dimension's values). One url behaves like preview.
   *  (pV2-STORE-EXTRACT-MERGE-01) */
  mergePreview(base: string, urls: string[]): Observable<ExtractPreview> {
    return this.api.post<ExtractPreview>(`${base}/merge-preview`, { urls });
  }

  /** PREPARE — cat/subcat suggestion per group + the taxonomy tree. */
  prepare(base: string, groups: Array<{ key: string; sample?: string }>): Observable<PrepareResult> {
    return this.api.post<PrepareResult>(`${base}/prepare`, { groups });
  }

  /** CATEGORIES-ONLY — create the new subcats the mapping needs; no item pull. */
  applyMapping(base: string, mapping: Record<string, MappingRow>): Observable<{ created: number; groups: Array<{ key: string; status: string }> }> {
    return this.api.post<{ created: number; groups: Array<{ key: string; status: string }> }>(`${base}/prepare/apply`, { mapping });
  }

  /** PULL — start the background job that creates pending items from product URLs. */
  pull(base: string, urls: string[], mode: 'review' | 'full' = 'full', mapping?: Record<string, MappingRow>): Observable<PullStart> {
    return this.api.post<PullStart>(`${base}/pull`, { urls, mode, mapping });
  }

  /** Poll one pull job's live status/progress/results. */
  job(base: string, jobId: string): Observable<PullJob> {
    return this.api.get<PullJob>(`${base}/job/${jobId}`);
  }

  /** The org's resumable job, or null — for re-attaching on return: a running
   *  pull/analyse, or (failing that) the most recent completed analyse to rehydrate. */
  activeJob(base: string): Observable<PullJob | null> {
    return this.api.get<PullJob | null>(`${base}/job`);
  }

  /** Request cancel — the runner stops before the next item; created items stay. */
  cancel(base: string, jobId: string): Observable<{ cancelling: boolean }> {
    return this.api.post<{ cancelling: boolean }>(`${base}/job/${jobId}/cancel`, {});
  }
}
