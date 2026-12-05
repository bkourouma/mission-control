/**
 * Prévision des clics hebdomadaires d'un site : lecture de GscDay (device « ALL », ~104 semaines au plus),
 * regroupement en semaines complètes, lissage de Holt amorti. Aucun appel externe, aucun coût.
 */
import { prisma } from "@/lib/db";
import { GSC_LAG_DAYS, shiftDays, todayIso } from "@/lib/seo/period";
import { HORIZON, MIN_WEEKS, holtForecast } from "./holt";
import { groupWeeklyClicks } from "./weekly";

export const MAX_WEEKS = 104;

export interface ForecastWeek {
  weekStart: string;
  clicks: number;
}
export interface ForecastPointOut {
  weekStart: string;
  value: number;
  low: number;
  high: number;
}
export type ForecastResult =
  | { state: "ok"; history: ForecastWeek[]; forecast: ForecastPointOut[]; weeksOfHistory: number; method: "holt-amorti"; generatedAt: string }
  | { state: "insufficient"; weeksOfHistory: number }
  | { state: "no-source" };

export async function loadWeeklyForecast(siteId: string, now: Date = new Date()): Promise<ForecastResult> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { gscProperty: true } });
  if (!site) throw new Error("Site introuvable.");
  const today = todayIso(now, "America/Los_Angeles");
  // GSC_LAG_DAYS est rappelé ici : la lecture démarre assez tôt pour couvrir 104 semaines complètes + une marge.
  const from = shiftDays(today, -(MAX_WEEKS * 7 + 14 + GSC_LAG_DAYS));
  const rows = await prisma.gscDay.findMany({
    where: { siteId, device: "ALL", date: { gte: from } },
    select: { date: true, clicks: true },
    orderBy: { date: "asc" },
  });
  if (rows.length === 0 && !site.gscProperty?.trim()) return { state: "no-source" };

  const weeks = groupWeeklyClicks(rows, today).slice(-MAX_WEEKS);
  const result = holtForecast(
    weeks.map((w) => w.clicks),
    HORIZON,
  );
  if (!result || weeks.length < MIN_WEEKS) return { state: "insufficient", weeksOfHistory: weeks.length };

  const lastStart = weeks[weeks.length - 1].weekStart;
  return {
    state: "ok",
    history: weeks.map((w) => ({ weekStart: w.weekStart, clicks: w.clicks })),
    forecast: result.points.map((p) => ({
      weekStart: shiftDays(lastStart, 7 * p.h),
      value: Math.round(p.value),
      low: Math.round(p.low),
      high: Math.round(p.high),
    })),
    weeksOfHistory: weeks.length,
    method: "holt-amorti",
    generatedAt: now.toISOString(),
  };
}
