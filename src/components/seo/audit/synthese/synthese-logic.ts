/**
 * Logique pure de la synthèse imprimable de l'audit : vue sérialisable, textes de variation, dates, section vitesse.
 * Aucune dépendance React ni serveur (la page serveur lit, ces fonctions mettent en forme).
 */
import { DASH, formatCount } from "@/components/seo/ui/format";
import { SPEED_DEVICE_LABELS, SPEED_DEVICES, type SpeedDevice } from "@/lib/seo/audit/types-speed";
import { RESPONSE_TIME_BUCKETS } from "../distributions-logic";
import { formatScore } from "../health-gauge-logic";
import type { PartialAuditNotice } from "../overview/overview-logic";
import type { DistributionView, IssueRowView, ReportSummaryView, SeverityCountsView } from "../types";

/** Une ligne de la section vitesse : un appareil. */
export type SpeedRowView = {
  device: string; // « Mobile », « Ordinateur »
  measuredPages: number;
  goodShare: number | null; // 0..1, sur les pages notées
  averageLabScore: number | null; // 0..100
};

/** Tout ce que la feuille imprimable affiche. Sérialisable (dates en texte ISO). */
export type SyntheseView = {
  siteName: string;
  domain: string;
  auditDate: string; // ISO
  generatedAt: string; // ISO
  score: number | null;
  previousScore: number | null; // null : pas d'audit précédent
  optimizationScore: number | null; // null : audit antérieur au score d'optimisation
  previousOptimizationScore: number | null;
  counts: SeverityCountsView;
  pagesCrawled: number;
  previousPagesCrawled: number | null;
  topIssues: IssueRowView[];
  reports: ReportSummaryView[];
  responseTime: DistributionView;
  speed: SpeedRowView[]; // vide : section absente
  linksTruncated: boolean;
  partialAudit: PartialAuditNotice | null; // null : audit complet
};

const DATE = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
const TIME = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });

/** « 21 octobre 2026 » ; « — » si la date est illisible. */
export function formatSyntheseDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? DASH : DATE.format(d);
}

/** « Généré le 21 octobre 2026 à 10:30 » (heure UTC, celle du serveur de l'application). */
export function generatedAtText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "Généré le —" : `Généré le ${DATE.format(d)} à ${TIME.format(d)}`;
}

/** Variation du nombre de pages explorées : « +12 pages vs audit précédent », « stable », ou la mention d'absence d'audit précédent. */
export function pagesVariationText(current: number, previous: number | null): string {
  if (previous === null) return "Pas d'audit précédent pour comparer.";
  const delta = current - previous;
  if (delta === 0) return "Stable par rapport à l'audit précédent.";
  const abs = Math.abs(delta);
  return `${delta > 0 ? "+" : "−"}${formatCount(abs)} ${abs > 1 ? "pages" : "page"} par rapport à l'audit précédent.`;
}

/** Texte de lecture du score : explique pourquoi il manque, ne montre jamais 0 à la place. */
export function scoreNote(score: number | null): string {
  return score === null ? "Aucune page n'a été explorée : le score n'a pas pu être calculé." : `Score de santé : ${formatScore(score)} sur 100.`;
}

/** Texte de lecture du score d'optimisation (la mention d'absence est portée par la jauge). */
export function optimizationScoreNote(score: number | null): string {
  return score === null ? "Score d'optimisation : pas encore calculé pour cet audit." : `Score d'optimisation : ${formatScore(score)} sur 100.`;
}

/** Les `limit` principaux problèmes (niveau, puis pages concernées, puis libellé) sans mutation. */
export function summaryTopIssues(rows: readonly IssueRowView[], limit = 10): IssueRowView[] {
  const rank = { ERROR: 0, WARNING: 1, NOTICE: 2 } as const;
  return [...rows]
    .sort((a, b) => rank[a.severity] - rank[b.severity] || b.pages - a.pages || b.occurrences - a.occurrences || a.label.localeCompare(b.label, "fr") || a.checkId.localeCompare(b.checkId))
    .slice(0, Math.max(0, limit));
}

/** Répartition du temps de réponse (4 tranches dans l'ordre de `loadResponseTimeDistribution`) → vue pour les barres. */
export function responseTimeView(rows: readonly { count: number }[]): DistributionView {
  const buckets = RESPONSE_TIME_BUCKETS.map((b, i) => ({ id: b.id, label: b.label, tone: b.tone, count: Math.max(0, rows[i]?.count ?? 0) }));
  return {
    id: "response-time",
    title: "Temps de réponse",
    description: "Délai de réponse du serveur pour les pages HTML.",
    buckets,
    total: buckets.reduce((a, b) => a + b.count, 0),
  };
}

/** Part de bonnes pages « 83 % » ; « — » si aucune page notée. */
export function goodShareText(share: number | null): string {
  return share === null || !Number.isFinite(share) ? DASH : `${Math.round(share * 100)} %`;
}

/** Note moyenne « 87 / 100 » (une décimale au plus) ; « — » si absente. */
export function averageScoreText(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return DASH;
  return `${formatScore(score)} / 100`;
}

type SpeedDeviceStatsLike = { measuredPages: number; goodShare: number | null; averageLabScore: number | null };

/** Lignes de la section vitesse : un appareil mesuré par ligne ; vide si rien n'a été mesuré (la section disparaît). */
export function speedRows(devices: Partial<Record<SpeedDevice, SpeedDeviceStatsLike>> | null | undefined): SpeedRowView[] {
  if (!devices) return [];
  return SPEED_DEVICES.flatMap((d) => {
    const s = devices[d];
    return s && s.measuredPages > 0 ? [{ device: SPEED_DEVICE_LABELS[d], measuredPages: s.measuredPages, goodShare: s.goodShare, averageLabScore: s.averageLabScore }] : [];
  });
}
