import { isTechnicalText, messageNature } from "@/components/seo/writing/message-nature";

/**
 * Messages techniques : jamais affichés, toujours gardés dans la console (une seule fois par message) et remplacés
 * par une phrase qui dit la vraie nature du problème.
 */
const logged = new Set<string>();

export function logHidden(scope: string, original: unknown): void {
  if (original === null || original === undefined || original === "") return;
  const key = `${scope}:${String(original)}`;
  if (logged.has(key)) return;
  logged.add(key);
  console.warn(`[seo/${scope}]`, original);
}

/** Message de repli du client d'API, sans aucune information du serveur : seul le statut compte. */
const BARE_STATUS = /^Erreur (\d+)\.?$/;

export const isDeveloperText = (message: string): boolean => BARE_STATUS.test(message) || isTechnicalText(message);

export const NOT_CONNECTED_TEXT = "Ce service n'est pas encore relié au tableau de bord. Demandez à la personne qui administre l'application de le configurer.";
export const REFUSED_TEXT = "Le service a refusé la connexion. Demandez à la personne qui administre l'application de vérifier l'accès.";
export const QUOTA_TEXT = "Le quota, le crédit ou le plafond de dépense du service est atteint : aucune nouvelle demande n'est possible pour l'instant.";
export const SESSION_TEXT = "La demande a été refusée. Rechargez la page et reconnectez-vous, puis réessayez.";
export const OUTAGE_TEXT = "Le service est momentanément indisponible. Réessayez dans un instant.";
export const GENERIC_TEXT = "Une erreur est survenue. Réessayez dans un instant.";

/**
 * Phrase de remplacement selon la nature du problème : d'abord ce que dit le message (un refus d'identifiants arrive en 502 et
 * cite les mêmes variables qu'un service non configuré), puis le statut HTTP. Une cause inconnue reste générique.
 */
export function problemText(status: number | null, message: string): string {
  switch (messageNature(message)) {
    case "refused":
      return REFUSED_TEXT;
    case "config":
      return NOT_CONNECTED_TEXT;
    case "credit":
    case "cap":
    case "quota":
      return QUOTA_TEXT;
    case "outage":
      return OUTAGE_TEXT;
  }
  const bare = !message || BARE_STATUS.test(message);
  const code = status ?? Number(BARE_STATUS.exec(message)?.[1] ?? 0);
  // Refus sans explication (session, relais) : rien ne dit que le service payant est en cause.
  if (code === 401 || code === 403) return SESSION_TEXT;
  if (code === 402 || code === 429) return QUOTA_TEXT;
  // Un statut 5xx sans texte ne dit qu'une chose : le serveur n'a pas pu répondre. Un texte inconnu ne dit rien de sûr.
  return bare && code >= 500 ? OUTAGE_TEXT : GENERIC_TEXT;
}

/** Le message d'origine s'il est lisible ; sinon il part dans la console et la phrase adaptée le remplace. */
export function readableMessage(scope: string, status: number | null, message: string): string {
  if (message && !isDeveloperText(message)) return message;
  logHidden(scope, message || (status !== null ? `Erreur ${status}` : ""));
  return problemText(status, message);
}
