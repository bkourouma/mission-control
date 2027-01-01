/**
 * Briques PURES des calculs de positions (F4) : indicateurs d'un jeu de mots-clés, sélection du « dernier relevé » dans une
 * période, mouvements, adresses de pages. Utilisées par `rank-metrics.ts` (vues) et `rank-queries.ts` (bloc du tableau de bord).
 * Aucun import de Prisma ni de Node.
 *
 * Conventions (spec F4) :
 * - une position `null` = non classé : CTR 0 ; la position moyenne AFFICHÉE exclut les non classés (`observedAveragePosition`, voir
 *   `rank-metrics-average.ts`) ; `averagePosition` (non classé = 100) n'est gardée que pour les lecteurs hors Positions ;
 * - poids d'un mot-clé (visibilité, part de voix) : voir `keywordWeights` ;
 * - la part de voix (clics estimés du site parmi lui et les concurrents suivis) n'est PAS calculée ici : elle exige les positions des
 *   concurrents (voir `rank-share-of-voice.ts`). `computeIndicators` la laisse à null ;
 * - courbe de taux de clic : paramètre facultatif `ctr` (défaut `ctrAt`, courbe standard) ; les écrans Positions passent la courbe
 *   calibrée du site quand elle existe (`rank-ctr-calibration.ts`) ;
 * - « demande » d'un mot-clé (trafic estimé seulement) : son volume s'il est connu, sinon ses impressions Google ramenées au mois
 *   (`demand`, voir `RankDataset.demand`), sinon aucune (le mot-clé ne compte pas dans le trafic). Les POIDS de visibilité et de part
 *   de voix restent fondés sur le seul volume (`keywordWeights`, inchangé).
 */
import { CONFIRM_WAIT_MS, isFullDepth } from "@/lib/seo/rank-measure";
import { daysBetween, shiftDays } from "@/lib/seo/period";
import { ctrAt, type CtrFn } from "@/lib/seo/rank-ctr";
import { rankedAverage } from "@/lib/seo/rank-metrics-average";
import type {
  DemandCoverage,
  KeywordMove,
  MoveKind,
  MovesSummary,
  RankDataset,
  RankIndicators,
  RankKeyword,
  RankPoint,
  VariationSummary,
  WeeklyIndicators,
} from "@/lib/seo/rank-metrics-types";
import { NOT_RANKED_POSITION, type IsoDay } from "@/lib/seo/rank-types";

// ─────────────────────────────────────────────────────────────
// Nombres
// ─────────────────────────────────────────────────────────────

export const round1 = (n: number): number => Math.round(n * 10) / 10;

