/**
 * Constructeurs de vues PURS des écrans Positions (F4) à partir d'un `RankDataset` : aucun accès à la base, que des tableaux en
 * mémoire. Contrat : `rank-metrics-types.ts`. Définitions métier : voir les en-têtes de `rank-ctr.ts` et `rank-metrics-core.ts`.
 *
 * Règle de période commune à toutes les vues : les chiffres « maintenant » sont ceux de la DERNIÈRE SEMAINE de la période courante
 * qui a des données (`week`). Pour chaque mot-clé on prend son dernier relevé dans la période, au plus tard cette semaine : un
 * mot-clé non relevé cette semaine-là mais plus tôt dans la période garde son dernier relevé ; un mot-clé sans relevé dans la
 * période est « pas encore relevé » (absent des comptes). Si aucune semaine ne tombe dans la période (période courte), on retombe
 * sur la dernière semaine disponible avant la fin de période.
 *
 * La valeur « précédente » d'un indicateur est calculée comme la valeur courante, mais sur la période précédente (dernier relevé de
 * chaque mot-clé dans cette période) : si tous les mots-clés sont relevés chaque semaine, c'est l'indicateur de sa dernière semaine.
 *
 * Part de voix : estimation des clics du site parmi lui et les concurrents suivis (voir `rank-share-of-voice.ts`). Les vues Paysage et
 * Vue d'ensemble reçoivent en plus les positions des concurrents (`CompetitorRanks`, lues par `rank-queries.ts`) ; sans concurrent
 * suivi, l'indicateur est masqué (`null` / `available: false`).
 *
 * Courbe de taux de clic : celle du jeu de données (`ds.ctrCurve`, calibrée sur les données Search Console du site) si elle est
 * fournie, sinon la courbe standard (`ctrAt`). Demande des mots-clés sans volume : `ds.demand` (impressions Google), pour le trafic
 * estimé seulement. Sans ces deux champs, les chiffres sont exactement ceux d'avant leur introduction.
 */
import { hostMatchesDomain } from "@/lib/dataforseo/domain";
import { ctrAt, ctrFromCurve, type CtrFn } from "@/lib/seo/rank-ctr";
import { holdersKnown, holdersOf, topHoldersByFeature, type HoldersCheck } from "@/lib/seo/rank-feature-holders";
import { ageInDays, freshnessBounds, isStaleAge } from "@/lib/seo/rank-metrics-freshness";
import { shareOfVoicePct, type ShareOfVoiceRow } from "@/lib/seo/rank-share-of-voice";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import {
  buildIndex,
  computeIndicators,
  computeVariation,
  demandCoverageOf,
  demandOf,
  emptyMoves,
  estimatedTrafficOf,
  hasTarget,
  impressionDemandOf,
  isExcludedRankPoint,
  isRelativeTarget,
  isUsableRankPoint,
  moveOf,
  normalizeUrl,
  pathKey,
  positionNoteOf,
  resolveWindow,
  round1,
  selectLatest,
  summarizeMoves,
  toIndicatorInputs,
  topMovers,
  urlMatchesTarget,
  weeklySeries,
  type RankIndex,
  type Selected,
  type ViewWindow,
} from "@/lib/seo/rank-metrics-core";
import type {
  BestKeyword,
  CannibalizationView,
  CannibalizedKeyword,
  CannibalizingUrl,
  DistributionBucket,
  KeywordMove,
  KpiSeries,
  LandingPage,
  LandscapeView,
  OtherDevicePosition,
  OverviewRow,
  OverviewView,
  PageKeyword,
  PageRow,
  PagesView,
  PositionDistribution,
  ProposedKeyword,
  CompetitorRanks,
  CtrCurveInfo,
  DemandCoverage,
  RankDataset,
  RankIndicators,
  RankPoint,
  SerpFeatureKeyword,
  SerpFeaturesView,
  SerpHolder,
  SerpMatrixRow,
  TargetRow,
  TargetState,
  ViewFreshness,
  WeeklyIndicators,
} from "@/lib/seo/rank-metrics-types";
import { POSITION_BUCKETS, SERP_FEATURES, SERP_FEATURE_LABELS, bucketOf, otherDeviceOf, type IsoDay, type SerpFeature } from "@/lib/seo/rank-types";

export { normalizeUrl, urlMatchesTarget } from "@/lib/seo/rank-metrics-core";
export type { OverviewRow };

// ─────────────────────────────────────────────────────────────
// Courbe de taux de clic et demande
// ─────────────────────────────────────────────────────────────

/** Courbe de taux de clic d'un jeu de données : la courbe calibrée fournie, sinon la courbe standard. */
export function ctrOfDataset(ds: RankDataset): CtrFn {
  return ds.ctrCurve ? ctrFromCurve(ds.ctrCurve.points) : ctrAt;
}

/** Information affichée sur la courbe (sans ses points) ; null si le jeu de données n'en porte pas (= courbe standard). */
function curveInfoOf(ds: RankDataset): CtrCurveInfo | null {
  if (!ds.ctrCurve) return null;
  return { source: ds.ctrCurve.source, device: ds.ctrCurve.device, sampleImpressions: ds.ctrCurve.sampleImpressions, computedAt: ds.ctrCurve.computedAt };
}

/** Champs facultatifs d'une vue : courbe (si fournie) et origine de la demande (si les impressions ont été lues). */
function estimationFields(ds: RankDataset, sel: readonly Selected[]): { ctrCurve?: CtrCurveInfo; demandCoverage?: DemandCoverage } {
  const info = curveInfoOf(ds);
  return {
    ...(info ? { ctrCurve: info } : {}),
    ...(ds.demand !== undefined ? { demandCoverage: demandCoverageOf(toIndicatorInputs(sel)) } : {}),
  };
}

