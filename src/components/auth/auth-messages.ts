// Messages affichés sur les écrans de connexion, au vouvoiement. Le texte renvoyé par le serveur n'est jamais affiché tel quel :
// certains sont au tutoiement ou techniques (nom de variable d'environnement). Seuls le code HTTP, le délai d'un 429
// et un mot clé qui distingue les différents 400 servent.

export type Failure = { title: string; hint: string };

export const LOGIN_OFFLINE: Failure = { title: "Impossible de joindre le serveur", hint: "Vérifiez votre connexion internet, puis réessayez." };

export const SETUP_OFFLINE = "Impossible de joindre le serveur. Vérifiez votre connexion internet, puis réessayez.";

/** Délai annoncé par le serveur dans « Trop d'essais. Réessaie dans N min. ». */
const waitMinutes = (message: string | undefined) => message?.match(/(\d+) min/)?.[1];

/** 403 (origine refusée : proxy inverse mal réglé) ou 400 « Aucun mot de passe n'est configuré » : seul le gestionnaire du serveur peut agir. */
const isMisconfigured = (status: number, message: string | undefined) => status === 403 || (status === 400 && !!message?.includes("configuré"));

const MISCONFIGURED_TITLE = "L'application est mal réglée.";
const misconfiguredHint = (status: number) => `Prévenez la personne qui gère le serveur (erreur ${status}).`;

const UNAVAILABLE_TITLE = "Le service est momentanément indisponible.";
const UNAVAILABLE_HINT = "Patientez une minute, puis réessayez. Si cela persiste, prévenez la personne qui gère le serveur (erreur 503).";

/** Code imprévu : aucun conseil qui pourrait être faux, seulement le code à transmettre. */
const unexpectedHint = (status: number) => `Si cela persiste, prévenez la personne qui gère le serveur (erreur ${status}).`;

/** Échec de /api/auth/login : ce qui s'est passé et quoi faire. */
export function loginFailure(status: number, message: string | undefined, onCodeStep: boolean): Failure {
  // Un seul titre quelle que soit la cause du refus (voulu par le serveur) ; seul le conseil suit l'étape.
  if (status === 401) {
    return {
      title: "Identifiants invalides.",
      hint: onCodeStep ? "Saisissez le code affiché en ce moment dans votre application, ou un de vos codes de secours." : "Vérifiez votre mot de passe, puis réessayez.",
    };
  }
  if (status === 429) {
    const wait = waitMinutes(message);
    return { title: "Trop d'essais", hint: wait ? `Réessayez dans ${wait} min.` : "Patientez quelques minutes, puis réessayez." };
  }
  if (isMisconfigured(status, message)) return { title: MISCONFIGURED_TITLE, hint: misconfiguredHint(status) };
  if (status === 503) return { title: UNAVAILABLE_TITLE, hint: UNAVAILABLE_HINT };
  return { title: "La connexion n'a pas abouti", hint: unexpectedHint(status) };
}

/** Échec de /api/auth/2fa/begin (préparation du QR code) : mal réglée, indisponible ou code imprévu. */
export function setupFailure(status: number, message: string | undefined): string {
  if (isMisconfigured(status, message)) return `${MISCONFIGURED_TITLE} ${misconfiguredHint(status)}`;
  if (status === 503) return `${UNAVAILABLE_TITLE} ${UNAVAILABLE_HINT}`;
  // Réponse acceptée mais sans QR code : pas de code d'erreur à donner.
  if (status < 400) return "Impossible de préparer l'activation. Réessayez dans un instant.";
  return `Impossible de préparer l'activation. ${unexpectedHint(status)}`;
}

/** Échec de /api/auth/2fa/confirm : code refusé, session expirée, blocage ou panne. */
export function confirmFailure(status: number, message: string | undefined): string {
  // Les 400 « Code incorrect… » et « Saisis le code à 6 chiffres. » parlent du code ; les autres 400 non.
  if (status === 400 && message?.toLowerCase().includes("code")) return "Code incorrect. Vérifiez l'heure de votre téléphone, puis saisissez le code affiché en ce moment.";
  if (status === 401) return "Votre session a expiré. Reconnectez-vous pour reprendre l'activation.";
  if (status === 429) {
    const wait = waitMinutes(message);
    return wait ? `Trop d'essais. Réessayez dans ${wait} min.` : "Trop d'essais. Patientez quelques minutes, puis réessayez.";
  }
  if (isMisconfigured(status, message)) return `${MISCONFIGURED_TITLE} ${misconfiguredHint(status)}`;
  if (status === 503) return `${UNAVAILABLE_TITLE} ${UNAVAILABLE_HINT}`;
  // Réponse acceptée mais sans codes de secours : pas de code d'erreur à donner.
  if (status < 400) return "L'activation n'a pas abouti. Réessayez dans un instant.";
  return `L'activation n'a pas abouti. ${unexpectedHint(status)}`;
}
