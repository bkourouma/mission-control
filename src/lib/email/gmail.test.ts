import type { gmail_v1 } from "@googleapis/gmail";
import { describe, expect, it, vi } from "vitest";
import { GmailProvider, normalizeGmailMessage } from "@/lib/email/gmail";
import { MailAuthError, type SyncContext } from "@/lib/email/types";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

/** Fabrique un message Gmail au format « full » (arbre MIME + en-têtes). */
function msg(
  id: string,
  opts: { labels?: string[]; subject?: string; from?: string; text?: string; html?: string; attachment?: boolean; headers?: Record<string, string>; date?: number } = {},
): gmail_v1.Schema$Message {
  const parts: gmail_v1.Schema$MessagePart[] = [];
  if (opts.text !== undefined) parts.push({ mimeType: "text/plain", body: { data: b64(opts.text) } });
  if (opts.html !== undefined) parts.push({ mimeType: "text/html", body: { data: b64(opts.html) } });
  if (opts.attachment) parts.push({ mimeType: "application/pdf", filename: "devis.pdf", body: { attachmentId: "att1" } });
  return {
    id,
    threadId: `t-${id}`,
    labelIds: opts.labels ?? ["INBOX", "UNREAD"],
    snippet: "Aper&#39;çu &amp; suite",
    internalDate: String(opts.date ?? 1_780_000_000_000),
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: opts.from ?? "Marie Dupont <marie@client.com>" },
        { name: "To", value: "moi@exemple.com" },
        { name: "Subject", value: opts.subject ?? "Bonjour" },
        { name: "Message-ID", value: `<${id}@mail>` },
        ...Object.entries(opts.headers ?? {}).map(([name, value]) => ({ name, value })),
      ],
      parts,
    },
  };
}

interface FakeOpts {
  unread?: number;
  historyId?: string;
  messages?: Record<string, gmail_v1.Schema$Message>;
  listIds?: string[];
  history?: gmail_v1.Schema$History[] | "expired" | "auth-error";
  historyEnd?: string;
}

/** Fausse API Gmail : ne reproduit que les appels utilisés par le connecteur. */
function fakeApi(o: FakeOpts) {
  const notFound = () => Object.assign(new Error("Requested entity was not found."), { code: 404 });
  const get = vi.fn(async ({ id, format }: { id: string; format: string }) => {
    const m = o.messages?.[id];
    if (!m) throw notFound();
    // « minimal » ne renvoie que les labels
    return { data: format === "minimal" ? { id: m.id, labelIds: m.labelIds } : m };
  });
  const historyList = vi.fn(async () => {
    if (o.history === "expired") throw notFound();
    if (o.history === "auth-error") throw Object.assign(new Error("invalid_grant"), { code: 400 });
    return { data: { history: o.history ?? [], historyId: o.historyEnd ?? "200" } };
  });
  const api = {
    users: {
      labels: { get: vi.fn(async () => ({ data: { messagesUnread: o.unread ?? 0 } })) },
      getProfile: vi.fn(async () => ({ data: { historyId: o.historyId ?? "150", emailAddress: "moi@exemple.com" } })),
      messages: {
        list: vi.fn(async () => ({ data: { messages: (o.listIds ?? []).map((id) => ({ id })) } })),
        get,
        modify: vi.fn(async () => ({ data: {} })),
        send: vi.fn(async () => ({ data: {} })),
      },
      history: { list: historyList },
    },
  } as unknown as gmail_v1.Gmail;
  return { api, get, historyList };
}

const ctx = (over: Partial<SyncContext> = {}): SyncContext => ({ cursor: null, known: [], initialDays: 14, initialMax: 200, ...over });

