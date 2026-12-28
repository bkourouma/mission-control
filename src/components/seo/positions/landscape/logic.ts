/** Logique pure de l'écran Paysage (libellés, variations, barres, phrases d'impact) — testée dans logic.test.ts. */
import { relativeChange } from "@/components/seo/ui/delta";
import { formatCount, formatSignedNumber } from "@/components/seo/ui/format";
import { barPercent } from "@/components/seo/rank/logic";
import { positionGain } from "@/components/seo/concurrents/format";
import { STALE_AFTER_DAYS, boundsSentence, carriedForwardLabel, endSentence, freshnessOf, isStaleAge } from "@/lib/seo/rank-metrics-freshness";
import { devicesComparisonLabel } from "@/lib/seo/rank-metrics-devices";
import type { BestKeyword, KeywordMove, KpiSeries, LandscapeView, MoveKind, MovesSummary, PositionDistribution, VariationSummary } from "@/lib/seo/rank-metrics-types";
import { NOT_RANKED_LABEL, type RankDevice } from "@/lib/seo/rank-types";

/** Mouvements dans l'ordre d'affichage. */
export const MOVE_ORDER: readonly MoveKind[] = ["entered", "up", "same", "down", "left", "new"];

export const MOVE_LABELS: Record<MoveKind, string> = {
  entered: "entrés dans le top 100",
  left: "sortis du top 100",
  up: "en hausse",
  down: "en baisse",
  same: "stables",
  new: "nouveaux",
};

/** Sens du changement : bon / mauvais / neutre pour le site. Sert à la couleur ET (avec le symbole) à l'accessibilité. */
export const MOVE_TONE: Record<MoveKind, "good" | "bad" | "neutral"> = {
  entered: "good",
  up: "good",
  same: "neutral",
  down: "bad",
  left: "bad",
  new: "neutral",
};

export const MOVE_SYMBOL: Record<MoveKind, string> = { entered: "↗", up: "▲", same: "＝", down: "▼", left: "↘", new: "＋" };

export function moveItems(moves: MovesSummary): { kind: MoveKind; label: string; count: number }[] {
  return MOVE_ORDER.map((kind) => ({ kind, label: MOVE_LABELS[kind], count: moves[kind] ?? 0 }));
}

/** Total des mouvements (mots-clés ayant un relevé). */
export function movesTotal(moves: MovesSummary): number {
  return MOVE_ORDER.reduce((sum, k) => sum + (moves[k] ?? 0), 0);
}

/** Variation relative d'un indicateur ; undefined sans comparaison (la KpiCard n'affiche alors aucune variation). */
export function kpiRelative(series: KpiSeries): number | null | undefined {
  if (series.previous === null) return undefined;
  return relativeChange(series.value, series.previous);
}

/** Écart absolu (courant − précédent, 1 décimale) ; undefined sans comparaison ou sans valeur. */
export function kpiAbsolute(series: KpiSeries): number | undefined {
  if (series.previous === null || series.value === null) return undefined;
  return Math.round((series.value - series.previous) * 10) / 10;
}

/**
 * Places gagnées sur la position moyenne (précédente − courante) : convention commune à tout l'écran. Amélioration (la position
 * diminue) = positif, « + N places », « en hausse » ; dégradation = négatif, « − N places », « en baisse ». undefined sans comparaison.
 */
export function kpiPositionGain(series: KpiSeries): number | undefined {
  if (series.previous === null) return undefined;
  return positionGain(series.value, series.previous) ?? undefined;
}

/** Précision de l'infobulle de la carte « Position moyenne » : la comparaison porte sur des moyennes, pas sur un périmètre fixe. */
export const POSITION_COMPARISON_NOTE =
  "La variation compare la moyenne de la période à celle de la période précédente. Ces moyennes portent sur les mots-clés classés à chaque période, qui peuvent différer : le tableau « Variations » compare, lui, les mots-clés relevés aux deux semaines (à périmètre constant).";

/** Courbe de la période précédente, seulement si on compare. */
export function previousCurve(series: KpiSeries): number[] | undefined {
  return series.previous !== null && series.previousSparkline.length > 0 ? series.previousSparkline : undefined;
}

