/** Montants en dollars, à la française : « 0,036 $ » sous 1 $ (3 décimales), « 12,50 $ » au-dessus (2 décimales). */
const NBSP = " ";

const nf = (digits: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const THREE = nf(3);
const TWO = nf(2);

export function formatUsd(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  // Un montant qui s'arrondirait à 1,000 s'affiche avec 2 décimales (« 1,00 $ »).
  const text = abs < 0.9995 ? THREE.format(value) : TWO.format(value);
  return `${text.replace(/^-/, "−")}${NBSP}$`;
}

/** Plafond : « 50 $ » (sans décimales quand le montant est rond), sinon comme `formatUsd`. */
export function formatUsdRound(value: number | null | undefined): string {
  return Number.isFinite(value) && Number.isInteger(value) ? `${new Intl.NumberFormat("fr-FR").format(value as number)}${NBSP}$` : formatUsd(value);
}
