/**
 * Calculs PURS de la page « Projets » (aucun accès à la base) : agrégation des clics 28 j / 28 j précédents,
 * bloc de visibilité à partir du résumé des relevés, bloc de vitesse, regroupement par dossier. La lecture de la base est dans `dashboard.ts`.
 */
import { shiftDays } from "@/lib/seo/period";
import { healthBand } from "@/lib/seo/audit/types";
import { ALERT_SEVERITIES, isAlertKind, type AlertSeverity } from "@/lib/seo/alerts/types";
import type { HealthBlock, OpenAlertItem, ProjectCard, ProjectGroup, SpeedBlock, TrafficBlock, VisibilityBlock } from "@/lib/seo/dashboard-types";
import type { HomeSpeedCompact } from "@/lib/seo/speed/read-types";
import type { IsoDate } from "@/lib/seo/types";
import type { SiteRankBlockData } from "@/lib/seo/rank-metrics-types";

/** Nombre de jours de la période de trafic (comparée aux mêmes jours juste avant). */
export const TRAFFIC_DAYS = 28;
/** Nombre de semaines de la courbe de visibilité. */
export const VISIBILITY_WEEKS = 12;

const round1 = (n: number) => Math.round(n * 10) / 10;

// ── Trafic ───────────────────────────────────────────────────

/** Une ligne Search Console « tous appareils » d'un jour. */
export interface ClickDay {
  date: IsoDate;
  clicks: number;
}

/** Période courante (28 jours finissant à `to`) et période précédente (les 28 jours d'avant). */
export function trafficRanges(to: IsoDate): { current: { from: IsoDate; to: IsoDate }; previous: { from: IsoDate; to: IsoDate } } {
  const from = shiftDays(to, -(TRAFFIC_DAYS - 1));
  return { current: { from, to }, previous: { from: shiftDays(from, -TRAFFIC_DAYS), to: shiftDays(from, -1) } };
}

/**
 * Bloc « Trafic organique » d'un site à partir de ses lignes GscDay (toute plage ; seules celles des deux périodes comptent).
 * `to` = dernier jour complet (avant-hier, Pacifique). Sans propriété : NO_PROPERTY ; sans aucune ligne sur les
 * deux périodes : NO_DATA ; période précédente vide : `previousClicks` et `change` à null.
 */
export function buildTrafficBlock(hasProperty: boolean, days: ClickDay[], to: IsoDate): TrafficBlock {
  if (!hasProperty) return { state: "NO_PROPERTY" };
  const { current, previous } = trafficRanges(to);
  const byDate = new Map<string, number>();
  for (const d of days) {
    if (d.clicks !== null && Number.isFinite(d.clicks)) {
      byDate.set(d.date, (byDate.get(d.date) ?? 0) + d.clicks);
    }
  }

  const sparkline: (number | null)[] = [];
  let clicks = 0;
  let currentRows = 0;
  for (let i = 0; i < TRAFFIC_DAYS; i++) {
    const curDate = shiftDays(current.from, i);
    const v = byDate.get(curDate);
    if (v !== undefined) {
      currentRows++;
      sparkline.push(v);
      clicks += v;
    } else {
      sparkline.push(null);
    }
  }
  let previousClicks = 0;
  let previousRows = 0;
  for (let i = 0; i < TRAFFIC_DAYS; i++) {
    const prevDate = shiftDays(previous.from, i);
    const v = byDate.get(prevDate);
    if (v !== undefined) {
      previousRows++;
      previousClicks += v;
    }
  }
  if (currentRows === 0 && previousRows === 0) return { state: "NO_DATA" };
  const prev = previousRows > 0 ? previousClicks : null;
  const isCurrentComplete = currentRows === TRAFFIC_DAYS;
  const isPreviousComplete = previousRows === TRAFFIC_DAYS;
  const isComparable = isCurrentComplete && isPreviousComplete;
  // Ne calculer la variation que si les deux périodes sont complètes et comparables
  const change = isComparable && prev !== null && prev > 0 ? (clicks - prev) / prev : null;
  return {
    state: "OK",
    clicks,
    previousClicks: prev,
    change,
    sparkline,
    coverageDays: currentRows,
    previousCoverageDays: previousRows,
    isPartial: currentRows < TRAFFIC_DAYS,
    startDate: current.from,
    endDate: current.to,
  };
}

