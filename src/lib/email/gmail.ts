import { gmail as createGmail, type gmail_v1 } from "@googleapis/gmail";
import { OAuth2Client } from "google-auth-library";
import { mapLimit, withRetry } from "@/lib/async";
import { getEnv } from "@/lib/env";
import { isAuthFailure } from "@/lib/email/errors";
import {
  decodeEntities,
  decodeMimeWords,
  htmlToText,
  MAX_BODY_CHARS,
  normalizeWhitespace,
  parseAddress,
  parseAddressList,
} from "@/lib/email/text";
import { sanitizeEmailHtml } from "@/lib/email/html";
import { MailAuthError, MAX_ATTACHMENT_BYTES } from "@/lib/email/types";
import type { AttachmentMeta, FlagUpdate, MailProvider, NormalizedMessage, SyncContext, SyncOutcome } from "@/lib/email/types";

const CONCURRENCY = 3; // messages.get coûte 5 unités de quota : 3 en parallèle ménage le quota « par minute » des projets Google récents
/** Labels Gmail purement techniques : déjà représentés par isRead / isStarred / la boîte de réception. */
const HIDDEN_LABELS = new Set(["UNREAD", "INBOX", "STARRED"]);

/** modify = lire / marquer lu / archiver — send = répondre depuis le dashboard. */
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send"];
/** Cookie temporaire (10 min) qui porte le jeton anti-forgery de la connexion OAuth en cours. */
export const OAUTH_COOKIE = "mc_oauth";

export function createOAuthClient(redirectUri?: string): OAuth2Client {
  const env = getEnv();
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET manquants dans .env (voir docs/GMAIL_SETUP.md).");
  }
  return new OAuth2Client({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: redirectUri ?? `${env.APP_URL}/api/oauth/google/callback`,
  });
}

const statusOf = (err: unknown): number | undefined => {
  const e = err as { code?: number | string; status?: number; response?: { status?: number } };
  const c = Number(e?.response?.status ?? e?.status ?? e?.code);
  return Number.isFinite(c) ? c : undefined;
};
/** Gmail signale parfois un dépassement de quota par un 403 (« rateLimitExceeded ») plutôt qu'un 429. */
const isRateLimited = (err: unknown) => {
  const e = err as { message?: string; response?: { data?: { error?: { errors?: { reason?: string }[] } } } };
  const reason = e?.response?.data?.error?.errors?.[0]?.reason ?? "";
  return /ratelimitexceeded|quotaexceeded/i.test(reason) || /quota exceeded|rate limit/i.test(e?.message ?? "");
};
const isRetryable = (err: unknown) => {
  const s = statusOf(err);
  return s === 429 || (s !== undefined && s >= 500) || (s === 403 && isRateLimited(err));
};
const isNotFound = (err: unknown) => statusOf(err) === 404;

// ── Décodage d'un message Gmail (format « full ») ────────────

function decodePartData(part: gmail_v1.Schema$MessagePart): string {
  const data = part.body?.data;
  if (!data) return "";
  const charset = /charset="?([\w-]+)"?/i.exec(part.headers?.find((h) => h.name?.toLowerCase() === "content-type")?.value ?? "")?.[1];
  const bytes = Buffer.from(data, "base64url");
  try {
    return new TextDecoder((charset ?? "utf-8").toLowerCase()).decode(bytes);
  } catch {
    return bytes.toString("utf8");
  }
}

interface Collected {
  plain: string[];
  html: string[];
  attachments: AttachmentMeta[];
}

function collectParts(part: gmail_v1.Schema$MessagePart | undefined, out: Collected): Collected {
  if (!part) return out;
  if (part.filename) {
    // Pièce jointe (ou image incorporée) : on ne garde que ses métadonnées.
    if (part.body?.attachmentId) {
      out.attachments.push({ id: part.body.attachmentId, filename: part.filename, mimeType: part.mimeType ?? "application/octet-stream", size: part.body.size ?? 0 });
    }
  } else if (part.mimeType === "text/plain") out.plain.push(decodePartData(part));
  else if (part.mimeType === "text/html") out.html.push(decodePartData(part));
  for (const child of part.parts ?? []) collectParts(child, out);
  return out;
}

