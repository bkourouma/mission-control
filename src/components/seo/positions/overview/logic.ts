/**
 * Logique PURE de l'écran « Vue d'ensemble » : définition des indicateurs de la courbe, séries du graphique, valeurs
 * exportées en CSV, libellés. Testée dans `logic.test.ts`.
 */
import { formatCount, formatDecimal } from "@/components/seo/ui/format";
import type { OverviewIndicator, OverviewRow, WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import { KEYWORD_INTENT_LABELS, SERP_FEATURE_LABELS } from "@/lib/seo/rank-types";
import { MAX_KEYWORDS_PER_SITE } from "@/lib/seo/rank-keywords-import";
import type { TrendSeries } from "@/lib/seo/types";

type Unit = "percent" | "count" | "position";

export interface IndicatorDef {
  label: string;
  hint: string;
  unit: Unit;
  /** Position moyenne : 1 en haut du graphique. */
  invertY: boolean;
  pick: (week: WeeklyIndicators) => number | null;
}

export const INDICATOR_DEFS: Record<OverviewIndicator, IndicatorDef> = {
  visibility: { label: "Visibilité (%)", hint: "Part des clics possibles que capte votre site (1er partout ≈ 30 %), selon le volume de chaque mot-clé.", unit: "percent", invertY: false, pick: (w) => w.visibilityPct },
  traffic: { label: "Trafic estimé", hint: "Visites mensuelles estimées d'après le volume et la position.", unit: "count", invertY: false, pick: (w) => w.estimatedTraffic },
  position: { label: "Position moyenne", hint: "Plus petit = mieux classé ; les mots-clés non classés sont exclus de la position observée.", unit: "position", invertY: true, pick: (w) => w.observedAveragePosition ?? w.averagePosition },
  shareOfVoice: { label: "Part de voix (%)", hint: "Part des clics estimés que capte votre site parmi vous et vos concurrents suivis, sur les mots-clés suivis (volume × taux de clic de la position). C'est une estimation.", unit: "percent", invertY: false, pick: (w) => w.shareOfVoicePct },
  top3: { label: "Mots-clés en top 3", hint: "Nombre de mots-clés classés de 1 à 3.", unit: "count", invertY: false, pick: (w) => w.top3 },
  top10: { label: "Mots-clés en top 10", hint: "Nombre de mots-clés sur la première page.", unit: "count", invertY: false, pick: (w) => w.top10 },
  ranked: { label: "Mots-clés classés", hint: "Nombre de mots-clés présents dans les 100 premiers résultats.", unit: "count", invertY: false, pick: (w) => w.ranked },
};

/** Trois emplacements de courbe, valeurs par défaut. */
export const DEFAULT_INDICATORS: [OverviewIndicator, OverviewIndicator, OverviewIndicator] = ["visibility", "traffic", "position"];

/** Indicateurs proposés dans la liste de choix : sans concurrent suivi, la « Part de voix » n'a pas de sens et est masquée. */
export function availableIndicators(all: readonly OverviewIndicator[], shareOfVoiceAvailable: boolean): OverviewIndicator[] {
  return all.filter((id) => shareOfVoiceAvailable || id !== "shareOfVoice");
}

/** Indicateur effectivement tracé : la « Part de voix » devient la visibilité quand elle est masquée. */
export function effectiveIndicator(indicator: OverviewIndicator, shareOfVoiceAvailable: boolean): OverviewIndicator {
  return indicator === "shareOfVoice" && !shareOfVoiceAvailable ? "visibility" : indicator;
}

/** Valeur d'un indicateur, lisible (« 12,5 % », « 1 234 », « 7,4 »). */
export function formatIndicator(indicator: OverviewIndicator, value: number | null | undefined): string {
  const unit = INDICATOR_DEFS[indicator].unit;
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (unit === "percent") return `${formatDecimal(value, 1)} %`;
  if (unit === "position") return formatDecimal(value, 1);
  return formatCount(value);
}

function points(weeks: WeeklyIndicators[], indicator: OverviewIndicator) {
  const pick = INDICATOR_DEFS[indicator].pick;
  const out: { date: string; value: number }[] = [];
  for (const w of weeks) {
    const v = pick(w);
    if (v !== null && Number.isFinite(v)) out.push({ date: w.week, value: v });
  }
  return out;
}

/** Une série pour le `TrendChart` d'un indicateur ; la période précédente (pointillé) seulement si elle a des points. */
export function indicatorSeries(indicator: OverviewIndicator, series: WeeklyIndicators[], previousSeries: WeeklyIndicators[]): TrendSeries[] {
  const current = points(series, indicator);
  const previous = points(previousSeries, indicator);
  return [{ id: indicator, label: INDICATOR_DEFS[indicator].label, points: current, ...(previous.length > 0 ? { previous } : {}) }];
}

/** La courbe n'a de sens qu'à partir de deux semaines relevées. */
export function hasEnoughWeeks(series: WeeklyIndicators[]): boolean {
  return series.length >= 2;
}

// ── Export CSV et libellés du tableau ────────────────────────

/** Position exportée : nombre, « >100 » (non classé) ou « pas relevé ». */
export function positionCsv(row: OverviewRow): string | number {
  if (!row.checked) return "pas relevé";
  return row.position ?? ">100";
}

export function intentLabel(row: OverviewRow): string | null {
  return row.intent ? KEYWORD_INTENT_LABELS[row.intent] : null;
}

export function featuresText(row: OverviewRow): string {
  return row.features.map((f) => SERP_FEATURE_LABELS[f]).join(", ");
}

export function tagsText(row: OverviewRow): string {
  return row.tags.join(", ");
}

/** Position d'un concurrent : nombre, ou null (hors top 100 ou jamais relevé). */
export function competitorPosition(row: OverviewRow, domain: string): number | null {
  return row.competitorPositions[domain] ?? null;
}

export function trackedCountLabel(tracked: number, max: number = MAX_KEYWORDS_PER_SITE): string {
  return `${tracked} / ${max} mots-clés suivis`;
}

export function filteredCountLabel(shown: number, total: number): string {
  return `${shown} ${shown > 1 ? "mots-clés" : "mot-clé"} sur ${total}`;
}
