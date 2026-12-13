/**
 * Reprise du chat après une coupure (arrêt ou redémarrage du serveur) : referme proprement ce qui est resté « en cours » sans signe
 * de vie. Appelée par le worker (`chatTick`) ; ne touche jamais aux demandes `A_CONFIRMER` (c'est `expirerConfirmations`).
 *
 * - messages de l'assistant `EN_COURS` plus vieux que le délai : `INTERROMPU` (`interrompreMessagesOrphelins`) ;
 * - appels d'outils `EN_COURS` ou `CONFIRME` plus vieux que le délai : `ECHOUE`, par `cloreAppelOutil` (le store garde les transitions,
 *   aucune écriture directe ici). Un appel récent n'est PAS touché : le serveur web peut être en train de l'exécuter pendant que le
 *   worker redémarre. L'ancienneté d'un appel exécuté après confirmation se compte depuis la confirmation (`confirmedAt`), pas depuis
 *   sa création : une demande confirmée après des heures d'attente vient de démarrer et ne doit pas être refermée.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { cloreAppelOutil, interrompreMessagesOrphelins } from "./store";

export const REPRISE_DELAI_DEFAUT_MS = 10 * 60_000;
export const MESSAGE_APPEL_INTERROMPU = "L'exécution a été interrompue : le serveur s'est arrêté avant la fin.";

export interface OptionsReprise {
  /** Ancienneté minimale (ms) avant de refermer un message ou un appel, 10 minutes par défaut. */
  plusVieuxQueMs?: number;
}

export interface DepsReprise {
  prisma?: PrismaClient;
  maintenant?: () => Date;
}

export interface BilanReprise {
  messages: number;
  appels: number;
}

export async function reprendreApresCoupure(options: OptionsReprise = {}, deps: DepsReprise = {}): Promise<BilanReprise> {
  const prisma = deps.prisma ?? (await import("@/lib/db")).prisma;
  const delai = options.plusVieuxQueMs ?? REPRISE_DELAI_DEFAUT_MS;
  const seuil = new Date((deps.maintenant ? deps.maintenant() : new Date()).getTime() - delai);

  const messages = await interrompreMessagesOrphelins({ plusVieuxQueMs: delai }, deps);

  const candidats = await prisma.seoChatToolCall.findMany({
    where: {
      OR: [
        { status: "EN_COURS", confirmedAt: null, createdAt: { lt: seuil } },
        { status: "EN_COURS", confirmedAt: { lt: seuil } },
        { status: "CONFIRME", confirmedAt: { lt: seuil } },
      ],
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });

  let appels = 0;
  for (const { id } of candidats) {
    // Null si l'appel a trouvé sa fin entre la lecture et l'écriture : rien à refermer.
    const clos = await cloreAppelOutil(id, { statut: "ECHOUE", errorCode: "ERREUR", errorMessage: MESSAGE_APPEL_INTERROMPU }, deps);
    if (clos) appels += 1;
  }
  return { messages, appels };
}
