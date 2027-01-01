import { formatUsdNumber } from "@/lib/format-usd";

/** Marge de comparaison des montants en dollars. */
export const EPSILON_USD = 1e-9;

/**
 * Plafond « fail-closed » : renvoie VRAI (refus) si le coût dépasse le plafond, mais aussi si le plafond ou le coût n'est pas un
 * nombre fini (NaN, Infinity, `null`, `undefined`). Une comparaison douteuse ne laisse jamais passer une dépense.
 */
export function depassePlafond(coutUsd: number | null | undefined, maxCostUsd: number | null | undefined): boolean {
  if (typeof maxCostUsd !== "number" || !Number.isFinite(maxCostUsd)) return true;
  if (typeof coutUsd !== "number" || !Number.isFinite(coutUsd)) return true;
  return !(coutUsd <= maxCostUsd + EPSILON_USD);
}

/** Montant lisible (« 0,120 $ ») ; un montant invalide ne s'affiche jamais « NaN ». */
export function formatUsd(valeur: number | null | undefined): string {
  return typeof valeur === "number" && Number.isFinite(valeur) ? `${formatUsdNumber(valeur)} $` : "montant invalide";
}