/** Volume utilisable : nombre positif ou nul ; tout le reste (null, NaN, négatif) = inconnu. */
export function cleanVolume(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// ─────────────────────────────────────────────────────────────
// Indicateurs d'un jeu de mots-clés relevés
// ─────────────────────────────────────────────────────────────

export interface IndicatorInput {
  /** Position 1..100, null = non classé. */
  position: number | null;
  /** Volume mensuel ; null = inconnu. */
  volume: number | null;
  /** Demande mensuelle d'après les impressions Google, utilisée seulement si le volume est inconnu (trafic estimé). Absent = aucune. */
  demand?: number | null;
  /** Vrai : absence non établie (`isExcludedRankPoint`), le mot-clé n'entre dans aucun chiffre. */
  excluded?: boolean;
}

/** Relevé sans rang dont l'absence n'est pas établie (inconnue ou faible) : ni 100, ni « disparu ». Un rang trouvé compte toujours. */
export function isExcludedRankPoint(point: Pick<RankPoint, "position" | "measure" | "weak">): boolean {
  return point.position === null && (point.measure === "unknown" || point.weak === true);
}

/** Libellé d'un relevé incertain ; undefined pour un relevé sûr. `asOf` : instant de la lecture (ISO). */
export function positionNoteOf(point: Pick<RankPoint, "position" | "measure" | "weak" | "status" | "confirmStatus" | "depthRead" | "checkedAt">, asOf: string): string | undefined {
  const excluded = isExcludedRankPoint(point);
  const suspect = point.status === "SUSPECT" && point.confirmStatus !== "CONFIRMED";
  if (!excluded && !suspect) return undefined;
  const recent = !point.checkedAt || Date.parse(asOf) - Date.parse(point.checkedAt) < CONFIRM_WAIT_MS;
  if (point.confirmStatus === "PENDING" && recent) return "À confirmer";
  if (point.position === null && !isFullDepth(point.depthRead)) {
    return `Non mesuré au-delà du rang ${point.depthRead}`;
  }
  return "Non confirmé";
}

/** Fenêtre (jours de données Search Console) des impressions qui servent de demande, et longueur moyenne d'un mois. */
export const DEMAND_WINDOW_DAYS = 28;
export const DAYS_PER_MONTH = 30.4;

/** Impressions des 28 derniers jours ramenées au mois (× 30,4 ÷ 28), arrondies ; 0 pour une valeur absente ou négative. */
export function monthlyDemandFromImpressions(impressions: number, days: number = DEMAND_WINDOW_DAYS): number {
  return Number.isFinite(impressions) && impressions > 0 && days > 0 ? Math.round((impressions * DAYS_PER_MONTH) / days) : 0;
}

/** Demande retenue pour le trafic estimé : le volume s'il est connu (0 compris), sinon les impressions ramenées au mois, sinon null. */
export function demandOf(volume: number | null | undefined, demand?: number | null): number | null {
  return cleanVolume(volume) ?? cleanVolume(demand);
}

/** Demande d'après les impressions réellement utilisée (volume inconnu et impressions connues), sinon null. */
export function impressionDemandOf(volume: number | null | undefined, demand?: number | null): number | null {
  return cleanVolume(volume) === null ? cleanVolume(demand) : null;
}

/** Origine de la demande d'un ensemble de mots-clés (voir `DemandCoverage`). */
export function demandCoverageOf(rows: readonly Pick<IndicatorInput, "volume" | "demand">[]): DemandCoverage {
  const out: DemandCoverage = { keywords: rows.length, withVolume: 0, fromImpressions: 0, withoutDemand: 0 };
  for (const r of rows) {
    if (cleanVolume(r.volume) !== null) out.withVolume++;
    else if (cleanVolume(r.demand) !== null) out.fromImpressions++;
    else out.withoutDemand++;
  }
  return out;
}

/**
 * Poids de chaque mot-clé :
 * - volume connu et > 0 : le volume ; volume 0 : 0 ;
 * - volume inconnu : médiane des volumes connus (> 0) du jeu ;
 * - aucun volume connu dans le jeu : 1 pour tous ; si la somme des poids est nulle : repli sur 1 pour tous.
 */
export function keywordWeights(rows: readonly IndicatorInput[]): number[] {
  const vols = rows.map((r) => cleanVolume(r.volume));
  if (!vols.some((v) => v !== null)) return rows.map(() => 1);
  const fallback = median(vols.filter((v): v is number => v !== null && v > 0));
  const weights = vols.map((v) => (v === null ? fallback : v));
  return weights.some((w) => w > 0) ? weights : rows.map(() => 1);
}

export function emptyIndicators(): RankIndicators {
  return { checked: 0, visibilityPct: null, estimatedTraffic: null, averagePosition: null, observedAveragePosition: null, unrankedCount: 0, shareOfVoicePct: null, ranked: 0, top3: 0, top10: 0 };
}

/**
 * Indicateurs d'un ensemble de mots-clés relevés (voir l'en-tête pour les définitions). Ensemble vide : tout à null / 0. `shareOfVoicePct`
 * reste null. `ctrOf` : courbe de taux de clic (défaut : courbe standard).
 */
export function computeIndicators(rows: readonly IndicatorInput[], ctrOf: CtrFn = ctrAt): RankIndicators {
  const excludedCount = rows.filter((r) => r.excluded).length;
  if (excludedCount > 0) rows = rows.filter((r) => !r.excluded);
  const excludedField = excludedCount > 0 ? { excludedCount } : {};
  const checked = rows.length;
  if (checked === 0) return { ...emptyIndicators(), ...excludedField };
  const weights = keywordWeights(rows);
  let weightSum = 0;
  let weightedCtr = 0;
  let traffic = 0;
  let hasDemand = false;
  let positionSum = 0;
  let ranked = 0;
  let top3 = 0;
  let top10 = 0;
  rows.forEach((row, i) => {
    const ctr = ctrOf(row.position);
    weightSum += weights[i];
    weightedCtr += weights[i] * ctr;
    const demand = demandOf(row.volume, row.demand);
    if (demand !== null) {
      traffic += demand * ctr;
      hasDemand = true;
    }
    positionSum += row.position ?? NOT_RANKED_POSITION;
    if (row.position !== null) {
      ranked++;
      if (row.position <= 3) top3++;
      if (row.position <= 10) top10++;
    }
  });
  return {
    checked,
    visibilityPct: round1((weightedCtr / weightSum) * 100),
    // Aucune demande connue : le trafic n'est pas estimable (jamais un 0 inventé).
    estimatedTraffic: hasDemand ? Math.round(traffic) : null,
    averagePosition: round1(positionSum / checked),
    observedAveragePosition: rankedAverage(rows.map((r) => r.position)).value,
    unrankedCount: checked - ranked,
    shareOfVoicePct: null,
    ranked,
    top3,
    top10,
    ...excludedField,
  };
}

/**
 * Trafic estimé d'un mot-clé = demande × CTR, arrondi ; demande = volume, à défaut `demand` (impressions Google ramenées au mois) ;
 * null si aucune demande n'est connue.
 */
export function estimatedTrafficOf(position: number | null, volume: number | null, ctrOf: CtrFn = ctrAt, demand: number | null = null): number | null {
  const v = demandOf(volume, demand);
  return v === null ? null : Math.round(v * ctrOf(position));
}

// ─────────────────────────────────────────────────────────────
// Index du jeu de données et sélection du dernier relevé
// ─────────────────────────────────────────────────────────────

export interface RankIndex {
  keywords: Map<string, RankKeyword>;
  /** Relevés de chaque mot-clé connu, semaine croissante. Les relevés d'un mot-clé inconnu du jeu sont ignorés. */
  byKeyword: Map<string, RankPoint[]>;
  /** Semaines (lundis) avec relevé, croissant (union de `ds.weeks` et des semaines des relevés). */
  weeks: IsoDay[];
  volumeOf: (keywordId: string) => number | null;
  /** Demande d'après les impressions Google (`RankDataset.demand`) ; null si absente. */
  demandOf: (keywordId: string) => number | null;
}

/** Un relevé classé `ERREUR` est exclu des moyennes, visibilité, trafic estimé, séries et variations. */
export function isUsableRankPoint(point: Pick<RankPoint, "status">): boolean {
  return point.status !== "ERREUR";
}

export function buildIndex(ds: RankDataset): RankIndex {
  const keywords = new Map(ds.keywords.map((k) => [k.id, k]));
  const byKeyword = new Map<string, RankPoint[]>();
  const hasErrorPoints = ds.points.some((p) => !isUsableRankPoint(p));
  const weeks = new Set<IsoDay>(hasErrorPoints ? [] : ds.weeks);
  for (const p of ds.points) {
    if (!keywords.has(p.keywordId) || !isUsableRankPoint(p)) continue;
    weeks.add(p.weekStart);
    const list = byKeyword.get(p.keywordId);
    if (list) list.push(p);
    else byKeyword.set(p.keywordId, [p]);
  }
  for (const list of byKeyword.values()) list.sort((a, b) => (a.weekStart < b.weekStart ? -1 : a.weekStart > b.weekStart ? 1 : 0));
  return {
    keywords,
    byKeyword,
    weeks: [...weeks].sort(),
    volumeOf: (id) => cleanVolume(ds.metrics[id]?.volume),
    demandOf: (id) => cleanVolume(ds.demand?.[id]),
  };
}

/** Un mot-clé avec son dernier relevé retenu et celui d'avant. */
export interface Selected {
  keyword: RankKeyword;
  point: RankPoint;
  previous: RankPoint | null;
  volume: number | null;
  /** Demande d'après les impressions Google (trafic estimé si le volume est inconnu). Absent = aucune. */
  demand?: number | null;
}

/** Fenêtre d'une vue : semaine de fin, semaines de la période courante, semaines de la période précédente. */
export interface ViewWindow {
  endWeek: IsoDay | null;
  /** Semaines de la période courante qui ont des données (ou, à défaut, la dernière semaine disponible avant la fin). */
  weeks: IsoDay[];
  previousWeeks: IsoDay[];
}

/**
 * Semaines de la période courante : celles dont le lundi est dans [from, to]. Aucune ? Repli sur la dernière semaine
 * disponible AVANT la fin de période (pour ne pas afficher du vide sur une période courte), sinon fenêtre vide.
 */
export function resolveWindow(ds: RankDataset, idx: RankIndex): ViewWindow {
  const { current, previous } = ds.settings.period;
  let weeks = idx.weeks.filter((w) => w >= current.from && w <= current.to);
  if (weeks.length === 0) {
    const before = idx.weeks.filter((w) => w <= current.to);
    if (before.length > 0) weeks = [before[before.length - 1]];
  }
  const previousWeeks = previous ? idx.weeks.filter((w) => w >= previous.from && w <= previous.to) : [];
  return { endWeek: weeks.length > 0 ? weeks[weeks.length - 1] : null, weeks, previousWeeks };
}

/**
 * Pour chaque mot-clé (ordre de `ds.keywords`) : son dernier relevé dont la semaine est dans [lowerWeek, endWeek], et le relevé
 * précédent (la semaine antérieure la plus récente, sans borne basse). Un mot-clé sans relevé dans la fenêtre est absent.
 */
export function selectLatest(idx: RankIndex, endWeek: IsoDay | null, lowerWeek: IsoDay | null): Selected[] {
  if (endWeek === null) return [];
  const out: Selected[] = [];
  for (const keyword of idx.keywords.values()) {
    const pts = idx.byKeyword.get(keyword.id);
    if (!pts) continue;
    let i = pts.length - 1;
    while (i >= 0 && pts[i].weekStart > endWeek) i--;
    if (i < 0) continue;
    const point = pts[i];
    if (lowerWeek !== null && point.weekStart < lowerWeek) continue;
    // Un relevé sans absence établie ne sert jamais de référence.
    let j = i - 1;
    while (j >= 0 && isExcludedRankPoint(pts[j])) j--;
    out.push({ keyword, point, previous: j >= 0 ? pts[j] : null, volume: idx.volumeOf(keyword.id), demand: idx.demandOf(keyword.id) });
  }
  return out;
}

export const toIndicatorInputs = (sel: readonly Selected[]): IndicatorInput[] =>
  sel.map((s) => ({ position: s.point.position, volume: s.volume, demand: s.demand ?? null, ...(isExcludedRankPoint(s.point) ? { excluded: true } : {}) }));

/** Options des séries : courbe de taux de clic (défaut standard) et demande d'après les impressions (défaut : aucune). */
export interface SeriesOptions {
  ctr?: CtrFn;
  demandOf?: (keywordId: string) => number | null;
}

/** Indicateurs de chaque semaine présente dans `points` (les relevés `ERREUR` sont exclus ; chaque semaine ne compte que les mots-clés relevés cette semaine-là). */
export function weeklySeries(
  points: readonly Pick<RankPoint, "keywordId" | "weekStart" | "position" | "status" | "measure" | "weak">[],
  volumeOf: (keywordId: string) => number | null,
  options: SeriesOptions = {},
): WeeklyIndicators[] {
  const ctr = options.ctr ?? ctrAt;
  const byWeek = new Map<IsoDay, IndicatorInput[]>();
  for (const p of points) {
    if (!isUsableRankPoint(p)) continue;
    const row: IndicatorInput = { position: p.position, volume: volumeOf(p.keywordId), demand: options.demandOf?.(p.keywordId) ?? null, ...(isExcludedRankPoint(p) ? { excluded: true } : {}) };
    const list = byWeek.get(p.weekStart);
    if (list) list.push(row);
    else byWeek.set(p.weekStart, [row]);
  }
  // Une semaine sans aucun mot-clé mesuré n'a pas de valeurs : elle sort de la série (jamais des zéros).
  return [...byWeek.keys()]
    .sort()
    .map((week) => ({ week, ...computeIndicators(byWeek.get(week) ?? [], ctr) }))
    .filter((w) => w.checked > 0);
}

// ─────────────────────────────────────────────────────────────
// Mouvements
// ─────────────────────────────────────────────────────────────

export function emptyMoves(): MovesSummary {
  return { entered: 0, left: 0, up: 0, down: 0, same: 0, new: 0 };
}

/** Nature du mouvement entre deux positions (`hasPrevious` faux = pas de relevé précédent → `new`). */
export function classifyMove(hasPrevious: boolean, previous: number | null, current: number | null): MoveKind {
  if (!hasPrevious) return "new";
  if (previous === null && current !== null) return "entered";
  if (previous !== null && current === null) return "left";
  if (previous === null || current === null) return "same";
  if (current < previous) return "up";
  if (current > previous) return "down";
  return "same";
}

/** Mouvement d'un mot-clé ; impact en visites = demande × (CTR maintenant − CTR avant), `ctr` = courbe (défaut standard). */
export function moveOf(sel: Selected, ctrOf: CtrFn = ctrAt): KeywordMove {
  const position = sel.point.position;
  const previousPosition = sel.previous ? sel.previous.position : null;
  const excluded = isExcludedRankPoint(sel.point);
  const kind = excluded ? "same" : classifyMove(sel.previous !== null, previousPosition, position);
  const places = position !== null && previousPosition !== null ? previousPosition - position : null;
  const demand = demandOf(sel.volume, sel.demand);
  const trafficImpact = excluded || kind === "new" || demand === null ? null : Math.round(demand * (ctrOf(position) - ctrOf(previousPosition)));
  return {
    keywordId: sel.keyword.id,
    query: sel.keyword.query,
    position,
    previousPosition,
    places,
    kind,
    trafficImpact,
    volume: sel.volume,
    url: sel.point.url,
    week: sel.point.weekStart,
    previousWeek: sel.previous ? sel.previous.weekStart : null,
  };
}

export function summarizeMoves(moves: readonly KeywordMove[]): MovesSummary {
  const out = emptyMoves();
  for (const m of moves) out[m.kind]++;
  return out;
}

/** 5 plus forts gains et 5 plus fortes pertes de trafic (entered et left inclus, impact non calculable ou nul exclu), triés par |impact|. */
export function topMovers(moves: readonly KeywordMove[], limit = 5): { gains: KeywordMove[]; losses: KeywordMove[] } {
  const order = (a: KeywordMove, b: KeywordMove) =>
    Math.abs(b.trafficImpact ?? 0) - Math.abs(a.trafficImpact ?? 0) || a.query.localeCompare(b.query, "fr");
  const gains = moves.filter((m) => m.trafficImpact !== null && m.trafficImpact > 0).sort(order).slice(0, limit);
  const losses = moves.filter((m) => m.trafficImpact !== null && m.trafficImpact < 0).sort(order).slice(0, limit);
  return { gains, losses };
}

// ─────────────────────────────────────────────────────────────
// Variations 7 / 30 / 90 jours
// ─────────────────────────────────────────────────────────────

const VARIATION_TOLERANCE_DAYS = 3;

export function emptyVariation(days: 7 | 30 | 90): VariationSummary {
  return { days, referenceWeek: null, visibilityPoints: null, trafficChange: null, averagePositionPlaces: null, up: 0, down: 0, same: 0, entered: 0, left: 0 };
}

/** Semaine de `weeks` la plus proche de (endWeek − days), à 3 jours près ; null sinon. Elle est toujours antérieure à endWeek. */
export function referenceWeekFor(weeks: readonly IsoDay[], endWeek: IsoDay, days: number): IsoDay | null {
  const target = shiftDays(endWeek, -days);
  let best: IsoDay | null = null;
  let bestGap = Infinity;
  for (const w of weeks) {
    if (w >= endWeek) continue;
    const gap = Math.abs(daysBetween(target, w, false));
    if (gap <= VARIATION_TOLERANCE_DAYS && gap < bestGap) {
      best = w;
      bestGap = gap;
    }
  }
  return best;
}

/** Compare la semaine de fin à la semaine de référence, À PÉRIMÈTRE ÉGAL (mots-clés relevés aux deux semaines). */
export function computeVariation(idx: RankIndex, endWeek: IsoDay | null, days: 7 | 30 | 90, ctrOf: CtrFn = ctrAt): VariationSummary {
  const out = emptyVariation(days);
  if (endWeek === null) return out;
  const ref = referenceWeekFor(idx.weeks, endWeek, days);
  if (ref === null) return out;
  out.referenceWeek = ref;
  const now: IndicatorInput[] = [];
  const before: IndicatorInput[] = [];
  for (const [id, pts] of idx.byKeyword) {
    const a = pts.find((p) => p.weekStart === endWeek);
    const b = pts.find((p) => p.weekStart === ref);
    if (!a || !b || isExcludedRankPoint(a) || isExcludedRankPoint(b)) continue;
    const volume = idx.volumeOf(id);
    const demand = idx.demandOf(id);
    now.push({ position: a.position, volume, demand });
    before.push({ position: b.position, volume, demand });
    const kind = classifyMove(true, b.position, a.position);
    if (kind !== "new") out[kind]++;
  }
  if (now.length === 0) return out;
  const n = computeIndicators(now, ctrOf);
  const p = computeIndicators(before, ctrOf);
  out.visibilityPoints = round1((n.visibilityPct ?? 0) - (p.visibilityPct ?? 0));
  out.trafficChange = n.estimatedTraffic === null || p.estimatedTraffic === null ? null : n.estimatedTraffic - p.estimatedTraffic;
  // Moyennes des seuls mots-clés CLASSÉS (même définition que la courbe) ; null si l'une des deux est inconnue.
  const nowAvg = n.observedAveragePosition ?? null;
  const beforeAvg = p.observedAveragePosition ?? null;
  out.averagePositionPlaces = nowAvg !== null && beforeAvg !== null ? round1(beforeAvg - nowAvg) : null;
  return out;
}

// ─────────────────────────────────────────────────────────────
// Adresses de pages
// ─────────────────────────────────────────────────────────────

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Adresse normalisée pour regrouper les pages : protocole et « www. » retirés, hôte en minuscules, fragment retiré,
 * barre finale retirée, paramètres de requête gardés. « https://WWW.Exemple.com/Tarifs/?a=1#x » donne « exemple.com/Tarifs?a=1 ».
 * Renvoie null pour une valeur vide.
 */
export function normalizeUrl(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  try {
    const u = new URL(HAS_SCHEME.test(s) ? s : `https://${s}`);
    const host = u.host.toLowerCase().replace(/^www\./, "");
    return `${host}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return s
      .toLowerCase()
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
      .replace(/^www\./, "")
      .replace(/#.*$/, "")
      .replace(/\/+$/, "");
  }
}

/** Une page cible est « relative » si elle commence par « / » ou n'a pas d'hôte reconnaissable (« tarifs », « blog/article »). */
export function isRelativeTarget(target: string): boolean {
  const s = target.trim();
  if (s.startsWith("/")) return true;
  if (HAS_SCHEME.test(s)) return false;
  return !/^[^/\s]+\.[^/\s]+/.test(s);
}

/** Chemin (et requête) seul, barre finale retirée ; « / » pour la racine. « https://exemple.com/tarifs/ » et « /tarifs » donnent « /tarifs ». */
export function pathKey(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  try {
    const abs = isRelativeTarget(s) ? `https://x.invalid${s.startsWith("/") ? "" : "/"}${s}` : HAS_SCHEME.test(s) ? s : `https://${s}`;
    const u = new URL(abs);
    return `${u.pathname.replace(/\/+$/, "") || "/"}${u.search}`;
  } catch {
    return s;
  }
}

/** La page classée correspond-elle à la page cible ? Cible relative : comparaison du chemin seul ; sinon adresses normalisées. */
export function urlMatchesTarget(rankedUrl: string | null | undefined, target: string | null | undefined): boolean {
  if (!rankedUrl || !target || !target.trim()) return false;
  if (isRelativeTarget(target)) return pathKey(rankedUrl) === pathKey(target);
  return normalizeUrl(rankedUrl) === normalizeUrl(target);
}

export const hasTarget = (target: string | null | undefined): target is string => !!target && target.trim() !== "";
