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

/** Domaine Google local (`se_domain`) associé à chaque pays courant pour imiter une recherche locale. */
export const COUNTRY_SE_DOMAINS: Record<string, string> = {
  ci: "google.ci",
  fr: "google.fr",
  sn: "google.sn",
  ma: "google.co.ma",
  tn: "google.tn",
  dz: "google.dz",
  cm: "google.cm",
  be: "google.be",
  ch: "google.ch",
  ca: "google.ca",
  us: "google.com",
  gb: "google.co.uk",
  de: "google.de",
  es: "google.es",
  it: "google.it",
};

/** Noms français des pays courants (affichage et contexte géographique IA). */
export const COUNTRY_NAMES_FR: Record<string, string> = {
  ci: "Côte d'Ivoire",
  fr: "France",
  sn: "Sénégal",
  ma: "Maroc",
  tn: "Tunisie",
  dz: "Algérie",
  cm: "Cameroun",
  be: "Belgique",
  ch: "Suisse",
  ca: "Canada",
  us: "États-Unis",
  gb: "Royaume-Uni",
  de: "Allemagne",
  es: "Espagne",
  it: "Italie",
};

const SE_DOMAIN_BY_LOCATION_CODE: Record<number, string> = Object.fromEntries(
  Object.entries(COUNTRY_LOCATION_CODES)
    .map(([iso, code]) => [code, COUNTRY_SE_DOMAINS[iso]])
    .filter((entry): entry is [number, string] => typeof entry[1] === "string"),
);

/**
 * Langues couvertes par DataForSEO Labs (Google) pour les lieux de `COUNTRY_LOCATION_CODES`, d'après la liste publiée
 * « locations_and_languages_dataforseo_labs_2026_11_02.csv » (page « DataForSEO Labs › Locations and Languages »).
 * Côte d'Ivoire (2384) : couverte, en français seulement. À mettre à jour si DataForSEO publie une nouvelle liste.
 */
export const LABS_LANGUAGES_BY_LOCATION: Readonly<Record<number, readonly string[]>> = {
  2384: ["fr"],
  2250: ["fr"],
  2686: ["fr"],
  2504: ["ar", "fr"],
  2788: ["ar"],
  2012: ["fr", "ar"],
  2120: ["fr"],
  2056: ["fr", "nl", "de"],
  2756: ["de", "fr", "it"],
  2124: ["en", "fr"],
  2840: ["en", "es"],
  2826: ["en"],
  2276: ["de"],
  2724: ["es"],
  2380: ["it"],
};

export type LabsLanguageSupport =
  | { status: "supported" }
  /** Lieu connu de la liste, mais langue absente : un appel Labs serait refusé ou vide. */
  | { status: "unsupported"; languages: readonly string[] }
  /** Lieu absent de la table locale : on ne sait pas (l'appel est laissé à DataForSEO). */
  | { status: "unknown" };

/** Le couple lieu / langue est-il couvert par DataForSEO Labs ? (table locale, aucun appel). */
export function labsLanguageSupport(locationCode: number, languageCode: string): LabsLanguageSupport {
  const languages = LABS_LANGUAGES_BY_LOCATION[locationCode];
  if (!languages) return { status: "unknown" };
  return languages.includes(languageCode.trim().toLowerCase()) ? { status: "supported" } : { status: "unsupported", languages };
}

/** Code de lieu d'un pays (ISO 3166-1 alpha-2, casse libre) ; undefined si inconnu. */
export function locationCodeForCountry(iso: string | null | undefined): number | undefined {
  if (!iso) return undefined;
  return COUNTRY_LOCATION_CODES[iso.trim().toLowerCase()];
}

/** Domaine Google local (`se_domain`) d'un pays (ex. `"ci"` → `"google.ci"`) ; undefined si inconnu. */
export function seDomainForCountry(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  return COUNTRY_SE_DOMAINS[iso.trim().toLowerCase()];
}

