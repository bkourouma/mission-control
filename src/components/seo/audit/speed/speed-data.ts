/**
 * Chargeur de l'écran Vitesse (lecture serveur directe). Séparé de la page pour être testé sur une base temporaire.
 */
import { prisma } from "@/lib/db";
import type { PageSpeedReading, SpeedDevice } from "@/lib/seo/audit/types-speed";
import { getSpeedDetail, getSpeedHistory, getSpeedSummary } from "@/lib/seo/speed/read";
import type { SpeedHistoryPoint, SpeedSummary } from "@/lib/seo/speed/read-types";
import { isKnownSpeedPage } from "./speed-screen-logic";

export type SpeedLoaded =
  | { ok: false }
  | {
      ok: true;
      archived: boolean;
      /** null : site inconnu (la page répond « introuvable »). */
      summary: SpeedSummary | null;
      /** null : aucune page demandée, ou page absente des mesures. */
      detail: { reading: PageSpeedReading | null; history: SpeedHistoryPoint[] } | null;
    };

/** Lit les mesures ; toute erreur de lecture devient un résultat « échec » (jamais d'exception). */
export async function loadSpeed(siteId: string, device: SpeedDevice, page: string | null): Promise<SpeedLoaded> {
  try {
    const [summary, site] = await Promise.all([
      getSpeedSummary(siteId),
      prisma.site.findUnique({ where: { id: siteId }, select: { archivedAt: true } }),
    ]);
    const archived = site?.archivedAt != null;
    if (!summary || !page || !isKnownSpeedPage(summary, page)) return { ok: true, archived, summary, detail: null };
    const [history, reading] = await Promise.all([
      getSpeedHistory(siteId, page, { days: 90, device }),
      getSpeedDetail(siteId, page, device),
    ]);
    return { ok: true, archived, summary, detail: { reading, history: history[device] ?? [] } };
  } catch {
    return { ok: false };
  }
}
