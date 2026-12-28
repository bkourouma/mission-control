/** Appel du journal des actions (navigateur). Les échecs sont des `ApiError` (`@/lib/api-client`). */
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { api } from "@/lib/api-client";
import { listQuery } from "./logic";
import type { JournalFilters, JournalListDto } from "./types";

export const fetchEvents = (filters: JournalFilters, opts: { before?: string | null; limit?: number } = {}) =>
  api<JournalListDto>(`/api/seo/autopilote/evenements?${listQuery(filters, opts)}`);

/** Message d'erreur en français pour l'écran (jamais de détail technique). */
export function journalErrorText(err: unknown): string {
  const status = typeof (err as { status?: unknown } | null)?.status === "number" ? (err as { status: number }).status : null;
  const message = typeof (err as { message?: unknown } | null)?.message === "string" ? (err as { message: string }).message : "";
  if (status === null) return err instanceof TypeError ? "Le serveur ne répond pas. Vérifiez votre connexion puis réessayez." : "Le journal n'a pas pu être chargé. Réessayez dans un instant.";
  if (status === 401) return "Votre session a expiré : reconnectez-vous.";
  if (status === 400 && message && !/^Erreur \d+$/.test(message)) return messageEchec(err, "Le journal n'a pas pu être chargé. Réessayez dans un instant.");
  return "Le journal n'a pas pu être chargé. Réessayez dans un instant.";
}
