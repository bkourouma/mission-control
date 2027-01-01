/**
 * Montants en dollars, format français (virgule). Seul formateur : au moins 2 décimales, jusqu'à 3, et 4 sous 0,01 $
 * (0,0066). Un montant absent ou illisible donne « montant inconnu » : jamais « 0,00 $ », jamais d'exception.
 */
export const UNKNOWN_AMOUNT = "montant inconnu";

const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Le nombre seul, sans « $ ». */
export function formatUsdNumber(value: number | null | undefined): string {
  if (!isAmount(value)) return UNKNOWN_AMOUNT;
  const size = Math.abs(value);
  let text = value.toFixed(size > 0 && size < 0.01 ? 4 : 3);
  while (text.endsWith("0") && text.length - text.indexOf(".") - 1 > 2) text = text.slice(0, -1);
  return text.replace(".", ",");
}

/** « 0,04 $ » ; `space` : espace avant « $ » (insécable par défaut). */
export function formatUsd(value: number | null | undefined, space = "\u00a0"): string {
  return isAmount(value) ? `${formatUsdNumber(value)}${space}$` : UNKNOWN_AMOUNT;
}
