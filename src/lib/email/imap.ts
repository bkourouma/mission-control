import { ImapFlow, type FetchMessageObject, type MailboxObject, type MessageStructureObject } from "imapflow";
import { simpleParser } from "mailparser";
import { MailAuthError, MAX_ATTACHMENT_BYTES } from "@/lib/email/types";
import type {
  AttachmentMeta,
  FlagUpdate,
  MailProvider,
  NormalizedMessage,
  ServerSettings,
  SyncContext,
  SyncOutcome,
} from "@/lib/email/types";
import { isAuthFailure } from "@/lib/email/errors";
import { sanitizeEmailHtml } from "@/lib/email/html";
import { htmlToText, MAX_BODY_CHARS, normalizeWhitespace, truncate } from "@/lib/email/text";

const INBOX = "INBOX";
/** On ne télécharge que le début du message : suffisant pour le texte, évite les pièces jointes lourdes. */
const MAX_SOURCE_BYTES = 150_000;

export interface ImapConnection {
  server: ServerSettings;
  username: string;
  password: string;
}

interface ImapCursor {
  uidValidity: string;
  lastUid: number;
}

export function createImapClient(conn: ImapConnection, opts: { autoIdleDelayMs?: number } = {}): ImapFlow {
  const client = new ImapFlow({
    ...(opts.autoIdleDelayMs !== undefined ? { autoIdleDelay: opts.autoIdleDelayMs } : {}),
    host: conn.server.host,
    port: conn.server.port,
    secure: conn.server.secure,
    auth: { user: conn.username, pass: conn.password },
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 5 * 60_000,
  });
  // Sans écouteur, une erreur de socket ferait tomber tout le processus.
  client.on("error", () => {});
  return client;
}

/** Ouvre une connexion, exécute `fn`, referme toujours proprement. */
async function withClient<T>(conn: ImapConnection, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = createImapClient(conn);
  try {
    await client.connect();
    return await fn(client);
  } catch (err) {
    if (isAuthFailure(err)) throw new MailAuthError((err as Error).message);
    throw err;
  } finally {
    try {
      await client.logout();
    } catch {
      client.close();
    }
  }
}

/** Vérifie identifiants + serveur, sans rien synchroniser. Renvoie le nombre de non-lus. */
export async function testImapConnection(conn: ImapConnection): Promise<{ unseen: number }> {
  return withClient(conn, async (client) => {
    const status = await client.status(INBOX, { unseen: true });
    return { unseen: status ? (status.unseen ?? 0) : 0 };
  });
}

const parseCursor = (raw: string | null): ImapCursor | null => {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Partial<ImapCursor>;
    return typeof c.uidValidity === "string" && typeof c.lastUid === "number" ? (c as ImapCursor) : null;
  } catch {
    return null;
  }
};

/**
 * Liste d'UID → « jeu de séquences » IMAP compact : [1,2,3,7,9,10] → "1:3,7,9:10".
 * (Sans cela, 2000 UID feraient une commande de plus de 10 Ko que certains serveurs refusent.)
 */
