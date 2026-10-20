import { formatDecimal } from "@/components/seo/ui";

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
