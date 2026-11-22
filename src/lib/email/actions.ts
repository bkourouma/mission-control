import type { Account } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { createProviderFor } from "@/lib/email/accounts";
import { describeMailError } from "@/lib/email/errors";
import { accountSelect, toDetail } from "@/lib/email/queries";
import type { MailProvider } from "@/lib/email/types";
import { HttpError, notFound } from "@/lib/http";
import type { EmailDetail, EmailPatch } from "@/lib/types";

/** Exécute une action sur le serveur distant ; un refus devient une erreur 502 lisible (une HttpError passe telle quelle). */
async function onRemote(fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `Le serveur mail a refusé l'action : ${describeMailError(err)}`);
  }
}

/**
 * Connecteur du compte. S'il ne peut pas être construit (identifiants illisibles : ENCRYPTION_KEY différente de celle qui
 * les a chiffrés, données corrompues…), aucun serveur n'a été contacté : erreur locale 409 explicite, pas un « refus » 502.
 */
function providerFor(account: Account): MailProvider {
  try {
    return createProviderFor(account);
  } catch (err) {
    throw new HttpError(409, `Identifiants de ce compte inutilisables ici : ${(err as Error).message} Reconnectez le compte depuis la page Comptes ; rien n'a été modifié.`);
  }
}

/**
 * Actions de l'utilisateur sur un email.
 *  - lu / non lu et archive : d'abord côté serveur distant (Gmail / IMAP), puis en base — si le serveur
 *    refuse, rien ne change ici et l'interface l'annonce (pas de divergence silencieuse).
 *  - workflow (« nécessite action », « en attente ») : purement local à Mission Control.
 */
export async function patchEmail(id: string, patch: EmailPatch): Promise<EmailDetail> {
  const email = await prisma.email.findUnique({ where: { id }, include: { account: true } });
  if (!email) throw notFound("Email");
  // Le connecteur n'est créé qu'au moment d'un vrai appel distant (déchiffre les identifiants).
  const remote = (fn: (p: MailProvider) => Promise<void>) => onRemote(() => fn(providerFor(email.account)));

  if (patch.isRead !== undefined && patch.isRead !== email.isRead) {
    await remote((p) => p.setRead(email.remoteId, patch.isRead as boolean));
    await prisma.email.update({ where: { id }, data: { isRead: patch.isRead } });
    // Ajustement immédiat du compteur ; la prochaine synchro le recale sur la valeur du serveur.
    if (patch.isRead) {
      await prisma.account.updateMany({ where: { id: email.accountId, unreadCount: { gt: 0 } }, data: { unreadCount: { decrement: 1 } } });
    } else {
      await prisma.account.update({ where: { id: email.accountId }, data: { unreadCount: { increment: 1 } } });
    }
  }

  if (patch.archived === true && !email.isArchived) {
    await remote((p) => p.archive(email.remoteId));
    await prisma.email.update({ where: { id }, data: { isArchived: true } });
    if (!email.isRead && patch.isRead === undefined) {
      await prisma.account.updateMany({ where: { id: email.accountId, unreadCount: { gt: 0 } }, data: { unreadCount: { decrement: 1 } } });
    }
  }

  if (patch.workflow !== undefined && patch.workflow !== email.workflow) {
    await prisma.email.update({ where: { id }, data: { workflow: patch.workflow } });
  }

  const fresh = await prisma.email.findUniqueOrThrow({
    where: { id },
    include: { account: { select: accountSelect } },
  });
  return toDetail(fresh);
}
