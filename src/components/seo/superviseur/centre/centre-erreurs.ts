import { ApiError } from "@/lib/api-client";

/** Message affichable d'un échec : celui du serveur (en français) quand il y en a un, sinon le texte de repli. */
export function messageErreur(err: unknown, repli = "Une erreur est survenue. Réessayez."): string {
  return err instanceof Error && err.message ? err.message : repli;
}

/** Vrai quand le serveur répond 501 : fonction du centre pas encore livrée. */
export function estNonLivre(err: unknown): boolean {
  return err instanceof ApiError && err.status === 501;
}