export function toUidSet(uids: readonly number[]): string {
  const sorted = [...new Set(uids)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i]}:${sorted[j]}` : String(sorted[i]));
    i = j + 1;
  }
  return parts.join(",");
}

/** Parcourt l'arbre MIME et liste les pièces jointes (parties « attachment », ou fichiers nommés non textuels). */
export function collectAttachments(node?: MessageStructureObject, out: AttachmentMeta[] = []): AttachmentMeta[] {
  if (!node) return out;
  const filename = node.dispositionParameters?.filename ?? node.parameters?.name;
  const disposition = node.disposition?.toLowerCase();
  const isAttachment = disposition === "attachment" || (!!filename && disposition === "inline" && !node.type.startsWith("text/"));
  if (isAttachment && node.part && !node.childNodes?.length) {
    out.push({ id: node.part, filename: filename ?? "pièce-jointe", mimeType: node.type, size: node.size ?? 0 });
  }
  for (const child of node.childNodes ?? []) collectAttachments(child, out);
  return out;
}

async function normalize(msg: FetchMessageObject): Promise<NormalizedMessage> {
  const parsed = msg.source ? await simpleParser(msg.source) : null;
  const env = msg.envelope;
  const from = env?.from?.[0] ?? parsed?.from?.value?.[0];

  const rawText =
    parsed?.text?.trim() || (typeof parsed?.html === "string" ? htmlToText(parsed.html) : "") || "";
  const bodyText = normalizeWhitespace(rawText).slice(0, MAX_BODY_CHARS);
  const attachments = collectAttachments(msg.bodyStructure);

  const headers = parsed?.headers;
  const precedence = String(headers?.get("precedence") ?? "").toLowerCase();
  const autoSubmitted = String(headers?.get("auto-submitted") ?? "no").toLowerCase();
  const isBulk =
    // mailparser range tous les en-têtes List-* (List-Unsubscribe, List-Id…) sous la clé unique « list ».
    !!headers?.has("list") ||
    ["bulk", "list", "junk"].includes(precedence) ||
    (autoSubmitted !== "no" && autoSubmitted !== "");

  const flags = msg.flags ?? new Set<string>();
  const internal = msg.internalDate ? new Date(msg.internalDate) : null;
  const envDate = env?.date ? new Date(env.date) : null;

  return {
    remoteId: String(msg.uid),
    folder: INBOX,
    threadId: msg.threadId,
    messageId: env?.messageId,
    fromName: from?.name || undefined,
    fromAddress: (from?.address ?? "inconnu").toLowerCase(),
    to: (env?.to ?? []).map((a) => a.address).filter((a): a is string => !!a),
    subject: (env?.subject ?? parsed?.subject ?? "").trim() || "(sans objet)",
    snippet: truncate(bodyText.replace(/\s+/g, " "), 200),
    bodyText,
    bodyHtml: sanitizeEmailHtml(parsed?.html),
    hasAttachments: attachments.length > 0,
    attachments,
    labels: [],
    receivedAt: internal && !isNaN(+internal) ? internal : envDate && !isNaN(+envDate) ? envDate : new Date(),
    isRead: flags.has("\\Seen"),
    isStarred: flags.has("\\Flagged"),
    isBulk,
  };
}

export class ImapProvider implements MailProvider {
  constructor(private readonly conn: ImapConnection) {}

  async sync(ctx: SyncContext): Promise<SyncOutcome> {
    return withClient(this.conn, async (client) => {
      // STATUS doit être demandé avant de sélectionner la boîte : compteur de non-lus autoritatif.
      const status = await client.status(INBOX, { unseen: true, uidNext: true });
      const unreadCount = status ? (status.unseen ?? 0) : 0;
      const uidNext = status ? (status.uidNext ?? 1) : 1;

      const lock = await client.getMailboxLock(INBOX, { readOnly: true });
      try {
        const mailbox = client.mailbox as MailboxObject;
        const uidValidity = String(mailbox.uidValidity);
        const previous = parseCursor(ctx.cursor);
        // UIDVALIDITY change = le serveur a renuméroté la boîte : nos UID en base ne veulent plus rien dire.
        const invalidated = !!previous && previous.uidValidity !== uidValidity;
        const initial = !previous || invalidated;
        const lastUid = initial ? 0 : previous.lastUid;

        // 1) Nouveaux messages.
        let candidates: number[] = [];
        if (initial) {
          const since = new Date(Date.now() - ctx.initialDays * 86_400_000);
          candidates = (await client.search({ since }, { uid: true })) || [];
        } else {
          candidates = ((await client.search({ uid: `${lastUid + 1}:*` }, { uid: true })) || []).filter(
            (u) => u > lastUid,
          );
        }
        const wanted = candidates.sort((a, b) => a - b).slice(-ctx.initialMax);

        const upserts: NormalizedMessage[] = [];
        if (wanted.length) {
          // a) Métadonnées légères de tous les messages voulus (une seule commande).
          const meta = new Map<number, FetchMessageObject>();
          const metaQuery = { uid: true, flags: true, envelope: true, internalDate: true, bodyStructure: true, size: true };
          for await (const msg of client.fetch(toUidSet(wanted), metaQuery, { uid: true })) meta.set(msg.uid, msg);

          // b) Contenu : messages « normaux » en un seul lot ; seuls les gros (pièces jointes) sont tronqués, un par un.
          const sources = new Map<number, Buffer>();
          const small = wanted.filter((uid) => (meta.get(uid)?.size ?? 0) <= MAX_SOURCE_BYTES);
          const large = wanted.filter((uid) => (meta.get(uid)?.size ?? 0) > MAX_SOURCE_BYTES);
          if (small.length) {
            for await (const msg of client.fetch(toUidSet(small), { uid: true, source: true }, { uid: true })) {
              if (msg.source?.length) sources.set(msg.uid, msg.source);
            }
          }
          for (const uid of large) {
            for await (const msg of client.fetch(String(uid), { uid: true, source: { maxLength: MAX_SOURCE_BYTES } }, { uid: true })) {
              if (msg.source?.length) sources.set(msg.uid, msg.source);
            }
          }

          for (const uid of wanted) {
            const msg = meta.get(uid);
            if (!msg) continue;
            try {
              upserts.push(await normalize({ ...msg, source: sources.get(uid) }));
            } catch {
              // un message illisible ne doit pas bloquer les autres
            }
          }
        }

        // 2) Messages connus : lus ailleurs ? supprimés / déplacés ?
        const flagUpdates: FlagUpdate[] = [];
        const removedRemoteIds: string[] = [];
        if (invalidated) {
          removedRemoteIds.push(...ctx.known.map((k) => k.remoteId));
        } else if (ctx.known.length) {
          const minKnown = Math.min(...ctx.known.map((k) => Number(k.remoteId)));
          const onServer = new Map<number, { read: boolean; starred: boolean }>();
          for await (const msg of client.fetch(`${minKnown}:*`, { uid: true, flags: true }, { uid: true })) {
            onServer.set(msg.uid, { read: !!msg.flags?.has("\\Seen"), starred: !!msg.flags?.has("\\Flagged") });
          }
          for (const k of ctx.known) {
            const s = onServer.get(Number(k.remoteId));
            if (!s) removedRemoteIds.push(k.remoteId);
            else if (s.read !== k.isRead || s.starred !== k.isStarred) {
              flagUpdates.push({ remoteId: k.remoteId, isRead: s.read, isStarred: s.starred });
            }
          }
        }

        const maxFetched = wanted.length ? wanted[wanted.length - 1] : 0;
        const cursor: ImapCursor = {
          uidValidity,
          lastUid: Math.max(lastUid, maxFetched, uidNext - 1),
        };
        return { upserts, flagUpdates, removedRemoteIds, cursor: JSON.stringify(cursor), unreadCount };
      } finally {
        lock.release();
      }
    });
  }

  async setRead(remoteId: string, read: boolean): Promise<void> {
    await withClient(this.conn, async (client) => {
      const lock = await client.getMailboxLock(INBOX);
      try {
        if (read) await client.messageFlagsAdd(remoteId, ["\\Seen"], { uid: true });
        else await client.messageFlagsRemove(remoteId, ["\\Seen"], { uid: true });
      } finally {
        lock.release();
      }
    });
  }

  async downloadAttachment(remoteId: string, attachment: AttachmentMeta): Promise<Buffer> {
    if (attachment.size > MAX_ATTACHMENT_BYTES) throw new Error("Pièce jointe trop volumineuse pour être téléchargée ici.");
    return withClient(this.conn, async (client) => {
      const lock = await client.getMailboxLock(INBOX, { readOnly: true });
      try {
        const { content } = await client.download(remoteId, attachment.id, { uid: true });
        if (!content) throw new Error("Pièce jointe introuvable sur le serveur.");
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of content) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > MAX_ATTACHMENT_BYTES) throw new Error("Pièce jointe trop volumineuse pour être téléchargée ici.");
          chunks.push(buf);
        }
        return Buffer.concat(chunks);
      } finally {
        lock.release();
      }
    });
  }

  /** Range une copie du message envoyé dans le dossier « Envoyés » (\\Sent) s'il existe. Renvoie false sinon. */
  async saveToSent(raw: Buffer): Promise<boolean> {
    return withClient(this.conn, async (client) => {
      const sent = (await client.list()).find((b) => b.specialUse === "\\Sent");
      if (!sent) return false;
      await client.append(sent.path, raw, ["\\Seen"]);
      return true;
    });
  }

  /**
   * Archive = déplace dans le dossier marqué « \Archive » (ou « \All » chez Gmail) s'il existe.
   * Sinon aucun changement côté serveur : le message est seulement masqué dans Mission Control.
   */
  async archive(remoteId: string): Promise<void> {
    await withClient(this.conn, async (client) => {
      const boxes = await client.list();
      const target = boxes.find((b) => b.specialUse === "\\Archive") ?? boxes.find((b) => b.specialUse === "\\All");
      if (!target) return;
      const lock = await client.getMailboxLock(INBOX);
      try {
        await client.messageMove(remoteId, target.path, { uid: true });
      } finally {
        lock.release();
      }
    });
  }
}

/**
 * Écoute la boîte de réception en temps réel (IMAP IDLE : le serveur nous « pousse » l'événement).
 * `onActivity` est appelé à chaque arrivée / suppression / changement de statut. Le worker se charge
 * de reconnecter en cas de coupure (`onClose`).
 */
export async function watchInbox(
  conn: ImapConnection,
  handlers: { onActivity: () => void; onClose: (err?: unknown) => void },
): Promise<{ close: () => Promise<void> }> {
  // Cette connexion n'émet plus aucune commande après l'ouverture : elle peut passer en IDLE presque aussitôt
  // (par défaut imapflow attend 15 s d'inactivité, pendant lesquelles le serveur ne peut rien nous pousser).
  const client = createImapClient(conn, { autoIdleDelayMs: 1000 });
  let closed = false;
  const notifyClose = (err?: unknown) => {
    if (closed) return;
    closed = true;
    handlers.onClose(err);
  };
  client.on("error", (err: unknown) => notifyClose(err));
  client.on("close", () => notifyClose());
  try {
    await client.connect();
    await client.mailboxOpen(INBOX, { readOnly: true }); // imapflow passe ensuite automatiquement en IDLE
  } catch (err) {
    closed = true;
    client.close();
    throw err;
  }
  client.on("exists", handlers.onActivity);
  client.on("expunge", handlers.onActivity);
  client.on("flags", handlers.onActivity);
  return {
    close: async () => {
      closed = true;
      try {
        await client.logout();
      } catch {
        client.close();
      }
    },
  };
}
