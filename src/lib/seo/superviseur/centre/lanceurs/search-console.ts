import { prisma } from "@/lib/db";
import { sharedGscClient } from "@/lib/gsc";
import { requestGscSync } from "@/lib/seo/gsc-import";
import { GSC_SYNC_REFUSALS } from "@/lib/seo/gsc-refusals";
import { RefusLanceur, type Lanceur } from "./types";

const MESSAGE_SANS_PROPRIETE = "Aucune propriété Search Console liée";
const MESSAGE_NON_CONFIGURE = "Search Console n'est pas configuré sur le serveur";

/** Search Console est-il configuré sur le serveur ? Même résolution que l'import (`sharedGscClient`) ; une clé illisible compte comme non configuré. */
function gscConfigure(): boolean {
  try {
    return sharedGscClient() !== null;
  } catch {
    return false;
  }
}

/** Relance de la collecte Search Console, avec les refus (et messages) de `POST .../search-console/sync`. */
export const lanceurSearchConsole: Lanceur = {
  actionId: "SEARCH_CONSOLE_SYNC",
  async devis(siteId) {
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { gscProperty: true } });
    if (!site?.gscProperty?.trim()) return { coutUsd: 0, disponible: false, raison: MESSAGE_SANS_PROPRIETE };
    if (!gscConfigure()) return { coutUsd: 0, disponible: false, raison: MESSAGE_NON_CONFIGURE };
    return { coutUsd: 0, detail: "Collecte Search Console du site", disponible: true };
  },
  async lancer(ctx) {
    const result = await requestGscSync(ctx.siteId);
    if (!result.started) {
      const reason = result.reason ?? "already-running";
      const message = GSC_SYNC_REFUSALS[reason].message;
      throw new RefusLanceur(reason === "already-running" ? "DEJA_EN_COURS" : "INDISPONIBLE", message);
    }
    return { statut: "EN_COURS", refId: result.runId ?? undefined, message: "Collecte Search Console démarrée." };
  },
};
