/**
 * Validation des formulaires de gestion des mots-clés (PURE, côté navigateur) : plafond, longueurs, normalisation.
 * L'analyse des fichiers CSV/TXT n'est PLUS faite ici : elle est faite par le serveur (`src/lib/seo/keyword-import.ts`,
 * route `POST /api/seo/<siteId>/mots-cles/import`) ; l'écran affiche le rapport du serveur.
 */
import { readMaxKeywordsPerSite } from "@/lib/dataforseo/caps";

/**
 * Plafond de mots-clés suivis par site : 500 par défaut, réglable côté SERVEUR par `SEO_MAX_KEYWORDS_PER_SITE`.
 * Dans le navigateur cette constante vaut toujours le défaut : les composants client affichent la valeur reçue du serveur
 * (`KeywordAdminView.maxKeywords`), jamais cette constante.
 */
export const MAX_KEYWORDS_PER_SITE = readMaxKeywordsPerSite();
/** Longueur maximale d'un mot-clé normalisé. Au-delà, la saisie est refusée (jamais tronquée en silence). */
export const MAX_QUERY_LENGTH = 120;
/** Étiquettes gardées par mot-clé et longueur maximale d'une étiquette. */
export const MAX_TAGS_PER_KEYWORD = 10;
export const MAX_TAG_LENGTH = 40;

/** Minuscules, espaces repliés (y compris insécables), sans espace aux extrémités. */
export function normalizeQuery(raw: string): string {
  return raw.replace(/[\s  ]+/g, " ").trim().toLowerCase();
}

/** Étiquettes : minuscules, sans doublon ni vide, longueur bornée. */
export function normalizeTags(raw: string | readonly string[]): string[] {
  const parts = typeof raw === "string" ? raw.split(/[|,;]/) : raw;
  const out: string[] = [];
  for (const p of parts) {
    const tag = normalizeQuery(p);
    if (tag && tag.length <= MAX_TAG_LENGTH && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS_PER_KEYWORD) break;
  }
  return out;
}

/** Page cible acceptée : adresse http(s) ou chemin du site commençant par « / ». */
export function normalizePage(raw: string): string | null | "invalid" {
  const v = raw.trim();
  if (v === "") return null;
  if (v.startsWith("/") && !v.startsWith("//")) return v;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? v : "invalid";
  } catch {
    return "invalid";
  }
}
