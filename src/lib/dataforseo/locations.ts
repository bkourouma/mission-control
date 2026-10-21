/**
 * Lieux Google (codes DataForSEO) pour les pays courants.
 * ⚠ Valeurs à vérifier en production avec `client.locations.list(<pays>)` (gratuit) avant le premier relevé réel.
 */
export const COUNTRY_LOCATION_CODES: Record<string, number> = {
  ci: 2384,
  fr: 2250,
  sn: 2686,
  ma: 2504,
  tn: 2788,
  dz: 2012,
  cm: 2120,
  be: 2056,
  ch: 2756,
  ca: 2124,
  us: 2840,
  gb: 2826,
  de: 2276,
  es: 2724,
  it: 2380,
};

/** Code de lieu d'un pays (ISO 3166-1 alpha-2, casse libre) ; undefined si inconnu. */
export function locationCodeForCountry(iso: string | null | undefined): number | undefined {
  if (!iso) return undefined;
  return COUNTRY_LOCATION_CODES[iso.trim().toLowerCase()];
}

/** Code langue ISO à 2 lettres depuis Site.language (« fr », « fr-CI », « en_US »…) ; « fr » par défaut. */
export function languageCodeFor(language: string | null | undefined): string {
  const m = /^[a-z]{2}/i.exec((language ?? "").trim());
  return m ? m[0].toLowerCase() : "fr";
}

export interface DataForSeoLocation {
  code: number;
  name: string;
  countryIso: string | null;
  type: string | null;
}