export function normalizeGmailMessage(m: gmail_v1.Schema$Message): NormalizedMessage | null {
  if (!m.id) return null;
  const headers = new Map<string, string>();
  for (const h of m.payload?.headers ?? []) if (h.name) headers.set(h.name.toLowerCase(), h.value ?? "");

  const parts = collectParts(m.payload ?? undefined, { plain: [], html: [], attachments: [] });
  const htmlSource = parts.html.join("\n");
  const rawBody = parts.plain.join("\n").trim() || htmlToText(htmlSource);
  const bodyText = normalizeWhitespace(rawBody).slice(0, MAX_BODY_CHARS);

  const labelIds = m.labelIds ?? [];
  const from = parseAddress(headers.get("from"));
  const precedence = (headers.get("precedence") ?? "").toLowerCase();
  const autoSubmitted = (headers.get("auto-submitted") ?? "no").toLowerCase();

  return {
    remoteId: m.id,
    folder: "INBOX",
    threadId: m.threadId ?? undefined,
    messageId: headers.get("message-id"),
    fromName: from?.name,
    fromAddress: from?.address ?? "inconnu",
    to: parseAddressList(headers.get("to")),
    subject: decodeMimeWords(headers.get("subject") ?? "").trim() || "(sans objet)",
    snippet: decodeEntities(m.snippet ?? "").trim(),
    bodyText,
    bodyHtml: sanitizeEmailHtml(htmlSource),
    hasAttachments: parts.attachments.length > 0,
    attachments: parts.attachments,
    labels: labelIds.filter((l) => !HIDDEN_LABELS.has(l)),
    receivedAt: m.internalDate ? new Date(Number(m.internalDate)) : new Date(),
    isRead: !labelIds.includes("UNREAD"),
    isStarred: labelIds.includes("STARRED"),
    isBulk:
      headers.has("list-unsubscribe") ||
      ["bulk", "list", "junk"].includes(precedence) ||
      (autoSubmitted !== "no" && autoSubmitted !== ""),
  };
}

// ── Connecteur ───────────────────────────────────────────────

export class GmailProvider implements MailProvider {
  private readonly api: gmail_v1.Gmail;

  /** `api` n'est fourni que par les tests (fausse API Gmail) ; en production il est construit depuis le refresh token. */
  constructor(refreshToken: string, api?: gmail_v1.Gmail) {
    if (api) {
      this.api = api;
      return;
    }
    const auth = createOAuthClient();
    auth.setCredentials({ refresh_token: refreshToken });
    this.api = createGmail({ version: "v1", auth });
  }

  /** Enveloppe chaque appel API : réessais sur quota, et échec d'autorisation → MailAuthError. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      // Le quota Gmail se compte « par minute » : on laisse jusqu'à ~1 min de recul avant d'abandonner.
      return await withRetry(fn, isRetryable, { attempts: 6, baseDelayMs: 2000 });
    } catch (err) {
      if (statusOf(err) === 401 || isAuthFailure(err)) throw new MailAuthError((err as Error).message);
      throw err;
    }
  }

  private async fetchFull(id: string): Promise<NormalizedMessage | null> {
    try {
      const res = await this.call(() => this.api.users.messages.get({ userId: "me", id, format: "full" }));
      // On ne garde que ce qui est dans la boîte de réception (pas les brouillons / envoyés / corbeille).
      if (!res.data.labelIds?.includes("INBOX")) return null;
      return normalizeGmailMessage(res.data);
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  /**
   * Pour des messages déjà connus : est-ce qu'ils sont toujours dans la boîte de réception, lus, étoilés ?
   * Appel « minimal » (labels seulement) : léger.
   */
  private async reconcile(ids: string[], out: { flagUpdates: FlagUpdate[]; removed: string[] }): Promise<void> {
    await mapLimit(ids, CONCURRENCY, async (id) => {
      try {
        const res = await this.call(() => this.api.users.messages.get({ userId: "me", id, format: "minimal" }));
        const labels = res.data.labelIds ?? [];
        if (!labels.includes("INBOX")) out.removed.push(id);
        else {
          out.flagUpdates.push({
            remoteId: id,
            isRead: !labels.includes("UNREAD"),
            isStarred: labels.includes("STARRED"),
            labels: labels.filter((l) => !HIDDEN_LABELS.has(l)),
          });
        }
      } catch (err) {
        if (isNotFound(err)) out.removed.push(id);
        else throw err;
      }
    });
  }

  async sync(ctx: SyncContext): Promise<SyncOutcome> {
    const [inbox, profile] = await Promise.all([
      this.call(() => this.api.users.labels.get({ userId: "me", id: "INBOX" })),
      this.call(() => this.api.users.getProfile({ userId: "me" })),
    ]);
    const unreadCount = inbox.data.messagesUnread ?? 0;
    // Le curseur est pris AVANT de lister : ce qui arrive pendant la synchro sera rejoué la fois suivante.
    const latestHistoryId = String(profile.data.historyId ?? ctx.cursor ?? "");

    if (ctx.cursor) {
      try {
        return await this.incremental(ctx, unreadCount);
      } catch (err) {
        // 404 = l'historique demandé est trop ancien (Gmail ne le garde qu'environ une semaine) → resynchro complète.
        if (!isNotFound(err)) throw err;
      }
    }
    return this.full(ctx, latestHistoryId, unreadCount);
  }

