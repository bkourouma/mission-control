/**
 * Plafonds réglables par variables d'environnement (lecture PURE, sans accès réseau ni base).
 *
 * - `DATAFORSEO_MONTHLY_CAP_USD` : plafond mensuel de dépense DataForSEO, en dollars (défaut 50).
 * - `SEO_MAX_KEYWORDS_PER_SITE` : nombre maximal de mots-clés suivis par site (défaut 500).
 *
 * Une valeur absente, vide, non numérique ou hors bornes est IGNORÉE : le défaut s'applique (jamais d'erreur au démarrage,
 * jamais de plafond « ouvert » par une faute de frappe).
 *
 * Ces variables ne sont lues que côté SERVEUR (pas de préfixe `NEXT_PUBLIC_`) : dans le navigateur, `process.env` ne les
 * contient pas. Les composants client reçoivent donc la valeur réelle par propriété ; ils n'importent jamais la constante.
 */

export type CapsEnv = Readonly<Record<string, string | undefined>>;

export const DEFAULT_MONTHLY_CAP_USD_VALUE = 50;
/**
 * Plafond maximal accepté : 1 000 $, soit 20 fois le défaut. Au-delà, c'est presque sûrement une faute de frappe
 * (ex. 5000 au lieu de 50) qui autoriserait une dépense non voulue : le défaut s'applique alors.
 */
export const MAX_MONTHLY_CAP_USD_VALUE = 1000;

export const DEFAULT_MAX_KEYWORDS_PER_SITE = 500;
/** Bornes : au moins 1 mot-clé ; au plus 5 000, soit la taille maximale d'un envoi en masse (schéma du serveur). */
export const MIN_KEYWORDS_PER_SITE_VALUE = 1;
export const MAX_KEYWORDS_PER_SITE_VALUE = 5000;

/** Environnement du processus, sans jamais échouer (navigateur, tests sans `process`). */
export function processEnv(): CapsEnv {
  return typeof process !== "undefined" ? process.env : {};
}

/** Plafond mensuel DataForSEO (dollars) : nombre décimal strictement positif, au plus 1 000 ; sinon 50. */
export function readMonthlyCapUsd(env: CapsEnv = processEnv()): number {
  const raw = env.DATAFORSEO_MONTHLY_CAP_USD?.trim() ?? "";
  if (!/^\d+(\.\d+)?$/.test(raw)) return DEFAULT_MONTHLY_CAP_USD_VALUE;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 && value <= MAX_MONTHLY_CAP_USD_VALUE ? value : DEFAULT_MONTHLY_CAP_USD_VALUE;
}

/** Plafond de mots-clés suivis par site : entier de 1 à 5 000 ; sinon 500. */
export function readMaxKeywordsPerSite(env: CapsEnv = processEnv()): number {
  const raw = env.SEO_MAX_KEYWORDS_PER_SITE?.trim() ?? "";
  if (!/^\d+$/.test(raw)) return DEFAULT_MAX_KEYWORDS_PER_SITE;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= MIN_KEYWORDS_PER_SITE_VALUE && value <= MAX_KEYWORDS_PER_SITE_VALUE ? value : DEFAULT_MAX_KEYWORDS_PER_SITE;
}
