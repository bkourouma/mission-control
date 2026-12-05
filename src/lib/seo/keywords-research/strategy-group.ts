/**
 * Stratégie de contenu : regroupement des mots-clés en sujets d'après la ressemblance de leurs 10 premiers résultats.
 *
 * Module PUR (aucun accès base ni réseau). Règles :
 *  - deux mots-clés se ressemblent quand leurs 10 premiers résultats partagent au moins `STRATEGY_SIMILARITY_THRESHOLD`
 *    adresses (3 par défaut) ; les adresses sont comparées après normalisation (`normalizeUrlForCompare`) ;
 *  - l'algorithme est déterministe et SANS CHAÎNAGE : les mots-clés sont triés (volume décroissant, inconnu en dernier,
 *    puis difficulté croissante, puis ordre alphabétique) ; chacun rejoint le sujet existant dont la PAGE PILIER lui
 *    ressemble le plus, sinon il devient le pilier d'un nouveau sujet. Seul le pilier sert de référence : si A ressemble à
 *    B et B à C, C ne rejoint pas A pour autant ;
 *  - un mot-clé sans aucune adresse (relevé vide ou en échec) n'est rattaché à rien (`unassigned`).
 */
import { fingerprint } from "./cost";
import { normalizeKeyword, type StrategyKeyword, type StrategyPillar, type StrategyTopic } from "./types";

/** Adresses communes (sur les 10 premières) à partir desquelles deux mots-clés relèvent du même sujet. */
export const STRATEGY_SIMILARITY_THRESHOLD = 3;

export interface StrategyGroupInput {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  /** Adresses des 10 premiers résultats (vide si le relevé est vide ou a échoué). */
  urls: string[];
}

export interface StrategyGrouping {
  topics: StrategyTopic[];
  unassigned: StrategyKeyword[];
  /** Seuil utilisé (adresses communes minimales). */
  similarity: number;
}

const TRACKING_PARAM = /^(utm_.*|gclid|fbclid)$/i;

/**
 * Forme de comparaison d'une adresse : sans protocole, sans « www. », sans « / » final, sans fragment, sans paramètres de
 * suivi (utm_*, gclid, fbclid), domaine en minuscules. Le chemin garde sa casse : deux chemins différents restent différents.
 * Chaîne vide si l'adresse est inexploitable.
 */
export function normalizeUrlForCompare(raw: string): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text.replace(/^\/\//, "")}`);
  } catch {
    return "";
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!host) return "";
  const path = url.pathname.replace(/\/+$/, "");
  const params = [...url.searchParams.entries()].filter(([name]) => !TRACKING_PARAM.test(name));
  params.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : av > bv ? 1 : 0) : a < b ? -1 : 1));
  const query = params.length ? `?${params.map(([k, v]) => `${k}=${v}`).join("&")}` : "";
  return `${host}${path}${query}`;
}

/** Mot-clé prêt à regrouper (normalisé, adresses dédoublonnées). Partagé avec `strategy-plan.ts`. */
export interface Entry {
  keyword: string;
  volume: number | null;
  difficulty: number | null;
  /** Adresses d'origine, sans doublon (ordre de lecture). */
  urls: string[];
  keys: Set<string>;
}

function cmpNullLast(a: number | null, b: number | null, desc: boolean): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return desc ? b - a : a - b;
}

/** Volume décroissant (inconnu en dernier), puis difficulté croissante, puis ordre alphabétique. */
export function compareEntries(a: Entry, b: Entry): number {
  return cmpNullLast(a.volume, b.volume, true) || cmpNullLast(a.difficulty, b.difficulty, false) || (a.keyword < b.keyword ? -1 : a.keyword > b.keyword ? 1 : 0);
}

function toEntry(input: StrategyGroupInput): Entry {
  const keys = new Set<string>();
  const urls: string[] = [];
  for (const raw of input.urls ?? []) {
    const key = normalizeUrlForCompare(raw);
    if (!key || keys.has(key)) continue;
    keys.add(key);
    urls.push(String(raw).trim());
  }
  const num = (n: number | null): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);
  return { keyword: normalizeKeyword(input.keyword), volume: num(input.volume), difficulty: num(input.difficulty), urls, keys };
}