describe("normalizeGmailMessage", () => {
  it("décode en-têtes MIME, extrait entités HTML et flags", () => {
    const n = normalizeGmailMessage(
      msg("a1", {
        subject: "=?UTF-8?B?w4lxdWlwZSBwcm9qZXQ=?=",
        from: "=?UTF-8?Q?Ma=C3=AFmouna_Ciss=C3=A9?= <mai@x.org>",
        text: "Salut,\nvoici le point.",
        labels: ["INBOX", "UNREAD", "STARRED", "IMPORTANT"],
      }),
    );
    expect(n).toMatchObject({
      remoteId: "a1",
      subject: "Équipe projet",
      fromName: "Maïmouna Cissé",
      fromAddress: "mai@x.org",
      to: ["moi@exemple.com"],
      isRead: false,
      isStarred: true,
      labels: ["IMPORTANT"],
      threadId: "t-a1",
    });
    expect(n?.snippet).toBe("Aper'çu & suite");
    expect(n?.bodyText).toBe("Salut,\nvoici le point.");
  });

  it("retombe sur le HTML quand il n'y a pas de texte brut, et détecte les pièces jointes", () => {
    const n = normalizeGmailMessage(msg("a2", { html: "<p>Bonjour&nbsp;<b>Awa</b></p><p>Merci</p>", attachment: true, labels: ["INBOX"] }));
    expect(n?.bodyText).toBe("Bonjour Awa\nMerci");
    expect(n?.hasAttachments).toBe(true);
    expect(n?.isRead).toBe(true);
  });

  it("repère les envois de masse (List-Unsubscribe)", () => {
    expect(normalizeGmailMessage(msg("a3", { text: "promo", headers: { "List-Unsubscribe": "<mailto:x@y>" } }))?.isBulk).toBe(true);
    expect(normalizeGmailMessage(msg("a4", { text: "salut" }))?.isBulk).toBe(false);
  });
});

describe("GmailProvider.sync — première synchro", () => {
  it("liste la boîte, ignore ce qui n'est pas en INBOX, prend le historyId d'AVANT la liste", async () => {
    const { api } = fakeApi({
      unread: 12,
      historyId: "150",
      listIds: ["m1", "m2", "m3"],
      messages: {
        m1: msg("m1", { text: "un" }),
        m2: msg("m2", { text: "deux", labels: ["SENT"] }), // pas dans la boîte de réception
        m3: msg("m3", { text: "trois", labels: ["INBOX"] }),
      },
    });
    const out = await new GmailProvider("rt", api).sync(ctx());
    expect(out.upserts.map((m) => m.remoteId)).toEqual(["m1", "m3"]);
    expect(out.unreadCount).toBe(12);
    expect(out.cursor).toBe("150");
  });
});

describe("GmailProvider.sync — incrémental", () => {
  const known = [
    { remoteId: "k1", isRead: false, isStarred: false },
    { remoteId: "k2", isRead: false, isStarred: false },
    { remoteId: "k3", isRead: true, isStarred: false },
  ];

  it("récupère les nouveaux, met à jour les statuts, retire archivés et supprimés", async () => {
    const { api, get } = fakeApi({
      unread: 3,
      historyEnd: "260",
      history: [
        { messagesAdded: [{ message: { id: "n1" } }] },
        { labelsRemoved: [{ message: { id: "k1" }, labelIds: ["UNREAD"] }] }, // lu ailleurs
        { labelsRemoved: [{ message: { id: "k2" }, labelIds: ["INBOX"] }] }, // archivé ailleurs
        { messagesDeleted: [{ message: { id: "k3" } }] }, // supprimé
      ],
      messages: {
        n1: msg("n1", { text: "nouveau" }),
        k1: msg("k1", { labels: ["INBOX", "STARRED"] }),
        k2: msg("k2", { labels: ["CATEGORY_UPDATES"] }),
      },
    });
    const out = await new GmailProvider("rt", api).sync(ctx({ cursor: "150", known }));

    expect(out.upserts.map((m) => m.remoteId)).toEqual(["n1"]);
    expect(out.flagUpdates).toEqual([{ remoteId: "k1", isRead: true, isStarred: true, labels: [] }]);
    expect(out.removedRemoteIds.sort()).toEqual(["k2", "k3"]);
    expect(out.cursor).toBe("260");
    // Économie : le message connu k1 est relu en « minimal », pas en « full »
    expect(get).toHaveBeenCalledWith(expect.objectContaining({ id: "k1", format: "minimal" }));
    expect(get).not.toHaveBeenCalledWith(expect.objectContaining({ id: "k1", format: "full" }));
  });

  it("aucun changement : ne télécharge rien et conserve un curseur valide", async () => {
    const { api, get } = fakeApi({ history: [], historyEnd: "150" });
    const out = await new GmailProvider("rt", api).sync(ctx({ cursor: "150", known }));
    expect(out).toMatchObject({ upserts: [], flagUpdates: [], removedRemoteIds: [], cursor: "150" });
    expect(get).not.toHaveBeenCalled();
  });

  it("historique expiré (404) → resynchronisation complète et vérification des messages connus", async () => {
    const { api } = fakeApi({
      history: "expired",
      historyId: "999",
      listIds: ["k1"],
      messages: { k1: msg("k1", { text: "encore là" }), k2: msg("k2", { labels: ["INBOX"] }) /* k3 a disparu */ },
    });
    const out = await new GmailProvider("rt", api).sync(ctx({ cursor: "10", known }));
    expect(out.upserts.map((m) => m.remoteId)).toEqual(["k1"]);
    expect(out.cursor).toBe("999");
    expect(out.removedRemoteIds).toEqual(["k3"]); // introuvable côté Gmail
    expect(out.flagUpdates.map((f) => f.remoteId)).toEqual(["k2"]); // toujours en boîte : simple mise à jour
  });

  it("autorisation révoquée → MailAuthError (le worker cesse de réessayer)", async () => {
    const { api } = fakeApi({ history: "auth-error" });
    await expect(new GmailProvider("rt", api).sync(ctx({ cursor: "150" }))).rejects.toBeInstanceOf(MailAuthError);
  });
});

