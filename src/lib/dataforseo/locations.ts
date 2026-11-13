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

function normalizeLabel(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/**
 * Sélectionne le meilleur lieu DataForSEO correspondant à un nom de ville/région (insensible aux accents et à la casse),
 * en privilégiant `type === "City"` puis une correspondance exacte sur le nom.
 */
export function findBestLocationMatch(
  locations: readonly DataForSeoLocation[],
  query: string,
): DataForSeoLocation | null {
  const target = normalizeLabel(query);
  if (!target) return null;
  const matches = locations.filter((l) => {
    const name = normalizeLabel(l.name);
    return name === target || name.startsWith(`${target},`) || name.includes(target);
  });
  if (matches.length === 0) return null;
  matches.sort((a, b) => {
    const aCity = (a.type ?? "").toLowerCase() === "city" ? 0 : 1;
    const bCity = (b.type ?? "").toLowerCase() === "city" ? 0 : 1;
    if (aCity !== bCity) return aCity - bCity;
    const aExact = normalizeLabel(a.name).startsWith(target) ? 0 : 1;
    const bExact = normalizeLabel(b.name).startsWith(target) ? 0 : 1;
    return aExact - bExact || a.name.length - b.name.length;
  });
  return matches[0] ?? null;
}

/** Interroge `client.locations.list(countryIso)` (gratuit) pour résoudre le code DataForSEO d'une ville (ex. "Abidjan"). */
export async function resolveLocationCodeForCity(
  locationsClient: { list(countryIsoCode?: string): Promise<DataForSeoLocation[]> },
  countryIso: string,
  cityName: string,
): Promise<DataForSeoLocation | null> {
  const all = await locationsClient.list(countryIso.trim().toUpperCase());
  return findBestLocationMatch(all, cityName);
}
