import { api, ApiError } from "@/lib/api-client";
import { CHAT_API_BASE } from "./chat-api";
import type { LimitesPiecesJointes, PieceJointeApi } from "./pieces-jointes-logic";

export function urlPiecesJointes(conversationId: string): string {
  return `${CHAT_API_BASE}/conversations/${encodeURIComponent(conversationId)}/pieces-jointes`;
}

export function urlPieceJointe(conversationId: string, pjId: string): string {
  return `${urlPiecesJointes(conversationId)}/${encodeURIComponent(pjId)}`;
}

export function fetchPiecesJointes(conversationId: string): Promise<{ piecesJointes: PieceJointeApi[]; limites: LimitesPiecesJointes }> {
  return api(urlPiecesJointes(conversationId));
}

export interface ReponseDepot {
  piecesJointes: PieceJointeApi[];
  refus: { nom: string; code: string; message: string }[];
}

/** Envoie des fichiers (multipart). 400 (tous refusés) : le corps porte aussi `refus`, rendus dans l'erreur levée. */
export async function deposerPiecesJointes(conversationId: string, fichiers: readonly File[]): Promise<ReponseDepot> {
  const corps = new FormData();
  for (const f of fichiers) corps.append("fichiers", f, f.name);
  const res = await fetch(urlPiecesJointes(conversationId), { method: "POST", body: corps, cache: "no-store" });
  const donnees = (await res.json().catch(() => null)) as (Partial<ReponseDepot> & { error?: string; code?: string }) | null;
  if (res.ok) return { piecesJointes: donnees?.piecesJointes ?? [], refus: donnees?.refus ?? [] };
  if (res.status === 400 && donnees?.refus?.length) return { piecesJointes: [], refus: donnees.refus };
  throw new ApiError(res.status, donnees?.error ?? `Erreur ${res.status}`, donnees?.code);
}

export function retirerPieceJointe(conversationId: string, pjId: string): Promise<unknown> {
  return api(urlPieceJointe(conversationId, pjId), { method: "DELETE" });
}

export async function fetchPieceJointe(conversationId: string, pjId: string): Promise<PieceJointeApi> {
  const res = await api<{ pieceJointe: PieceJointeApi }>(`${urlPieceJointe(conversationId, pjId)}?meta=1`);
  return res.pieceJointe;
}
