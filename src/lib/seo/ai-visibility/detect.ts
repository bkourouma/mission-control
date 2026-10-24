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

/** Le domaine apparaît-il dans `hay` (déjà en minuscules) avec des bornes correctes ? Recherche linéaire, sans regex. */
function domainInLower(hay: string, d: string): boolean {
  let from = 0;
  for (;;) {
    const i = hay.indexOf(d, from);
    if (i < 0) return false;
    const before = hay[i - 1];
    const after = hay[i + d.length];
    const next2 = hay[i + d.length + 1];
    const beforeOk = !isWordChar(before) && before !== "-" && before !== "@";
    // Après : ni lettre/chiffre/tiret ; un point n'est admis que s'il termine la phrase (pas suivi d'un caractère de mot).
    const afterOk = !isWordChar(after) && after !== "-" && !(after === "." && (isWordChar(next2) || next2 === "-"));
    if (beforeOk && afterOk) return true;
    from = i + 1;
  }
}

/** Terme de marque en mot entier dans `hay` (déjà « foldé »). */
function wordInFolded(hay: string, term: string): boolean {
  let from = 0;
  for (;;) {
    const i = hay.indexOf(term, from);
    if (i < 0) return false;
    if (!isWordChar(hay[i - 1]) && !isWordChar(hay[i + term.length])) return true;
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
  return terms.some((b) => wordInFolded(folded, b));
}

export function mentionKind(inSources: boolean, inText: boolean): MentionKind {
  if (inSources && inText) return "both";
  if (inSources) return "source";
  if (inText) return "text";
  return "none";
}
