import { randomUUID } from "node:crypto";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import MailComposer from "nodemailer/lib/mail-composer";

export { replySubject, withSignature } from "@/lib/email/reply-text";

/** Composition d'une réponse : fonctions pures (sujet, citation, MIME) — testables sans réseau. */

/** Pièce jointe d'un message sortant (contenu en mémoire : un PDF de rapport, par exemple). */
export interface OutgoingAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface OutgoingMessage {
  from: { name?: string; address: string };
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  /** Message-ID du message auquel on répond (fil de conversation). */
  inReplyTo?: string;
  references?: string[];
  attachments?: OutgoingAttachment[];
}

/** Taille totale des pièces jointes d'un message (octets) : au-delà, la plupart des serveurs refusent le message. */
export const MAX_ATTACHMENTS_BYTES = 20 * 1024 * 1024;
const MAX_FILENAME_CHARS = 120;

/** Nom de fichier sûr : sans séparateur de chemin, sans caractère de contrôle ni guillemet, 120 caractères au plus, jamais vide. */
export function safeAttachmentName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  if (!cleaned || /^\.+$/.test(cleaned)) return "piece-jointe";
  if (cleaned.length <= MAX_FILENAME_CHARS) return cleaned;
  const dot = cleaned.lastIndexOf(".");
  const ext = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : "";
  return `${cleaned.slice(0, MAX_FILENAME_CHARS - ext.length)}${ext}`;
}

const MAX_QUOTE_LINES = 60;
const MAX_QUOTE_CHARS = 4000;

/** Citation du message d'origine, façon messagerie : « Le … , Nom <adresse> a écrit : » puis le texte préfixé par « > ». */
export function quoteOriginal(o: { fromName?: string | null; fromAddress: string; receivedAt: Date; bodyText: string }): string {
  const who = o.fromName ? `${o.fromName} <${o.fromAddress}>` : o.fromAddress;
  const header = `Le ${format(o.receivedAt, "d MMMM yyyy 'à' HH:mm", { locale: fr })}, ${who} a écrit :`;
  const body = o.bodyText.replace(/\r\n?/g, "\n").trim().slice(0, MAX_QUOTE_CHARS);
  const lines = body.split("\n").slice(0, MAX_QUOTE_LINES);
  const truncated = body.split("\n").length > MAX_QUOTE_LINES || o.bodyText.trim().length > MAX_QUOTE_CHARS;
  return `${header}\n${lines.map((l) => (l ? `> ${l}` : ">")).join("\n")}${truncated ? "\n> […]" : ""}`;
}

/** Texte final : ce que l'utilisateur a écrit (signature comprise), puis la citation si demandée. */
export function buildReplyText(userText: string, quote?: string): string {
  const body = userText.replace(/\r\n?/g, "\n").trimEnd();
  return quote ? `${body}\n\n${quote}\n` : `${body}\n`;
}

export async function buildMime(msg: OutgoingMessage): Promise<Buffer> {
  const attachments = msg.attachments ?? [];
  const total = attachments.reduce((sum, a) => sum + a.content.byteLength, 0);
  if (total > MAX_ATTACHMENTS_BYTES) throw new Error("Les pièces jointes dépassent 20 Mo : le message ne peut pas être envoyé.");
  const domain = msg.from.address.split("@")[1] ?? "localhost";
  const refs = [...(msg.references ?? []), ...(msg.inReplyTo && !msg.references?.includes(msg.inReplyTo) ? [msg.inReplyTo] : [])];
  return new MailComposer({
    from: msg.from.name ? { name: msg.from.name, address: msg.from.address } : msg.from.address,
    to: msg.to,
    cc: msg.cc?.length ? msg.cc : undefined,
    subject: msg.subject,
    text: msg.text,
    date: new Date(),
    messageId: `<${randomUUID()}@${domain}>`,
    inReplyTo: msg.inReplyTo,
    references: refs.length ? refs : undefined,
    attachments: attachments.length
      ? attachments.map((a) => ({ filename: safeAttachmentName(a.filename), content: a.content, contentType: a.contentType }))
      : undefined,
  })
    .compile()
    .build();
}