  private async incremental(ctx: SyncContext, unreadCount: number): Promise<SyncOutcome> {
    const known = new Set(ctx.known.map((k) => k.remoteId));
    const added = new Set<string>();
    const touched = new Set<string>();
    const deleted = new Set<string>();
    let cursor = ctx.cursor as string;
    let pageToken: string | undefined;

    do {
      const res = await this.call(() =>
        this.api.users.history.list({
          userId: "me",
          startHistoryId: ctx.cursor as string,
          historyTypes: ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"],
          maxResults: 500,
          pageToken,
        }),
      );
      for (const h of res.data.history ?? []) {
        for (const x of h.messagesAdded ?? []) if (x.message?.id) added.add(x.message.id);
        for (const x of h.messagesDeleted ?? []) if (x.message?.id) deleted.add(x.message.id);
        for (const x of [...(h.labelsAdded ?? []), ...(h.labelsRemoved ?? [])]) if (x.message?.id) touched.add(x.message.id);
      }
      if (res.data.historyId) cursor = String(res.data.historyId);
      pageToken = res.data.nextPageToken ?? undefined;
    } while (pageToken);

    const removed = new Set<string>([...deleted].filter((id) => known.has(id)));
    // Nouveaux = ajoutés ou modifiés mais inconnus. Connus = simple mise à jour de statut.
    const toFetch = [...new Set([...added, ...touched])].filter((id) => !known.has(id) && !deleted.has(id));
    const toReconcile = [...touched].filter((id) => known.has(id) && !deleted.has(id));

    const fetched = await mapLimit(toFetch.slice(-ctx.initialMax), CONCURRENCY, (id) => this.fetchFull(id));
    const recon = { flagUpdates: [] as FlagUpdate[], removed: [] as string[] };
    await this.reconcile(toReconcile, recon);
    recon.removed.forEach((id) => removed.add(id));

    return {
      upserts: fetched.filter((m): m is NormalizedMessage => m !== null),
      flagUpdates: recon.flagUpdates,
      removedRemoteIds: [...removed],
      cursor,
      unreadCount,
    };
  }

  private async full(ctx: SyncContext, historyId: string, unreadCount: number): Promise<SyncOutcome> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const res = await this.call(() =>
        this.api.users.messages.list({
          userId: "me",
          labelIds: ["INBOX"],
          q: `newer_than:${ctx.initialDays}d`,
          maxResults: Math.min(500, ctx.initialMax - ids.length),
          pageToken,
        }),
      );
      for (const m of res.data.messages ?? []) if (m.id) ids.push(m.id);
      pageToken = ids.length < ctx.initialMax ? (res.data.nextPageToken ?? undefined) : undefined;
    } while (pageToken);

    const upserts = (await mapLimit(ids, CONCURRENCY, (id) => this.fetchFull(id))).filter(
      (m): m is NormalizedMessage => m !== null,
    );
    // Messages connus qui ne figurent plus dans la liste : on vérifie un par un (cas rare, après une longue coupure).
    const listed = new Set(ids);
    const recon = { flagUpdates: [] as FlagUpdate[], removed: [] as string[] };
    await this.reconcile(ctx.known.map((k) => k.remoteId).filter((id) => !listed.has(id)), recon);

    return {
      upserts,
      flagUpdates: recon.flagUpdates,
      removedRemoteIds: recon.removed,
      cursor: historyId,
      unreadCount,
    };
  }

  async setRead(remoteId: string, read: boolean): Promise<void> {
    await this.call(() =>
      this.api.users.messages.modify({
        userId: "me",
        id: remoteId,
        requestBody: read ? { removeLabelIds: ["UNREAD"] } : { addLabelIds: ["UNREAD"] },
      }),
    );
  }

  async archive(remoteId: string): Promise<void> {
    await this.call(() =>
      this.api.users.messages.modify({ userId: "me", id: remoteId, requestBody: { removeLabelIds: ["INBOX"] } }),
    );
  }

  async downloadAttachment(remoteId: string, attachment: AttachmentMeta): Promise<Buffer> {
    if (attachment.size > MAX_ATTACHMENT_BYTES) throw new Error("Pièce jointe trop volumineuse pour être téléchargée ici.");
    const res = await this.call(() =>
      this.api.users.messages.attachments.get({ userId: "me", messageId: remoteId, id: attachment.id }),
    );
    if (!res.data.data) throw new Error("Pièce jointe introuvable chez Gmail.");
    return Buffer.from(res.data.data, "base64url");
  }

  /** Envoie un message MIME complet via l'API Gmail (il est rangé automatiquement dans « Envoyés »). */
  async sendRaw(raw: Buffer, threadId?: string): Promise<void> {
    try {
      await this.call(() =>
        this.api.users.messages.send({ userId: "me", requestBody: { raw: raw.toString("base64url"), threadId } }),
      );
    } catch (err) {
      if (statusOf(err) === 403 || /insufficient/i.test((err as Error).message)) {
        throw new Error("Ce compte Gmail n'a pas encore l'autorisation d'envoyer. Clique sur « Reconnecter avec Google » dans Comptes pour l'accorder.");
      }
      throw err;
    }
  }
}

/** Adresse du compte Gmail rattaché à ce refresh token (sert à l'enregistrer lors de la connexion OAuth). */
export async function fetchGmailAddress(auth: OAuth2Client): Promise<string> {
  const api = createGmail({ version: "v1", auth });
  const res = await api.users.getProfile({ userId: "me" });
  if (!res.data.emailAddress) throw new Error("Impossible de lire l'adresse Gmail du compte.");
  return res.data.emailAddress.toLowerCase();
}