/** `impressionDemand` d'une ligne, seulement quand il sert (volume inconnu, impressions connues). */
function demandField(volume: number | null, demand: number | null | undefined): { impressionDemand?: number } {
  const used = impressionDemandOf(volume, demand);
  return used === null ? {} : { impressionDemand: used };
}

// ─────────────────────────────────────────────────────────────
// Série hebdomadaire
// ─────────────────────────────────────────────────────────────

/**
 * Indicateurs de CHAQUE semaine du jeu de données (croissant). Chaque semaine ne compte que les mots-clés relevés cette
 * semaine-là ; les métriques (volume…) sont celles de `ds.metrics`, non datées.
 */
export function weeklyIndicators(ds: RankDataset, competitorRanks: readonly CompetitorRanks[] = []): WeeklyIndicators[] {
  const idx = buildIndex(ds);
  const ctr = ctrOfDataset(ds);
  const points = ds.points.filter((p) => idx.keywords.has(p.keywordId) && isUsableRankPoint(p));
  return withShareOfVoice(weeklySeries(points, idx.volumeOf, { ctr, demandOf: idx.demandOf }), points, idx, ds, competitorRanks, ctr);
}

// ─────────────────────────────────────────────────────────────
// Part de voix
// ─────────────────────────────────────────────────────────────

/** Meilleur rang de chaque concurrent suivi (ordre de `ds.site.competitors`) pour un mot-clé et une semaine ; null = absent ou pas de ligne. */
type RanksLookup = (keywordId: string, week: IsoDay) => (number | null)[];

function ranksLookup(ds: RankDataset, competitorRanks: readonly CompetitorRanks[]): RanksLookup {
  const domains = ds.site.competitors.map((c) => c.domain);
  const byKey = new Map<string, Record<string, number | null>>();
  for (const r of competitorRanks) byKey.set(`${r.weekStart}|${r.keywordId}`, r.ranks);
  return (keywordId, week) => {
    const ranks = byKey.get(`${week}|${keywordId}`);
    return domains.map((d) => ranks?.[d] ?? null);
  };
}

/**
 * Semaines pour lesquelles on connaît les concurrents : au moins un relevé de la semaine a des `results` non vides. Sinon (relevés
 * repris de l'ancien système, anciens relevés sans résultats) la part de voix de la semaine est INCONNUE (null), jamais 100 %.
 */
function weeksWithCompetitorData(competitorRanks: readonly CompetitorRanks[]): Set<IsoDay> {
  const out = new Set<IsoDay>();
  for (const r of competitorRanks) if (r.hasResults) out.add(r.weekStart);
  return out;
}

/** Ajoute la part de voix à chaque semaine d'une série (null sans concurrent suivi). Même formule, semaine par semaine. */
function withShareOfVoice(
  series: WeeklyIndicators[],
  points: readonly Pick<RankPoint, "keywordId" | "weekStart" | "position" | "measure" | "weak">[],
  idx: RankIndex,
  ds: RankDataset,
  competitorRanks: readonly CompetitorRanks[],
  ctr: CtrFn = ctrAt,
): WeeklyIndicators[] {
  if (ds.site.competitors.length === 0) return series;
  const lookup = ranksLookup(ds, competitorRanks);
  const known = weeksWithCompetitorData(competitorRanks);
  const byWeek = new Map<IsoDay, ShareOfVoiceRow[]>();
  for (const p of points) {
    if (isExcludedRankPoint(p)) continue;
    const row = { position: p.position, volume: idx.volumeOf(p.keywordId), competitorRanks: lookup(p.keywordId, p.weekStart) };
    const list = byWeek.get(p.weekStart);
    if (list) list.push(row);
    else byWeek.set(p.weekStart, [row]);
  }
  return series.map((w) => ({ ...w, shareOfVoicePct: known.has(w.week) ? shareOfVoicePct(byWeek.get(w.week) ?? [], ctr) : null }));
}

/** Part de voix d'une sélection de derniers relevés (valeur « maintenant » ou « précédente » d'une vue). */
function selectionShare(sel: readonly Selected[], ds: RankDataset, competitorRanks: readonly CompetitorRanks[], ctr: CtrFn = ctrAt): number | null {
  if (ds.site.competitors.length === 0 || sel.length === 0) return null;
  // Valeur basée sur la semaine du relevé le plus récent de la sélection : sans données de concurrents cette semaine-là, inconnue.
  const latest = sel.reduce((max, s) => (s.point.weekStart > max ? s.point.weekStart : max), "");
  if (!weeksWithCompetitorData(competitorRanks).has(latest)) return null;
  const lookup = ranksLookup(ds, competitorRanks);
  return shareOfVoicePct(
    sel.filter((s) => !isExcludedRankPoint(s.point)).map((s) => ({ position: s.point.position, volume: s.volume, competitorRanks: lookup(s.keyword.id, s.point.weekStart) })),
    ctr,
  );
}

/**
 * Semaines dont il faut lire les positions des concurrents pour calculer les vues : celles de la période courante et de la période
 * précédente (comparaison). Liste vide s'il n'y a aucune semaine de relevé.
 */
export function shareOfVoiceWeeks(ds: RankDataset): IsoDay[] {
  const win = resolveWindow(ds, buildIndex(ds));
  return [...new Set([...win.weeks, ...win.previousWeeks])].sort();
}

/** Semaine des chiffres d'une vue (dernière semaine de la période courante avec données) ; null si aucune. Sert à lire les concurrents. */
export function viewWeek(ds: RankDataset): IsoDay | null {
  return resolveWindow(ds, buildIndex(ds)).endWeek;
}

// ─────────────────────────────────────────────────────────────
// Contexte commun d'une vue
// ─────────────────────────────────────────────────────────────

