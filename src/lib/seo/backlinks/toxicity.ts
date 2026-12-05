/**
 * Score de spam des backlinks : seuils, niveaux et libellés (module PUR, importable côté navigateur et serveur).
 *
 * Le score de spam (0-100) est une ESTIMATION du fournisseur DataForSEO, pas une mesure de Google. Il sert uniquement à
 * attirer l'attention sur des liens à regarder de plus près : rien n'est supprimé ni désavoué automatiquement, et on ne
 * dit jamais qu'un lien est « toxique ».
 *
 * Hypothèse métier : le seuil « à surveiller » est volontairement bas (30 inclus) pour ne rien laisser passer sans
 * l'afficher ; il se règle ici, à un seul endroit.
 */

/** Score de spam (0-100) à partir duquel un lien ou un domaine est « à surveiller » (30 inclus). */
export const SPAM_WATCH_THRESHOLD = 30;

/** Score de spam à partir duquel le niveau passe de « faible » à « moyen » (10 inclus). Hypothèse d'affichage seulement. */
export const SPAM_MEDIUM_THRESHOLD = 10;

export type SpamLevel = "low" | "medium" | "watch";

export const SPAM_LEVEL_LABELS: Record<SpamLevel, string> = {
  low: "Faible",
  medium: "Moyen",
  watch: "À surveiller",
};

/** Libellé court de la colonne et des cartes. */
export const SPAM_SCORE_LABEL = "Score de spam";

/** Mention de prudence, à afficher à côté de tout score de spam. */
export const SPAM_PROVIDER_NOTE = "Estimation du fournisseur DataForSEO, pas une mesure de Google.";

/** Explication du filtre « À surveiller », avec le seuil. */
export const SPAM_FILTER_HELP = `À surveiller : score de spam d'au moins ${SPAM_WATCH_THRESHOLD} sur 100 (estimation du fournisseur DataForSEO). Ce seuil sert uniquement à attirer votre attention : rien n'est supprimé ni désavoué automatiquement.`;

/** Aide de la carte « Score de spam moyen des liens ». */
export const SPAM_AVERAGE_HELP =
  "Moyenne du score de spam (de 0 à 100) de vos liens entrants : estimation du fournisseur DataForSEO, pas une mesure de Google. Un score élevé invite à regarder les liens de plus près, il ne prouve rien.";

/** Aide de la carte « Liens cassés ». */
export const BROKEN_LINKS_HELP =
  "Liens venant d'autres sites vers une page de votre site qui n'existe plus ou renvoie une erreur. Les rediriger ou les remplacer permet de récupérer leur effet. Chiffre estimé par DataForSEO.";

function valid(score: number | null | undefined): score is number {
  return typeof score === "number" && Number.isFinite(score);
}

/** Le score atteint-il le seuil « à surveiller » ? Un score inconnu (null) n'est jamais à surveiller. */
export function isSpamWatch(score: number | null | undefined): boolean {
  return valid(score) && score >= SPAM_WATCH_THRESHOLD;
}

/** Niveau d'affichage ; null si le score est inconnu. */
export function spamLevel(score: number | null | undefined): SpamLevel | null {
  if (!valid(score)) return null;
  if (score >= SPAM_WATCH_THRESHOLD) return "watch";
  if (score >= SPAM_MEDIUM_THRESHOLD) return "medium";
  return "low";
}

/** « Faible », « Moyen », « À surveiller » ; null si inconnu. */
export function spamLevelLabel(score: number | null | undefined): string | null {
  const level = spamLevel(score);
  return level === null ? null : SPAM_LEVEL_LABELS[level];
}

/** Ramène un score reçu à un entier 0-100, ou null s'il est inconnu ou hors plage. */
export function cleanSpamScore(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) return null;
  return Math.round(value);
}

/** « 42 » ou « — » ; avec `withMax`, « 42 / 100 ». */
export function formatSpamScore(score: number | null | undefined, withMax = false): string {
  if (!valid(score)) return "—";
  const n = Math.round(score);
  return withMax ? `${n} / 100` : String(n);
}
