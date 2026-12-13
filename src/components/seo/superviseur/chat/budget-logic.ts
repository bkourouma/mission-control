/**
 * Logique pure du budget du chat : niveau, pourcentage, libellé, validation du plafond saisi.
 */
import { MAX_CHAT_MONTHLY_CAP_USD } from "@/lib/seo/chat/types";
import type { ChatEtatDto } from "./chat-types";
import { LIBELLES } from "./chat-libelles";
import { formatMontantUsd } from "./chat-formats";

export type NiveauBudget = "ok" | "proche" | "atteint";

type EtatBudget = Pick<ChatEtatDto, "depenseMoisUsd" | "plafondUsd" | "plafondAtteint">;

/** Pourcentage du plafond dépensé, borné 0–100 (plafond nul ou non fini : 100 si dépense > 0, sinon 0). */
export function pourcentageBudget(etat: EtatBudget): number {
  const { depenseMoisUsd: d, plafondUsd: p } = etat;
  if (!Number.isFinite(d) || d <= 0) return 0;
  if (!Number.isFinite(p) || p <= 0) return 100;
  return Math.min(100, Math.max(0, (d / p) * 100));
}

/** « atteint » si le serveur l'indique ou si le plafond est consommé ; « proche » à partir de 80 %. */
export function niveauBudget(etat: EtatBudget): NiveauBudget {
  if (etat.plafondAtteint) return "atteint";
  const p = pourcentageBudget(etat);
  if (p >= 100) return "atteint";
  if (p >= 80) return "proche";
  return "ok";
}

/** « 2,50 $ sur 10 $ ce mois-ci ». */
export function libelleBudget(etat: EtatBudget): string {
  return `${formatMontantUsd(etat.depenseMoisUsd)} sur ${formatMontantUsd(etat.plafondUsd)} ce mois-ci`;
}

export type ResultatPlafond = { ok: true; plafondUsd: number } | { ok: false; message: string };

/** Valide un plafond saisi (virgule ou point décimal) : nombre fini ≥ 0 et ≤ maximum autorisé. */
export function validerPlafond(saisie: string): ResultatPlafond {
  const texte = saisie.trim().replace(/[\s\u00a0]/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(texte)) return { ok: false, message: LIBELLES.budgetInvalide };
  const n = Number(texte);
  if (!Number.isFinite(n) || n < 0) return { ok: false, message: LIBELLES.budgetInvalide };
  if (n > MAX_CHAT_MONTHLY_CAP_USD) return { ok: false, message: LIBELLES.budgetTropEleve };
  return { ok: true, plafondUsd: n };
}

/** Valeur à préremplir : plafond actuel avec virgule décimale (« 10 », « 12,5 »). */
export function plafondInitialSaisie(etat: Pick<ChatEtatDto, "plafondUsd"> | undefined): string {
  if (!etat || !Number.isFinite(etat.plafondUsd)) return "";
  return String(Math.round(etat.plafondUsd * 100) / 100).replace(".", ",");
}
