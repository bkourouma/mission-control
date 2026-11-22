import { prisma } from "@/lib/db";
import { readSettings, smtpConfigFor } from "@/lib/email/accounts";
import { buildMime, buildReplyText, quoteOriginal, type OutgoingAttachment } from "@/lib/email/compose";
import { withReadableCredentials } from "@/lib/email/credentials";
import { describeMailError } from "@/lib/email/errors";
import { GmailProvider } from "@/lib/email/gmail";
import { ImapProvider } from "@/lib/email/imap";
import { providerFor } from "@/lib/email/provider";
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

type Account = NonNullable<Awaited<ReturnType<typeof prisma.account.findUnique>>>;

/**
 * Transport commun : remet un message MIME déjà construit au fournisseur du compte (démo, Gmail ou SMTP).
 * `to` = tous les destinataires de l'enveloppe (à + cc). Les erreurs de transport sortent en HttpError 502 sans secret ;
 * des identifiants illisibles ici, en HttpError 409 au texte fixe (aucun serveur contacté).
 */
async function transmit(account: Account, raw: Buffer, opts: { to: string[]; threadId?: string }): Promise<{ simulated: boolean; savedToSent: boolean }> {
  let simulated = false;
  let savedToSent = false;
  // Identifiants illisibles ici : 409 au texte fixe, AVANT tout envoi et toute écriture (pas un 500 ni un faux refus 502).
  const provider = providerFor(account, "rien n'a été envoyé");

  try {
    if (readSettings(account).demo) {
      simulated = true;
    } else if (provider instanceof GmailProvider) {
      await provider.sendRaw(raw, opts.threadId);
      savedToSent = true; // Gmail l'enregistre dans « Envoyés »
    } else if (provider instanceof ImapProvider) {
      const smtp = withReadableCredentials(account, () => smtpConfigFor(account), "rien n'a été envoyé");
      if (!smtp) throw new HttpError(400, "Aucun serveur d'envoi (SMTP) n'est configuré pour ce compte. Ajoutez-le dans Comptes → Réglages.");
      await sendViaSmtp(smtp.server, smtp.username, smtp.password, raw, { from: account.email, to: opts.to });
      if (smtp.saveToSent) {
        // Le message est parti : un échec de rangement ne doit pas faire croire que l'envoi a échoué.
        savedToSent = await provider.saveToSent(raw).catch(() => false);
      }
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `Envoi impossible : ${describeMailError(err)}`);
  }
  return { simulated, savedToSent };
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

  const { simulated, savedToSent } = await transmit(account, raw, { to: [...input.to, ...input.cc], threadId: email.threadId ?? undefined });

  if (input.markWaiting && email.workflow !== "WAITING") {
    await prisma.email.update({ where: { id: email.id }, data: { workflow: "WAITING" } });
  }
  return { ok: true, simulated, savedToSent };
}

/** Forme d'adresse acceptée : sans espace, guillemet, chevron ni séparateur ; un @ et un domaine avec un point. */
const SIMPLE_EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export interface SendFromAccountInput {
  accountId: string;
  to: string[];
  subject: string;
  text: string;
  attachments?: OutgoingAttachment[];
}

/**
 * Envoie un nouveau message (pas une réponse) depuis un compte choisi, avec d'éventuelles pièces jointes : rapports SEO en PDF.
 * Même transport que `sendReply` : Gmail par l'API, IMAP par le serveur SMTP du compte, aucun envoi pour un compte de démonstration.
 */
export async function sendFromAccount(input: SendFromAccountInput): Promise<SendResult> {
  // Défense en profondeur : aucun saut de ligne (injection d'en-têtes) et une forme d'adresse simple, même si l'appelant a déjà validé.
  if (input.to.some((a) => /[\r\n]/.test(a))) throw new HttpError(400, "Une adresse de destinataire est invalide.");
  const to = [...new Set(input.to.map((a) => a.trim()).filter(Boolean))];
  if (to.length === 0) throw new HttpError(400, "Aucun destinataire pour ce message.");
  if (to.some((a) => !SIMPLE_EMAIL.test(a))) throw new HttpError(400, "Une adresse de destinataire est invalide.");
  const account = await prisma.account.findUnique({ where: { id: input.accountId } });
  if (!account) throw notFound("Compte e-mail");

  let raw: Buffer;
  try {
    raw = await buildMime({
      from: { name: account.senderName ?? undefined, address: account.email },
      to,
      subject: input.subject,
      text: input.text.endsWith("\n") ? input.text : `${input.text}\n`,
      attachments: input.attachments,
    });
  } catch (err) {
    throw new HttpError(400, err instanceof Error ? err.message : "Le message n'a pas pu être composé.");
  }
  const { simulated, savedToSent } = await transmit(account, raw, { to });
  return { ok: true, simulated, savedToSent };
}