interface Frame {
  idx: RankIndex;
  win: ViewWindow;
  /** Dernier relevé de chaque mot-clé relevé dans la période, au plus tard la semaine de fin. */
  sel: Selected[];
  /** Courbe de taux de clic du jeu de données (calibrée ou standard). */
  ctr: CtrFn;
}

function frame(ds: RankDataset): Frame {
  const idx = buildIndex(ds);
  const win = resolveWindow(ds, idx);
  const sel = selectLatest(idx, win.endWeek, win.weeks[0] ?? null);
  return { idx, win, sel, ctr: ctrOfDataset(ds) };
}

type RankedSelected = Selected & { point: { position: number } };

const ranked = (sel: readonly Selected[]): RankedSelected[] => sel.filter((s): s is RankedSelected => s.point.position !== null);

/** `positionNote` d'une ligne, seulement pour un relevé incertain. */
function noteField(point: RankPoint, asOf: string): { positionNote?: string } {
  const note = positionNoteOf(point, asOf);
  return note ? { positionNote: note } : {};
}

/** Instant de la lecture : celui du jeu de données, sinon maintenant. Toujours le même pour tous les âges d'une vue. */
const asOfOf = (ds: RankDataset): string => ds.asOf ?? new Date().toISOString();

/** Fraîcheur des relevés retenus par une vue (bornes d'âge, relevés reportés d'une semaine précédente, relevés anciens). */
function viewFreshness(sel: readonly Selected[], win: ViewWindow, asOf: string): ViewFreshness {
  const b = freshnessBounds(sel.map((s) => s.point.checkedAt), asOf);
  return {
    newestCheckedAt: b.newestCheckedAt,
    oldestCheckedAt: b.oldestCheckedAt,
    newestAgeDays: b.newestAgeDays,
    oldestAgeDays: b.oldestAgeDays,
    checked: sel.length,
    carried: sel.filter((s) => s.point.weekStart !== win.endWeek).length,
    stale: b.stale,
  };
}

/**
 * Dernier relevé de l'AUTRE appareil de chaque mot-clé dans la même fenêtre que la série affichée (même règle que `selectLatest`).
 * Sans relevé (ou sans lecture de l'autre appareil) : `checked` faux, jamais « Hors top 100 ».
 */
function otherDeviceLookup(ds: RankDataset, win: ViewWindow): (keywordId: string) => OtherDevicePosition {
  const device = ds.otherDevice?.device ?? otherDeviceOf(ds.settings.device);
  const none: OtherDevicePosition = { device, checked: false, position: null, checkedAt: null };
  if (!ds.otherDevice) return () => none;
  const sel = selectLatest(buildIndex({ ...ds, points: ds.otherDevice.points }), win.endWeek, win.weeks[0] ?? null);
  const byId = new Map<string, OtherDevicePosition>(
    sel.map((s) => [s.keyword.id, { device, checked: true, position: s.point.position, ...noteField(s.point, asOfOf(ds)), checkedAt: s.point.checkedAt ?? null }]),
  );
  return (id) => byId.get(id) ?? none;
}

const byQuery = (a: { query: string }, b: { query: string }): number => a.query.localeCompare(b.query, "fr");
const trafficDesc = (a: number | null, b: number | null): number => (b ?? -1) - (a ?? -1);

// ─────────────────────────────────────────────────────────────
// Vue « Paysage »
// ─────────────────────────────────────────────────────────────

function distributionOf(sel: readonly Selected[]): PositionDistribution {
  const counts = new Map<string, number>();
  let unranked = 0;
  const measured = sel.filter((s) => !isExcludedRankPoint(s.point));
  for (const s of measured) {
    const bucket = bucketOf(s.point.position);
    if (bucket === null) unranked++;
    else counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }
  const buckets: DistributionBucket[] = POSITION_BUCKETS.map((b) => ({ id: b.id, label: b.label, count: counts.get(b.id) ?? 0 }));
  return { buckets, unranked, checked: measured.length };
}

type KpiField = "visibilityPct" | "estimatedTraffic" | "shareOfVoicePct";

function kpi(
  field: KpiField,
  current: RankIndicators,
  previous: RankIndicators | null,
  series: WeeklyIndicators[],
  previousSeries: WeeklyIndicators[],
): KpiSeries {
  const values = (list: WeeklyIndicators[]) => list.map((w) => w[field]).filter((v): v is number => v !== null);
  return {
    value: current[field],
    previous: previous ? previous[field] : null,
    sparkline: values(series),
    previousSparkline: values(previousSeries),
  };
}

/** Position moyenne des seuls mots-clés classés : mêmes valeurs que `observedAveragePosition` (les semaines sans classé sont omises des courbes). */
function observedAverageKpi(current: RankIndicators, previous: RankIndicators | null, series: WeeklyIndicators[], previousSeries: WeeklyIndicators[]): KpiSeries {
  const values = (list: WeeklyIndicators[]) => list.map((w) => w.observedAveragePosition ?? null).filter((v): v is number => v !== null);
  return {
    value: current.observedAveragePosition ?? null,
    previous: previous ? (previous.observedAveragePosition ?? null) : null,
    sparkline: values(series),
    previousSparkline: values(previousSeries),
  };
}

interface Group {
  key: string;
  /** Adresse d'affichage : celle du mot-clé le mieux classé de la page. */
  url: string;
  items: RankedSelected[];
}

