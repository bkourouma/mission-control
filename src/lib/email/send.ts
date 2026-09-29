import { prisma } from "@/lib/db";
import { createProviderFor, readSettings, smtpConfigFor } from "@/lib/email/accounts";
import { buildMime, buildReplyText, quoteOriginal } from "@/lib/email/compose";
import { describeMailError } from "@/lib/email/errors";
import { GmailProvider } from "@/lib/email/gmail";
import { ImapProvider } from "@/lib/email/imap";
import { sendViaSmtp } from "@/lib/email/smtp";
import { HttpError, notFound } from "@/lib/http";
import type { ReplyInput } from "@/lib/schemas";

export interface SendResult {
  ok: true;
  /** Compte de démonstration : rien n'a réellement été envoyé. */
  simulated: boolean;
  /** Une copie a été rangée dans le dossier « Envoyés » (IMAP). Gmail le fait tout seul. */
  savedToSent: boolean;
}

/**
 * Envoie une réponse à un email.
 *  - Gmail : API Gmail (`gmail.send`), rattachée au fil de conversation ; Gmail range le message dans « Envoyés ».
 *  - IMAP  : serveur SMTP du compte, puis copie dans le dossier « Envoyés » si le fournisseur ne le fait pas lui-même.
 * La signature est déjà dans `input.text` (préremplie dans le compositeur, donc modifiable par l'utilisateur).
 */
export async function sendReply(emailId: string, input: ReplyInput): Promise<SendResult> {
  const email = await prisma.email.findUnique({ where: { id: emailId }, include: { account: true } });
  if (!email) throw notFound("Email");
  const { account } = email;

  const quote = input.includeQuote
    ? quoteOriginal({ fromName: email.fromName, fromAddress: email.fromAddress, receivedAt: email.receivedAt, bodyText: email.bodyText ?? email.snippet })
    : undefined;
  const raw = await buildMime({
    from: { name: account.senderName ?? undefined, address: account.email },
    to: input.to,
    cc: input.cc,
    subject: input.subject,
    text: buildReplyText(input.text, quote),
    inReplyTo: email.messageId ?? undefined,
  });

  let simulated = false;
  let savedToSent = false;
  const provider = createProviderFor(account);

  try {
    if (readSettings(account).demo) {
      simulated = true;
    } else if (provider instanceof GmailProvider) {
      await provider.sendRaw(raw, email.threadId ?? undefined);
      savedToSent = true; // Gmail l'enregistre dans « Envoyés »
    } else if (provider instanceof ImapProvider) {
      const smtp = smtpConfigFor(account);
      if (!smtp) throw new HttpError(400, "Aucun serveur d'envoi (SMTP) n'est configuré pour ce compte. Ajoute-le dans Comptes → Réglages.");
      await sendViaSmtp(smtp.server, smtp.username, smtp.password, raw, { from: account.email, to: [...input.to, ...input.cc] });
      if (smtp.saveToSent) {
        // Le message est parti : un échec de rangement ne doit pas faire croire que l'envoi a échoué.
        savedToSent = await provider.saveToSent(raw).catch(() => false);
      }
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `Envoi impossible : ${describeMailError(err)}`);
  }

  if (input.markWaiting && email.workflow !== "WAITING") {
    await prisma.email.update({ where: { id: email.id }, data: { workflow: "WAITING" } });
  }
  return { ok: true, simulated, savedToSent };
}
