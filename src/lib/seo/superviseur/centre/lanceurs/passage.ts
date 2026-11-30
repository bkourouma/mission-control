import { PassageDejaEnCours, startSupervisorPass } from "../../passage";
import { RefusLanceur, type Lanceur } from "./types";

/**
 * Passage du superviseur limité au site demandé. Gratuit (aucun appel réseau, aucune IA : les collecteurs lisent la base).
 * Le passage tourne en fond : on ne l'attend pas, et son suivi se lit par `refId` (= identifiant du passage).
 */
export const lanceurPassage: Lanceur = {
  actionId: "PASSAGE_SUPERVISEUR",
  async devis() {
    return { coutUsd: 0, detail: "Passage du superviseur sur ce site (lecture des données déjà en base)", disponible: true };
  },
  async lancer(ctx) {
    try {
      const { passId, done } = await startSupervisorPass({ trigger: ctx.declencheur === "AUTO" ? "AUTO" : "MANUAL", siteIds: [ctx.siteId] });
      // Le résultat est lu par le suivi de la rubrique ; on évite seulement tout rejet non géré.
      done.catch(() => undefined);
      return { statut: "EN_COURS", refId: passId, message: "Passage du superviseur démarré." };
    } catch (err) {
      if (err instanceof PassageDejaEnCours) throw new RefusLanceur("DEJA_EN_COURS", "Un passage du superviseur est déjà en cours.");
      throw err;
    }
  },
};
