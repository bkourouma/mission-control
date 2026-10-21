import { languageCodeFor, locationCodeForCountry } from "@/lib/dataforseo/locations";

/**
 * Lieu et langue d'un relevé pour un mot-clé : ceux du mot-clé s'il en a, sinon ceux du site (pays -> code de lieu DataForSEO,
 * langue du site). Partagé par la collecte des positions et le rafraîchissement des métriques, pour que les deux interrogent
 * toujours le même lieu. Fonction pure.
 */

export interface KeywordPlace {
  locationCode: number;
  languageCode: string;
}

export function resolveKeywordPlace(
  keyword: { locationCode: number | null; languageCode: string | null },
  site: { country: string; language: string },
): KeywordPlace | null {
  const locationCode = keyword.locationCode ?? locationCodeForCountry(site.country);
  if (locationCode === undefined || !Number.isInteger(locationCode) || locationCode <= 0) return null;
  const languageCode = keyword.languageCode?.trim().toLowerCase() || languageCodeFor(site.language);
  return { locationCode, languageCode };
}