export interface BarRow {
  id: string;
  label: string;
  count: number;
  /** Largeur de la barre, 0-100. */
  width: number;
  /** Part des mots-clés relevés, en texte (« 12 % ») ; « — » si aucun relevé. */
  share: string;
}

/** Barres de la répartition : 5 tranches puis « Hors top 100 ». Largeurs relatives à la plus grande tranche. */
export function distributionRows(distribution: PositionDistribution): BarRow[] {
  const items = [
    ...distribution.buckets.map((b) => ({ id: b.id as string, label: b.label, count: b.count })),
    { id: "unranked", label: NOT_RANKED_LABEL, count: distribution.unranked },
  ];
  const max = Math.max(0, ...items.map((i) => i.count));
  return items.map((i) => ({
    ...i,
    width: barPercent(i.count, max),
    share: distribution.checked > 0 ? `${Math.round((i.count / distribution.checked) * 100)} %` : "—",
  }));
}

export function variationLabel(days: number): string {
  return `${days} jours`;
}

/** Phrase expliquant l'absence de semaine de référence (vide s'il n'en manque aucune). */
export function variationNotice(variations: VariationSummary[]): string {
  const missing = variations.filter((v) => v.referenceWeek === null).map((v) => v.days);
  if (missing.length === 0) return "";
  return `Aucun relevé assez proche d'il y a ${missing.join(", ")} jours : la variation correspondante ne peut pas être calculée (le suivi est trop récent).`;
}

/** Écart signé suivi d'une unité, « — » s'il est inconnu. */
export function signedWithUnit(value: number | null, digits: number, unit: string): string {
  if (value === null) return "—";
  return `${formatSignedNumber(value, digits)} ${unit}`;
}

export function placesUnit(value: number | null): string {
  return value !== null && Math.abs(value) >= 2 ? "places" : "place";
}

function where(p: number | null): string {
  return p === null ? "hors du top 100" : `position ${p}`;
}

/** Explication en clair du mouvement d'un mot-clé. */
export function moveSentence(move: KeywordMove): string {
  switch (move.kind) {
    case "entered":
      return `Entré dans le top 100 (${where(move.position)}).`;
    case "left":
      return `Sorti du top 100 (il était en ${where(move.previousPosition)}).`;
    case "up":
    case "down":
      return `Passé de la position ${move.previousPosition ?? "—"} à la position ${move.position ?? "—"}.`;
    case "same":
      return `Inchangé (${where(move.position)}).`;
    case "new":
      return `Premier relevé (${where(move.position)}).`;
  }
}

/** « +120 visites/mois » ou « −45 visites/mois » ; « impact inconnu » si le volume n'est pas connu. */
export function impactText(impact: number | null): string {
  if (impact === null) return "impact inconnu";
  const n = Math.round(impact);
  return `${formatSignedNumber(n)} visite${Math.abs(n) >= 2 ? "s" : ""}/mois`;
}

/** Un impact nul ou inconnu n'est ni un gain ni une perte. */
export function onlyGains(moves: KeywordMove[]): KeywordMove[] {
  return moves.filter((m) => m.trafficImpact !== null && m.trafficImpact > 0);
}
export function onlyLosses(moves: KeywordMove[]): KeywordMove[] {
  return moves.filter((m) => m.trafficImpact !== null && m.trafficImpact < 0);
}

export function volumeText(volume: number | null): string {
  return volume === null ? "—" : formatCount(volume);
}

// ── Part de voix ─────────────────────────────────────────────

/** Invitation affichée à la place de l'indicateur « Part de voix » quand aucun concurrent n'est suivi. */
export const SHARE_OF_VOICE_INVITE = "Ajoutez des concurrents pour mesurer votre part de voix";

/** Page des paramètres du site, sur la section des concurrents. */
export function competitorsSettingsHref(siteId: string): string {
  return `/seo/${encodeURIComponent(siteId)}/parametres#concurrents`;
}

