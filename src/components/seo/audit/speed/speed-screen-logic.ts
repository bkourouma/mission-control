/**
 * Logique pure de l'écran Vitesse : paramètres d'adresse, lignes du tableau des pages, séries des courbes.
 * Aucune dépendance React ni serveur ; tout ce qui sort est sérialisable.
 */
import type { CruxScope, PageSpeedReading, SpeedDevice, VitalRating } from "@/lib/seo/audit/types-speed";
import type { RatingSource, SpeedHistoryPoint, SpeedSummary } from "@/lib/seo/speed/read-types";
import type { TrendSeries } from "@/lib/seo/types";
import { ratePageReading, shortUrlPath } from "./speed-logic";

/** Longueur maximale de l'adresse d'une page dans l'adresse de la requête. */
export const MAX_PAGE_PARAM = 2048;

export type SpeedSearch = { device: SpeedDevice; page: string | null };

type RawParam = string | string[] | undefined;

const first = (v: RawParam): string | undefined => (Array.isArray(v) ? v[0] : v);

/** Analyse `?appareil=mobile|ordinateur` (défaut mobile) et `?page=<url>` ; toute valeur invalide est ignorée. */
export function parseSpeedSearch(raw: Record<string, RawParam>): SpeedSearch {
  const appareil = first(raw.appareil)?.trim().toLowerCase();
  const device: SpeedDevice = appareil === "ordinateur" ? "DESKTOP" : "MOBILE";
  const page = first(raw.page)?.trim();
  return { device, page: page && page.length <= MAX_PAGE_PARAM ? page : null };
}

/** Lien de l'écran pour un appareil, avec éventuellement le détail d'une page. */
export function speedHref(siteId: string, device: SpeedDevice, page?: string | null): string {
  const params = new URLSearchParams({ appareil: device === "DESKTOP" ? "ordinateur" : "mobile" });
  if (page) params.set("page", page);
  return `/seo/${encodeURIComponent(siteId)}/audit/vitesse?${params.toString()}`;
}

export type SpeedPageRow = {
  url: string;
  path: string;
  isHome: boolean;
  rating: VitalRating | null;
  ratingSource: RatingSource | null;
  labScore: number | null;
  scope: CruxScope | null;
  error: string | null;
  href: string;
};

const keyOf = (url: string, device: SpeedDevice) => `${device}|${url}`;

/** Toutes les mesures connues de l'aperçu (accueil et autres pages), par adresse et appareil. */
function readingsByKey(summary: SpeedSummary): Map<string, PageSpeedReading> {
  const map = new Map<string, PageSpeedReading>();
  const all = [summary.overview.home.mobile, summary.overview.home.desktop, ...summary.overview.pages];
  for (const r of all) if (r) map.set(keyOf(r.url, r.device), r);
  return map;
}

/** Lignes du tableau pour un appareil : l'accueil en premier, puis l'ordre reçu. Les mesures en échec n'ont ni note ni score. */
export function buildSpeedRows(summary: SpeedSummary, device: SpeedDevice): SpeedPageRow[] {
  const readings = readingsByKey(summary);
  const rows: SpeedPageRow[] = [];
  const seen = new Set<string>();
  const homeUrls = new Set(
    [summary.overview.home.mobile, summary.overview.home.desktop].flatMap((r) => (r ? [r.url] : [])),
  );

  const push = (url: string, isHome: boolean, extra: Partial<SpeedPageRow>) => {
    if (seen.has(url)) return;
    seen.add(url);
    const reading = readings.get(keyOf(url, device));
    const rated = reading ? ratePageReading(reading) : { rating: null, source: null };
    rows.push({
      url,
      path: shortUrlPath(url),
      isHome,
      rating: rated.rating,
      ratingSource: rated.source,
      labScore: reading?.lab?.score ?? null,
      scope: reading?.crux?.scope ?? null,
      error: reading?.error ?? null,
      href: "",
      ...extra,
    });
  };

  for (const p of summary.perPage) {
    if (p.device !== device) continue;
    push(p.url, p.isHome, { rating: p.rating, ratingSource: p.ratingSource, scope: p.cruxScope });
  }
  // Mesures de l'aperçu absentes de la liste résumée (par prudence) : elles restent visibles, avec leur erreur.
  for (const r of readings.values()) {
    if (r.device === device) push(r.url, homeUrls.has(r.url), {});
  }

  return rows
    .map((row) => ({ ...row, href: speedHref(summary.siteId, device, row.url) }))
    .sort((a, b) => Number(b.isHome) - Number(a.isHome));
}

/** Mesures de l'aperçu pour un appareil (accueil puis autres pages), pour la répartition. */
export function readingsForDevice(summary: SpeedSummary, device: SpeedDevice): PageSpeedReading[] {
  const home = device === "DESKTOP" ? summary.overview.home.desktop : summary.overview.home.mobile;
  return [...(home ? [home] : []), ...summary.overview.pages.filter((r) => r.device === device)];
}

/** Vrai quand l'adresse correspond à une page présente dans les mesures. */
export function isKnownSpeedPage(summary: SpeedSummary, url: string): boolean {
  return summary.perPage.some((p) => p.url === url) || [...readingsByKey(summary).values()].some((r) => r.url === url);
}

/** Aucune mesure : jamais mesuré et aucune page. */
export function isSpeedEmpty(summary: SpeedSummary): boolean {
  return summary.lastMeasuredAt === null && summary.perPage.length === 0;
}

/** Il faut au moins deux jours distincts avec une valeur pour tracer une courbe. */
export const SPEED_CHART_EMPTY = "Pas encore assez de mesures pour tracer une courbe.";

const finite = (v: number | null): v is number => typeof v === "number" && Number.isFinite(v);

function seriesOf(id: string, label: string, points: readonly SpeedHistoryPoint[], pick: (p: SpeedHistoryPoint) => number | null): TrendSeries {
  const parJour = new Map<string, number>();
  for (const p of points) {
    const v = pick(p);
    if (finite(v)) parJour.set(p.date, v);
  }
  return {
    id,
    label,
    points: [...parJour.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, value]) => ({ date, value })),
  };
}

/** Courbe de la note de laboratoire (0-100). */
export function labScoreSeries(points: readonly SpeedHistoryPoint[]): TrendSeries[] {
  return [seriesOf("lab-score", "Note de laboratoire", points, (p) => p.labScore)];
}

/** Courbes du LCP en millisecondes : laboratoire et vrais visiteurs (CrUX). Les séries vides sont omises. */
export function lcpSeries(points: readonly SpeedHistoryPoint[]): TrendSeries[] {
  return [
    seriesOf("lab-lcp", "LCP en laboratoire", points, (p) => p.labLcpMs),
    seriesOf("crux-lcp", "LCP des visiteurs réels", points, (p) => p.cruxLcpMs),
  ].filter((s) => s.points.length > 0);
}

/** Au moins deux jours distincts dans les séries. */
export function hasEnoughSpeedPoints(series: readonly TrendSeries[]): boolean {
  const days = new Set<string>();
  for (const s of series) for (const p of s.points) days.add(p.date);
  return days.size >= 2;
}
