/**
 * Classement des textes d'ancre (marque, adresse nue, générique, mot-clé, autre) et répartitions (module PUR).
 */
import {
  ANCHOR_CATEGORIES,
  type AnchorCategory,
  type AnchorContext,
  type AnchorItem,
  type AnchorShare,
  type TopAnchor,
} from "./types";

/** Minuscules, sans accent, espaces réduits. */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Mots sans ponctuation. */
function words(text: string): string[] {
  return fold(text)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

const MAX_KEYWORDS = 200;

export function buildAnchorContext(site: { name: string; domain: string }, keywords: string[]): AnchorContext {
  const domain = fold(site.domain)
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "");
  const name = fold(site.name);
  const label = domain.split(".")[0] ?? "";
  const candidates = [name, name.replace(/[\s-]+/g, ""), label, label.replace(/-/g, "")];
  const brandTerms = [...new Set(candidates.filter((t) => t.length >= 3))];

  const seen = new Set<string>();
  const kws: string[] = [];
  for (const k of keywords) {
    const n = fold(k);
    if (n.length < 2 || seen.has(n)) continue;
    seen.add(n);
    kws.push(n);
    if (kws.length >= MAX_KEYWORDS) break;
  }
  return { domain, brandTerms, keywords: kws };
}

const NAKED_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/;

function isNaked(text: string): boolean {
  if (/^https?:\/\//.test(text) || text.startsWith("www.")) return true;
  if (/\s/.test(text)) return false;
  return NAKED_RE.test(text);
}

/** Mots vides ignorés pour juger du caractère générique. */
const STOP_WORDS = new Set(["le", "la", "les", "l", "de", "du", "des", "d", "un", "une", "et", "en", "a", "au", "aux", "the", "to", "of", "for", "and", "on", "in", "at", "s"]);

const GENERIC_WORDS = new Set([
  "ici", "cliquez", "cliquer", "savoir", "lire", "suite", "plus", "voir", "info", "infos", "information", "informations",
  "site", "web", "internet", "lien", "source", "visiter", "visitez", "decouvrir", "decouvrez", "telecharger", "telechargez",
  "page", "cette", "ce", "accueil", "home", "click", "here", "read", "more", "learn", "website", "link", "this", "visit",
  "via", "check", "out", "see", "details", "detail", "article",
]);

function isGeneric(tokens: string[]): boolean {
  const meaningful = tokens.filter((t) => !STOP_WORDS.has(t));
  return meaningful.length > 0 && meaningful.every((t) => GENERIC_WORDS.has(t));
}

export function classifyAnchor(anchor: string | null | undefined, ctx: AnchorContext): AnchorCategory {
  const text = fold(anchor ?? "");
  if (!text) return "other";
  if (isNaked(text)) return "naked";

  const squashed = text.replace(/[\s-]+/g, "");
  const domain = fold(ctx.domain);
  if (domain && text.includes(domain)) return "brand";
  for (const raw of ctx.brandTerms) {
    const term = fold(raw);
    if (term.length < 3) continue;
    if (text.includes(term)) return "brand";
    const squashedTerm = term.replace(/[\s-]+/g, "");
    if (squashedTerm.length >= 5 && squashed.includes(squashedTerm)) return "brand";
  }

  const tokens = words(text);
  if (isGeneric(tokens)) return "generic";

  const padded = ` ${tokens.join(" ")} `;
  for (const raw of ctx.keywords) {
    const kw = words(raw).join(" ");
    if (!kw) continue;
    if (padded.includes(` ${kw} `)) return "keyword";
    if (tokens.length >= 2 && ` ${kw} `.includes(padded)) return "keyword";
  }
  return "other";
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Répartition par type, pondérée par le nombre de liens ; toujours les 5 types, dans l'ordre. */
export function anchorDistribution(items: AnchorItem[], ctx: AnchorContext): AnchorShare[] {
  const counts: Record<AnchorCategory, number> = { brand: 0, naked: 0, generic: 0, keyword: 0, other: 0 };
  for (const item of items) {
    const n = item.backlinks;
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) continue;
    counts[classifyAnchor(item.anchor, ctx)] += n;
  }
  const total = ANCHOR_CATEGORIES.reduce((sum, c) => sum + counts[c], 0);
  return ANCHOR_CATEGORIES.map((category) => ({
    category,
    backlinks: counts[category],
    percent: total > 0 ? round1((counts[category] / total) * 100) : 0,
  }));
}

/** Ancres les plus fréquentes (nombre de liens décroissant) ; ancre vide ou sans nombre de liens exclue. */
export function topAnchors(items: AnchorItem[], ctx: AnchorContext, limit = 20): TopAnchor[] {
  return items
    .filter((i) => i.anchor.trim() !== "" && typeof i.backlinks === "number" && Number.isFinite(i.backlinks))
    .map((i) => ({
      anchor: i.anchor.trim(),
      category: classifyAnchor(i.anchor, ctx),
      backlinks: i.backlinks as number,
      referringDomains: i.referringDomains ?? null,
    }))
    .sort((a, b) => b.backlinks - a.backlinks || a.anchor.localeCompare(b.anchor, "fr"))
    .slice(0, Math.max(0, limit));
}
