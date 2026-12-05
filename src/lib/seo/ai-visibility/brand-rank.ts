/**
 * Rang de la marque dans le TEXTE d'une réponse : parmi la marque et les concurrents suivis qui y sont nommés, classés par
 * position de leur première mention (1 = nommé en premier). Fonction pure, sans appel payant.
 */
import { normalizeDomain } from "../../dataforseo/domain";
import { firstMentionIndex } from "./detect";

export interface BrandTarget {
  domain: string;
  brandTerms?: string[];
}

/** Rang (1-based) de la marque ; null si elle n'est pas nommée dans le texte. Les concurrents absents du texte ne comptent pas. */
export function computeBrandRank(text: string, site: BrandTarget, competitors: BrandTarget[]): number | null {
  const siteIndex = firstMentionIndex(text, site.domain, { brandTerms: site.brandTerms });
  if (siteIndex < 0) return null;
  const siteDomain = normalizeDomain(site.domain);
  const seen = new Set<string>();
  let before = 0;
  for (const c of competitors ?? []) {
    const domain = normalizeDomain(c?.domain);
    if (!domain || domain === siteDomain || seen.has(domain)) continue;
    seen.add(domain);
    const index = firstMentionIndex(text, domain, { brandTerms: c.brandTerms });
    if (index >= 0 && index < siteIndex) before += 1;
  }
  return before + 1;
}
