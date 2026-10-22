/** Maquettes typées pour les tests des mesures de vitesse. */
import type { SpeedHistoryPoint } from "@/lib/seo/speed/read-types";

export function point(date: string, error: string | null = null): SpeedHistoryPoint {
  return {
    date,
    labScore: error ? null : 82,
    labLcpMs: error ? null : 2100,
    labCls: error ? null : 0.05,
    labTbtMs: error ? null : 120,
    cruxLcpMs: null,
    cruxInpMs: null,
    cruxCls: null,
    error,
  };
}

export const HISTORY_OK: SpeedHistoryPoint[] = [point("2026-10-18"), point("2026-10-19"), point("2026-10-20")];
export const HISTORY_FAILING: SpeedHistoryPoint[] = [
  point("2026-10-18", "Adresse introuvable"),
  point("2026-10-19", "Adresse introuvable"),
  point("2026-10-20", "Adresse introuvable"),
];
