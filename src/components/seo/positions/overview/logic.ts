/**
 * Logique PURE de l'écran « Vue d'ensemble » : définition des indicateurs de la courbe, séries du graphique, valeurs
 * exportées en CSV, libellés. Testée dans `logic.test.ts`.
 */
import { formatCount, formatDecimal } from "@/components/seo/ui/format";
import { weekLabel } from "@/components/seo/rank/logic";
import { pageLabel } from "@/components/seo/rank/url-text";
import { RANKED_AVERAGE_DEFINITION, rankedBasisLabel } from "@/lib/seo/rank-metrics-average";
import { devicesComparisonLabel, positionText } from "@/lib/seo/rank-metrics-devices";
import { STALE_AFTER_DAYS, ageLabel, carriedForwardLabel, endSentence, formatCheckedDate, freshnessOf, isStaleAge } from "@/lib/seo/rank-metrics-freshness";
import type { OverviewIndicator, OverviewRow, WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import { KEYWORD_INTENT_LABELS, NOT_RANKED_LABEL, RANK_DEVICE_LABELS, SERP_FEATURE_LABELS, type RankDevice } from "@/lib/seo/rank-types";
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
  position: { label: "Position moyenne", hint: RANKED_AVERAGE_DEFINITION, unit: "position", invertY: true, pick: (w) => w.observedAveragePosition ?? null },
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

/** Position exportée : nombre, « Hors top 100 » (jamais « >100 ») ou « pas relevé ». */
export function positionCsv(row: OverviewRow): string | number {
  if (!row.checked) return "pas relevé";
  return row.position ?? row.positionNote ?? NOT_RANKED_LABEL;
}

/** Base de la position moyenne de la DERNIÈRE semaine : « 3 classés sur 5 » (classés sur relevés) ; null sans semaine. */
export function lastWeekBasisLabel(series: readonly WeeklyIndicators[]): string | null {
  const last = series.at(-1);
  return last ? rankedBasisLabel({ ranked: last.ranked, total: last.checked, excluded: last.excludedCount }) : null;
}

/** Position de l'autre appareil, en texte (« 4 », « Hors top 100 », « pas relevé ») ; null si l'autre appareil n'est pas fourni. */
export function otherDeviceText(row: OverviewRow): string | null {
  return row.otherDevice ? positionText(row.otherDevice.position, row.otherDevice.checked, row.otherDevice.positionNote) : null;
}

/** Valeur triable de l'autre appareil : sa position, null si hors top 100, non relevé ou absent. */
export function otherDeviceSortValue(row: OverviewRow): number | null {
  const o = row.otherDevice;
  return o && o.checked ? o.position : null;
}

/** Nom de l'autre appareil (« Mobile ») ; null s'il n'est pas fourni. */
export function otherDeviceName(row: OverviewRow): string | null {
  return row.otherDevice ? RANK_DEVICE_LABELS[row.otherDevice.device] : null;
}

/** Comparaison des deux appareils (« Ordinateur 4 · Mobile 1 ») ; chaîne vide sans autre appareil. `device` = appareil de la série affichée. */
export function devicesText(row: OverviewRow, device: RankDevice | undefined): string {
  if (!device || !row.otherDevice) return "";
  return devicesComparisonLabel({ device, checked: row.checked, position: row.position, positionNote: row.positionNote }, row.otherDevice).replace("Desktop", RANK_DEVICE_LABELS.desktop);
}

/** Relevé « ancien » : l'indicateur fourni par le serveur, sinon déduit de l'âge. */
export function isRowStale(row: OverviewRow): boolean {
  return row.stale ?? isStaleAge(row.ageDays);
}

/** « 16 nov. · il y a 2 j » ; « pas relevé » si jamais relevé ; « date inconnue » si relevé sans date. `asOf` : instant de la lecture. */
export function rowCheckedLabel(row: OverviewRow, asOf?: string): string {
  if (!row.checked) return "pas relevé";
  if (!row.checkedAt) return "date inconnue";
  if (asOf) return freshnessOf(row.checkedAt, asOf).label;
  return `${formatCheckedDate(row.checkedAt)} · ${ageLabel(row.ageDays ?? null)}`;
}

/** Texte « ancien » (jamais la couleur seule) ; null si le relevé n'est pas ancien. */
export function rowStaleText(row: OverviewRow): string | null {
  return row.checked && isRowStale(row) ? "ancien" : null;
}

/**
 * Pastille à côté d'un RANG incertain (jamais la couleur seule) : « À confirmer » (vérification en cours) ou « Non confirmé » ;
 * null sinon. Sans rang, le libellé prend la place de la position (voir `PositionValue`).
 */
export function rowSuspectText(row: Pick<OverviewRow, "checked" | "status" | "positionNote"> & { position?: number | null }): string | null {
  if (!row.checked || (row.positionNote && row.position === null)) return null;
  return row.positionNote ?? (row.status === "SUSPECT" ? "À confirmer" : null);
}

/** « dernier relevé connu du 2 nov. (il y a 16 j) » quand le relevé vient d'une semaine précédente ; null sinon. */
export function rowCarriedText(row: OverviewRow, asOf?: string): string | null {
  if (!row.carried || !row.checked) return null;
  return carriedForwardLabel(row.checkedAt ?? null, asOf ?? new Date().toISOString());
}

/** Date exportée en CSV : ISO du relevé ; null si pas relevé ou date inconnue. */
export function rowCheckedCsv(row: OverviewRow): string | null {
  return row.checked ? (row.checkedAt ?? null) : null;
}

/** « comparé à la semaine du 9 nov. » (`previousWeek` est le lundi de la semaine, pas la date d'un relevé) ; null si le relevé précédent n'est pas connu. */
export function comparedToLabel(row: OverviewRow, asOf?: string): string | null {
  if (!row.previousWeek) return null;
  const date = formatCheckedDate(row.previousWeek, asOf);
  return date === "—" ? null : `comparé à la semaine du ${date}`;
}

const capitalize = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** Description de la fiche : dernier relevé (date réelle, âge, appareil), report éventuel, alerte « ancien » ; SANS double point final. */
export function keywordDescription(row: OverviewRow, device?: RankDevice, asOf?: string): string {
  if (!row.checked) return "Ce mot-clé n'a pas encore été relevé.";
  const deviceText = device ? `, ${RANK_DEVICE_LABELS[device]}` : "";
  const head = row.checkedAt
    ? `Dernier relevé le ${formatCheckedDate(row.checkedAt, asOf)} (${asOf ? freshnessOf(row.checkedAt, asOf).ageLabel : ageLabel(row.ageDays ?? null)})${deviceText}`
    : `Dernier relevé : ${weekLabel(row.week)}${deviceText}`;
  const parts = [endSentence(head)];
  const carried = rowCarriedText(row, asOf);
  if (carried) parts.push(endSentence(capitalize(carried)));
  if (isRowStale(row)) parts.push(`Ce relevé est ancien (plus de ${STALE_AFTER_DAYS} jours).`);
  return parts.join(" ");
}

/**
 * Page cible affichée dans la fiche : l'adresse si une cible est définie ; « Aucune page cible définie » (+ « (classé sur /page) »)
 * si le mot-clé est classé sans cible ; « Page à créer » seulement pour un mot-clé non classé (ou jamais relevé) sans cible.
 */
export function targetPageLabel(row: Pick<OverviewRow, "targetPage" | "checked" | "position" | "url">): string {
  if (row.targetPage) return pageLabel(row.targetPage);
  const ranked = row.checked && row.position !== null;
  if (!ranked) return "Page à créer";
  return row.url ? `Aucune page cible définie (classé sur ${pageLabel(row.url)})` : "Aucune page cible définie";
}

/** Ligne de fraîcheur d'un relevé (tableaux Pages et Éléments SERP) : « 16 nov. · il y a 2 j » ; `stale` si plus de 8 jours ; null sans date. */
export function checkedLine(checkedAt: string | null | undefined, ageDays: number | null | undefined): { text: string; stale: boolean } | null {
  if (!checkedAt) return null;
  return { text: `${formatCheckedDate(checkedAt)} · ${ageLabel(ageDays ?? null)}`, stale: isStaleAge(ageDays) };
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

/** Repli quand le nom du lieu du site n'est pas connu de l'écran. */
export const SITE_PLACE_FALLBACK = "Lieu du site";

/**
 * Lieu d'une ligne (colonne « Lieu », export CSV, recherche) : son lieu propre (« Abidjan, Côte d'Ivoire »), sinon le nom du
 * lieu du site (« Côte d'Ivoire »). Jamais vide : une ligne exportée dit toujours où sa position a été relevée.
 */
export function placeText(row: Pick<OverviewRow, "place">, sitePlaceName?: string): string {
  return row.place?.trim() || sitePlaceName?.trim() || SITE_PLACE_FALLBACK;
}

/** Requête entre guillemets, suivie de son lieu propre s'il en a un : « agence web » pour Abidjan, Côte d'Ivoire. */
export function quotedQueryWithPlace(query: string, place?: string | null): string {
  const p = place?.trim();
  return p ? `« ${query} » pour ${p}` : `« ${query} »`;
}

/** Nom accessible du bouton qui ouvre la fiche : la requête, et son lieu propre s'il en a un. */
export function keywordDetailLabel(row: Pick<OverviewRow, "query" | "place">): string {
  const place = row.place?.trim();
  return place ? `Détails du mot-clé « ${row.query} », suivi pour ${place}` : `Détails du mot-clé « ${row.query} »`;
}

/** Position d'un concurrent : nombre, ou null (hors top 100 ou jamais relevé). */
export function competitorPosition(row: OverviewRow, domain: string): number | null {
  return row.competitorPositions[domain] ?? null;
}

/** Concurrent non trouvé sur une page tronquée : « Non mesuré au-delà du rang N » ; null sinon. */
export function competitorNote(row: OverviewRow, domain: string): string | null {
  return row.competitorNotes?.[domain] ?? null;
}

export function trackedCountLabel(tracked: number, max: number): string {
  return `${tracked} / ${max} mots-clés suivis`;
}

export function filteredCountLabel(shown: number, total: number): string {
  return `${shown} ${shown > 1 ? "mots-clés" : "mot-clé"} sur ${total}`;
}
