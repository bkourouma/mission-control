/**
 * Correspondance entre une ligne `PageSpeedMeasure` et les types de lecture (`PageSpeedReading`) : une seule définition
 * pour l'écriture (exécution des mesures) et la lecture (écrans, tableau de bord). TypeScript pur.
 */
import type { CruxData, CruxScope, LabData, PageSpeedReading, SpeedDevice, SpeedRecommendation } from "../audit/types-speed";
import type { ParsedPagespeed } from "./types";

/** Champs d'une ligne `PageSpeedMeasure` utiles à la lecture et à l'écriture (sans `id`, `siteId`, `auditId`). */
export type MeasureRowFields = {
  url: string;
  device: SpeedDevice;
  date: string;
  cruxLcpMs: number | null;
  cruxInpMs: number | null;
  cruxCls: number | null;
  cruxScope: string | null;
  labScore: number | null;
  labLcpMs: number | null;
  labCls: number | null;
  labTbtMs: number | null;
  recommendations: string; // JSON
  error: string | null;
};

/** Décode le JSON des recommandations de façon sûre (tableau d'objets conformes, sinon vide). */
export function decodeRecommendations(json: string | null | undefined): SpeedRecommendation[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    const out: SpeedRecommendation[] = [];
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      if (typeof r.id !== "string" || typeof r.title !== "string") continue;
      const gain = (r.estimatedGain && typeof r.estimatedGain === "object" ? r.estimatedGain : {}) as Record<string, unknown>;
      out.push({
        id: r.id,
        title: r.title,
        description: typeof r.description === "string" ? r.description : "",
        estimatedGain: {
          ms: typeof gain.ms === "number" ? gain.ms : null,
          bytes: typeof gain.bytes === "number" ? gain.bytes : null,
        },
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** Champs à écrire pour une analyse réussie (ou une mesure Lighthouse en échec : `parsed.error` renseigné). */
export function parsedToRowFields(url: string, device: SpeedDevice, date: string, parsed: ParsedPagespeed): MeasureRowFields {
  return {
    url,
    device,
    date,
    cruxLcpMs: parsed.crux?.lcpMs ?? null,
    cruxInpMs: parsed.crux?.inpMs ?? null,
    cruxCls: parsed.crux?.cls ?? null,
    cruxScope: parsed.crux ? parsed.crux.scope : null,
    labScore: parsed.lab?.score ?? null,
    labLcpMs: parsed.lab?.lcpMs ?? null,
    labCls: parsed.lab?.cls ?? null,
    labTbtMs: parsed.lab?.tbtMs ?? null,
    recommendations: JSON.stringify(parsed.recommendations),
    error: parsed.error,
  };
}

/** Champs à écrire pour une mesure en échec (message français, sans clé). */
export function errorToRowFields(url: string, device: SpeedDevice, date: string, message: string): MeasureRowFields {
  return {
    url,
    device,
    date,
    cruxLcpMs: null,
    cruxInpMs: null,
    cruxCls: null,
    cruxScope: null,
    labScore: null,
    labLcpMs: null,
    labCls: null,
    labTbtMs: null,
    recommendations: "[]",
    error: message,
  };
}

/** Ligne de base → mesure pour les écrans. `crux` est null si aucune des trois valeurs CrUX n'est connue ; `lab` est null si tout est vide. */
export function rowToReading(row: MeasureRowFields): PageSpeedReading {
  const hasCrux = row.cruxLcpMs !== null || row.cruxInpMs !== null || row.cruxCls !== null;
  const crux: CruxData | null = hasCrux
    ? { lcpMs: row.cruxLcpMs, inpMs: row.cruxInpMs, cls: row.cruxCls, scope: (row.cruxScope === "ORIGINE" ? "ORIGINE" : "URL") satisfies CruxScope }
    : null;
  const hasLab = row.labScore !== null || row.labLcpMs !== null || row.labCls !== null || row.labTbtMs !== null;
  const lab: LabData | null = hasLab ? { score: row.labScore, lcpMs: row.labLcpMs, cls: row.labCls, tbtMs: row.labTbtMs } : null;
  return { url: row.url, device: row.device, date: row.date, crux, lab, recommendations: decodeRecommendations(row.recommendations), error: row.error };
}
