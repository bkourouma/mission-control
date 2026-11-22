import type { Account } from "@/generated/prisma/client";
import { createProviderFor } from "@/lib/email/accounts";
import { withReadableCredentials, type CredentialsConsequence } from "@/lib/email/credentials";
import type { MailProvider } from "@/lib/email/types";

/**
 * Connecteur du compte pour une action de l'utilisateur. S'il ne peut pas être construit (identifiants illisibles),
 * aucun serveur n'a été contacté : HttpError 409 au texte fixe (voir credentials.ts), jamais un faux « refus » 502 ni un 500.
 * Les comptes de démonstration n'ont rien à déchiffrer : leur connecteur inerte se construit toujours.
 */
export function providerFor(account: Account, consequence?: CredentialsConsequence): MailProvider {
  return withReadableCredentials(account, () => createProviderFor(account), consequence);
}