// ── Visibilité ───────────────────────────────────────────────

/**
 * Bloc « Visibilité et positions » d'un site à partir de son résumé hebdomadaire (`loadSiteRankBlocks`).
 * - aucun résumé ou aucun mot-clé suivi : NO_KEYWORDS ; des mots-clés mais aucun relevé : NO_CHECK ;
 * - écart : visibilité de la dernière semaine moins celle de la semaine précédente (points, 1 décimale), null sans précédent.
 */
export function visibilityBlockFromRank(data: SiteRankBlockData | undefined): VisibilityBlock {
  if (!data || data.trackedKeywords <= 0) return { state: "NO_KEYWORDS" };
  if (data.hasData && data.visibilityPct === null && data.lastWeek !== null && data.excludedCount) {
    return { state: "NOT_MEASURED", tracked: data.trackedKeywords, excludedCount: data.excludedCount, sparkline: data.sparkline.slice(-VISIBILITY_WEEKS), lastCheckAt: `${data.lastWeek}T00:00:00.000Z` };
  }
  if (!data.hasData || data.visibilityPct === null || data.lastWeek === null) return { state: "NO_CHECK", tracked: data.trackedKeywords };
  return {
    state: "OK",
    tracked: data.trackedKeywords,
    checked: data.checkedKeywords,
    visibility: data.visibilityPct,
    change: data.previousVisibilityPct === null ? null : round1(data.visibilityPct - data.previousVisibilityPct),
    top3: data.top3,
    top10: data.top10,
    averagePosition: data.averagePosition,
    observedAveragePosition: data.observedAveragePosition ?? null,
    unrankedCount: data.unrankedCount ?? 0,
    ...(data.excludedCount ? { excludedCount: data.excludedCount } : {}),
    estimatedTraffic: data.estimatedTraffic,
    sparkline: data.sparkline.slice(-VISIBILITY_WEEKS),
    device: data.device,
    lastCheckAt: `${data.lastWeek}T00:00:00.000Z`,
  };
}

// ── Vitesse ──────────────────────────────────────────────────

/** Message affiché quand la mesure a échoué sans en dire la raison. */
export const SPEED_FAILED_FALLBACK = "La dernière mesure de vitesse a échoué.";

/**
 * Bloc « Vitesse » à partir de la dernière mesure de l'accueil sur mobile (`HomeSpeedCompact`).
 * - aucune mesure : NO_KEY si la clé PageSpeed manque, sinon NO_DATA ;
 * - dernière mesure en échec : FAILED avec son message ; sinon OK.
 */
export function speedBlockFromCompact(compact: HomeSpeedCompact | null, keyConfigured: boolean): SpeedBlock {
  if (!compact) return keyConfigured ? { state: "NO_DATA" } : { state: "NO_KEY" };
  if (compact.error !== null) return { state: "FAILED", message: compact.error.trim() || SPEED_FAILED_FALLBACK };
  return {
    state: "OK",
    date: compact.date,
    rating: compact.rating,
    ratingSource: compact.ratingSource,
    labScore: compact.labScore,
    lcpMs: compact.lcpMs,
    inpMs: compact.inpMs,
    cls: compact.cls,
    scope: compact.scope,
  };
}

// ── Santé du site ────────────────────────────────────────────

/** Message affiché quand le dernier audit a échoué sans en dire la raison. */
export const HEALTH_FAILED_FALLBACK = "Le dernier audit a échoué.";

/** Un audit réussi, réduit à ce que le bloc lit. */
export interface HealthAuditRow {
  finishedAt: Date | string | null;
  healthScore: number | null;
  /** Score d'optimisation 0-100 (compte aussi les avertissements) ; null = audit antérieur au score. */
  optimizationScore: number | null;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
  pagesCrawled: number;
}