/** Regroupe les mots-clés classés par page (adresse normalisée) ; les relevés sans adresse sont ignorés. */
function groupByPage(sel: readonly Selected[]): Group[] {
  const groups = new Map<string, Group>();
  for (const s of ranked(sel)) {
    const key = normalizeUrl(s.point.url);
    if (key === null || !s.point.url) continue;
    const g = groups.get(key);
    if (g) g.items.push(s);
    else groups.set(key, { key, url: s.point.url, items: [s] });
  }
  for (const g of groups.values()) {
    g.items.sort((a, b) => a.point.position - b.point.position || (b.volume ?? -1) - (a.volume ?? -1) || byQuery(a.keyword, b.keyword));
    g.url = g.items[0].point.url ?? g.url;
  }
  return [...groups.values()];
}

/** null quand aucun de ces mots-clés n'a de demande connue. */
function trafficOfItems(items: readonly Selected[], ctr: CtrFn = ctrAt): number | null {
  let total = 0;
  let hasDemand = false;
  for (const s of items) {
    const demand = demandOf(s.volume, s.demand);
    if (demand === null) continue;
    total += demand * ctr(s.point.position);
    hasDemand = true;
  }
  return hasDemand ? Math.round(total) : null;
}

/**
 * « Mal ciblées » : pour chaque page d'arrivée, nombre de mots-clés dont la page CIBLE est cette page mais dont une AUTRE page
 * est classée (mots-clés classés seulement, cible renseignée).
 */
function mismatchCounts(sel: readonly Selected[], groups: readonly Group[]): Map<Group, number> {
  const byNorm = new Map<string, Group>();
  const byPath = new Map<string, Group>();
  for (const g of groups) {
    byNorm.set(g.key, g);
    const p = pathKey(g.url);
    if (p !== null && !byPath.has(p)) byPath.set(p, g);
  }
  const out = new Map<Group, number>();
  for (const s of ranked(sel)) {
    const target = s.keyword.targetPage;
    if (!hasTarget(target) || urlMatchesTarget(s.point.url, target)) continue;
    const group = isRelativeTarget(target) ? byPath.get(pathKey(target) ?? "") : byNorm.get(normalizeUrl(target) ?? "");
    if (group) out.set(group, (out.get(group) ?? 0) + 1);
  }
  return out;
}

function landingPagesOf(sel: readonly Selected[], ctr: CtrFn = ctrAt, limit = 10): LandingPage[] {
  const groups = groupByPage(sel);
  const mismatched = mismatchCounts(sel, groups);
  return groups
    .map((group) => ({ group, traffic: trafficOfItems(group.items, ctr) }))
    .sort((a, b) => trafficDesc(a.traffic, b.traffic) || b.group.items.length - a.group.items.length || a.group.key.localeCompare(b.group.key))
    .slice(0, limit)
    .map(({ group: g, traffic }): LandingPage => {
      const best = g.items[0];
      return {
        url: g.url,
        keywords: g.items.length,
        averagePosition: round1(g.items.reduce((sum, s) => sum + s.point.position, 0) / g.items.length),
        estimatedTraffic: traffic,
        top3: g.items.filter((s) => s.point.position <= 3).length,
        bestKeyword: { query: best.keyword.query, position: best.point.position },
        mismatched: mismatched.get(g) ?? 0,
      };
    });
}

function bestKeywordsOf(
  sel: readonly Selected[],
  moveById: Map<string, KeywordMove>,
  extra: { asOf: string; endWeek: IsoDay | null; otherDevice: (keywordId: string) => OtherDevicePosition; ctr?: CtrFn },
  limit = 10,
): BestKeyword[] {
  const ctr = extra.ctr ?? ctrAt;
  return ranked(sel)
    .map((s) => ({ s, traffic: estimatedTrafficOf(s.point.position, s.volume, ctr, s.demand ?? null) }))
    .sort((a, b) => trafficDesc(a.traffic, b.traffic) || a.s.point.position - b.s.point.position || byQuery(a.s.keyword, b.s.keyword))
    .slice(0, limit)
    .map(({ s, traffic }) => ({
      keywordId: s.keyword.id,
      query: s.keyword.query,
      position: s.point.position,
      places: moveById.get(s.keyword.id)?.places ?? null,
      volume: s.volume,
      estimatedTraffic: traffic,
      url: s.point.url,
      checkedAt: s.point.checkedAt ?? null,
      ageDays: ageInDays(s.point.checkedAt, extra.asOf),
      carried: s.point.weekStart !== extra.endWeek,
      otherDevice: extra.otherDevice(s.keyword.id),
      ...demandField(s.volume, s.demand),
    }));
}

/**
 * `competitorRanks` : positions des concurrents suivis pour les semaines de `shareOfVoiceWeeks(ds)` (voir `loadCompetitorRanks`). Sans
 * concurrent suivi, `shareOfVoice` vaut null (indicateur masqué) ; avec des concurrents mais sans ligne, ils comptent 0 clic.
 */
