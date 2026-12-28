import { logHidden, readableMessage } from "@/components/seo/backlinks/hidden-message";

export const GOOGLE_KEY_UNREADABLE_TEXT = "La clé d'accès à Google installée sur le serveur est illisible : demandez à la personne qui administre l'application de la remplacer.";
export const GOOGLE_KEY_REFUSED_TEXT = "Google a refusé la clé d'accès du tableau de bord : demandez à la personne qui administre l'application de la renouveler.";

/**
 * Message d'une collecte Google (Search Console ou GA4) à l'écran : les deux messages qui citent la variable de la clé ont
 * leur phrase ; les messages lisibles (accès à la propriété, quota, réseau) passent tels quels.
 */
export function googleMessage(message: string, status: number | null = null): string {
  const replacement = /GSC_CREDENTIALS est illisible/.test(message)
    ? GOOGLE_KEY_UNREADABLE_TEXT
    : /Google a refusé la clé du compte de service/.test(message)
      ? GOOGLE_KEY_REFUSED_TEXT
      : null;
  if (!replacement) return readableMessage("search-console", status, message);
  logHidden("search-console", message);
  return replacement;
}
