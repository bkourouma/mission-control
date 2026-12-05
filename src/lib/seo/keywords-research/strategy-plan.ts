/**
 * Stratégie de contenu, format 2 : pertinence, regroupement des mots-clés en sujets et rôle des pages.
 *
 * Module PUR et déterministe (aucun accès base, réseau ni modèle d'IA ; le résultat ne dépend pas de l'ordre d'entrée).
 *
 * Mots d'un mot-clé : mots de contenu (`tokenizeKeyword`, mots vides et lettres isolées retirés) réduits à leur racine
 * (`stemFrench` : accents, pluriels et féminins ignorés, « école » ~ « écoles »).
 *
 * 1. Pertinence (pour chaque mot-clé qui n'est pas un mot-clé de départ, jugé contre le mot-clé de départ qui lui
 *    convient le mieux ; détail dans `judge`) :
 *    - R1 il reprend au moins `min(2, n)` mots du mot-clé de départ (n = nombre de mots de contenu du départ ; un type de
 *      produit en remplace un autre : « erp scolaire » ~ « logiciel scolaire ») ;
 *    - R2 s'il ne reprend aucun mot de DOMAINE du départ (mots non génériques : « scolaire » dans « logiciel gestion
 *      scolaire »), il porte un mot de domaine de la fiche du site (« école ») ou d'un autre départ ;
 *    - R3 au moins la moitié de ses propres mots sont connus : présents dans un mot-clé de départ ou dans la fiche du site
 *      (activité, public, produits).
 *    Exception : un mot-clé dont les 10 premiers résultats partagent au moins `serpThreshold` adresses avec ceux d'un
 *    mot-clé de départ est pertinent (Google le traite comme le même sujet). Sinon il est écarté (« Écartés (hors sujet) »)
 *    avec une raison lisible. Si aucun mot-clé de départ n'a de mot de contenu, rien n'est écarté.
 * 2. Regroupement des mots-clés pertinents, SANS CHAÎNAGE : les mots-clés de départ d'abord (dans l'ordre donné), puis les
 *    autres par volume décroissant (inconnu en dernier), difficulté croissante, ordre alphabétique. Chacun rejoint le
 *    sujet dont le mot-clé central lui ressemble le plus, si la ressemblance atteint `STRATEGY_LEXICAL_THRESHOLD` ; sinon
 *    il ouvre un nouveau sujet. Ressemblance : coefficient de Dice sur les racines (2 × communes / total), ou 1 si les
 *    10 premiers résultats partagent au moins `serpThreshold` adresses (donnée déjà payée par la stratégie).
 * 3. Rôles : un sujet d'un seul mot-clé (hors mot-clé de départ) n'en est pas un. Ce mot-clé isolé devient une page de
 *    soutien du sujet le plus proche (au moins une racine ou une adresse commune avec l'un de ses mots-clés), sinon il est
 *    « à part » (`unassigned`). La page pilier est réservée à l'affichage aux sujets d'au moins
 *    `STRATEGY_PILLAR_MIN_KEYWORDS` mots-clés (`strategyPageRole`, types.ts).
 */
import { fingerprint } from "./cost";
import { isFrenchStopword, stemFrench, tokenizeKeyword } from "./french-stem";
import { compareEntries, pillarSharedUrls, plain, prepareEntries, resolveSerpThreshold, shared, type Entry, type StrategyGroupInput } from "./strategy-group";
import {
  CONTENT_STRATEGY_RESULT_VERSION,
  STRATEGY_PILLAR_MIN_KEYWORDS,
  normalizeKeyword,
  type StrategyDiscardedKeyword,
  type StrategyKeyword,
  type StrategyTopic,
} from "./types";

/** Ressemblance (Dice sur les racines) à partir de laquelle un mot-clé rejoint un sujet. */
export const STRATEGY_LEXICAL_THRESHOLD = 0.5;
/** Part minimale des mots d'un mot-clé qui doivent être connus (départ ou fiche du site). */
export const STRATEGY_KNOWN_WORDS_SHARE = 0.5;

