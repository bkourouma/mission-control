import { hostMatchesDomain, normalizeDomain } from "../../dataforseo/domain";
import type { MentionKind, VisibilitySource } from "./types";

const MAX_TEXT_CHARS = 50_000;
const MIN_BRAND_CHARS = 4;

/** Domaine ou sous-domaine du domaine dans les sources ; rang de la première source trouvée. */
export function findInSources(sources: VisibilitySource[], domain: string): { found: boolean; rank: number | null } {
  const d = normalizeDomain(domain);
  if (!d || !Array.isArray(sources)) return { found: false, rank: null };
  for (const s of sources) {
    if (s && typeof s.host === "string" && hostMatchesDomain(s.host, d)) return { found: true, rank: s.rank };
  }
  return { found: false, rank: null };
}

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Minuscules, sans accents, espaces compactés. */
function foldText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Position du domaine dans `hay` (déjà en minuscules) avec des bornes correctes ; -1 si absent. Recherche linéaire, sans regex. */
function domainIndexInLower(hay: string, d: string): number {
  let from = 0;
  for (;;) {
    const i = hay.indexOf(d, from);
    if (i < 0) return -1;
    const before = hay[i - 1];
    const after = hay[i + d.length];
    const next2 = hay[i + d.length + 1];
    const beforeOk = !isWordChar(before) && before !== "-" && before !== "@";
    // Après : ni lettre/chiffre/tiret ; un point n'est admis que s'il termine la phrase (pas suivi d'un caractère de mot).
    const afterOk = !isWordChar(after) && after !== "-" && !(after === "." && (isWordChar(next2) || next2 === "-"));
    if (beforeOk && afterOk) return i;
    from = i + 1;
  }
}

const domainInLower = (hay: string, d: string): boolean => domainIndexInLower(hay, d) >= 0;

/** Position du terme de marque en mot entier dans `hay` (déjà « foldé ») ; -1 si absent. */
function wordIndexInFolded(hay: string, term: string): number {
  let from = 0;
  for (;;) {
    const i = hay.indexOf(term, from);
    if (i < 0) return -1;
    if (!isWordChar(hay[i - 1]) && !isWordChar(hay[i + term.length])) return i;
    from = i + 1;
  }
}

/**
 * Le domaine (avec ou sans « www. » ou protocole) ou un nom de marque (≥ 4 caractères, mot entier, insensible à la
 * casse et aux accents) est-il nommé dans le texte ? Pas de faux positif « autreexemple.com » ni « exemple.com.evil.net ».
 */
export function findInText(text: string, domain: string, opts?: { brandTerms?: string[] }): boolean {
  if (typeof text !== "string" || !text) return false;
  const t = text.slice(0, MAX_TEXT_CHARS);
  const d = normalizeDomain(domain);
  if (d && domainInLower(t.toLowerCase(), d)) return true;
  const terms = (opts?.brandTerms ?? []).map((b) => (typeof b === "string" ? foldText(b) : "")).filter((b) => b.length >= MIN_BRAND_CHARS);
  if (terms.length === 0) return false;
  const folded = foldText(t);
  return terms.some((b) => wordIndexInFolded(folded, b) >= 0);
}

/**
 * Position (dans le texte « foldé » : minuscules, sans accents, espaces compactés) de la PREMIÈRE mention du domaine ou d'un
 * terme de marque ; -1 si absent. Les positions de plusieurs domaines du même texte sont comparables entre elles
 * (même système de coordonnées), pas avec les positions du texte d'origine. Mêmes règles de bornes que `findInText`.
 */
export function firstMentionIndex(text: string, domain: string, opts?: { brandTerms?: string[] }): number {
  if (typeof text !== "string" || !text) return -1;
  const folded = foldText(text.slice(0, MAX_TEXT_CHARS));
  const found: number[] = [];
  const d = normalizeDomain(domain);
  if (d) {
    const i = domainIndexInLower(folded, d);
    if (i >= 0) found.push(i);
  }
  for (const raw of opts?.brandTerms ?? []) {
    const term = typeof raw === "string" ? foldText(raw) : "";
    if (term.length < MIN_BRAND_CHARS) continue;
    const i = wordIndexInFolded(folded, term);
    if (i >= 0) found.push(i);
  }
  return found.length ? Math.min(...found) : -1;
}

export function mentionKind(inSources: boolean, inText: boolean): MentionKind {
  if (inSources && inText) return "both";
  if (inSources) return "source";
  if (inText) return "text";
  return "none";
}
