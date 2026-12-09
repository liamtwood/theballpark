import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from '../api.service';
import { EstimateBreakdown, ProjectCard, ProjectCategoryBucket, ProjectCreatePayload, ProjectDetail, ProjectUpdate, QuoteLine, SupplierInviteResult } from './project.types';

/** pV2-BUILDUP-02 — a supplier's reusable component (the derived library). */
export interface MyComponent {
  id: string;
  name: string;
  base_price: number | null;
  unit: string | null;
  category_id: string | null;
  kind: string | null;
  description: string | null;
  image_url: string | null;
}

/** pV2-BUILDUP-02 — one component line the supplier adds under a parent.
 *  `id` present = update an existing child (reconcile). */
export interface ComponentInput {
  id?: string;
  categoryId: string | null;
  name: string;
  cost: number | null;
  unit: string | null;
  quantity: number;
  kind: string | null;
  included: boolean;
  description?: string | null;
  /** Demo: an inline data URL stored in project_items.image_url (text). */
  image?: string | null;
}

/** pV2-BUILDUP-02 — the re-open payload: the line's children + its saved margin
 *  (null = never set) + the supplier org's default margin to seed from. */
export interface ComponentsResponse {
  components: ComponentRow[];
  parentName: string;
  parentDescription: string | null;
  parentServices: string | null;
  marginPct: number | null;
  defaultMarginPct: number | null;
  /** pV2-INTENT-02 #4 — true when this is the AGENCY's client-facing, read-only
   *  view (base + extras/options; no private estimate parts; no Save/Send). */
  readOnly?: boolean;
}

/** pV2-BUILDUP-02 — an existing child component (as stored), for re-open. */
export interface ComponentRow {
  id: string;
  name: string;
  base_price: number | null;
  unit: string | null;
  quantity: number;
  category_id: string | null;
  kind: string | null;
  selection_type: string;
  description: string | null;
  image_url: string | null;
}

/** pV2-INTENT-01 — a suggested, confirm-first action parsed from a typed message
 *  about one line. The client applies each via the existing endpoints. */
export type IntentAction =
  | { type: 'set_base_cost'; amount: number }
  | { type: 'set_base_description'; text: string }
  | { type: 'upsert_extra'; name: string; cost: number | null; qty: number | null; unit: string | null; description?: string | null }
  | { type: 'accept_cost' }
  | { type: 'decline' }
  | { type: 'suggest_cost'; amount: number }
  | { type: 'draft_message'; text: string };

export interface IntentContext {
  itemName?: string | null;
  baseCost?: number | null;
  unit?: string | null;
  quantity?: number | null;
  currencySymbol?: string | null;
  componentNames?: string[] | null;
  currentDescription?: string | null;
  role?: 'agent' | 'supplier' | null;
}

/** The assistant's turn: a short reply, action chips, and next-step chips. */
export interface IntentResult {
  reply: string;
  actions: IntentAction[];
  suggestions: string[];
}

/** pV2-PROJECTS-01 — the v2 projects read path. INTERIM base
 *  `/api/projects-v2`: v1 owns the live ungated `/api/projects` until
 *  pV2-11; this is the gated, org-scoped (JWT) v2 surface. */