/**
 * Domaine Google local (`se_domain`) déduit d'un code de lieu DataForSEO (ex. `2384` → `"google.ci"`),
 * avec repli sur le code pays du site (utile quand `locationCode` est un code de ville comme Abidjan).
 */
export function seDomainForLocationCode(
  locationCode: number | null | undefined,
  fallbackCountry?: string | null,
): string | undefined {
  if (typeof locationCode === "number" && Number.isInteger(locationCode) && locationCode > 0) {
    const direct = SE_DOMAIN_BY_LOCATION_CODE[locationCode];
    if (direct) return direct;
  }
  return seDomainForCountry(fallbackCountry);
}

/** Nom français d'un pays ISO (ex. `"ci"` → `"Côte d'Ivoire"`) ; undefined si inconnu. */
export function countryNameFr(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  return COUNTRY_NAMES_FR[iso.trim().toLowerCase()];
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

/** Minuscules, sans accents, espaces repliés : base de toute comparaison de noms de lieux. */
export function normalizeLabel(value: string): string {
  return value
    .normalize("NFD")
    .replace(new RegExp("[\\u0300-\\u036f]", "g"), "")
    .replace(new RegExp("[\\u2019`]", "g"), "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Segments d'un nom de lieu DataForSEO (« Ville,Région,Pays »), normalisés ; saisie libre acceptée avec virgules. */
function segmentsOf(value: string): string[] {
  return value
    .split(",")
    .map((s) => normalizeLabel(s))
    .filter(Boolean);
}

export type LocationMatch =
  | { status: "found"; location: DataForSeoLocation }
  | { status: "ambiguous"; candidates: DataForSeoLocation[] }
  | { status: "none" };

const isCity = (l: DataForSeoLocation) => (l.type ?? "").toLowerCase() === "city";

/**
 * Cherche un lieu par nom de ville. Règles (prudentes : mieux vaut refuser qu'enregistrer une mauvaise ville) :
 * - correspondance EXACTE seulement, insensible aux accents et à la casse : tous les segments saisis (« Abidjan » ou
 *   « Saint-Denis, Réunion ») doivent être les premiers segments du nom du lieu ; jamais de correspondance partielle ;
 * - les lieux de type « City » l'emportent sur les autres types (région, département…) ;
 * - plusieurs lieux distincts au meilleur niveau : « ambiguous » (l'appelant demande de préciser).
 */
export function matchLocation(locations: readonly DataForSeoLocation[], query: string): LocationMatch {
  const wanted = segmentsOf(query);
  if (wanted.length === 0) return { status: "none" };
  const matches = locations.filter((l) => {
    const have = segmentsOf(l.name);
    return have.length >= wanted.length && wanted.every((seg, i) => have[i] === seg);
  });
  if (matches.length === 0) return { status: "none" };
  const cities = matches.filter(isCity);
  const pool = cities.length > 0 ? cities : matches;
  const distinct = [...new Map(pool.map((l) => [l.code, l])).values()];
  if (distinct.length === 1) return { status: "found", location: distinct[0] };
  return { status: "ambiguous", candidates: distinct };
}

/**
 * Libellé lisible d'un lieu : « Abidjan, Côte d'Ivoire ». Le dernier segment du nom DataForSEO est le pays (en anglais) :
 * il est remplacé par `countryLabel` quand il est fourni ; les segments consécutifs identiques sont fusionnés.
 */
export function locationDisplayLabel(location: Pick<DataForSeoLocation, "name">, countryLabel?: string | null): string {
  const parts = location.name.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return location.name;
  const head = parts.length > 1 ? parts.slice(0, -1) : parts;
  const tail = parts.length > 1 ? (countryLabel?.trim() || parts[parts.length - 1]) : countryLabel?.trim();
  const all = tail ? [...head, tail] : head;
  return all.filter((p, i) => i === 0 || normalizeLabel(p) !== normalizeLabel(all[i - 1])).join(", ");
}
