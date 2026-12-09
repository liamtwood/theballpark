/** pV2-SOCIAL-LINKS-01 — the org's social presence, ONE definition shared by the
 *  Profile editor card and the marketplace supplier profile. Stored server-side as
 *  orgs.social_links (jsonb) keyed by platform; empty/absent keys mean "not set". */

/** Platform key → URL. Every field optional (an org may set none or some). */
export interface SocialLinks {
  linkedin?: string;
  facebook?: string;
  instagram?: string;
  x?: string;
  youtube?: string;
}

export type SocialPlatformKey = keyof SocialLinks;

export interface SocialPlatform {
  key: SocialPlatformKey;
  label: string;
  /** Registered lucide icon name (X uses the twitter bird — lucide has no X logo). */
  icon: string;
  placeholder: string;
}

/** The mainstream set, in display order. Add a platform here (+ register its icon
 *  in app.config) and it flows to both the editor and the supplier profile — no
 *  schema change (jsonb map). */
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = [
  { key: 'linkedin', label: 'LinkedIn', icon: 'linkedin', placeholder: 'https://linkedin.com/company/…' },
  { key: 'facebook', label: 'Facebook', icon: 'facebook', placeholder: 'https://facebook.com/…' },
  { key: 'instagram', label: 'Instagram', icon: 'instagram', placeholder: 'https://instagram.com/…' },
  { key: 'x', label: 'X', icon: 'twitter', placeholder: 'https://x.com/…' },
  { key: 'youtube', label: 'YouTube', icon: 'youtube', placeholder: 'https://youtube.com/@…' },
];

export interface SocialItem { key: SocialPlatformKey; label: string; icon: string; href: string; }

/** The non-empty links, in platform order — for the display surfaces (icon row). */
export function socialItems(links: SocialLinks | null | undefined): SocialItem[] {
  const l = links ?? {};
  return SOCIAL_PLATFORMS
    .map((p) => ({ key: p.key, label: p.label, icon: p.icon, href: (l[p.key] ?? '').trim() }))
    .filter((it) => it.href.length > 0);
}

/** Drop empty/blank entries so social_links stays a tidy map of real URLs. */
export function cleanSocialLinks(links: SocialLinks | null | undefined): SocialLinks {
  const out: SocialLinks = {};
  const l = links ?? {};
  for (const p of SOCIAL_PLATFORMS) {
    const v = (l[p.key] ?? '').trim();
    if (v) out[p.key] = v;
  }
  return out;
}
