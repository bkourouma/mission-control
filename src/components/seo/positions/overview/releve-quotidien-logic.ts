/**
 * Logique PURE du panneau « Relevé quotidien des mots-clés prioritaires » (aucun réseau, aucun React).
 * Contrat : route `/api/seo/<siteId>/positions/releve-quotidien` (GET -> { status }, PUT -> { status } ou 409 { error, code, quote }).
 * Les types viennent du service (import de TYPES seulement : rien du serveur n'entre dans le navigateur).
 */
import type { DailyConfirmationCode, DailyQuoteResult, DailySettings, DailyState, DailyStatus } from "@/lib/seo/rank-daily/service";

export type { DailyConfirmationCode, DailyQuoteResult, DailySettings, DailyState, DailyStatus };

/** Bornes du plafond de l'option (dollars), identiques à `DAILY_CAP_MIN_USD` / `DAILY_CAP_MAX_USD` du noyau (un test le vérifie). */
export const CAP_MIN_USD = 0.1;
export const CAP_MAX_USD = 50;
const NBSP = " ";

/** « 4,32 $ » (virgule française, espace insécable). */
export function usd(value: number, digits = 2): string {
  const v = Number.isFinite(value) ? value : 0;
  return `${v.toFixed(digits).replace(".", ",")}${NBSP}$`;
}

/** Texte d'un plafond saisi -> nombre (virgule ou point acceptés), ou message d'erreur français. */
export function parseCapInput(text: string): { ok: true; value: number } | { ok: false; message: string } {
  const clean = text.trim().replace(/\s/g, "").replace(",", ".").replace(/\$$/, "");
  if (clean === "") return { ok: false, message: "Saisissez un plafond." };
  if (!/^\d+(\.\d{1,3})?$/.test(clean)) return { ok: false, message: "Le plafond doit être un nombre (par exemple 2 ou 2,5)." };
  const value = Number(clean);
  if (value < CAP_MIN_USD) return { ok: false, message: `Le plafond doit être d'au moins ${usd(CAP_MIN_USD)}.` };
  if (value > CAP_MAX_USD) return { ok: false, message: `Le plafond ne peut pas dépasser ${usd(CAP_MAX_USD)}.` };
  return { ok: true, value: Math.round(value * 1000) / 1000 };
}

/** Plafond affiché dans le champ de saisie (« 2 », « 2,5 »). */
export function capToInput(value: number): string {
  return String(Math.round(value * 1000) / 1000).replace(".", ",");
}

/** Activer, ou relever le plafond d'une option déjà active, exige la confirmation du devis. Désactiver et baisser : libres. */
export function needsConfirmation(settings: Pick<DailySettings, "enabled" | "monthlyCapUsd">, next: { enabled: boolean; monthlyCapUsd: number }): boolean {
  if (!next.enabled) return false;
  if (!settings.enabled) return true;
  return next.monthlyCapUsd > settings.monthlyCapUsd + 1e-9;
}

/** Libellé de la case de confirmation : le montant est celui du devis courant du serveur. */
export function confirmLabel(quote: Pick<DailyQuoteResult, "maxMonthlyUsd">): string {
  return `Je confirme jusqu'à ${usd(quote.maxMonthlyUsd)} par mois`;
}

/** Corps du PUT d'activation (le devis confirmé est celui que l'utilisateur a sous les yeux). */
export function activationBody(quote: Pick<DailyQuoteResult, "maxMonthlyUsd">, monthlyCapUsd: number) {
  return { enabled: true, monthlyCapUsd, confirmedQuoteUsd: quote.maxMonthlyUsd } as const;
}

/** Corps du PUT d'un changement de plafond sur une option active (devis joint seulement si on relève). */
export function capBody(status: Pick<DailyStatus, "settings" | "quote">, monthlyCapUsd: number) {
  const raising = needsConfirmation(status.settings, { enabled: true, monthlyCapUsd });
  return raising ? { monthlyCapUsd, confirmedQuoteUsd: status.quote.maxMonthlyUsd } : { monthlyCapUsd };
}

export interface QuoteWarning {
  id: "no_keywords" | "option_cap" | "global_remaining" | "accepted_quote" | "not_configured";
  message: string;
}