export interface StrategyPlanOptions {
  /** Mots-clés de départ (normalisés ou non). */
  seeds: readonly string[];
  /** Texte de la fiche du site (activité, public, produits) ; vide ou absent : seuls les mots-clés de départ comptent. */
  siteContext?: string;
  /** Adresses communes à partir desquelles deux relevés désignent le même sujet (3 par défaut). */
  serpThreshold?: number;
  /** Seuil de la page pilier enregistré avec le résultat (3 par défaut). */
  pillarMinKeywords?: number;
}

export interface StrategyPlan {
  version: number;
  topics: StrategyTopic[];
  /** Mots-clés isolés sans sujet proche : à traiter à part. */
  unassigned: StrategyKeyword[];
  discarded: StrategyDiscardedKeyword[];
  similarity: number;
  pillarMinKeywords: number;
}

// ─────────────────────────────────────────────────────────────
// Mots
// ─────────────────────────────────────────────────────────────

interface Words {
  /** Racines sans doublon, dans l'ordre d'apparition. */
  stems: string[];
  /** Première forme rencontrée de chaque racine (accents d'origine), pour les raisons affichées. */
  surfaces: Map<string, string>;
}

/** Mots de contenu d'un texte : mots vides et lettres isolées retirés, racines sans doublon. */
export function contentWords(text: string): Words {
  const stems: string[] = [];
  const surfaces = new Map<string, string>();
  for (const token of tokenizeKeyword(text)) {
    if (isFrenchStopword(token) || /^\p{L}$/u.test(token)) continue;
    const stem = stemFrench(token);
    if (!stem || surfaces.has(stem)) continue;
    surfaces.set(stem, token);
    stems.push(stem);
  }
  return { stems, surfaces };
}

function dice(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let common = 0;
  for (const stem of a) if (b.has(stem)) common += 1;
  return (2 * common) / (a.size + b.size);
}

function quoteList(words: readonly string[]): string {
  const quoted = words.map((w) => `« ${w} »`);
  if (quoted.length <= 1) return quoted.join("");
  return `${quoted.slice(0, -1).join(", ")} et ${quoted[quoted.length - 1]}`;
}

// ─────────────────────────────────────────────────────────────
// Pertinence
// ─────────────────────────────────────────────────────────────

/**
 * Mots « génériques » : type de produit, fonction ou qualificatif commercial. Ils ne disent pas DE QUOI parle un mot-clé :
 * « logiciel de gestion de stock » partage « logiciel » et « gestion » avec « logiciel gestion scolaire » mais pas son
 * domaine. Comparés après réduction à la racine.
 */
const GENERIC_WORDS = [
  "logiciel", "progiciel", "application", "appli", "app", "outil", "plateforme", "solution", "programme", "système", "systeme",
  "erp", "saas", "site", "service", "gestion", "gérer", "gerer", "meilleur", "gratuit", "gratuite", "prix", "tarif", "coût", "cout",
  "devis", "pdf", "exemple", "modèle", "modele", "ligne", "télécharger", "telecharger", "téléchargement", "avis", "comparatif",
  "définition", "definition", "comment", "quel", "quelle", "quels", "quelles", "pourquoi",
];
const GENERIC_STEMS: ReadonlySet<string> = new Set(GENERIC_WORDS.map((w) => stemFrench(w)));

/**
 * Types de produit interchangeables : « erp scolaire » vaut « logiciel scolaire ». Pour R1, un type de produit du mot-clé
 * compte pour un mot du départ quand le départ en porte un autre (une fois au plus).
 */
const PRODUCT_WORDS = ["logiciel", "progiciel", "application", "appli", "app", "outil", "plateforme", "solution", "programme", "système", "systeme", "erp", "saas"];
const PRODUCT_STEMS: ReadonlySet<string> = new Set(PRODUCT_WORDS.map((w) => stemFrench(w)));

interface SeedRef {
  keyword: string;
  stems: Set<string>;
  /** Racines qui disent le domaine du mot-clé de départ (non génériques) ; vide si toutes sont génériques. */
  specific: string[];
  surfaces: Map<string, string>;
  /** Adresses normalisées de ses 10 premiers résultats (vide si inconnues). */
  keys: ReadonlySet<string>;
}

