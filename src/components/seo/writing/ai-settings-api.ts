import { api } from "@/lib/api-client";
import type { AiSpendStatus } from "@/lib/seo/ai/types";

const UNEXPECTED = "Réponse inattendue du serveur.";

function isSpendStatus(v: unknown): v is AiSpendStatus {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.capUsd === "number" && typeof o.spentUsd === "number" && typeof o.level === "string";
}

/** Déballage tolérant : `{ spend }`, `{ status }` ou un état de dépense nu. */
export function unwrapSpendStatus(payload: unknown): AiSpendStatus {
  if (isSpendStatus(payload)) return payload;
  if (typeof payload === "object" && payload !== null) {
    const o = payload as Record<string, unknown>;
    if (isSpendStatus(o.spend)) return o.spend;
    if (isSpendStatus(o.status)) return o.status;
  }
  throw new Error(UNEXPECTED);
}

/**
 * Enregistre le plafond mensuel de dépense IA (en dollars) et renvoie l'état de dépense à jour.
 * Chemin prévu : `PATCH /api/seo/ia/reglages`, à confirmer lors du branchement à la route réelle.
 */
export async function saveAiMonthlyCap(capUsd: number): Promise<AiSpendStatus> {
  const payload = await api<unknown>("/api/seo/ia/reglages", { method: "PATCH", body: { monthlyCapUsd: capUsd } });
  return unwrapSpendStatus(payload);
}