@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly api = inject(ApiService);

  /** The caller's org's projects (org scoping is server-side, from JWT). */
  list(): Observable<ProjectCard[]> {
    return this.api.get<ProjectCard[]>('/api/projects-v2');
  }

  /** Create a project from an AI-parsed brief (no items). Returns the new
   *  list card. org from JWT — never sent. */
  create(payload: ProjectCreatePayload): Observable<ProjectCard> {
    return this.api.post<ProjectCard>('/api/projects-v2', payload);
  }

  /** One project's full detail (inside-project view). */
  getDetail(id: string): Observable<ProjectDetail> {
    return this.api.get<ProjectDetail>(`/api/projects-v2/${id}`);
  }

  /** The ref the next create would auto-assign — the New Project form pre-fills
   *  it as a proposal the user can override. A proposal, not a reservation. */
  nextRef(): Observable<{ ref: string | null }> {
    return this.api.get<{ ref: string | null }>('/api/projects-v2/next-ref');
  }

  /** Distinct client names this org has used — feeds the About Project client
   *  type-ahead (self-populating suggestions, free text still allowed). */
  clientNames(): Observable<string[]> {
    return this.api.get<string[]>('/api/projects-v2/client-names');
  }

  /** Partial update (Project Details tab). Returns the fresh detail. */
  update(id: string, patch: ProjectUpdate): Observable<ProjectDetail> {
    return this.api.put<ProjectDetail>(`/api/projects-v2/${id}`, patch);
  }

  /** Soft-delete a DRAFT project (server gates to draft + the caller's org). */
  deleteProject(id: string): Observable<void> {
    return this.api.delete<void>(`/api/projects-v2/${id}`);
  }

  // ── Project Quote (slice 2) — minimal add/remove ──────────────────────
  quoteItems(projectId: string): Observable<QuoteLine[]> {
    return this.api.get<QuoteLine[]>(`/api/projects-v2/${projectId}/items`);
  }

  /** The server-computed estimate breakdown (the ONE cascade). The Estimate
   *  tab consumes this instead of recomputing client-side. `uninstalledItemIds`
   *  are lines the agent opted out of install on (install is otherwise
   *  assumed). */
  estimate(projectId: string, scope: 'all' | 'cart' = 'all'): Observable<EstimateBreakdown> {
    const qs = scope === 'cart' ? '?scope=cart' : '';
    return this.api.get<EstimateBreakdown>(`/api/projects-v2/${projectId}/estimate${qs}`);
  }

  addQuoteItem(
    projectId: string,
    itemId: string,
    variant: { values: Record<string, string>; upcharge: number; label: string } | null = null,
    quantity?: number,
    extras?: { itemId: string; quantity: number }[],
    installed?: boolean,
    periods?: number,
  ): Observable<QuoteLine> {
    // extras (pV2-ADDONS-02) → each a `kind='addon'` line added in the same request.
    // installed (Liam 2026-11-30) → opt-in to the item's optional install service at add time.
    // periods (pV2-STORE-QTY-TIME-01) → HOW LONG (duration) for a `time` line.
    return this.api.post<QuoteLine>(`/api/projects-v2/${projectId}/items`, { itemId, variant, quantity, extras, installed, periods });
  }

  /** pV2-ADDONS-02 full edit — reconcile a parent line's add-on bundle to this complete
   *  desired set (adds new, removes dropped, updates qty). Returns the parent line. */
  setLineExtras(
    projectId: string,
    lineId: string,
    quantity: number,
    extras: { itemId: string; quantity: number }[],
    installed?: boolean,
    periods?: number,
  ): Observable<QuoteLine> {
    // quantity = the parent line's qty; extras = the complete desired add-on set;
    // installed (Liam 2026-11-30) = the Optional-services opt-in, persisted on the parent.
    // periods (pV2-STORE-QTY-TIME-01) = the parent's HOW LONG (duration) on a `time` line.
    return this.api.put<QuoteLine>(`/api/projects-v2/${projectId}/items/${lineId}/extras`, { quantity, extras, installed, periods });
  }

  /** pV2-INVITE-SUPPLIER-01 — the project's category buckets (invite dialog). */
  projectCategories(projectId: string): Observable<ProjectCategoryBucket[]> {
    return this.api.get<ProjectCategoryBucket[]>(`/api/projects-v2/${projectId}/categories`);
  }

  /** pV2-INVITE-SUPPLIER-01 — invite a supplier who isn't on Ballpark (creates or
   *  silently reuses a pending supplier org). 409 { existingSupplier } when the
   *  email / website / name matches a supplier already on Ballpark. */
  inviteSupplier(projectId: string, body: {
    businessName: string; contactName?: string | null; email: string;
    website?: string | null; categoryId: string;
  }): Observable<SupplierInviteResult> {
    return this.api.post<SupplierInviteResult>(`/api/projects-v2/${projectId}/suppliers/invite`, body);
  }

  /** Add a catalogue category to the project as a section (idempotent). */
  ensureProjectCategory(projectId: string, categoryId: string): Observable<ProjectCategoryBucket> {
    return this.api.post<ProjectCategoryBucket>(`/api/projects-v2/${projectId}/categories`, { categoryId });
  }

  /** Send (or re-send) the invite email to an invited supplier, listing the
   *  lines put against them — the banner Send while they haven't joined. */
  sendSupplierInvite(projectId: string, supplierId: string): Observable<{ sent: boolean; lines: number; supplierName: string }> {
    return this.api.post<{ sent: boolean; lines: number; supplierName: string }>(
      `/api/projects-v2/${projectId}/suppliers/${supplierId}/send-invite`, {});
  }

  /** pV2-CUSTOMS-01 — add a custom (ad-hoc) line with no catalogue backing. */
  addCustomItem(projectId: string, body: {
    categoryId: string | null; name: string; description?: string | null;
    cost?: number | null; quantity?: number; installed?: boolean | null;
    installCost?: number | null; installUnit?: string | null;
    /** The item's unit (per head / day), carried from a looked-up item. */
    unit?: string | null;
    /** pV2-BUILDUP-01 (UI1): supplier this line is added for (tags it). */
    supplierOrgId?: string | null;
    /** pV2-BUILDUP-03: parent quote line this line is a picked option of. */
    optionOfLineId?: string | null;
  }): Observable<QuoteLine> {
    return this.api.post<QuoteLine>(`/api/projects-v2/${projectId}/items/custom`, body);
  }

  /** Remove a quote line. CONTRACT (pV2-PRICING-SSOT-01 Part E): `lineId` is the
   *  project_items ROW id — the server keys DELETE by row id (removeItem), so a
   *  catalogue item_id silently no-ops. Callers resolve item→row before calling. */
  removeQuoteItem(projectId: string, lineId: string): Observable<{ removed: boolean }> {
    return this.api.delete<{ removed: boolean }>(`/api/projects-v2/${projectId}/items/${lineId}`);
  }

  /** pV2-BUILDUP-02 — the supplier's reusable components (derived library) for
   *  the Customize left rail + type-ahead. */
  listMyComponents(q?: string): Observable<MyComponent[]> {
    const qs = q?.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    return this.api.get<MyComponent[]>(`/api/projects-v2/my-components${qs}`);
  }

  /** pV2-BUILDUP-02 — the line's current child components + its saved margin
   *  (and the org default to seed from) — for re-opening the estimate. */
  getComponents(projectId: string, lineId: string): Observable<ComponentsResponse> {
    return this.api.get<ComponentsResponse>(`/api/projects-v2/${projectId}/items/${lineId}/components`);
  }

  /** pV2-INTENT-01 — interpret a typed message about this line into SUGGESTED
   *  actions (confirm-first; nothing is applied server-side). */
  parseIntent(projectId: string, lineId: string, message: string, context: IntentContext): Observable<IntentResult> {
    return this.api.post<IntentResult>(`/api/projects-v2/${projectId}/items/${lineId}/parse-intent`, { message, context });
  }

  /** pV2-BUILDUP-02 — reconcile the line's components (add/update/remove) + the
   *  revised price and the line-level margin (the supplier's estimate quote). */
  saveComponents(projectId: string, lineId: string, components: ComponentInput[], revisedPrice: number | null, marginPct: number | null, parent?: { name?: string; description?: string | null; services?: string | null; details?: string | null; quantity?: number; unit?: string | null; unitPrice?: number | null }): Observable<ComponentRow[]> {
    return this.api.post<ComponentRow[]>(`/api/projects-v2/${projectId}/items/${lineId}/components`, {
      components, revisedPrice, marginPct, parentName: parent?.name, parentDescription: parent?.description, parentServices: parent?.services,
      parentDetails: parent?.details, parentQuantity: parent?.quantity, parentUnit: parent?.unit, parentUnitPrice: parent?.unitPrice,
    });
  }

  /** pV2-INTENT-02 — the AGENT adds a QUESTION (unpriced request) under a line. */
  addQuestion(projectId: string, lineId: string, q: { name: string; quantity?: number; unit?: string | null; description?: string | null }): Observable<{ id: string }> {
    return this.api.post<{ id: string }>(`/api/projects-v2/${projectId}/items/${lineId}/question`, q);
  }

  /** pV2-QUANTITY-01 — set a quote line's quantity (positive integer).
   *  CONTRACT (pV2-PRICING-SSOT-01 Part E): `lineId` is the project_items ROW
   *  id — the ONE key every per-line mutation (PATCH + DELETE) uses. NOT the
   *  catalogue item_id. */
  setQuoteItemQuantity(projectId: string, lineId: string, quantity: number): Observable<QuoteLine> {
    return this.api.patch<QuoteLine>(`/api/projects-v2/${projectId}/items/${lineId}`, { quantity });
  }

  /** pV2-STORE-QTY-TIME-01 — set a `time` line's HOW LONG (duration / periods),
   *  independently of quantity (HOW MANY). `lineId` = project_items ROW id. */
  setQuoteItemPeriods(projectId: string, lineId: string, periods: number): Observable<QuoteLine> {
    return this.api.patch<QuoteLine>(`/api/projects-v2/${projectId}/items/${lineId}`, { periods });
  }

  /** pV2-CART-01 — persist a line's Install choice (true/false, or null to
   *  reset to the default). `lineId` = project_items ROW id (see contract above). */
  setQuoteItemInstalled(projectId: string, lineId: string, installed: boolean | null): Observable<QuoteLine> {
    return this.api.patch<QuoteLine>(`/api/projects-v2/${projectId}/items/${lineId}`, { installed });
  }

  /** Edit a line's free-text details (name / description / Services) — the
   *  supplier records what they changed on the line. NOT lock-gated. */
  updateLineDetails(
    projectId: string, itemId: string,
    body: {
      name?: string; description?: string | null; services?: string | null; details?: string | null;
      cost?: number | null; unit?: string | null; categoryId?: string | null;
    },
  ): Observable<QuoteLine> {
    return this.api.patch<QuoteLine>(`/api/projects-v2/${projectId}/items/${itemId}/details`, body);
  }

  /** pV2-BUILDUP-04 — set the agent's client-facing description on ANY line in
   *  their own project (the Quote document text). Project-owner scoped; null
   *  clears it (falls back to the supplier text). */
  setQuoteDescription(projectId: string, itemId: string, quoteDescription: string | null): Observable<QuoteLine> {
    return this.api.put<QuoteLine>(`/api/projects-v2/${projectId}/items/${itemId}/quote-description`, { quoteDescription });
  }

  /** Recommend + add items from the project's stored brief (v1 matcher per
   *  category). The Estimate tab then displays the grouped quote. */
  recommend(projectId: string): Observable<RecommendResult> {
    return this.api.post<RecommendResult>(`/api/projects-v2/${projectId}/recommend`, {});
  }
}

export interface RecommendResult {
  categories: { category: string; added: number; error?: string }[];
  totalAdded: number;
}
