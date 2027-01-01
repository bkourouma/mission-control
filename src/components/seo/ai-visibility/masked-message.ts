/**
 * Messages du serveur à l'écran : un message technique est remplacé par une phrase qui dit la vraie nature du problème,
 * et l'original reste dans la console (une seule fois par message, pour ne pas le répéter à chaque rendu).
 */

import { isTechnicalText, messageNature } from "@/components/seo/writing/message-nature";

const warned = new Set<string>();

/** Message d'une erreur non reconnue : aucune cause n'est avancée. */
export const GENERIC_MESSAGE = "Une erreur est survenue. Réessayez dans un instant.";

/** Garde `original` dans la console et renvoie le texte de remplacement. */
export function masked(original: unknown, replacement: string): string {
  const key = original instanceof Error ? `${original.name}: ${original.message}` : String(original);
  if (!warned.has(key)) {
    warned.add(key);
    console.warn("[message masqué à l'écran]", original);
  }
  return replacement;
}

/** Le serveur parle d'« invites », l'écran de « questions » (même genre : les accords restent justes). */
export function questionWording(message: string): string {
  return message
    .replace(/\b([Ll])['’]invite(?![\p{L}])/gu, (_, l: string) => `${l === "L" ? "La" : "la"} question`)
    .replace(/\b([Dd])['’]invite(s?)(?![\p{L}])/gu, "$1e question$2")
    .replace(/\b([Ii])nvite(s?)(?![\p{L}])/gu, (_, i: string, s: string) => `${i === "I" ? "Q" : "q"}uestion${s}`);
}

/**
 * Phrase claire pour un message destiné à un développeur ; les autres messages passent tels quels. Une cause n'est nommée que si
 * le serveur la dit (`messageNature`) ; sinon le message est générique.
 */
export function plainMessage(message: string | null | undefined): string | null {
  if (!message) return null;
  if (!isTechnicalText(message)) return questionWording(message);
  const ai = /\bIA\b|OpenRouter|Anthropic/i.test(message);
  switch (messageNature(message)) {
    case "refused":
      return masked(message, `La connexion ${ai ? "au service d'intelligence artificielle" : "à un service utilisé par l'application"} est refusée : demandez à la personne qui a installé l'application de vérifier l'accès.`);
    case "credit":
    case "quota":
      return masked(message, `Le quota ou le crédit ${ai ? "du service d'intelligence artificielle" : "d'un service utilisé par l'application"} est épuisé : demandez à la personne qui gère l'application de le recharger, puis réessayez.`);
    case "cap":
      return masked(message, "Le plafond de dépense est atteint : demandez à la personne qui gère l'application de le relever, ou attendez le mois suivant.");
    case "outage":
      return masked(message, `${ai ? "Le service d'intelligence artificielle" : "Un service utilisé par l'application"} est momentanément indisponible. Réessayez dans quelques minutes.`);
    case "config":
      return masked(
        message,
        ai
          ? "L'intelligence artificielle n'est pas encore activée sur cette application : demandez à la personne qui l'a installée de l'activer."
          : "Un réglage manque sur cette application : demandez à la personne qui l'a installée de le compléter.",
      );
    default:
      return masked(message, GENERIC_MESSAGE);
  }
}

/** Texte selon le statut HTTP d'une réponse sans message exploitable ; `other` pour une panne ordinaire. */
export function statusMessage(status: number, other: string): string {
  if (status === 401 || status === 403) return "Votre session a expiré ou l'accès est refusé. Reconnectez-vous puis recommencez.";
  if (status === 402 || status === 429) return "Le quota est atteint : patientez avant de recommencer.";
  return other;
}
