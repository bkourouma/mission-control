/** Maquettes typées de l'écran Vitesse : une synthèse complète, une synthèse vide et un historique. */
import type { SpeedDevice } from "@/lib/seo/audit/types-speed";
import type { SpeedHistoryPoint, SpeedPageRating, SpeedSummary } from "@/lib/seo/speed/read-types";
import { READING_ERROR, READING_GOOD, READING_NEEDS_IMPROVEMENT, READING_ORIGIN_SCOPE, READING_POOR } from "./fixtures-speed";

const HOME_DESKTOP = { ...READING_GOOD, device: "DESKTOP" } as const;

const rating = (url: string, device: SpeedDevice, isHome: boolean, r: Partial<SpeedPageRating>): SpeedPageRating => ({
  url,
  device,
  isHome,
  rating: null,
  ratingSource: null,
  labRating: null,
  cruxScope: null,
  ...r,
});

/** Synthèse typique : l'accueil sur les deux appareils, trois pages sur mobile (dont une en échec) et une sur ordinateur. */
export const SUMMARY_FIXTURE: SpeedSummary = {
  siteId: "site-1",
  overview: {
    home: { mobile: READING_GOOD, desktop: HOME_DESKTOP },
    pages: [READING_NEEDS_IMPROVEMENT, READING_POOR, READING_ERROR, READING_ORIGIN_SCOPE],
  },
  devices: {
    MOBILE: {
      measuredPages: 4,
      averageLabScore: 66.3,
      distribution: { good: 1, needsImprovement: 1, poor: 1, unknown: 1 },
      goodShare: 1 / 3,
    },
    DESKTOP: {
      measuredPages: 2,
      averageLabScore: 93,
      distribution: { good: 1, needsImprovement: 1, poor: 0, unknown: 0 },
      goodShare: 0.5,
    },
  },
  // L'ordre est volontairement mélangé : l'accueil doit passer en premier.
  perPage: [
    rating(READING_POOR.url, "MOBILE", false, { rating: "poor", ratingSource: "crux", labRating: "poor", cruxScope: "URL" }),
    rating(READING_GOOD.url, "MOBILE", true, { rating: "good", ratingSource: "crux", labRating: "good", cruxScope: "URL" }),
    rating(READING_ERROR.url, "MOBILE", false, {}),
    rating(READING_NEEDS_IMPROVEMENT.url, "MOBILE", false, { rating: "needs-improvement", ratingSource: "crux", labRating: "needs-improvement", cruxScope: "URL" }),
    rating(READING_GOOD.url, "DESKTOP", true, { rating: "good", ratingSource: "crux", labRating: "good", cruxScope: "URL" }),
    rating(READING_ORIGIN_SCOPE.url, "DESKTOP", false, { rating: "needs-improvement", ratingSource: "crux", labRating: "good", cruxScope: "ORIGINE" }),
  ],
  lastMeasuredAt: "2026-10-20T03:00:00.000Z",
  keyState: { configured: true, message: null },
  running: false,
};

const EMPTY_STATS = { measuredPages: 0, averageLabScore: null, distribution: { good: 0, needsImprovement: 0, poor: 0, unknown: 0 }, goodShare: null };

/** Jamais mesuré. */
export const SUMMARY_EMPTY: SpeedSummary = {
  siteId: "site-1",
  overview: { home: { mobile: null, desktop: null }, pages: [] },
  devices: { MOBILE: EMPTY_STATS, DESKTOP: EMPTY_STATS },
  perPage: [],
  lastMeasuredAt: null,
  keyState: { configured: false, message: "Clé absente" },
  running: false,
};

/** Accueil mobile dont la mesure a échoué. */
export const SUMMARY_HOME_ERROR: SpeedSummary = {
  ...SUMMARY_FIXTURE,
  overview: { home: { mobile: { ...READING_ERROR, url: READING_GOOD.url }, desktop: HOME_DESKTOP }, pages: [] },
  perPage: [rating(READING_GOOD.url, "MOBILE", true, {})],
};

export function historyPoint(date: string, over: Partial<SpeedHistoryPoint> = {}): SpeedHistoryPoint {
  return { date, labScore: 80, labLcpMs: 2400, labCls: 0.05, labTbtMs: 100, cruxLcpMs: 2600, cruxInpMs: 150, cruxCls: 0.04, error: null, ...over };
}
