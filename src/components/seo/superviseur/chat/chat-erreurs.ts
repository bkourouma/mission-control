/**
 * Messages d'erreur de l'écran « Discussion » (pur, français, sobre, jamais de détail technique brut).
 */
import { ApiError } from "@/lib/api-client";
import { MESSAGE_IA_NON_CONFIGUREE, messageLisible } from "../messages-lisibles";
import { FluxCoupeError } from "./chat-api";
import { LIBELLES, NBSP } from "./chat-libelles";
import type { ErreurChat } from "./chat-types";

export type ContexteErreurChat = "envoi" | "confirmation" | "refus" | "conversation" | "liste" | "budget" | "creation" | "modification" | "suppression";

export interface OptionsErreurChat {
  plafondUsd?: number;
  depenseMoisUsd?: number;
}

/** Montant en dollars : « 10 $ », « 2,50 $ » (espace insécable). */
function montant(usd: number): string {
  const texte = Number.isInteger(usd) ? String(usd) : usd.toFixed(2).replace(".", ",");
  return `${texte}${NBSP}$`;
}

const GENERIQUE: Record<ContexteErreurChat, string> = {
  envoi: "Impossible d'envoyer le message. Réessayez dans un instant.",
  confirmation: "Impossible de confirmer cette demande. Réessayez dans un instant.",
  refus: "Impossible de refuser cette demande. Réessayez dans un instant.",
  conversation: "Impossible de charger cette discussion. Réessayez dans un instant.",
  liste: "Impossible de charger les conversations. Réessayez dans un instant.",
  budget: "Impossible de lire ou d'enregistrer le budget du chat. Réessayez dans un instant.",
  creation: "Impossible de créer la discussion. Réessayez dans un instant.",
  modification: "Impossible de modifier la discussion. Réessayez dans un instant.",
  suppression: "Impossible de supprimer la discussion. Réessayez dans un instant.",
};

export function messagePlafondAtteint(opts: OptionsErreurChat = {}): string {
  const base =
    opts.plafondUsd !== undefined
      ? `Le plafond mensuel du chat est atteint (${montant(opts.plafondUsd)}).`
      : "Le plafond mensuel du chat est atteint.";
  return `${base} Pour continuer, ouvrez le budget du chat, puis «${NBSP}Modifier le plafond${NBSP}».`;
}

/** Code serveur d'un crédit du fournisseur d'IA épuisé (HTTP 402 qui n'est pas le plafond du chat). */
const CODE_CREDIT_EPUISE = "IA_CREDIT_EPUISE";

/** Code serveur d'une IA non configurée : seul cas (avec le message exact correspondant) où l'on dit « non configurée ». */
const CODE_IA_NON_CONFIGUREE = "IA_NON_CONFIGUREE";

/** Message du serveur sans nom de réglage ni commande (voir messages-lisibles.ts). */
export const sansJargon = messageLisible;

const iaNonConfiguree = (message: string, code: string | null | undefined): boolean =>
  code === CODE_IA_NON_CONFIGUREE || messageLisible(message) === MESSAGE_IA_NON_CONFIGUREE;

export function estAnnulation(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "CanceledError");
}

export function erreurChatDepuis(err: unknown, contexte: ContexteErreurChat, opts: OptionsErreurChat = {}): ErreurChat {
  // « Renvoyer le message » n'existe que pour un envoi : une confirmation ou un refus se rejoue depuis la carte rechargée.
  const peutRenvoyer = contexte === "envoi";
  if (err instanceof FluxCoupeError) {
    return { genre: "coupure", message: LIBELLES.coupure, code: null, status: null, renvoyable: peutRenvoyer };
  }
  if (err instanceof ApiError) {
    const code = err.errorCode ?? null;
    const fait = (message: string, renvoyable: boolean): ErreurChat => ({ genre: "http", message, code, status: err.status, renvoyable: renvoyable && peutRenvoyer });
    switch (err.status) {
      case 402:
        return fait(code === CODE_CREDIT_EPUISE && err.message.trim() !== "" ? messageLisible(err.message) : messagePlafondAtteint(opts), false);
      case 503:
        return fait(iaNonConfiguree(err.message, code) ? MESSAGE_IA_NON_CONFIGUREE : GENERIQUE[contexte], false);
      case 401:
        return fait("Votre session a expiré. Reconnectez-vous.", false);
      case 410:
        return fait(`Le délai de confirmation est dépassé (24${NBSP}h)${NBSP}: cette demande n'est plus valable.`, false);
      case 409:
        return contexte === "envoi"
          ? fait("Une réponse est déjà en cours dans cette discussion. Attendez qu'elle se termine.", false)
          : fait("Cette demande a déjà été traitée.", false);
      case 404:
        return fait("Cette discussion ou cette demande n'existe plus.", false);
      case 400: {
        if (contexte !== "envoi") return fait(GENERIQUE[contexte], false);
        const lisible = err.message && !/^Erreur \d+$/.test(err.message) && err.message.length <= 300 ? messageLisible(err.message) : "Le message est vide ou trop long.";
        return fait(lisible, false);
      }
      default:
        return fait(GENERIQUE[contexte], err.status >= 500);
    }
  }
  if (err instanceof TypeError) {
    return { genre: "http", message: LIBELLES.erreurReseau, code: null, status: null, renvoyable: peutRenvoyer };
  }
  return { genre: "http", message: GENERIQUE[contexte], code: null, status: null, renvoyable: false };
}

/** Erreur reçue comme événement `error` en cours de flux. */
export function erreurDepuisEvenement(evt: { error: string; status: number; code?: string }, opts: OptionsErreurChat = {}): ErreurChat {
  const renvoyable = evt.status !== 402 && evt.status !== 503;
  let message: string;
  if (evt.status === 402) message = evt.code === CODE_CREDIT_EPUISE && evt.error.trim() !== "" ? messageLisible(evt.error) : messagePlafondAtteint(opts);
  else if (evt.status === 503 && iaNonConfiguree(evt.error, evt.code)) message = MESSAGE_IA_NON_CONFIGUREE;
  else message = evt.error && evt.error.trim() !== "" ? sansJargon(evt.error) : LIBELLES.erreurGenerique;
  return { genre: "flux", message, code: evt.code ?? null, status: evt.status, renvoyable };
}

export function messageErreurSimple(err: unknown, contexte: ContexteErreurChat, opts?: OptionsErreurChat): string {
  return erreurChatDepuis(err, contexte, opts).message;
}