interface RelevanceContext {
  seeds: SeedRef[];
  /** Racines connues : celles de tous les mots-clés de départ et de la fiche du site. */
  known: Set<string>;
  /** Racines connues non génériques : elles situent un mot-clé dans le domaine du site. */
  domain: Set<string>;
  hasSite: boolean;
  serpThreshold: number;
}

export interface RelevanceVerdict {
  relevant: boolean;
  /** Raison française quand le mot-clé est écarté ; null sinon. */
  reason: string | null;
}

function relevanceContext(seeds: readonly { keyword: string; keys: ReadonlySet<string> }[], siteContext: string, serpThreshold: number): RelevanceContext {
  const refs: SeedRef[] = [];
  const known = new Set<string>();
  for (const seed of seeds) {
    const words = contentWords(seed.keyword);
    for (const stem of words.stems) known.add(stem);
    if (words.stems.length > 0) {
      refs.push({ keyword: seed.keyword, stems: new Set(words.stems), specific: words.stems.filter((s) => !GENERIC_STEMS.has(s)), surfaces: words.surfaces, keys: seed.keys });
    }
  }
  const site = contentWords(siteContext).stems;
  for (const stem of site) known.add(stem);
  const domain = new Set([...known].filter((s) => !GENERIC_STEMS.has(s)));
  return { seeds: refs, known, domain, hasSite: site.length > 0, serpThreshold };
}

interface SeedScore {
  seed: SeedRef;
  hits: number;
  required: number;
}

const oriente = (words: readonly string[]) => `${quoteList(words)} ${words.length > 1 ? "orientent" : "oriente"} vers un autre sujet`;

/**
 * Règles, dans l'ordre (la première qui échoue donne la raison) :
 *  R1 au moins `min(2, n)` mots du mot-clé de départ le plus proche (un type de produit peut en remplacer un autre :
 *     `PRODUCT_WORDS`) ;
 *  R2 s'il lui manque tous les mots de domaine de ce départ, il doit porter un mot de domaine de la fiche du site (ou d'un
 *     autre départ) : « logiciel de gestion d'école » passe si la fiche parle d'école, « logiciel de gestion de stock » non ;
 *  R3 au moins la moitié de ses mots sont connus (départs ou fiche du site).
 */
function judge(keyword: string, keys: ReadonlySet<string>, ctx: RelevanceContext): RelevanceVerdict {
  if (ctx.seeds.length === 0) return { relevant: true, reason: null };
  for (const seed of ctx.seeds) {
    if (keys.size > 0 && seed.keys.size > 0 && shared(seed.keys, keys) >= ctx.serpThreshold) return { relevant: true, reason: null };
  }
  const words = contentWords(keyword);
  if (words.stems.length === 0) return { relevant: false, reason: "Aucun mot significatif." };
  const surface = (s: string) => words.surfaces.get(s) ?? s;
  const foreign = words.stems.filter((s) => !ctx.known.has(s)).map(surface);

  let best: SeedScore | null = null;
  for (const seed of ctx.seeds) {
    const direct = words.stems.filter((s) => seed.stems.has(s));
    const seedProductMissing = [...seed.stems].some((s) => PRODUCT_STEMS.has(s) && !direct.includes(s));
    const productSubstitute = seedProductMissing && words.stems.some((s) => PRODUCT_STEMS.has(s) && !seed.stems.has(s));
    const hits = direct.length + (productSubstitute ? 1 : 0);
    const required = Math.min(2, seed.stems.size);
    if (!best || hits / required > best.hits / best.required) best = { seed, hits, required };
  }
  if (!best) return { relevant: true, reason: null };
  const seed = best.seed;
  const seedName = `« ${seed.keyword} »`;

  // R1
  if (best.hits < best.required) {
    const common = words.stems.filter((s) => seed.stems.has(s)).map(surface);
    if (common.length === 0) {
      const inSite = ctx.hasSite && words.stems.some((s) => ctx.known.has(s));
      return { relevant: false, reason: `Aucun mot en commun avec ${seedName}${ctx.hasSite && !inSite ? " ni avec la fiche du site" : ""}.` };
    }
    const lead = `Un seul mot en commun avec ${seedName} (${quoteList(common)})`;
    return { relevant: false, reason: foreign.length === 0 ? `${lead} : trop peu pour le même sujet.` : `${lead} : ${oriente(foreign)}.` };
  }

  // R2
  if (seed.specific.length > 0 && !words.stems.some((s) => seed.specific.includes(s)) && !words.stems.some((s) => ctx.domain.has(s))) {
    const missing = quoteList(seed.specific.map((s) => seed.surfaces.get(s) ?? s));
    const other = words.stems.filter((s) => !GENERIC_STEMS.has(s)).map(surface);
    if (other.length === 0) {
      return { relevant: false, reason: `Ne reprend pas ${missing}${ctx.hasSite ? " ni un mot de la fiche du site" : ""} : le domaine n'est pas précisé.` };
    }
    return { relevant: false, reason: `Ne reprend pas ${missing} : ${oriente(other)}.` };
  }

  // R3
  const knownShare = words.stems.filter((s) => ctx.known.has(s)).length / words.stems.length;
  if (knownShare >= STRATEGY_KNOWN_WORDS_SHARE) return { relevant: true, reason: null };
  const elsewhere = ctx.hasSite ? `ni dans ${seedName}, ni dans la fiche du site` : `absent${foreign.length > 1 ? "s" : ""} de ${seedName}`;
  return { relevant: false, reason: `Trop de mots étrangers au sujet : ${quoteList(foreign)} (${elsewhere}).` };
}

