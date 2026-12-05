/**
 * Slug d'un article (fin de l'adresse de la page) : fonctions pures, utilisables côté navigateur comme côté serveur.
 *
 * - `slugify(titre)` propose un slug : minuscules, sans accent, mots vides français retirés, tirets simples,
 *   75 caractères au plus (coupe sur un mot entier).
 * - `validateSlug(valeur)` explique en français pourquoi un slug saisi à la main est refusé (ou renvoie null).
 *
 * La liste des mots vides est celle des notes en direct (`scoring/stopwords.ts`) : aucune seconde liste.
 */
import { normalizeWord } from "./scoring/normalize";
import { STOPWORDS } from "./scoring/stopwords";
import { PUBLICATION_LIMITS, SLUG_PATTERN } from "./types";

/** Longueur maximale d'un slug proposé par `slugify` (inférieure à la limite de saisie, `PUBLICATION_LIMITS.slug`). */
export const SLUG_SUGGESTED_MAX = 75;

/** Coupe une liste de mots à `max` caractères (tirets compris) sans couper un mot ; un premier mot trop long est coupé net. */
function joinWithinLimit(words: readonly string[], max: number): string {
  let out = "";
  for (const word of words) {
    const next = out ? `${out}-${word}` : word;
    if (next.length > max) {
      if (!out) out = word.slice(0, max);
      break;
    }
    out = next;
  }
  return out;
}

/**
 * Slug proposé pour un titre. Chaîne vide si le titre ne contient aucune lettre ni aucun chiffre.
 * Si le titre n'est fait que de mots vides (« Le », « Et alors »), les mots sont conservés pour ne pas rendre un slug vide.
 * Le résultat respecte toujours `SLUG_PATTERN` (ou est vide).
 */
export function slugify(title: string, max: number = SLUG_SUGGESTED_MAX): string {
  const words = normalizeWord(title ?? "")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
  const meaningful = words.filter((w) => !STOPWORDS.has(w));
  const kept = meaningful.length > 0 ? meaningful : words;
  return joinWithinLimit(kept, Math.max(1, Math.trunc(max)));
}

/**
 * Message d'erreur en français pour un slug saisi, ou null s'il est valide.
 * Un slug vide est valide : le slug est facultatif (« pas de slug choisi »).
 */
export function validateSlug(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value !== value.trim()) return "Le slug ne doit pas commencer ni finir par une espace.";
  if (value.length > PUBLICATION_LIMITS.slug) return `Le slug ne peut pas dépasser ${PUBLICATION_LIMITS.slug} caractères.`;
  if (/\s/.test(value)) return "Le slug ne doit pas contenir d'espace : séparez les mots par des tirets.";
  if (value.includes("/") || value.includes("\\")) return "Le slug ne doit pas contenir de barre oblique : il désigne une seule page.";
  if (/[A-Z]/.test(value)) return "Le slug doit être écrit en minuscules.";
  if (/[^\x00-\x7f]/.test(value)) return "Le slug ne doit pas contenir d'accent ni de caractère spécial.";
  if (value.startsWith("-") || value.endsWith("-")) return "Le slug ne doit ni commencer ni finir par un tiret.";
  if (value.includes("--")) return "Le slug ne doit pas contenir deux tirets de suite.";
  if (!SLUG_PATTERN.test(value)) return "Le slug ne peut contenir que des lettres minuscules, des chiffres et des tirets.";
  return null;
}
