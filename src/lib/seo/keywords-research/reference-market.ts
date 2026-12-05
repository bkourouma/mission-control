/**
 * Marché de référence d'une langue, pour élargir une recherche d'idées quand le pays visé rend trop peu de données
 * (exemple : la Côte d'Ivoire, où le fournisseur mesure peu de recherches, élargie à la France pour le français).
 *
 * Module PUR (aucun import serveur) : utilisable par les écrans comme par le serveur.
 * Règles :
 *  - « peu de données » : moins de `THIN_IDEAS_THRESHOLD` idées dans le mode affiché ;
 *  - un marché de référence par langue (`REFERENCE_COUNTRY_BY_LANGUAGE`) ; aucun pour une langue absente de la table ;
 *  - aucun élargissement quand le pays visé EST déjà le marché de référence ;
 *  - l'élargissement n'est jamais automatique : l'écran le propose, avec son devis, et n'appelle rien sans un clic.
 */
import { COUNTRY_LOCATION_CODES } from "@/lib/dataforseo/locations";

/** En dessous de ce nombre d'idées, l'écran explique le manque de données et propose l'élargissement. */
export const THIN_IDEAS_THRESHOLD = 10;

/** Marché de référence (code pays ISO) de chaque langue. */
export const REFERENCE_COUNTRY_BY_LANGUAGE: Readonly<Record<string, string>> = {
  fr: "fr",
  en: "us",
  es: "es",
  de: "de",
  it: "it",
};

/** Nom du pays avec son article (« la Côte d'Ivoire »), pour composer « pour la Côte d'Ivoire », « à la France ». */
const COUNTRY_NAMES: Readonly<Record<string, { name: string; article: "le" | "la" | "l'" | "les" }>> = {
  fr: { name: "France", article: "la" },
  ci: { name: "Côte d'Ivoire", article: "la" },
  sn: { name: "Sénégal", article: "le" },
  ma: { name: "Maroc", article: "le" },
  tn: { name: "Tunisie", article: "la" },
  dz: { name: "Algérie", article: "l'" },
  cm: { name: "Cameroun", article: "le" },
  be: { name: "Belgique", article: "la" },
  ch: { name: "Suisse", article: "la" },
  ca: { name: "Canada", article: "le" },
  us: { name: "États-Unis", article: "les" },
  gb: { name: "Royaume-Uni", article: "le" },
  de: { name: "Allemagne", article: "l'" },
  es: { name: "Espagne", article: "l'" },
  it: { name: "Italie", article: "l'" },
};

export interface MarketName {
  locationCode: number;
  /** « Côte d'Ivoire » */
  name: string;
  /** « la Côte d'Ivoire », « le Sénégal », « l'Algérie », « les États-Unis » */
  withArticle: string;
  /** « à la France », « au Sénégal », « à l'Espagne », « aux États-Unis » */
  toName: string;
  /** « de la France », « du Sénégal », « de l'Espagne », « des États-Unis » */
  ofName: string;
  /** « en France », « au Sénégal », « en Espagne », « aux États-Unis » */
  inName: string;
}

function isoOf(locationCode: number): string | null {
  for (const [iso, code] of Object.entries(COUNTRY_LOCATION_CODES)) if (code === locationCode) return iso;
  return null;
}

/** Nom d'un marché d'après son code de lieu ; null si le pays n'est pas connu. */
export function marketName(locationCode: number): MarketName | null {
  const iso = isoOf(locationCode);
  const entry = iso ? COUNTRY_NAMES[iso] : undefined;
  if (!entry) return null;
  const withArticle = entry.article === "l'" ? `l'${entry.name}` : `${entry.article} ${entry.name}`;
  const { name, article } = entry;
  const toName = article === "le" ? `au ${name}` : article === "les" ? `aux ${name}` : `à ${withArticle}`;
  const ofName = article === "le" ? `du ${name}` : article === "les" ? `des ${name}` : `de ${withArticle}`;
  const inName = article === "le" ? `au ${name}` : article === "les" ? `aux ${name}` : `en ${name}`;
  return { locationCode, name, withArticle, toName, ofName, inName };
}

/**
 * Marché de référence pour une recherche faite dans `locationCode` en `languageCode` ; null si la langue n'en a pas, si
 * son code de lieu est inconnu, ou si le pays visé est déjà ce marché.
 */
export function referenceMarketFor(languageCode: string, locationCode: number): MarketName | null {
  const iso = REFERENCE_COUNTRY_BY_LANGUAGE[languageCode.trim().toLowerCase()];
  const code = iso ? COUNTRY_LOCATION_CODES[iso] : undefined;
  if (code === undefined || code === locationCode) return null;
  return marketName(code);
}

/** Vrai si le nombre d'idées est trop faible pour être exploitable (moins de `THIN_IDEAS_THRESHOLD`). */
export function isThinIdeasCount(count: number): boolean {
  return Number.isFinite(count) && count < THIN_IDEAS_THRESHOLD;
}
