/**
 * Entretien périodique du chat avec le superviseur SEO (appelé par le worker toutes les 5 minutes) : fait expirer les confirmations
 * non traitées (plus de 24 h), puis referme les réponses et les appels d'outils restés « en cours » après une coupure du serveur.
 * La fonction rendue ne lève JAMAIS et ne se chevauche pas : un passage lancé pendant qu'un autre court est ignoré.
 * Seuls les passages qui ont changé quelque chose sont journalisés.
 */
import { reprendreApresCoupure, type BilanReprise } from "./reprise";
import { expirerConfirmations } from "./store";

export interface DepsEntretienChat {
  expirer?: () => Promise<number>;
  reprendre?: () => Promise<BilanReprise>;
  log?: (message: string) => void;
}

export function creerEntretienChat(deps: DepsEntretienChat = {}): () => Promise<void> {
  const expirer = deps.expirer ?? (() => expirerConfirmations());
  const reprendre = deps.reprendre ?? (() => reprendreApresCoupure());
  const journal = deps.log ?? ((message: string) => console.log(message));
  let occupe = false;
  return async () => {
    if (occupe) return;
    occupe = true;
    try {
      const expirees = await expirer();
      const { messages, appels } = await reprendre();
      if (expirees || messages || appels) {
        journal(`💬 Chat superviseur : ${expirees} confirmation(s) expirée(s), ${messages} réponse(s) et ${appels} appel(s) d'outil interrompu(s) refermé(s)`);
      }
    } catch (err) {
      try {
        journal(`✗ entretien du chat superviseur : ${err instanceof Error ? err.message : "erreur inconnue"}`);
      } catch {
        // le journal lui-même ne doit jamais faire échouer l'entretien
      }
    } finally {
      occupe = false;
    }
  };
}