describe("GmailProvider — HTML, pièces jointes, envoi", () => {
  it("nettoie le HTML et liste les pièces jointes sans les télécharger", () => {
    const n = normalizeGmailMessage(msg("h1", { text: "texte", html: '<p onclick="x()">Salut <b>toi</b></p><script>1</script>', attachment: true }));
    expect(n?.bodyHtml).toContain("<b>toi</b>");
    expect(n?.bodyHtml).not.toMatch(/script|onclick/);
    expect(n?.attachments).toEqual([{ id: "att1", filename: "devis.pdf", mimeType: "application/pdf", size: 0 }]);
    expect(n?.hasAttachments).toBe(true);
  });

  it("télécharge une pièce jointe à la demande (base64url → octets)", async () => {
    const { api } = fakeApi({});
    (api.users.messages as unknown as { attachments: unknown }).attachments = {
      get: vi.fn(async () => ({ data: { data: Buffer.from("bonjour").toString("base64url") } })),
    };
    const buf = await new GmailProvider("rt", api).downloadAttachment("m1", { id: "att1", filename: "a.txt", mimeType: "text/plain", size: 7 });
    expect(buf.toString()).toBe("bonjour");
  });

  it("refuse les pièces jointes démesurées", async () => {
    const { api } = fakeApi({});
    await expect(
      new GmailProvider("rt", api).downloadAttachment("m1", { id: "x", filename: "gros.bin", mimeType: "application/zip", size: 30 * 1024 * 1024 }),
    ).rejects.toThrow(/volumineuse/);
  });

  it("envoie un message MIME rattaché au fil de conversation", async () => {
    const { api } = fakeApi({});
    await new GmailProvider("rt", api).sendRaw(Buffer.from("Subject: x\r\n\r\nhi"), "thread-9");
    const body = (api.users.messages.send as ReturnType<typeof vi.fn>).mock.calls[0][0].requestBody;
    expect(body.threadId).toBe("thread-9");
    expect(Buffer.from(body.raw, "base64url").toString()).toContain("Subject: x");
  });

  it("explique quand l'autorisation d'envoi manque (403)", async () => {
    const { api } = fakeApi({});
    (api.users.messages as unknown as { send: unknown }).send = vi.fn(async () => {
      throw Object.assign(new Error("Insufficient Permission"), { code: 403 });
    });
    await expect(new GmailProvider("rt", api).sendRaw(Buffer.from("x"))).rejects.toThrow(/Reconnecter avec Google/);
  });
});

describe("GmailProvider — actions", () => {
  it("lu / non lu / archive utilisent les bons labels", async () => {
    const { api } = fakeApi({});
    const provider = new GmailProvider("rt", api);
    await provider.setRead("m1", true);
    await provider.setRead("m1", false);
    await provider.archive("m1");
    const calls = (api.users.messages.modify as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].requestBody);
    expect(calls).toEqual([{ removeLabelIds: ["UNREAD"] }, { addLabelIds: ["UNREAD"] }, { removeLabelIds: ["INBOX"] }]);
  });
});
