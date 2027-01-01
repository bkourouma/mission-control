/**
 * Calculs PURS de l'écran Concurrents (F12) depuis les relevés SeoRankCheck : aucun import de Prisma ni de Node.
 * Les lectures sont dans `competitors-data.ts`. Tout ce qui sort est sérialisable en JSON.
 */
import { hostMatchesDomain, normalizeDomain } from "@/lib/dataforseo/domain";
import type { DiscoveryRow, DomainMetrics, SerpFeatureStat, VariationKind, VariationRow } from "./competitors-types";
import { VARIATION_KINDS } from "./competitors-types";
import { ctrAt, type CtrFn } from "./rank-ctr";
import { rankedAverage } from "./rank-metrics-average";
import { computeIndicators } from "./rank-metrics-core";
import { SERP_FEATURES } from "./rank-types";
import type { IsoDay, RankResult, SerpFeature } from "./rank-types";

// ─────────────────────────────────────────────────────────────
// Domaines génériques
// ─────────────────────────────────────────────────────────────

/** Plateformes généralistes, masquées par défaut dans la découverte. */
export const GENERIC_DOMAINS: readonly string[] = [
  "wikipedia.org",
  "youtube.com",
  "facebook.com",
  "instagram.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "tiktok.com",
  "pinterest.com",
  "reddit.com",
  "quora.com",
  "medium.com",
  "amazon.com",
  "amazon.fr",
  "ebay.com",
  "aliexpress.com",
  "google.com",
  "yelp.com",
  "tripadvisor.com",
  "tripadvisor.fr",
];

export function isGenericDomain(host: string): boolean {
  return GENERIC_DOMAINS.some((d) => hostMatchesDomain(host, d));
}

// ─────────────────────────────────────────────────────────────
// Semaines
// ─────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;

function dayMs(day: IsoDay): number {
  return Date.parse(`${day}T00:00:00Z`);
}