/**
 * Pertinence d'un mot-clé par rapport aux mots-clés de départ et à la fiche du site (règle en tête de fichier).
 * `urls` : adresses de ses 10 premiers résultats (facultatif), `seedUrls` : celles des mots-clés de départ.
 */
export function assessKeywordRelevance(
  keyword: string,
  options: { seeds: readonly string[]; siteContext?: string; urls?: readonly string[]; seedUrls?: Readonly<Record<string, readonly string[]>>; serpThreshold?: number },
): RelevanceVerdict {
  const serpThreshold = resolveSerpThreshold(options.serpThreshold);
  const entries = prepareEntries([
    { keyword, volume: null, difficulty: null, urls: [...(options.urls ?? [])] },
    ...options.seeds.map((seed) => ({ keyword: seed, volume: null, difficulty: null, urls: [...(options.seedUrls?.[normalizeKeyword(seed)] ?? options.seedUrls?.[seed] ?? [])] })),
  ]);
  const byKeyword = new Map(entries.map((e) => [e.keyword, e]));
  const normalized = normalizeKeyword(keyword);
  const seeds = [...new Set(options.seeds.map(normalizeKeyword).filter(Boolean))];
  if (seeds.includes(normalized)) return { relevant: true, reason: null };
  const ctx = relevanceContext(
    seeds.map((s) => ({ keyword: s, keys: byKeyword.get(s)?.keys ?? new Set<string>() })),
    options.siteContext ?? "",
    serpThreshold,
  );
  return judge(normalized, byKeyword.get(normalized)?.keys ?? new Set<string>(), ctx);
}

// ─────────────────────────────────────────────────────────────
// Regroupement
// ─────────────────────────────────────────────────────────────

interface Item {
  entry: Entry;
  stems: Set<string>;
  isSeed: boolean;
}

interface Group {
  center: Item;
  members: Item[];
  supports: Item[];
}

function resemblance(a: Item, b: Item, serpThreshold: number): number {
  if (a.entry.keys.size > 0 && b.entry.keys.size > 0 && shared(a.entry.keys, b.entry.keys) >= serpThreshold) return 1;
  return dice(a.stems, b.stems);
}

/** Proximité d'un mot-clé isolé avec un sujet : meilleure ressemblance avec l'un de ses mots-clés, ou adresses communes. */
function closeness(item: Item, group: Group, serpThreshold: number): number {
  let best = 0;
  for (const member of group.members) {
    const lexical = resemblance(item, member, serpThreshold);
    const urls = item.entry.keys.size > 0 && member.entry.keys.size > 0 ? shared(item.entry.keys, member.entry.keys) : 0;
    // Une adresse commune seule rapproche moins qu'un mot commun (au plus 10 adresses : au plus 0,1).
    best = Math.max(best, lexical, urls / 100);
  }
  return best;
}

