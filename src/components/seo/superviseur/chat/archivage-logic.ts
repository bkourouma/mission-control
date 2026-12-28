/**
 * Archivage d'une conversation, sous verrou. La suite est attachée à la promesse de CET appel : les rappels passés à
 * `mutate(…, { onSettled })` de react-query ne sont appelés que pour le dernier appel lancé, ceux d'un archivage doublé par
 * un autre seraient perdus (verrou jamais rendu, échec jamais signalé).
 */
import type { Verrou } from "../verrou";

export interface ArchivageSuite {
  verrou: Verrou;
  /** Envoie la demande (`mutateAsync`). */
  envoyer: () => Promise<unknown>;
  surSucces: () => void;
  surEchec: (erreur: unknown) => void;
  /** La même conversation est déjà en cours d'archivage : rien n'est envoyé, l'utilisateur doit le savoir. */
  surDejaEnCours: () => void;
}

/** Vrai si la demande est partie ; faux si un archivage de cette conversation est déjà en cours. Ne rejette jamais. */
export async function archiverSousVerrou(id: string, { verrou, envoyer, surSucces, surEchec, surDejaEnCours }: ArchivageSuite): Promise<boolean> {
  if (!verrou.prendre(id)) {
    surDejaEnCours();
    return false;
  }
  try {
    await envoyer();
    surSucces();
  } catch (erreur) {
    surEchec(erreur);
  } finally {
    verrou.liberer(id);
  }
  return true;
}