/** Jour AAAA-MM-JJ décalé de `n` jours (UTC). */
export function addDays(day: IsoDay, n: number): IsoDay {
  return new Date(dayMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Semaine de référence : parmi les semaines disponibles ANTÉRIEURES à la dernière, la plus proche de
 * « dernière − windowDays jours » (à égalité, la plus ancienne). null s'il n'y en a aucune.
 */
export function pickReferenceWeek(weeks: readonly IsoDay[], latest: IsoDay, windowDays: number): IsoDay | null {
  const target = dayMs(latest) - windowDays * DAY_MS;
  let best: IsoDay | null = null;
  let bestGap = Infinity;
  for (const w of [...weeks].sort()) {
    if (w >= latest) continue;
    const gap = Math.abs(dayMs(w) - target);
    if (gap < bestGap) {
      best = w;
      bestGap = gap;
    }
  }
  return best;
}

/** Relevés d'une même semaine : garde, par mot-clé, le plus récent (`checkedAt`). */
export function dedupeByKeyword<T extends { keywordId: string; checkedAt: Date | number }>(rows: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    const prev = best.get(r.keywordId);
    if (!prev || +r.checkedAt >= +prev.checkedAt) best.set(r.keywordId, r);
  }
  return [...best.values()];
}

// ─────────────────────────────────────────────────────────────
// Entrées
// ─────────────────────────────────────────────────────────────

/** Un relevé prêt à calculer : une ligne par mot-clé (déjà dédoublonnée), volume joint. */
export interface CheckInput {
  keywordId: string;
  query: string;
  /** Recherches mensuelles ; null = inconnu. */
  volume: number | null;
  /** Position du site (colonne `position`) ; null = non classé. */
  position: number | null;
  url: string | null;
  results: RankResult[];
}

// ─────────────────────────────────────────────────────────────
// Positions
// ─────────────────────────────────────────────────────────────

/** Meilleure entrée de `results` dont le domaine correspond à `domain` (sous-domaines compris) ; null sinon. */
export function bestEntryFor(results: readonly RankResult[], domain: string): { rank: number; url: string | null } | null {
  let best: { rank: number; url: string | null } | null = null;
  for (const [rank, host, url] of results) {
    if (!hostMatchesDomain(host, domain)) continue;
    if (!best || rank < best.rank) best = { rank, url: url ?? null };
  }
  return best;
}

export interface DomainTarget {
  domain: string;
  /** Vrai pour le site : sa position est la colonne `position`, pas une recherche dans `results`. */
  isSite: boolean;
}

/** Position (et page) d'un domaine dans un relevé. */
export function positionOf(check: CheckInput, target: DomainTarget): { position: number | null; url: string | null } {
  if (target.isSite) return { position: check.position, url: check.url };
  const e = bestEntryFor(check.results, target.domain);
  return { position: e ? e.rank : null, url: e ? e.url : null };
}

/** Position retenue dans une profondeur donnée : au-delà, comptée « non classé ». */
export function withinDepth(position: number | null, depth: number): number | null {
  return position != null && position <= depth ? position : null;
}

// ─────────────────────────────────────────────────────────────
// Poids et indicateurs
// ─────────────────────────────────────────────────────────────

export interface WeightSet {
  /** keywordId → poids. */
  weights: Map<string, number>;
  totalWeight: number;
  /** Au moins un mot-clé a un volume > 0 : le volume sert de poids ; sinon tous pèsent 1. */
  volumeWeighted: boolean;
  keywordsWithVolume: number;
}

/** Poids des mots-clés d'une semaine : leur volume, ou 1 partout si aucun volume n'est connu. */
export function computeWeights(checks: readonly Pick<CheckInput, "keywordId" | "volume">[]): WeightSet {
  const withVolume = checks.filter((c) => c.volume != null && c.volume > 0).length;
  const volumeWeighted = withVolume > 0;
  const weights = new Map<string, number>();
  let total = 0;
  for (const c of checks) {
    const w = volumeWeighted ? Math.max(0, c.volume ?? 0) : 1;
    weights.set(c.keywordId, w);
    total += w;
  }
  return { weights, totalWeight: total, volumeWeighted, keywordsWithVolume: withVolume };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Visibilité en % : 100 × Σ(poids × CTR) ÷ Σ(poids). 0 si le poids total est nul. */
export function visibilityOf(items: readonly { weight: number; position: number | null }[]): number {
  let num = 0;
  let den = 0;
  for (const it of items) {
    num += it.weight * ctrAt(it.position);
    den += it.weight;
  }
  return den > 0 ? (100 * num) / den : 0;
}

/**
 * Indicateurs sur les relevés d'une semaine ; `positionFor` donne la position du domaine dans un relevé (null = non classé).
 * `averagePosition` = moyenne des mots-clés CLASSÉS uniquement (`rankedAverage`, la même fonction que l'écran Positions) ; la base est
 * `ranked` sur `keywords`. Aucun mot-clé classé : null (l'écran affiche « — »).
 * `visibilityPct` vient de `computeIndicators` (pondération et arrondi à 1 décimale de l'écran Positions) : un seul calcul pour les deux écrans.
 * `ctr` : courbe de taux de clic (défaut : standard) ; l'appelant passe la courbe calibrée des écrans Positions, la même pour le site et les concurrents.
 */
export function computeDomainMetrics(checks: readonly CheckInput[], _weights: WeightSet, positionFor: (c: CheckInput) => number | null, ctr: CtrFn = ctrAt): DomainMetrics {
  let top3 = 0;
  let top10 = 0;
  let ranked = 0;
  let traffic = 0;
  let hasVolume = false;
  const positions: (number | null)[] = [];
  const items: { position: number | null }[] = [];
  for (const c of checks) {
    const p = positionFor(c);
    items.push({ position: p });
    positions.push(p);
    traffic += Math.max(0, c.volume ?? 0) * ctr(p);
    if (c.volume !== null && c.volume !== undefined) hasVolume = true;
    if (p != null) {
      ranked += 1;
      if (p <= 3) top3 += 1;
      if (p <= 10) top10 += 1;
    }
  }
  return {
    visibilityPct: computeIndicators(checks.map((c, i) => ({ position: items[i].position, volume: c.volume })), ctr).visibilityPct ?? 0,
    averagePosition: rankedAverage(positions).value,
    estimatedTraffic: hasVolume ? Math.round(traffic) : null,
    top3,
    top10,
    ranked,
    keywords: checks.length,
  };
}

/** Indicateurs d'un domaine (site ou concurrent) sur les relevés d'une semaine. */
export function metricsForDomain(checks: readonly CheckInput[], weights: WeightSet, target: DomainTarget, ctr: CtrFn = ctrAt): DomainMetrics {
  return computeDomainMetrics(checks, weights, (c) => positionOf(c, target).position, ctr);
}

// ─────────────────────────────────────────────────────────────
// Éléments de la page de résultats (site)
// ─────────────────────────────────────────────────────────────

export interface FeatureInput {
  features: readonly SerpFeature[];
  ownFeatures: readonly SerpFeature[];
}

/** Par élément présent : sur combien de mots-clés il apparaît et combien le site en occupe. Seulement les éléments présents. */
export function serpFeatureStats(checks: readonly FeatureInput[]): SerpFeatureStat[] {
  const out: SerpFeatureStat[] = [];
  for (const feature of SERP_FEATURES) {
    const present = checks.filter((c) => c.features.includes(feature)).length;
    if (present === 0) continue;
    out.push({ feature, present, owned: checks.filter((c) => c.ownFeatures.includes(feature)).length });
  }
  return out;
}

/** Nombre de couples (mot-clé × élément) occupés par le site. */
export function occupiedFeatureCount(checks: readonly FeatureInput[]): number {
  return checks.reduce((n, c) => n + new Set(c.ownFeatures).size, 0);
}

// ─────────────────────────────────────────────────────────────
// Découverte
// ─────────────────────────────────────────────────────────────

/** Semaine agrégée pour la découverte. */
export interface WeekAggregate {
  keywordCount: number;
  weights: WeightSet;
  /** 20 = relevés réduits par la rétention (top 20 + concurrents suivis) ; 100 = complets. */
  depth: 20 | 100;
  /** domaine (entrée du relevé ; un concurrent suivi est replié sur son domaine suivi) → keywordId → meilleur rang. Site exclu. */
  domains: Map<string, Map<string, number>>;
}

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD_RE = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

/** `host` a-t-il la forme d'un nom d'hôte (au moins deux étiquettes, extension alphabétique) ? */
function isHostname(host: string): boolean {
  if (!host || host.length > 253) return false;
  const labels = host.split(".");
  return labels.length >= 2 && labels.every((l) => LABEL_RE.test(l)) && TLD_RE.test(labels[labels.length - 1] ?? "");
}

/**
 * Hôte à afficher dans la découverte pour une entrée de relevé `[rang, hôte, url?]`. Quand l'hôte enregistré n'est pas
 * un nom d'hôte (nom de site lu dans la page de résultats, par exemple « Google Play » pour play.google.com), on prend
 * l'hôte de l'URL relevée (top 10) ; sinon l'entrée est écartée (null). Un lien de redirection Google (google.<ext>)
 * n'est jamais pris pour un hôte.
 */
export function discoveryHost(host: string, url?: string | null): string | null {
  const h = normalizeDomain(host);
  if (isHostname(h)) return h;
  if (!url) return null;
  let fromUrl = "";
  try {
    fromUrl = normalizeDomain(new URL(url).hostname);
  } catch {
    return null;
  }
  if (!isHostname(fromUrl) || /^google\.[a-z.]+$/.test(fromUrl)) return null;
  return fromUrl;
}

/**
 * Agrège les relevés d'une semaine par domaine (site exclu). La profondeur vaut 20 si aucun relevé ne contient une
 * entrée de rang > 20 d'un domaine non suivi (le site compte comme suivi), 100 sinon. Les entrées sans nom d'hôte
 * lisible sont rattachées à l'hôte de leur URL, ou écartées (voir `discoveryHost`).
 */
export function aggregateWeek(checks: readonly CheckInput[], siteDomain: string, trackedDomains: readonly string[]): WeekAggregate {
  const domains = new Map<string, Map<string, number>>();
  let complete = false;
  const tracked = trackedDomains.map(normalizeDomain).filter(Boolean);
  for (const c of checks) {
    for (const [rank, rawHost, url] of c.results) {
      const raw = normalizeDomain(rawHost);
      if (!raw || hostMatchesDomain(raw, siteDomain)) continue;
      // La profondeur se juge sur l'entrée relevée, même si son hôte n'est pas lisible.
      if (rank > 20 && !tracked.some((t) => hostMatchesDomain(raw, t))) complete = true;
      const h = discoveryHost(rawHost, url);
      if (!h || hostMatchesDomain(h, siteDomain)) continue;
      const trackedAs = tracked.find((t) => hostMatchesDomain(h, t));
      const key = trackedAs ?? h;
      let per = domains.get(key);
      if (!per) domains.set(key, (per = new Map()));
      const prev = per.get(c.keywordId);
      if (prev === undefined || rank < prev) per.set(c.keywordId, rank);
    }
  }
  return { keywordCount: checks.length, weights: computeWeights(checks), depth: complete ? 100 : 20, domains };
}

/** Visibilité (%) d'un domaine agrégé, positions au-delà de `depth` ignorées. */
function aggregateVisibility(week: WeekAggregate, domain: string, depth: number): number {
  const per = week.domains.get(domain);
  let num = 0;
  for (const [kw, rank] of per ?? []) num += (week.weights.weights.get(kw) ?? 0) * ctrAt(withinDepth(rank, depth));
  return week.weights.totalWeight > 0 ? (100 * num) / week.weights.totalWeight : 0;
}

function presentInDepth(week: WeekAggregate | null, domain: string, depth: number): boolean {
  const per = week?.domains.get(domain);
  if (!per) return false;
  for (const rank of per.values()) if (rank <= depth) return true;
  return false;
}

export interface DiscoveryResult {
  depth: 20 | 100;
  mostPresent: DiscoveryRow[];
  newcomers: DiscoveryRow[];
  risers: DiscoveryRow[];
  hiddenGeneric: number;
}

export const DISCOVERY_LIST_SIZE = 50;

/** Construit les trois listes de la découverte depuis la dernière semaine et la semaine de référence (éventuelle). */
export function buildDiscovery(input: {
  latest: WeekAggregate;
  reference: WeekAggregate | null;
  trackedDomains: readonly string[];
  showGeneric: boolean;
}): DiscoveryResult {
  const { latest, reference, showGeneric } = input;
  const depth: 20 | 100 = reference ? (Math.min(latest.depth, reference.depth) as 20 | 100) : latest.depth;
  const tracked = input.trackedDomains.map(normalizeDomain);

  const rows: DiscoveryRow[] = [];
  const newcomerSet = new Set<string>();
  for (const [domain, per] of latest.domains) {
    if (!presentInDepth(latest, domain, depth)) continue;
    const ranks = [...per.values()].filter((r) => r <= depth);
    const visibility = aggregateVisibility(latest, domain, depth);
    const previousVisibility = reference ? aggregateVisibility(reference, domain, depth) : null;
    if (reference && !presentInDepth(reference, domain, depth)) newcomerSet.add(domain);
    rows.push({
      domain,
      tracked: tracked.includes(domain),
      generic: isGenericDomain(domain),
      top3: ranks.filter((r) => r <= 3).length,
      top10: ranks.filter((r) => r <= 10).length,
      top20: ranks.filter((r) => r <= 20).length,
      top100: latest.depth === 100 ? [...per.values()].filter((r) => r <= 100).length : null,
      visibilityPct: round2(visibility),
      previousVisibilityPct: previousVisibility == null ? null : round2(previousVisibility),
      deltaPct: previousVisibility == null ? null : round2(visibility - previousVisibility),
      averagePosition: ranks.length > 0 ? round2(ranks.reduce((s, r) => s + r, 0) / ranks.length) : null,
    });
  }

  const hiddenGeneric = showGeneric ? 0 : rows.filter((r) => r.generic).length;
  const visible = showGeneric ? rows : rows.filter((r) => !r.generic);
  const byPresence = (a: DiscoveryRow, b: DiscoveryRow) =>
    b.visibilityPct - a.visibilityPct || b.top10 - a.top10 || a.domain.localeCompare(b.domain);

  return {
    depth,
    mostPresent: [...visible].sort(byPresence).slice(0, DISCOVERY_LIST_SIZE),
    newcomers: visible
      .filter((r) => newcomerSet.has(r.domain))
      .sort((a, b) => b.visibilityPct - a.visibilityPct || a.domain.localeCompare(b.domain))
      .slice(0, DISCOVERY_LIST_SIZE),
    risers: visible
      .filter((r) => !newcomerSet.has(r.domain) && (r.deltaPct ?? 0) > 0)
      .sort((a, b) => (b.deltaPct ?? 0) - (a.deltaPct ?? 0) || a.domain.localeCompare(b.domain))
      .slice(0, DISCOVERY_LIST_SIZE),
    hiddenGeneric,
  };
}

// ─────────────────────────────────────────────────────────────
// Variations
// ─────────────────────────────────────────────────────────────

/**
 * Profondeur des variations d'un domaine : 100 si la semaine de référence est complète, ou si le site / le concurrent
 * suivait déjà le domaine (créé au plus 14 jours après le lundi de la référence : ses entrées ont été conservées) ;
 * 20 sinon.
 */
export function variationDepth(input: {
  referenceDepth: 20 | 100;
  isSite: boolean;
  /** Date d'ajout du concurrent suivi (SiteCompetitor.createdAt) ; null si le domaine n'est pas suivi. */
  trackedSince: Date | null;
  referenceWeek: IsoDay;
}): 20 | 100 {
  if (input.referenceDepth === 100 || input.isSite) return 100;
  if (input.trackedSince && input.trackedSince.getTime() <= dayMs(addDays(input.referenceWeek, 14))) return 100;
  return 20;
}

export interface VariationsResult {
  counts: Record<VariationKind, number>;
  comparedKeywords: number;
  rows: VariationRow[];
}

function classify(before: number | null, after: number | null): { kind: VariationKind; change: number | null } {
  if (before == null && after != null) return { kind: "gained", change: null };
  if (before != null && after == null) return { kind: "lost", change: null };
  if (before == null || after == null) return { kind: "same", change: 0 }; // non classé aux deux semaines
  const change = before - after;
  return { kind: change > 0 ? "up" : change < 0 ? "down" : "same", change };
}

const KIND_ORDER: VariationKind[] = ["gained", "up", "down", "lost", "same"];

/** Variations d'un domaine, uniquement sur les mots-clés relevés aux DEUX semaines. */
export function computeVariations(input: {
  latest: readonly CheckInput[];
  reference: readonly CheckInput[];
  target: DomainTarget;
  depth: number;
}): VariationsResult {
  const ref = new Map(input.reference.map((c) => [c.keywordId, c]));
  const counts = Object.fromEntries(VARIATION_KINDS.map((k) => [k, 0])) as Record<VariationKind, number>;
  const rows: VariationRow[] = [];
  for (const now of input.latest) {
    const old = ref.get(now.keywordId);
    if (!old) continue;
    const after = positionOf(now, input.target);
    const before = withinDepth(positionOf(old, input.target).position, input.depth);
    const afterPos = withinDepth(after.position, input.depth);
    const { kind, change } = classify(before, afterPos);
    // Non classé aux deux semaines : rien à afficher ni à compter (il reste dans `comparedKeywords`).
    if (before == null && afterPos == null) continue;
    counts[kind] += 1;
    rows.push({
      keywordId: now.keywordId,
      query: now.query,
      volume: now.volume,
      before,
      after: afterPos,
      change,
      kind,
      url: afterPos != null ? after.url : null,
    });
  }
  const vol = (r: VariationRow) => r.volume ?? 0;
  rows.sort((a, b) => {
    const k = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
    if (k !== 0) return k;
    if (a.kind === "gained" || a.kind === "lost") return vol(b) - vol(a) || a.query.localeCompare(b.query);
    if (a.kind === "up" || a.kind === "down") return Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0) || a.query.localeCompare(b.query);
    return a.query.localeCompare(b.query);
  });
  return { counts, comparedKeywords: countCompared(input), rows };
}

function countCompared(input: { latest: readonly CheckInput[]; reference: readonly CheckInput[] }): number {
  const ref = new Set(input.reference.map((c) => c.keywordId));
  return input.latest.filter((c) => ref.has(c.keywordId)).length;
}
