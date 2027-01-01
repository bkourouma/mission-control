import { logHidden, readableMessage } from "@/components/seo/backlinks/hidden-message";

export const UMAMI_UNREACHABLE_TEXT = "Le serveur n'arrive pas à joindre Umami. Réessayez dans un instant ; si cela dure, prévenez la personne qui administre l'application.";
export const UMAMI_REFUSED_TEXT = "Umami a refusé l'identifiant ou le mot de passe du tableau de bord : demandez à la personne qui administre l'application de les vérifier.";

/** Message d'une lecture Umami à l'écran : ni adresse, ni chemin d'API, ni nom de réglage. */
export function umamiMessage(message: string): string {
  const replacement = /^Umami est injoignable/.test(message)
    ? UMAMI_UNREACHABLE_TEXT
    : /^Umami a refusé l'identifiant/.test(message)
      ? UMAMI_REFUSED_TEXT
      : null;
  if (replacement) {
    logHidden("trafic", message);
    return replacement;
  }
  const withoutPath = message.replace(/\s*\(\/api\/[^)]*\)/, "");
  if (withoutPath !== message) logHidden("trafic", message);
  return readableMessage("trafic", null, withoutPath);
}

/** Échec de l'import des sites : l'action d'abord, puis la cause réécrite pour l'écran. */
export function umamiImportFailure(message: string): string {
  return message ? `L'import depuis Umami a échoué : ${umamiMessage(message)}` : "L'import depuis Umami a échoué. Réessayez dans un instant.";
}
