// pV2 Profile — Zod schema for PUT /api/organisation (the org's own profile
// + financial defaults; the v2 port of v1's /settings/organisation form).

const { z } = require('zod');

const OrganisationUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    website: z.string().trim().url().max(1000).optional().or(z.literal('')),
    // pV2-SOCIAL-LINKS-01 — the org's social presence (every org). jsonb map keyed
    // by platform; each a URL or '' (cleared). Unknown keys stripped. Sent whole by
    // the editor; buildOrgUpdate drops blanks before persisting.
    socialLinks: z
      .object({
        linkedin: z.string().trim().url().max(500).optional().or(z.literal('')),
        facebook: z.string().trim().url().max(500).optional().or(z.literal('')),
        instagram: z.string().trim().url().max(500).optional().or(z.literal('')),
        x: z.string().trim().url().max(500).optional().or(z.literal('')),
        youtube: z.string().trim().url().max(500).optional().or(z.literal('')),
      })
      .strip()
      .optional(),
    // pV2-STORE-01 — the "About Us" blurb (also rendered on the shopfront).
    // Nullable to clear; trimmed empty string also clears (handled in route).
    description: z.string().trim().max(5000).nullable().optional(),
    // Address satellite (org primary address). address = line1; '' clears a line
    // to NULL (handled in address.service.addressColumnsFrom). No format regex —
    // addresses are free text (international). Only city/country are ever public.
    address: z.string().trim().max(200).optional(),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().max(80).optional(),
    region: z.string().trim().max(120).optional(),
    postcode: z.string().trim().max(20).optional(),
    // addressType — the primary address's codelist type (address_type). item_tier
    // pattern: a trimmed free string, codelist-governed, shape-validated here only.
    // The profile UI does NOT surface a picker (the primary stays 'site'); this
    // field is kept for the deferred multi-address work (FR-00239). Never cleared
    // to NULL (addresses.type is NOT NULL) — upsert defaults it to 'site' when absent.
    addressType: z.string().trim().max(40).optional(),
    email: z.string().trim().email().max(120).optional().or(z.literal('')),
    phone: z.string().trim().max(40).optional(),
    refPrefix: z
      .string()
      .trim()
      .max(4)
      .transform((v) => v.toUpperCase())
      .optional()
      .or(z.literal('')),
    defaultVatPct: z.coerce.number().min(0).max(100).optional(),
    defaultMarginPct: z.coerce.number().min(0).max(100).optional(),
    defaultContingencyPct: z.coerce.number().min(0).max(100).optional(),
    // pV2-CODELISTS-02: codelist-fed selects (country / currency codelists).
    // Shape-validated here; the VALUE space lives in the codelist rows.
    // country IS clearable ('' → NULL); defaultCurrency deliberately is NOT
    // — an org always has a default currency (audit 02-F-3, documented).
    country: z.string().trim().regex(/^[A-Z]{2}$/).optional().or(z.literal('')),
    defaultCurrency: z.string().trim().regex(/^[A-Z]{3}$/).optional(),
    // pV2-MEDIA-01d — branding. logoUrl/coverImageUrl are plain URLs (nullable
    // to clear); images is the gallery strip (bounded 20, jsonb).
    logoUrl: z.string().trim().max(1000).nullable().optional(),
    coverImageUrl: z.string().trim().max(1000).nullable().optional(),
    // pV2-CARDS-01 — how the marketplace card renders the art: zoom-to-fill the
    // cover ('cover') or show the logo whole on white ('contain').
    imageDisplay: z.enum(['cover', 'contain']).optional(),
    // pV2-BUILDUP-04 — standard T&C PDF URL (SOW Annex A); nullable to clear.
    termsPdfUrl: z.string().trim().max(1000).nullable().optional(),
    // pV2-BUILDUP-04 — agency company number (SOW Supplier line).
    companyNumber: z.string().trim().max(40).optional().or(z.literal('')),
    // pV2-STORE-HIRE-UNIT-01 — supplier standard hire window (days). Nullable to
    // clear; integer 0–365 otherwise. Either/both may be set.
    standardHireMinDays: z.coerce.number().int().min(0).max(365).nullable().optional(),
    standardHireMaxDays: z.coerce.number().int().min(0).max(365).nullable().optional(),
    images: z
      .array(
        z.object({
          url: z.string().trim().min(1).max(1000),
          focalX: z.number().int().min(0).max(100).default(50),
          focalY: z.number().int().min(0).max(100).default(50),
          // Optional per-photo caption (Past projects gallery, Liam 2026-11-02).
          label: z.string().trim().max(120).optional().or(z.literal('')),
          attribution: z
            .object({
              photographerName: z.string().trim().max(200),
              photoUrl: z.string().trim().max(1000),
            })
            .nullable()
            .optional(),
        })
      )
      .max(20)
      .optional(),
  })
  .strip();

module.exports = { OrganisationUpdateSchema };