function byEntry(a: Item, b: Item): number {
  return compareEntries(a.entry, b.entry);
}

/** Construit le plan (format 2) : pertinence, sujets, pages de soutien, mots-clés à part et écartés. */
export function buildStrategyPlan(inputs: readonly StrategyGroupInput[], options: StrategyPlanOptions): StrategyPlan {
  const serpThreshold = resolveSerpThreshold(options.serpThreshold);
  const rawMin = options.pillarMinKeywords;
  const pillarMinKeywords = typeof rawMin === "number" && Number.isFinite(rawMin) && rawMin >= 2 ? Math.floor(rawMin) : STRATEGY_PILLAR_MIN_KEYWORDS;
  const seeds = [...new Set(options.seeds.map(normalizeKeyword).filter(Boolean))];
  const seedSet = new Set(seeds);

  const entries = prepareEntries(inputs);
  const byKeyword = new Map(entries.map((e) => [e.keyword, e]));
  const ctx = relevanceContext(
    seeds.map((s) => ({ keyword: s, keys: byKeyword.get(s)?.keys ?? new Set<string>() })),
    options.siteContext ?? "",
    serpThreshold,
  );

  // 1. Pertinence.
  const kept: Item[] = [];
  const discarded: StrategyDiscardedKeyword[] = [];
  for (const entry of entries) {
    const isSeed = seedSet.has(entry.keyword);
    const verdict = isSeed ? { relevant: true, reason: null } : judge(entry.keyword, entry.keys, ctx);
    if (verdict.relevant) kept.push({ entry, stems: new Set(contentWords(entry.keyword).stems), isSeed });
    else discarded.push({ ...plain(entry), reason: verdict.reason ?? "Hors sujet." });
  }

  // 2. Regroupement : mots-clés de départ d'abord (ordre donné), puis les autres (ordre de `prepareEntries`).
  const seedRank = new Map(seeds.map((s, i) => [s, i]));
  const ordered = [...kept.filter((i) => i.isSeed).sort((a, b) => (seedRank.get(a.entry.keyword) ?? 0) - (seedRank.get(b.entry.keyword) ?? 0)), ...kept.filter((i) => !i.isSeed)];
  const groups: Group[] = [];
  for (const item of ordered) {
    let best: Group | null = null;
    let bestScore = 0;
    for (const group of groups) {
      const score = resemblance(item, group.center, serpThreshold);
      if (score >= STRATEGY_LEXICAL_THRESHOLD && score > bestScore) {
        best = group;
        bestScore = score;
      }
    }
    if (best) best.members.push(item);
    else groups.push({ center: item, members: [item], supports: [] });
  }

  // 3. Mots-clés isolés : page de soutien du sujet le plus proche, sinon à part.
  const topicsGroups = groups.filter((g) => g.members.length >= 2 || g.center.isSeed);
  const unassigned: StrategyKeyword[] = [];
  for (const group of groups) {
    if (topicsGroups.includes(group)) continue;
    const item = group.center;
    let host: Group | null = null;
    let hostScore = 0;
    for (const candidate of topicsGroups) {
      const score = closeness(item, candidate, serpThreshold);
      if (score > hostScore) {
        host = candidate;
        hostScore = score;
      }
    }
    if (host) host.supports.push(item);
    else unassigned.push(plain(item.entry));
  }

  const topics: StrategyTopic[] = topicsGroups.map((group) => {
    const pillar = group.center.entry;
    const subpages = group.members.filter((m) => m !== group.center).sort(byEntry);
    const supports = [...group.supports].sort(byEntry);
    const others = [...subpages, ...supports].map((i) => i.entry);
    return {
      id: fingerprint(pillar.keyword),
      label: pillar.keyword,
      keywords: [plain(pillar), ...subpages.map((i) => plain(i.entry))],
      pillar: { ...plain(pillar), sharedUrls: pillarSharedUrls(pillar, others) },
      subpages: subpages.map((i) => plain(i.entry)),
      supports: supports.map((i) => plain(i.entry)),
    };
  });

  return { version: CONTENT_STRATEGY_RESULT_VERSION, topics, unassigned, discarded, similarity: serpThreshold, pillarMinKeywords };
}
