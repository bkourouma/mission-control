import { ApiError } from "@/lib/api-client";
import { messageLisible } from "../messages-lisibles";

export const TEXTE_RESEAU = "Le serveur ne répond pas. Vérifiez votre connexion.";

/**
 * Message affichable d'un échec : celui du serveur (en français) pour une erreur d'API, un texte dédié pour une coupure
 * réseau (`TypeError` du navigateur, en anglais), sinon le texte de repli. Un message d'une autre erreur n'est jamais repris.
 */
export function messageErreur(err: unknown, repli = "Une erreur est survenue. Réessayez."): string {
  if (err instanceof ApiError) return err.message ? messageLisible(err.message) : repli;
  if (err instanceof TypeError) return TEXTE_RESEAU;
  return repli;
}

/** Vrai quand le serveur répond 501 : fonction du centre pas encore livrée. */
export function estNonLivre(err: unknown): boolean {
  return err instanceof ApiError && err.status === 501;
}