export interface HealthInput {
  /** Audits réussis, du plus récent au plus ancien (seuls les deux premiers servent). */
  successes: HealthAuditRow[];
  /** Un audit est en file ou en cours. */
  running: boolean;
  /** Cet audit n'est encore qu'en file (pas démarré). */
  queued?: boolean;
  /** Message du dernier audit en échec (null = pas d'échec ; "" = échec sans message). */
  failedMessage: string | null;
}

const validScore = (n: number | null): number | null => (typeof n === "number" && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : null);

/**
 * Bloc « Santé du site » : le dernier audit RÉUSSI donne le score (même purgé : il garde score et compteurs),
 * le précédent donne la variation. Sans audit réussi : en cours, en échec ou aucun audit.
 * Un score absent n'est jamais transformé en 0.
 */
export function buildHealthBlock(input: HealthInput): HealthBlock {
  const [last, before] = input.successes;
  if (!last) {
    if (input.running) return { state: "RUNNING", queued: input.queued ?? false };
    if (input.failedMessage !== null) return { state: "FAILED", message: input.failedMessage.trim() || HEALTH_FAILED_FALLBACK };
    return { state: "NO_AUDIT" };
  }
  const score = validScore(last.healthScore);
  const previousScore = before ? validScore(before.healthScore) : null;
  const finished = last.finishedAt instanceof Date ? last.finishedAt.toISOString() : (last.finishedAt ?? "");
  return {
    state: "OK",
    score,
    band: score === null ? null : healthBand(score),
    previousScore,
    change: score !== null && previousScore !== null ? round1(score - previousScore) : null,
    optimizationScore: validScore(last.optimizationScore),
    errors: last.errorCount,
    warnings: last.warningCount,
    notices: last.noticeCount,
    pagesCrawled: last.pagesCrawled,
    finishedAt: finished,
    running: input.running,
    recentFailureMessage: input.failedMessage ? (input.failedMessage.trim() || HEALTH_FAILED_FALLBACK) : null,
  };
}

// ── Regroupement par dossier ─────────────────────────────────

export const NO_FOLDER_NAME = "Sans dossier";

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "fr");

/**
 * Range les cartes par dossier : dossiers dans l'ordre de `position` (puis nom), « Sans dossier » en dernier,
 * dossiers vides omis, cartes triées par nom (collation française). Une carte dont le dossier est inconnu va dans « Sans dossier ».
 */
export function groupByFolder(cards: ProjectCard[], folders: { id: string; name: string; position: number }[]): ProjectGroup[] {
  const known = new Set(folders.map((f) => f.id));
  const groups: ProjectGroup[] = [...folders]
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name, "fr"))
    .map((f) => ({ folderId: f.id, name: f.name, cards: cards.filter((c) => c.folderId === f.id).sort(byName) }));
  groups.push({ folderId: null, name: NO_FOLDER_NAME, cards: cards.filter((c) => !c.folderId || !known.has(c.folderId)).sort(byName) });
  return groups.filter((g) => g.cards.length > 0);
}

/** Repli sûr d'une alerte lue : type inconnu → « custom », gravité inconnue → « warning », titre vide → libellé neutre, date illisible → époque. */
export function toOpenAlertItem(row: { id: string; kind: string; title: string; severity: string; lastSeenAt: string }): OpenAlertItem {
  const time = Date.parse(row.lastSeenAt);
  return {
    id: row.id,
    kind: isAlertKind(row.kind) ? row.kind : "custom",
    title: typeof row.title === "string" && row.title.trim() ? row.title : "Alerte",
    severity: (ALERT_SEVERITIES as readonly string[]).includes(row.severity) ? (row.severity as AlertSeverity) : "warning",
    lastSeenAt: Number.isNaN(time) ? new Date(0).toISOString() : new Date(time).toISOString(),
  };
}
