import type { Account } from "@/generated/prisma/client";
import { HttpError } from "@/lib/http";

/**
 * Identifiants d'un compte mail illisibles ICI (ENCRYPTION_KEY différente de celle qui les a chiffrés, données
 * corrompues…) : c'est un échec LOCAL, aucun serveur n'a été contacté. Il est présenté à l'utilisateur par un texte FIXE
 * (409), jamais par le message brut de l'exception : une SyntaxError de JSON.parse cite un fragment du texte déchiffré,
 * donc potentiellement du secret. Ce module ne dépend d'aucun connecteur (il est importé par accounts.ts).
 */

/** Ce que l'utilisateur doit retenir : rien n'a eu lieu (« rien n'a été modifié », « rien n'a été envoyé »…). */
export type CredentialsConsequence = "rien n'a été modifié" | "rien n'a été envoyé" | "rien n'a été téléchargé" | "rien n'a été synchronisé";

export const unusableCredentialsMessage = (consequence: CredentialsConsequence = "rien n'a été modifié") =>
  `Identifiants de ce compte inutilisables ici : ils ne peuvent pas être déchiffrés avec la clé de ce serveur. Reconnectez le compte depuis la page Comptes ; ${consequence}.`;

/**
 * Réglages ou identifiants LISIBLES mais incohérents avec le type du compte : ce n'est PAS un échec de déchiffrement,
 * l'utilisateur reçoit donc un texte fixe distinct (voir `accountConfigMessage`). Levée par accounts.ts.
 */
export class AccountConfigError extends Error {
  constructor(readonly kind: "imap" | "gmail") {
    super(kind === "imap" ? "Ce compte n'est pas un compte IMAP." : "Identifiants Gmail invalides.");
    this.name = "AccountConfigError";
  }
}

/** Texte fixe présenté pour une `AccountConfigError` (aucun détail brut, aucun secret). */
export const accountConfigMessage = (kind: AccountConfigError["kind"], consequence: CredentialsConsequence = "rien n'a été modifié") =>
  kind === "imap"
    ? `Réglages de réception (IMAP) absents ou incomplets pour ce compte. Reconnectez le compte depuis la page Comptes ; ${consequence}.`
    : `Identifiants enregistrés incomplets pour ce compte Gmail (aucune autorisation Gmail). Reconnectez le compte depuis la page Comptes ; ${consequence}.`;

/** Réglage du serveur d'envoi demandé sur un compte de démonstration (ses envois sont simulés). */
export const DEMO_SMTP_MESSAGE = "Le serveur d'envoi ne se règle pas sur un compte de démonstration : ses envois sont simulés. Rien n'a été modifié.";

/**
 * Messages d'erreur écrits par le projet lui-même (src/lib/crypto.ts, src/lib/email/accounts.ts) : textes fixes, sans
 * secret, utiles au diagnostic dans les journaux. Tout autre message (SyntaxError, erreurs de bibliothèques) est masqué.
 */
const KNOWN_SAFE = [/^Déchiffrement impossible : /, /^Secret chiffré illisible /, /^ENCRYPTION_KEY (manquante|invalide)/];

/** Cause journalisable côté serveur, sans aucun fragment du secret. */
export function safeCredentialsCause(err: unknown): string {
  if (!(err instanceof Error)) return "erreur inconnue";
  const message = err.message.split("\n")[0].slice(0, 200);
  if (err instanceof AccountConfigError) return message;
  if (err.name === "Error" && KNOWN_SAFE.some((re) => re.test(message))) return message;
  return `${err.name} (détail masqué)`;
}

/**
 * Exécute une lecture des identifiants du compte (déchiffrement, construction du connecteur…). En cas d'échec : la cause
 * (sans secret) est journalisée côté serveur et l'appelant reçoit une HttpError 409 au texte fixe : « déchiffrés » pour un
 * vrai échec de lecture du secret, `accountConfigMessage` pour des réglages incohérents. Une HttpError passe telle quelle.
 */
export function withReadableCredentials<T>(account: Pick<Account, "id">, read: () => T, consequence?: CredentialsConsequence): T {
  try {
    return read();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof AccountConfigError) {
      console.error(`[mail] compte ${account.id} : réglages incohérents (${err.message}).`);
      throw new HttpError(409, accountConfigMessage(err.kind, consequence));
    }
    console.error(`[mail] compte ${account.id} : identifiants illisibles (${safeCredentialsCause(err)}).`);
    throw new HttpError(409, unusableCredentialsMessage(consequence));
  }
}
