/** Aides pures de « Vitesse réelle chez vos visiteurs » (aucun accès réseau ni navigateur : testables seuls). */
import type { TrendSeries } from "@/lib/seo/types";
import { OTHER_PAGES_PATH, type VitalMetric, type VitalRating, type WebVitalMetricSummaryDto, type WebVitalsKeyStateDto, type WebVitalsPageSummaryDto, type WebVitalsTrendPointDto } from "@/lib/seo/web-vitals/api-types";
import { OTHER_PAGES_LABEL } from "@/lib/seo/web-vitals/labels";
import { buildVitalsSnippet, normalizeSampleRate } from "@/lib/seo/web-vitals/snippet";

export const MIN_SAMPLE_PERCENT = 1;
export const MAX_SAMPLE_PERCENT = 100;
export const DEFAULT_SAMPLE_PERCENT = 100;

const nbsp = (s: string) => s.replace(/[  ]/g, " ");
const pct = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const count = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });

/** Texte saisi (« 25 », « 12,5 ») → pourcentage entier 1..100 ; null si illisible ou hors bornes. */
export function parseSamplePercent(input: string): number | null {
  const t = input.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= MIN_SAMPLE_PERCENT && r <= MAX_SAMPLE_PERCENT ? r : null;
}

/** Pourcentage de visites mesurées → taux de la balise (0,25 pour 25 %). */
export const percentToRate = (percent: number): number => normalizeSampleRate(percent / 100);

/** Balise à coller pour une clé et un échantillonnage (en pourcentage) ; null si la mesure est désactivée. */
export function snippetForPercent(key: WebVitalsKeyStateDto, percent: number): string | null {
  if (!key.enabled || !key.key) return null;
  return buildVitalsSnippet({ scriptUrl: key.scriptUrl, key: key.key, sample: percentToRate(percent) });
}

/** Origine (« https://tableau.example.com ») de l'adresse du script, pour les consignes de politique de sécurité ; null si illisible. */
export function originOf(scriptUrl: string): string | null {
  try {
    const u = new URL(scriptUrl);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** « 1 mesure », « 1 250 mesures », « Aucune mesure ». */
export function samplesLabel(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "Aucune mesure";
  return nbsp(`${count.format(n)} mesure${n > 1 ? "s" : ""}`);
}

/** « 82 % de mesures bonnes » ; « — » sans mesure. */
export function goodShareLabel(share: number | null): string {
  if (share === null || !Number.isFinite(share)) return "—";
  return nbsp(`${pct.format(Math.round(share * 100))} % de mesures bonnes`);
}

export type RatingTone = "good" | "warn" | "poor" | "none";
export function ratingTone(rating: VitalRating | null): RatingTone {
  return rating === "good" ? "good" : rating === "needs-improvement" ? "warn" : rating === "poor" ? "poor" : "none";
}

export const RATING_TONE_CLASS: Readonly<Record<RatingTone, string>> = {
  good: "border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300",
  warn: "border-amber-600/40 bg-amber-600/10 text-amber-800 dark:text-amber-300",
  poor: "border-urgent/40 bg-urgent/10 text-urgent",
  none: "border-border bg-muted text-muted-foreground",
};

/** Libellé de page : le chemin, ou la ligne de regroupement expliquée. */
export const pageLabel = (p: Pick<WebVitalsPageSummaryDto, "path" | "isOther">): string => (p.isOther || p.path === OTHER_PAGES_PATH ? OTHER_PAGES_LABEL : p.path);

/** Pages à afficher : les plus mesurées d'abord, la ligne « autres pages » toujours en dernier. */
export function orderPages(pages: readonly WebVitalsPageSummaryDto[]): WebVitalsPageSummaryDto[] {
  return [...pages].sort((a, b) => Number(a.isOther) - Number(b.isOther) || b.samples - a.samples || a.path.localeCompare(b.path));
}

/** Résumé d'une métrique dans une liste (même ordre que `metrics`) ; undefined si absente. */
export const findMetric = (list: readonly WebVitalMetricSummaryDto[], metric: VitalMetric): WebVitalMetricSummaryDto | undefined => list.find((m) => m.metric === metric);

/** Courbe du p75 d'une métrique : les jours sans mesure sont sautés (pas de point inventé). */
export function trendSeriesFor(trend: readonly WebVitalsTrendPointDto[], metric: VitalMetric, label: string): TrendSeries {
  const points: TrendSeries["points"] = [];
  for (const t of trend) {
    const v = t.p75[metric];
    if (v !== null && v !== undefined && Number.isFinite(v)) points.push({ date: t.day, value: v });
  }
  return { id: metric, label, points };
}

/** Nombre de jours avec au moins une mesure pour cette métrique. */
export const trendDaysWithData = (trend: readonly WebVitalsTrendPointDto[], metric: VitalMetric): number => trend.filter((t) => (t.samples[metric] ?? 0) > 0).length;

/** Conseil affiché quand l'envoi dépasse la limite par minute. */
export const rateLimitAdvice = (maxPerMinute: number): string =>
  nbsp(`Le tableau de bord accepte au plus ${count.format(maxPerMinute)} envois par minute pour ce site. Au-delà, les mesures sont refusées : si votre site est très fréquenté, baissez la part de visites mesurées.`);

/** Message d'erreur lisible à partir de la réponse de l'API. */
export function apiErrorMessage(status: number, body: unknown): string {
  const code = body && typeof body === "object" ? (body as { code?: unknown }).code : undefined;
  if (code === "site_archived") return "Ce site est archivé : la mesure ne peut plus être modifiée.";
  if (code === "key_exists") return "Une clé existe déjà pour ce site. Rechargez la page.";
  if (status === 401 || status === 403) return "Votre session a expiré. Reconnectez-vous puis réessayez.";
  if (status === 404) return "Site introuvable.";
  if (status === 400) return "Demande invalide.";
  return "Le tableau de bord n'a pas pu répondre. Réessayez dans un instant.";
}

export type SettingsPhase = "disabled" | "active";
export const settingsPhase = (key: WebVitalsKeyStateDto): SettingsPhase => (key.enabled && key.key ? "active" : "disabled");

export type PanelPhase = "no-key" | "waiting" | "data";
/** État du panneau : pas de clé, clé sans mesure sur la période, ou données. */
export function panelPhase(key: WebVitalsKeyStateDto, hasData: boolean): PanelPhase {
  if (hasData) return "data";
  return settingsPhase(key) === "active" ? "waiting" : "no-key";
}

/** Adresse du réglage de la vitesse réelle (seule porte d'entrée pour le modifier). */
export const speedSettingsHref = (siteId: string): string => `/seo/${siteId}/parametres#vitesse-reelle`;

export interface SpeedSettingStatus {
  /** « Mesure chez les visiteurs : activée » ou « … : désactivée ». */
  label: string;
  /** Précision facultative (aucune donnée reçue) ; null sinon. */
  note: string | null;
}

/** État du réglage affiché (lecture seule) dans l'audit de vitesse. */
export function speedSettingStatus(key: WebVitalsKeyStateDto, hasData: boolean): SpeedSettingStatus {
  const active = settingsPhase(key) === "active";
  return {
    label: `Mesure chez les visiteurs : ${active ? "activée" : "désactivée"}`,
    note: active && !hasData ? "Aucune donnée reçue pour le moment." : null,
  };
}