/** Avertissements à afficher AVANT de confirmer, pour le plafond d'option réellement visé (`capUsd`). */
export function quoteWarnings(quote: DailyQuoteResult, capUsd: number, dataForSeoConfigured = true): QuoteWarning[] {
  const out: QuoteWarning[] = [];
  if (quote.keywords === 0) {
    out.push({ id: "no_keywords", message: `Aucun mot-clé suivi ne porte l'étiquette « ${quote.priorityTag} » avec un lieu connu : étiquetez d'abord les mots-clés à relever chaque jour.` });
  }
  if (quote.maxMonthlyUsd > capUsd + 1e-9) {
    out.push({
      id: "option_cap",
      message: `Le coût maximal (${usd(quote.maxMonthlyUsd)}) dépasse le plafond de l'option (${usd(capUsd)} par mois) : les relevés s'arrêteront quand il sera atteint, certains jours ne seront pas relevés.`,
    });
  }
  if (quote.exceedsGlobalRemaining && quote.globalRemainingUsd !== null) {
    out.push({ id: "global_remaining", message: `Il ne reste que ${usd(quote.globalRemainingUsd)} sur le plafond mensuel des relevés : les relevés s'arrêteront à ce montant.` });
  }
  if (quote.exceedsAcceptedQuote && quote.acceptedQuoteUsd !== null) {
    out.push({ id: "accepted_quote", message: `Le devis déjà confirmé (${usd(quote.acceptedQuoteUsd)}) est dépassé par l'ajout de mots-clés : confirmez le nouveau devis pour relever la limite.` });
  }
  if (!dataForSeoConfigured) out.push({ id: "not_configured", message: "Le service de relevé de positions n'est pas encore relié : aucun relevé ne partira tant que l'administrateur ne l'a pas fait." });
  return out;
}

/** Peut-on activer ? Il faut au moins un mot-clé prioritaire relevable (le serveur le refuse sinon). */
export function canActivate(quote: Pick<DailyQuoteResult, "keywords">): boolean {
  return quote.keywords > 0;
}

export const STATE_LABELS: Record<DailyState, string> = {
  off: "Désactivé",
  not_confirmed: "En attente de confirmation",
  no_priority_keywords: "Aucun mot-clé prioritaire",
  not_configured: "Service de relevé non relié",
  active: "Actif",
  option_cap_reached: "Plafond de l'option atteint",
  accepted_quote_reached: "Devis confirmé atteint",
  global_cap_reached: "Plafond des relevés atteint",
};

/** Un état qui demande l'attention de l'utilisateur (tout sauf « désactivé » et « actif »). */
export function stateNeedsAttention(state: DailyState): boolean {
  return state !== "off" && state !== "active";
}

/** Lignes chiffrées de l'état courant. */
export function spendRows(status: DailyStatus): Array<{ label: string; value: string }> {
  return [
    { label: "Dépensé ce mois-ci par l'option", value: usd(status.monthSpentUsd) },
    { label: "Reste du plafond de l'option", value: usd(status.optionRemainingUsd) },
    { label: "Reste du plafond mensuel des relevés", value: usd(status.globalRemainingUsd) },
    { label: "Relevés réservés aujourd'hui", value: String(status.reservedToday) },
  ];
}

export interface QuoteConflict {
  code: DailyConfirmationCode;
  message: string;
  quote: DailyQuoteResult;
}

/** Lit un 409 de confirmation (`{ error, code, quote }`) ; null pour toute autre erreur. */
export function readQuoteConflict(status: number, body: Record<string, unknown> | undefined): QuoteConflict | null {
  if (status !== 409 || !body) return null;
  const code = body.code;
  const quote = body.quote as DailyQuoteResult | undefined;
  if ((code !== "confirmation_required" && code !== "quote_changed" && code !== "no_priority_keywords") || !quote || typeof quote.maxMonthlyUsd !== "number") return null;
  return { code, message: typeof body.error === "string" ? body.error : "Confirmez le devis avant d'activer.", quote };
}

/** Remplace le devis du statut par celui que le serveur vient de renvoyer (jamais d'activation sur l'ancien). */
export function withQuote(status: DailyStatus, quote: DailyQuoteResult): DailyStatus {
  return { ...status, quote };
}
