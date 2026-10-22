/**
 * Normalisation de base des mots, partagée par tous les modules de notes : minuscules, accents retirés,
 * apostrophes typographiques ramenées à l'apostrophe droite, ligatures développées.
 *
 * Fonctions pures, sans dépendance : utilisables dans le navigateur comme sur le serveur.
 */

const COMBINING_MARKS = /[\u0300-\u036f]/g;
const TYPOGRAPHIC_APOSTROPHES = /[\u2018\u2019\u02bc\u2032`´]/g;

/** Retire les accents (« Éléphant » devient « Eléphant ») et développe les ligatures « œ » et « æ ». */
export function stripAccents(text: string): string {
  return text
    .normalize("NFD")
    .replace(COMBINING_MARKS, "")
    .replace(/œ/g, "oe")
    .replace(/Œ/g, "Oe")
    .replace(/æ/g, "ae")
    .replace(/Æ/g, "Ae");
}

/** Mot comparable : minuscules, sans accent, apostrophe droite (« L’Été » devient « l'ete »). */
export function normalizeWord(word: string): string {
  return stripAccents(word.replace(TYPOGRAPHIC_APOSTROPHES, "'")).toLowerCase();
}

/** Texte comparable : comme `normalizeWord`, et l'espace insécable devient une espace ordinaire. */
export function normalizeText(text: string): string {
  return normalizeWord(text).replace(/[\u00a0\u202f]/g, " ");
}