/** Aide de l'indicateur « Part de voix » : définition honnête (estimation) avec le nombre de concurrents suivis. */
export function shareOfVoiceHelp(competitors: number): string {
  const rivals = competitors > 1 ? `vos ${competitors} concurrents suivis` : "votre concurrent suivi";
  return `Part des clics estimés que capte votre site parmi vous et ${rivals}, sur les mots-clés suivis (volume de recherche × taux de clic de la position). C'est une estimation, pas une mesure : elle monte quand vous gagnez des places ou que vos concurrents en perdent. Elle reste « — » tant que les concurrents n'ont pas été relevés sur la période.`;
}

// ── Fraîcheur, appareil et positions affichées ───────────────

/** Mots-clés dont le relevé vient d'une semaine précédente : « 2 mots-clés sont reportés d'une semaine précédente ». Vide si 0. */
export function carriedSummary(carried: number): string {
  if (carried <= 0) return "";
  return carried === 1 ? "1 mot-clé est reporté d'une semaine précédente" : `${formatCount(carried)} mots-clés sont reportés d'une semaine précédente`;
}

/** Mots-clés dont le relevé a plus de 8 jours : « 3 ont un relevé de plus de 8 jours (anciens) ». Vide si 0. */
export function staleSummary(stale: number): string {
  if (stale <= 0) return "";
  return stale === 1 ? `1 a un relevé de plus de ${STALE_AFTER_DAYS} jours (ancien)` : `${formatCount(stale)} ont un relevé de plus de ${STALE_AFTER_DAYS} jours (anciens)`;
}

/** Décompte « 3 mots-clés relevés sur 5 suivis ». */
export function checkedCountSentence(checked: number, tracked: number): string {
  const s = (n: number) => (n > 1 ? "s" : "");
  return `${formatCount(checked)} mot${s(checked)}-clé${s(checked)} relevé${s(checked)} sur ${formatCount(tracked)} suivi${s(tracked)}`;
}

/**
 * Phrases de la ligne sous les cartes (l'appareil est affiché à part, en badge) : vraie date du dernier relevé et son âge (bornes d'âge),
 * décompte relevés / suivis, relevés reportés et anciens. Chaque élément est une phrase complète sans double point.
 */
export function landscapeFreshnessSentences(view: Pick<LandscapeView, "freshness" | "asOf" | "checkedKeywords" | "trackedKeywords">): string[] {
  const bounds = boundsSentence(view.freshness, view.asOf);
  const out: string[] = [bounds || "Aucune date de relevé connue."];
  out.push(endSentence(checkedCountSentence(view.checkedKeywords, view.trackedKeywords)));
  const carried = carriedSummary(view.freshness.carried);
  if (carried) out.push(endSentence(carried));
  const stale = staleSummary(view.freshness.stale);
  if (stale) out.push(endSentence(stale));
  return out;
}

/** Sous la position d'un meilleur mot-clé : « 16 nov. · il y a 2 j » (+ « · ancien »), ou « dernier relevé connu du … » si reporté. */
export function keywordCheckLabel(k: Pick<BestKeyword, "checkedAt" | "ageDays" | "carried">, asOf: string): string {
  if (k.carried) return carriedForwardLabel(k.checkedAt, asOf);
  const f = freshnessOf(k.checkedAt, asOf);
  const stale = typeof k.ageDays === "number" ? isStaleAge(k.ageDays) : f.stale;
  return `${f.label}${stale ? " · ancien" : ""}`;
}

/** « Ordinateur 4 · Mobile 1 » (vide si l'autre appareil n'est pas fourni). */
export function keywordDevicesLabel(k: Pick<BestKeyword, "position" | "otherDevice">, device: RankDevice): string {
  return devicesComparisonLabel({ device, checked: true, position: k.position }, k.otherDevice).replace("Desktop", "Ordinateur");
}

/** Au moins une ligne a une position Search Console : la note de bas de tableau est alors affichée. */
export function hasGscPosition(keywords: readonly Pick<BestKeyword, "gscPosition">[]): boolean {
  return keywords.some((k) => k.gscPosition !== null && k.gscPosition !== undefined);
}
