import { formatCount } from "@/components/seo/ui/format";
import type { ForecastResult } from "@/lib/seo/forecast/service";

export type ForecastOk = Extract<ForecastResult, { state: "ok" }>;

/** « Dans 12 semaines : environ 340 clics par semaine (entre 250 et 430) ». */
export function forecastSummary(data: ForecastOk): string {
  const last = data.forecast[data.forecast.length - 1];
  const weeks = data.forecast.length;
  return `Dans ${weeks} ${weeks > 1 ? "semaines" : "semaine"} : environ ${formatCount(last.value)} clics par semaine (entre ${formatCount(last.low)} et ${formatCount(last.high)}).`;
}

/** Dernière valeur observée, pour situer la prévision. */
export function lastObserved(data: ForecastOk): number {
  return data.history[data.history.length - 1].clicks;
}
