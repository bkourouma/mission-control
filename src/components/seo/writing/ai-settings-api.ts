import { api } from "@/lib/api-client";
import type { AiSpendStatus } from "@/lib/seo/ai/types";

const UNEXPECTED = "Réponse inattendue du serveur.";

function isSpendStatus(v: unknown): v is AiSpendStatus {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.capUsd === "number" && typeof o.spentUsd === "number" && typeof o.level === "string";
}

/** Déballage de la réponse `{ state, spend }` (un état de dépense nu ou `{ status }` est accepté aussi). */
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
 * Route : `PATCH /api/seo/{siteId}/ia` avec `{ capUsd }` ; la réponse est `{ state, spend }` (réglage commun à tous les sites,
 * la route a seulement besoin du site pour contrôler l'accès).
 */
export async function saveAiMonthlyCap(siteId: string, capUsd: number): Promise<AiSpendStatus> {
  const payload = await api<unknown>(`/api/seo/${encodeURIComponent(siteId)}/ia`, { method: "PATCH", body: { capUsd } });
  return unwrapSpendStatus(payload);
}