export function buildLandscapeView(ds: RankDataset, competitorRanks: readonly CompetitorRanks[] = []): LandscapeView {
  const { idx, win, sel, ctr } = frame(ds);
  const knownPoints = ds.points.filter((p) => idx.keywords.has(p.keywordId) && isUsableRankPoint(p));
  const all = withShareOfVoice(weeklySeries(knownPoints, idx.volumeOf, { ctr, demandOf: idx.demandOf }), knownPoints, idx, ds, competitorRanks, ctr);
  const series = all.filter((w) => win.weeks.includes(w.week));
  const previousSeries = all.filter((w) => win.previousWeeks.includes(w.week));

  const current: RankIndicators = { ...computeIndicators(toIndicatorInputs(sel), ctr), shareOfVoicePct: selectionShare(sel, ds, competitorRanks, ctr) };
  let previous: RankIndicators | null = null;
  if (win.previousWeeks.length > 0) {
    const prevSel = selectLatest(idx, win.previousWeeks[win.previousWeeks.length - 1], win.previousWeeks[0]);
    previous = prevSel.length > 0 ? { ...computeIndicators(toIndicatorInputs(prevSel), ctr), shareOfVoicePct: selectionShare(prevSel, ds, competitorRanks, ctr) } : null;
  }
  const competitors = ds.site.competitors.length;

  const moves = sel.filter((s) => !isExcludedRankPoint(s.point)).map((s) => moveOf(s, ctr));
  const moveById = new Map(moves.map((m) => [m.keywordId, m]));
  const { gains, losses } = topMovers(moves);

  const asOf = asOfOf(ds);
  const otherDevice = otherDeviceLookup(ds, win);
  const averagePosition = observedAverageKpi(current, previous, series, previousSeries);

  const view: LandscapeView = {
    siteId: ds.site.id,
    week: win.endWeek,
    device: ds.settings.device,
    asOf,
    freshness: viewFreshness(sel, win, asOf),
    weeksInPeriod: win.weeks.length,
    trackedKeywords: ds.keywords.length,
    checkedKeywords: sel.length,
    visibility: kpi("visibilityPct", current, previous, series, previousSeries),
    estimatedTraffic: kpi("estimatedTraffic", current, previous, series, previousSeries),
    averagePosition,
    averagePositionBasis: { ranked: current.ranked, total: current.checked, ...(current.excludedCount ? { excluded: current.excludedCount } : {}) },
    observedAveragePosition: averagePosition.value,
    unrankedCount: current.unrankedCount ?? 0,
    shareOfVoice: competitors > 0 ? kpi("shareOfVoicePct", current, previous, series, previousSeries) : null,
    shareOfVoiceCompetitors: competitors,
    distribution: distributionOf(sel),
    moves: sel.length > 0 ? summarizeMoves(moves) : emptyMoves(),
    variations: ([7, 30, 90] as const).map((d) => computeVariation(idx, win.endWeek, d, ctr)),
    summary: [],
    bestKeywords: bestKeywordsOf(sel, moveById, { asOf, endWeek: win.endWeek, otherDevice, ctr }),
    topGains: gains,
    topLosses: losses,
    landingPages: landingPagesOf(sel, ctr),
    ...estimationFields(ds, sel),
  };
  view.summary = buildLandscapeSummary(view);
  return view;
}

// ─────────────────────────────────────────────────────────────
// Résumé écrit
// ─────────────────────────────────────────────────────────────

const MINUS = "−";
const NBSP = " ";

function fr1(n: number): string {
  return n.toFixed(1).replace(".", ",");
}