/** Doublon de mot-clé : garde le plus fort volume, puis le relevé le plus fourni, puis la difficulté la plus basse (indépendant de l'ordre d'entrée). */
function better(a: Entry, b: Entry): Entry {
  const byVolume = cmpNullLast(a.volume, b.volume, true);
  if (byVolume !== 0) return byVolume < 0 ? a : b;
  if (a.keys.size !== b.keys.size) return a.keys.size > b.keys.size ? a : b;
  const byDifficulty = cmpNullLast(a.difficulty, b.difficulty, false);
  if (byDifficulty !== 0) return byDifficulty < 0 ? a : b;
  return a.urls.join("\n") <= b.urls.join("\n") ? a : b;
}

/** Nombre d'adresses (normalisées) communes à deux relevés. */
export function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let count = 0;
  for (const key of small) if (large.has(key)) count += 1;
  return count;
}

export const plain = (e: Entry): StrategyKeyword => ({ keyword: e.keyword, volume: e.volume, difficulty: e.difficulty });

/** Seuil d'adresses communes lu dans les options (entier ≥ 1), sinon `STRATEGY_SIMILARITY_THRESHOLD`. */
export function resolveSerpThreshold(raw: number | undefined): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : STRATEGY_SIMILARITY_THRESHOLD;
}

/** Mots-clés normalisés, sans doublon (le plus fort volume l'emporte), triés par `compareEntries`. */
export function prepareEntries(inputs: readonly StrategyGroupInput[]): Entry[] {
  const unique = new Map<string, Entry>();
  for (const input of inputs) {
    const entry = toEntry(input);
    if (!entry.keyword) continue;
    const known = unique.get(entry.keyword);
    unique.set(entry.keyword, known ? better(known, entry) : entry);
  }
  return [...unique.values()].sort(compareEntries);
}

/** Adresses du pilier présentes dans le relevé d'au moins un autre mot-clé du sujet. */
export function pillarSharedUrls(pillar: Entry, others: readonly Entry[]): string[] {
  return pillar.urls.filter((url) => {
    const key = normalizeUrlForCompare(url);
    return others.some((other) => other.keys.has(key));
  });
}

/**
 * Format 1 (conservé pour les tests et la lecture des anciennes stratégies) : un sujet par recoupement des 10 premiers
 * résultats, sans filtre de pertinence. Les nouvelles stratégies passent par `buildStrategyPlan` (strategy-plan.ts).
 */
export function groupBySerpSimilarity(inputs: readonly StrategyGroupInput[], options: { threshold?: number } = {}): StrategyGrouping {
  const threshold = resolveSerpThreshold(options.threshold);
  const sorted = prepareEntries(inputs);

  const unassigned: StrategyKeyword[] = [];
  const groups: { pillar: Entry; subpages: Entry[] }[] = [];
  for (const entry of sorted) {
    if (entry.keys.size === 0) {
      unassigned.push(plain(entry));
      continue;
    }
    let best: { pillar: Entry; subpages: Entry[] } | null = null;
    let bestScore = 0;
    for (const group of groups) {
      const score = shared(group.pillar.keys, entry.keys);
      if (score >= threshold && score > bestScore) {
        best = group;
        bestScore = score;
      }
    }
    if (best) best.subpages.push(entry);
    else groups.push({ pillar: entry, subpages: [] });
  }

  const topics: StrategyTopic[] = groups.map(({ pillar, subpages }) => {
    const pillarDto: StrategyPillar = { ...plain(pillar), sharedUrls: pillarSharedUrls(pillar, subpages) };
    return {
      id: fingerprint(pillar.keyword),
      label: pillar.keyword,
      keywords: [plain(pillar), ...subpages.map(plain)],
      pillar: pillarDto,
      subpages: subpages.map(plain),
    };
  });

  return { topics, unassigned, similarity: threshold };
}
