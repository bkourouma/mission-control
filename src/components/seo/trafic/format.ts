import { formatDecimal } from "@/components/seo/ui";
import { sourceStoppedNote } from "@/lib/seo/data-end";
import type { TrafficReport } from "@/lib/seo/traffic-types";

/** Conversions : une décimale si le nombre n'est pas entier, entier sinon (séparateur français). */
export function formatConversions(value: number): string {
  return formatDecimal(value, Number.isInteger(value) ? 0 : 1);
}

/** Valeur numérique brute des conversions pour l'export CSV (deux décimales au plus). */
export function conversionsCsvValue(value: number | null): number | null {
  return value === null ? null : Math.round(value * 100) / 100;
}

/** Aide commune : périmètre des sessions organiques GA4 face à Search Console. */
export const ORGANIC_SESSIONS_HELP =
  "Sessions issues de la recherche organique, tous moteurs de recherche (Google, Bing, DuckDuckGo, Ecosia…) ; Search Console ne couvre que Google.";

type EndNoteReport = Pick<TrafficReport, "period" | "lastDays">;

function sourceEndNote(report: EndNoteReport | null | undefined, key: "clicks" | "ga4", label: string): string | null {
  const last = report?.lastDays?.[key] ?? null;
  if (!report || last === null || last >= report.period.current.to) return null;
  return sourceStoppedNote(label, last);
}

/**
 * Phrase à afficher quand GA4 s'arrête avant la fin de la période affichée (« Données GA4 jusqu'au 28 nov. 2026 : aucune donnée
 * plus récente n'a été importée. ») ; null si GA4 est à jour sur toute la période ou sans donnée. Logique pure, sans base.
 */
export function ga4EndNote(report: EndNoteReport | null | undefined): string | null {
  return sourceEndNote(report, "ga4", "GA4");
}

/** Même phrase pour Search Console (« Données Search Console jusqu'au 12 nov. 2026 : aucune donnée plus récente n'a été importée. »). */
export function gscEndNote(report: EndNoteReport | null | undefined): string | null {
  return sourceEndNote(report, "clicks", "Search Console");
}