function frInt(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

const plural = (n: number, one: string, many: string): string => (n > 1 ? many : one);

function signed(n: number, format: (v: number) => string): string {
  return `${n > 0 ? "+" : n < 0 ? MINUS : ""}${format(Math.abs(n))}`;
}

function describeMove(m: KeywordMove): string {
  const impact = m.trafficImpact ?? 0;
  const visits = `${signed(impact, frInt)} ${plural(Math.abs(impact), "visite", "visites")} par mois`;
  let path: string;
  if (m.kind === "entered") path = `entré dans le top 100 en position ${m.position}`;
  else if (m.kind === "left") path = `sorti du top 100 (position ${m.previousPosition} auparavant)`;
  else path = `passé de la position ${m.previousPosition} à la position ${m.position}`;
  return `« ${m.query} », ${path} (${visits})`;
}

/**
 * Résumé écrit de la vue Paysage : 2 à 5 phrases au vouvoiement, sans phrase absurde quand des données manquent
 * (aucun mot-clé, aucun relevé, pas de comparaison, pas de mouvement). Fonction pure.
 */
export function buildLandscapeSummary(view: LandscapeView): string[] {
  if (view.trackedKeywords === 0) {
    return ["Aucun mot-clé n'est suivi pour ces réglages.", "Ajoutez des mots-clés pour suivre la visibilité de votre site dans Google."];
  }
  const visibility = view.visibility.value;
  const excluded = view.averagePositionBasis?.excluded ?? 0;
  const measured = view.checkedKeywords - excluded;
  if (excluded > 0 && measured <= 0) {
    return [`Aucune position mesurée sur le dernier relevé : ${excludedLabel(excluded)}.`, "Les chiffres reviendront dès qu'un relevé lira les résultats assez loin."];
  }
  if (view.checkedKeywords === 0 || visibility === null) {
    return [
      `${plural(view.trackedKeywords, "Votre mot-clé suivi n'a", `Vos ${view.trackedKeywords} mots-clés suivis n'ont`)} pas encore de relevé de position sur cette période.`,
      "Les chiffres apparaîtront dès le premier relevé hebdomadaire.",
    ];
  }

  const out: string[] = [];
  const n = measured;
  let first = `Votre site est visible sur ${fr1(visibility)}${NBSP}% des clics possibles de ${
    excluded > 0 ? plural(n, "son mot-clé mesuré", `ses ${n} mots-clés mesurés`) : plural(n, "son mot-clé suivi", `ses ${n} mots-clés suivis`)
  }`;
  const prev = view.visibility.previous;
  if (prev !== null) {
    const delta = round1(visibility - prev);
    first += delta === 0 ? " (stable par rapport à la période précédente)" : ` (${signed(delta, fr1)}${NBSP}pt depuis la période précédente)`;
  }
  out.push(`${first}.`);

  const top3 = view.distribution.buckets.find((b) => b.id === "top3")?.count ?? 0;
  const page1 = top3 + (view.distribution.buckets.find((b) => b.id === "4-10")?.count ?? 0);
  if (page1 === 0) out.push("Aucun de vos mots-clés n'est encore en première page.");
  else out.push(`${top3} ${plural(top3, "mot-clé est", "mots-clés sont")} en top 3 et ${page1} en première page.`);

  const m = view.moves;
  if (m.up + m.down + m.entered + m.left + m.same > 0) {
    if (m.up + m.down + m.entered + m.left === 0) out.push("Depuis le relevé précédent : aucun mouvement de position.");
    else
      out.push(
        `Depuis le relevé précédent : ${m.up} ${plural(m.up, "gagné", "gagnés")}, ${m.down} ${plural(m.down, "perdu", "perdus")}, ${m.entered} ${plural(m.entered, "entré", "entrés")} et ${m.left} ${plural(m.left, "sorti", "sortis")}.`,
      );
  }

  if (view.topGains[0]) out.push(`Le plus fort gain : ${describeMove(view.topGains[0])}.`);
  if (view.topLosses[0]) out.push(`La plus forte perte : ${describeMove(view.topLosses[0])}.`);
  return out.slice(0, 5);
}

// ─────────────────────────────────────────────────────────────
// Vue « Vue d'ensemble »
// ─────────────────────────────────────────────────────────────

/** Nombre de mots-clés de la sélection sans mesure ; champ absent quand il n'y en a pas. */
function excludedCountField(sel: readonly Selected[]): { excludedCount?: number } {
  const n = sel.filter((s) => isExcludedRankPoint(s.point)).length;
  return n > 0 ? { excludedCount: n } : {};
}

/** `competitorPositions` : clé = id de mot-clé, valeur = position par domaine concurrent (voir OverviewRow). */
export function buildOverviewView(
  ds: RankDataset,
  competitorPositions: Map<string, Record<string, number | null>>,
  extras: { proposals: ProposedKeyword[] },
  competitorRanks: readonly CompetitorRanks[] = [],
): OverviewView {
  const { idx, win, sel, ctr } = frame(ds);
  const knownPoints = ds.points.filter((p) => idx.keywords.has(p.keywordId) && isUsableRankPoint(p));
  const all = withShareOfVoice(weeklySeries(knownPoints, idx.volumeOf, { ctr, demandOf: idx.demandOf }), knownPoints, idx, ds, competitorRanks, ctr);
  const selById = new Map(sel.map((s) => [s.keyword.id, s]));
  const asOf = asOfOf(ds);
  const otherDevice = otherDeviceLookup(ds, win);
  const blankCompetitors = (): Record<string, number | null> => Object.fromEntries(ds.site.competitors.map((c) => [c.domain, null]));
  // Même relevé que `competitorPositions` (semaine de la vue) : sur une page tronquée, un concurrent non trouvé n'est pas « absent ».
  const truncated = new Map(competitorRanks.filter((r) => r.weekStart === win.endWeek && r.hasResults && r.depthRead != null).map((r) => [r.keywordId, r]));
  const competitorNotesOf = (keywordId: string): { competitorNotes?: Record<string, string> } => {
    const r = truncated.get(keywordId);
    if (!r) return {};
    const notes = ds.site.competitors.filter((c) => (r.ranks[c.domain] ?? null) === null).map((c) => [c.domain, `Non mesuré au-delà du rang ${r.depthRead}`] as const);
    return notes.length > 0 ? { competitorNotes: Object.fromEntries(notes) } : {};
  };

  const rows: OverviewRow[] = ds.keywords.map((keyword) => {
    const metric = ds.metrics[keyword.id];
    const volume = idx.volumeOf(keyword.id);
    const demand = idx.demandOf(keyword.id);
    const s = selById.get(keyword.id);
    const base = {
      keywordId: keyword.id,
      query: keyword.query,
      ...(keyword.place ? { place: keyword.place } : {}),
      tags: keyword.tags,
      competitorPositions: { ...blankCompetitors(), ...(competitorPositions.get(keyword.id) ?? {}) },
      ...competitorNotesOf(keyword.id),
      volume,
      difficulty: metric?.difficulty ?? null,
      intent: metric?.intent ?? null,
      cpc: metric?.cpc ?? null,
      targetPage: keyword.targetPage,
      ...demandField(volume, demand),
    };
    if (!s) {
      return {
        ...base,
        position: null,
        checked: false,
        previousPosition: null,
        places: null,
        kind: null,
        features: [],
        ownFeatures: [],
        url: null,
        estimatedTraffic: null,
        week: null,
        checkedAt: null,
        ageDays: null,
        stale: false,
        carried: false,
        previousWeek: null,
        otherDevice: otherDevice(keyword.id),
      };
    }
    const move = moveOf(s, ctr);
    const checkedAt = s.point.checkedAt ?? null;
    const ageDays = ageInDays(checkedAt, asOf);
    return {
      ...base,
      position: s.point.position,
      ...noteField(s.point, asOf),
      checked: true,
      previousPosition: move.previousPosition,
      places: move.places,
      kind: isExcludedRankPoint(s.point) ? null : move.kind,
      features: s.point.features,
      ownFeatures: s.point.ownFeatures,
      url: s.point.url,
      estimatedTraffic: isExcludedRankPoint(s.point) ? null : estimatedTrafficOf(s.point.position, volume, ctr, demand),
      week: s.point.weekStart,
      checkedAt,
      ageDays,
      stale: isStaleAge(ageDays),
      carried: s.point.weekStart !== win.endWeek,
      previousWeek: s.previous?.weekStart ?? null,
      otherDevice: otherDevice(keyword.id),
      ...(s.point.status ? { status: s.point.status } : {}),
      ...(s.point.confirmStatus ? { confirmStatus: s.point.confirmStatus } : {}),
    };
  });

  return {
    week: win.endWeek,
    device: ds.settings.device,
    asOf,
    freshness: viewFreshness(sel, win, asOf),
    series: all.filter((w) => win.weeks.includes(w.week)),
    previousSeries: all.filter((w) => win.previousWeeks.includes(w.week)),
    shareOfVoice: { available: ds.site.competitors.length > 0, competitors: ds.site.competitors.length },
    rows,
    competitors: ds.site.competitors,
    proposals: extras.proposals,
    ...excludedCountField(sel),
    ...estimationFields(ds, sel),
  };
}

// ─────────────────────────────────────────────────────────────
// Vue « Pages »
// ─────────────────────────────────────────────────────────────

export function buildPagesView(ds: RankDataset): PagesView {
  const { win, sel, ctr } = frame(ds);
  const asOf = asOfOf(ds);
  const moveById = new Map(sel.map((s) => moveOf(s, ctr)).map((m) => [m.keywordId, m]));

  const pages: PageRow[] = groupByPage(sel)
    .map((g) => {
      const keywords: PageKeyword[] = g.items.map((s) => ({
        keywordId: s.keyword.id,
        query: s.keyword.query,
        position: s.point.position,
        places: moveById.get(s.keyword.id)?.places ?? null,
        volume: s.volume,
        estimatedTraffic: estimatedTrafficOf(s.point.position, s.volume, ctr, s.demand ?? null),
        isTarget: urlMatchesTarget(s.point.url, s.keyword.targetPage),
        ...demandField(s.volume, s.demand),
      }));
      return {
        url: g.url,
        keywords,
        averagePosition: round1(g.items.reduce((sum, s) => sum + s.point.position, 0) / g.items.length),
        estimatedTraffic: trafficOfItems(g.items, ctr),
        top3: g.items.filter((s) => s.point.position <= 3).length,
        top10: g.items.filter((s) => s.point.position <= 10).length,
      };
    })
    .sort((a, b) => trafficDesc(a.estimatedTraffic, b.estimatedTraffic) || b.keywords.length - a.keywords.length || a.url.localeCompare(b.url));

  const states: Record<TargetState, number> = { match: 0, mismatch: 0, "no-target": 0, unranked: 0 };
  const targets: TargetRow[] = sel
    .filter((s) => !isExcludedRankPoint(s.point))
    .map((s): TargetRow => {
      const target = hasTarget(s.keyword.targetPage) ? s.keyword.targetPage : null;
      const position = s.point.position;
      const url = s.point.url;
      let state: TargetState;
      if (position === null) state = "unranked";
      else if (target === null) state = "no-target";
      else if (!url) state = "unranked"; // classé sans adresse connue : rien à comparer
      else state = urlMatchesTarget(url, target) ? "match" : "mismatch";
      states[state]++;
      return { keywordId: s.keyword.id, query: s.keyword.query, targetPage: target, rankedUrl: url, position, state, volume: s.volume, checkedAt: s.point.checkedAt ?? null, ageDays: ageInDays(s.point.checkedAt, asOf) };
    })
    .sort(byQuery);

  return { week: win.endWeek, pages, targets, excludedTargets: sel.length - targets.length, states };
}

// ─────────────────────────────────────────────────────────────
// Vue « Cannibalisation »
// ─────────────────────────────────────────────────────────────

export function buildCannibalizationView(ds: RankDataset): CannibalizationView {
  const idx = buildIndex(ds);
  const win = resolveWindow(ds, idx);
  const weeks = new Set(win.weeks);
  const ctr = ctrOfDataset(ds);
  const siteHost = ds.site.domain.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^www\./, "").replace(/[/?#].*$/, "");
  const urlKeyOf = (raw: string | null | undefined): string | null => {
    const s = raw?.trim();
    if (!s) return null;
    if (s.startsWith("/")) return siteHost ? normalizeUrl(`https://${siteHost}${s}`) : pathKey(s);
    return normalizeUrl(s);
  };

  let rankedKeywords = 0;
  const cannibalized: CannibalizedKeyword[] = [];
  for (const keyword of idx.keywords.values()) {
    const points = (idx.byKeyword.get(keyword.id) ?? []).filter((p) => weeks.has(p.weekStart));
    const rankedPoints = points.filter((p) => p.position !== null || (p.ownUrls?.length ?? 0) > 0);
    if (rankedPoints.length === 0) continue;
    rankedKeywords++;

    const latest = points[points.length - 1];
    const latestKey = latest.position !== null ? (urlKeyOf(latest.url) ?? urlKeyOf(latest.ownUrls?.[0]?.[1])) : null;
    const urls = new Map<string, CannibalizingUrl>();
    for (const p of rankedPoints) {
      // Agrège par semaine l'URL principale et les URLs propres co-classées dans la même SERP (`ownUrls`) sans double-compter la semaine.
      const weekUrls = new Map<string, { url: string; rank: number }>();
      const mainKey = urlKeyOf(p.url);
      if (mainKey !== null && p.position !== null) {
        weekUrls.set(mainKey, { url: p.url ?? mainKey, rank: p.position });
      }
      for (const [rank, rawUrl] of p.ownUrls ?? []) {
        const key = urlKeyOf(rawUrl);
        if (key === null || !Number.isFinite(rank)) continue;
        const existing = weekUrls.get(key);
        if (!existing || rank < existing.rank) {
          weekUrls.set(key, { url: rawUrl, rank });
        }
      }
      for (const [key, entry] of weekUrls) {
        const u = urls.get(key);
        if (u) {
          u.bestPosition = Math.min(u.bestPosition, entry.rank);
          u.weeks++;
          if (p.weekStart > u.lastWeek) {
            u.lastWeek = p.weekStart;
            u.url = entry.url; // adresse d'affichage : celle du relevé le plus récent
          }
        } else {
          urls.set(key, { url: entry.url, bestPosition: entry.rank, lastWeek: p.weekStart, weeks: 1, current: key === latestKey });
        }
      }
    }
    if (urls.size < 2) continue;
    const bestPosition = Math.min(...[...urls.values()].map((u) => u.bestPosition));
    const volume = idx.volumeOf(keyword.id);
    const demand = idx.demandOf(keyword.id);
    cannibalized.push({
      keywordId: keyword.id,
      query: keyword.query,
      volume: idx.volumeOf(keyword.id),
      position: latest.position,
      ...noteField(latest, asOfOf(ds)),
      targetPage: keyword.targetPage,
      urls: [...urls.values()].sort((a, b) => (a.lastWeek < b.lastWeek ? 1 : a.lastWeek > b.lastWeek ? -1 : a.bestPosition - b.bestPosition)),
      estimatedTraffic: estimatedTrafficOf(bestPosition, volume, ctr, demand),
      ...demandField(volume, demand),
    });
  }
  cannibalized.sort((a, b) => trafficDesc(a.estimatedTraffic, b.estimatedTraffic) || b.urls.length - a.urls.length || byQuery(a, b));

  return {
    rankedKeywords,
    cannibalized,
    healthPct: rankedKeywords === 0 ? null : round1(((rankedKeywords - cannibalized.length) / rankedKeywords) * 100),
  };
}

// ─────────────────────────────────────────────────────────────
// Vue « Éléments SERP »
// ─────────────────────────────────────────────────────────────

/** Nombre maximal d'occupants listés par élément dans la carte. */
const MAX_TOP_HOLDERS = 5;

/**
 * Éléments de la page de résultats au dernier relevé de chaque mot-clé. `featureHolders` donne les occupants des relevés récents ;
 * pour un relevé ancien (occupants jamais enregistrés), l'occupant des éléments non occupés par le site reste INCONNU et n'est pas
 * inventé. Le domaine du site (et ses sous-domaines) est exclu des listes d'occupants : il a sa propre colonne « occupé par votre site ».
 */
export function buildSerpFeaturesView(ds: RankDataset): SerpFeaturesView {
  const { win, sel } = frame(ds);
  const asOf = asOfOf(ds);
  const presentOf = (s: Selected): SerpFeature[] => SERP_FEATURES.filter((f) => s.point.features.includes(f) || s.point.ownFeatures.includes(f));
  const siteDomain = ds.site.domain;
  const competitorDomains = ds.site.competitors.map((c) => c.domain);
  const isCompetitor = (domain: string): boolean => competitorDomains.some((c) => hostMatchesDomain(domain, c));
  const checks: HoldersCheck[] = sel.map((s) => ({ keywordId: s.keyword.id, features: presentOf(s), featureHolders: s.point.featureHolders ?? {} }));
  const known = checks.map((c) => holdersKnown(c));
  /** Occupants d'un élément pour un relevé, hors votre site. */
  const othersOf = (check: HoldersCheck, feature: SerpFeature): string[] => holdersOf(check.featureHolders, feature).filter((d) => !hostMatchesDomain(d, siteDomain));

  const features = SERP_FEATURES.map((feature) => {
    const keywords: SerpFeatureKeyword[] = [];
    sel.forEach((s, i) => {
      if (!presentOf(s).includes(feature)) return;
      keywords.push({
        keywordId: s.keyword.id,
        query: s.keyword.query,
        position: s.point.position,
        ...noteField(s.point, asOf),
        volume: s.volume,
        owned: s.point.ownFeatures.includes(feature),
        holders: known[i] ? othersOf(checks[i], feature) : [],
        holdersKnown: known[i],
      });
    });
    keywords.sort((a, b) => Number(b.owned) - Number(a.owned) || (b.volume ?? -1) - (a.volume ?? -1) || byQuery(a, b));
    const owned = keywords.filter((k) => k.owned).length;
    // On retire d'abord le site (sous-domaines compris), puis on coupe à 5.
    const topHolders: SerpHolder[] = topHoldersByFeature(checks, feature, Number.MAX_SAFE_INTEGER)
      .filter((h) => !hostMatchesDomain(h.domain, siteDomain))
      .slice(0, MAX_TOP_HOLDERS)
      .map((h) => ({ domain: h.domain, keywords: h.keywords, isCompetitor: isCompetitor(h.domain) }));
    return {
      feature,
      label: SERP_FEATURE_LABELS[feature],
      present: keywords.length,
      owned,
      opportunities: keywords.length - owned,
      presentPct: sel.length === 0 ? null : round1((keywords.length / sel.length) * 100),
      keywords,
      topHolders,
    };
  });

  const matrix: SerpMatrixRow[] = sel
    .map((s, i) => {
      const holders: Partial<Record<SerpFeature, string[]>> = {};
      const unidentified: SerpFeature[] = [];
      if (known[i]) {
        for (const f of checks[i].features) {
          const others = othersOf(checks[i], f);
          if (others.length > 0) holders[f] = others;
          else if (!s.point.ownFeatures.includes(f)) unidentified.push(f);
        }
      }
      return {
        keywordId: s.keyword.id,
        query: s.keyword.query,
        position: s.point.position,
        ...noteField(s.point, asOf),
        volume: s.volume,
        features: presentOf(s),
        ownFeatures: SERP_FEATURES.filter((f) => s.point.ownFeatures.includes(f)),
        holders,
        holdersKnown: known[i],
        unidentified,
        checkedAt: s.point.checkedAt ?? null,
        ageDays: ageInDays(s.point.checkedAt, asOf),
      };
    })
    .sort(byQuery);

  // L'avertissement ne concerne que les relevés qui ont des éléments à attribuer.
  const holdersMissing = checks.some((c, i) => c.features.length > 0 && !known[i]);

  return { week: win.endWeek, checkedKeywords: sel.length, features, matrix, competitorDomains, holdersMissing };
}
