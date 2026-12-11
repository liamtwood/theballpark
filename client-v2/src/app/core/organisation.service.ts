import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService } from './api.service';
import { GalleryImage } from './media/media.types';
import { OrgImportPreview } from './admin-org.service';
import { SocialLinks } from '../shared/social-links';

/** pV2 Profile — /api/organisation shapes (server: routes/organisation.js). */
export interface OrgProfile {
  id: string;
  name: string;
  /** "About Us" blurb (pV2-STORE-01) — also rendered on the shopfront. */
  description: string | null;
  /** The org's own website — the Fetch anchor on the Profile editor. */
  website: string | null;
  /** pV2-SOCIAL-LINKS-01 — social presence (every org); jsonb map keyed by
   *  platform. Edited on the Profile card, shown on the supplier profile. */
  socialLinks: SocialLinks;
  /** Org primary address (addresses satellite). `address` = line1. Only
   *  city/country are ever exposed publicly (address_locality); the rest stay
   *  owner/admin-private. */
  address: string | null;
  line2: string | null;
  city: string | null;
  region: string | null;
  postcode: string | null;
  /** Primary address codelist type (address_type): registered/billing/site/
   *  shipping/venue. NOT NULL server-side — the primary defaults to 'site'. Read
   *  only for now; the type PICKER is deferred to the multi-address work (FR-00239). */
  addressType: string | null;
  /** ISO 3166-1 alpha-2 — fed by the `country` codelist (pV2-CODELISTS-02). */
  country: string | null;
  email: string | null;
  phone: string | null;
  refPrefix: string | null;
  refCounter: number;
  defaultVatPct: number;
  defaultMarginPct: number;
  defaultContingencyPct: number;
  /** ISO 4217 alpha-3 — fed by the `currency` codelist (pV2-CODELISTS-02). */
  defaultCurrency: string;
  /** Branding (pV2-MEDIA-01d) — logo + cover + gallery; cover feeds the
   *  supplier card image. */
  logoUrl: string | null;
  coverImageUrl: string | null;
  /** pV2-CARDS-01 — how the marketplace card shows the art: 'cover' (zoom/fill the
   *  cover photo) or 'contain' (logo shown whole on white). */
  imageDisplay: 'cover' | 'contain';
  images: GalleryImage[];
  /** pV2-BUILDUP-04 — the agency's standard Terms & Conditions PDF (SOW Annex A). */
  termsPdfUrl: string | null;
  /** pV2-BUILDUP-04 — agency company number (SOW Supplier line). */
  companyNumber: string | null;
  /** pV2-STORE-HIRE-UNIT-01 — supplier's standard hire window (days). Drives the
   *  subtitle on standard-hire items (time_unit = 'standard'). Either/both nullable. */
  standardHireMinDays: number | null;
  standardHireMaxDays: number | null;
}

export type OrgProfileUpdate = Partial<
  Omit<OrgProfile, 'id' | 'refCounter'>
>;

/** The signed-in org's own profile — GET any member, PUT org admins. */
@Injectable({ providedIn: 'root' })
export class OrganisationService {
  private readonly api = inject(ApiService);

  get(): Observable<OrgProfile> {
    return this.api.get<OrgProfile>('/api/organisation');
  }

  update(patch: OrgProfileUpdate): Observable<OrgProfile> {
    return this.api.put<OrgProfile>('/api/organisation', patch);
  }

  // pV2-ADMIN-ORG-PROFILE-EDIT-01 — platform-admin cross-org profile
  // read/write via the admin-gated endpoints (same OrgProfile shape).
  getById(orgId: string): Observable<OrgProfile> {
    return this.api.get<OrgProfile>(`/api/admin/orgs/${orgId}`);
  }

  updateById(orgId: string, patch: OrgProfileUpdate): Observable<OrgProfile> {
    return this.api.put<OrgProfile>(`/api/admin/orgs/${orgId}`, patch);
  }

  /** SELF-serve website extraction — refresh the caller's OWN org profile from
   *  its site (Fetch on the Profile editor). Preview only; persists nothing. */
  importPreview(url: string): Observable<OrgImportPreview> {
    return this.api.post<OrgImportPreview>('/api/organisation/import-preview', { url });
  }
}
