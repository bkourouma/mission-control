import { createRequire } from "node:module";
import { ImapFlow } from "imapflow";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ImapProvider, testImapConnection, watchInbox, type ImapConnection } from "@/lib/email/imap";
import { MailAuthError, type KnownMessage, type NormalizedMessage } from "@/lib/email/types";

/**
 * Test d'intégration : le VRAI connecteur IMAP (imapflow + mailparser) contre un VRAI serveur IMAP local
 * (hoodiecrow-imap, en mémoire, lancé sur un port libre). Un second client joue le rôle de « ton téléphone »
 * (ajoute, lit, supprime des messages pendant que Mission Control synchronise).
 */

const hoodiecrow = createRequire(import.meta.url)("hoodiecrow-imap") as (opts: unknown) => {
  listen: (port: number, host: string, cb: () => void) => void;
  close: (cb?: () => void) => void;
  server: { address: () => { port: number } };
};

const raw = (subject: string, body: string, extra = "") =>
  `From: =?UTF-8?Q?Ma=C3=AFmouna?= <mai@client.com>\r\nTo: moi@exemple.com\r\nSubject: ${subject}\r\nMessage-ID: <${subject.replace(/\W/g, "")}@lab>\r\nDate: Tue, 29 Sep 2026 10:00:00 +0000\r\n${extra}\r\n${body}`;

const toKnown = (msgs: NormalizedMessage[], prev: KnownMessage[] = []): KnownMessage[] => [
  ...prev.filter((p) => !msgs.some((m) => m.remoteId === p.remoteId)),
  ...msgs.map((m) => ({ remoteId: m.remoteId, isRead: m.isRead, isStarred: m.isStarred })),
];

const server = hoodiecrow({
  plugins: ["IDLE", "UNSELECT", "SPECIAL-USE"],
  storage: {
    INBOX: {
      messages: [
        { raw: raw("URGENT devis", "Le client attend notre retour avant demain."), flags: [] },
        { raw: raw("Compte rendu", "Voici le compte rendu de la visite."), flags: ["\\Seen"] },
        { raw: raw("Promo", "Offre -50%", "List-Unsubscribe: <mailto:u@x.com>\r\n"), flags: [] },
      ],
    },
    "": { separator: "/", folders: { Archive: { "special-use": "\\Archive" }, Sent: { "special-use": "\\Sent" } } },
  },
});

let conn: ImapConnection;
let provider: ImapProvider;
let phone: ImapFlow;
const base = { initialDays: 30, initialMax: 100 };

async function flagsOf(uid: string): Promise<Set<string>> {
  const lock = await phone.getMailboxLock("INBOX");
  try {
    const m = await phone.fetchOne(uid, { flags: true }, { uid: true });
    return (m ? m.flags : undefined) ?? new Set();
  } finally {
    lock.release();
  }
}

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.server.address().port;
  conn = { server: { host: "127.0.0.1", port, secure: false }, username: "testuser", password: "testpass" };
  provider = new ImapProvider(conn);
  phone = new ImapFlow({ host: "127.0.0.1", port, secure: false, auth: { user: "testuser", pass: "testpass" }, logger: false });
  phone.on("error", () => {});
  await phone.connect();
});

afterAll(async () => {
  await phone?.logout().catch(() => {});
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("connecteur IMAP contre un vrai serveur", () => {
  // Les étapes s'enchaînent (chaque synchro repart du curseur de la précédente), comme en production.
  let cursor: string | null = null;
  let known: KnownMessage[] = [];

  it("teste la connexion et refuse un mauvais mot de passe (MailAuthError)", async () => {
    expect(await testImapConnection(conn)).toEqual({ unseen: 2 });
    await expect(testImapConnection({ ...conn, password: "mauvais" })).rejects.toBeInstanceOf(MailAuthError);
  });

  it("première synchro : messages, en-têtes MIME décodés, lu/non lu, newsletter détectée", async () => {
    const out = await provider.sync({ cursor, known, ...base });
    expect(out.upserts).toHaveLength(3);
    expect(out.unreadCount).toBe(2);

    const devis = out.upserts.find((m) => m.subject === "URGENT devis");
    expect(devis).toMatchObject({ fromName: "Maïmouna", fromAddress: "mai@client.com", to: ["moi@exemple.com"], isRead: false, isBulk: false });
    expect(devis?.bodyText).toMatch(/Le client attend/);
    expect(out.upserts.find((m) => m.subject === "Compte rendu")?.isRead).toBe(true);
    expect(out.upserts.find((m) => m.subject === "Promo")?.isBulk).toBe(true);
    expect(JSON.parse(out.cursor).lastUid).toBe(3);

    cursor = out.cursor;
    known = toKnown(out.upserts);
  });

  it("synchro sans changement : rien n'est retéléchargé", async () => {
    const out = await provider.sync({ cursor, known, ...base });
    expect(out.upserts.length + out.flagUpdates.length + out.removedRemoteIds.length).toBe(0);
    cursor = out.cursor;
  });

  it("nouveau message : seul lui est téléchargé", async () => {
    await phone.append("INBOX", raw("Nouveau", "Bonjour, ceci est nouveau."), []);
    const out = await provider.sync({ cursor, known, ...base });
    expect(out.upserts.map((m) => m.subject)).toEqual(["Nouveau"]);
    expect(out.unreadCount).toBe(3);
    expect(JSON.parse(out.cursor).lastUid).toBe(4);
    cursor = out.cursor;
    known = toKnown(out.upserts, known);
  });

  it("message lu sur le téléphone et message supprimé ailleurs sont détectés", async () => {
    const lock = await phone.getMailboxLock("INBOX");
    await phone.messageFlagsAdd("1", ["\\Seen"], { uid: true });
    await phone.messageDelete("3", { uid: true });
    lock.release();

    const out = await provider.sync({ cursor, known, ...base });
    expect(out.flagUpdates.map((f) => [f.remoteId, f.isRead])).toEqual([["1", true]]);
    expect(out.removedRemoteIds).toEqual(["3"]);
    expect(out.upserts).toHaveLength(0);
  });

  it("actions : lu / non lu / archive se répercutent sur le serveur", async () => {
    await provider.setRead("4", true);
    expect((await flagsOf("4")).has("\\Seen")).toBe(true);
    await provider.setRead("4", false);
    expect((await flagsOf("4")).has("\\Seen")).toBe(false);

    await provider.archive("2");
    const archive = await phone.status("Archive", { messages: true });
    expect(archive && archive.messages).toBe(1);
  });

  it("message HTML avec pièce jointe : HTML nettoyé, pièce listée, téléchargement à la demande", async () => {
    const multipart = [
      "From: Awa <awa@client.com>",
      "To: moi@exemple.com",
      "Subject: Devis avec pièce jointe",
      "Message-ID: <pj@lab>",
      "Date: Tue, 29 Sep 2026 10:00:00 +0000",
      "MIME-Version: 1.0",
      'Content-Type: multipart/mixed; boundary="B1"',
      "",
      "--B1",
      'Content-Type: multipart/alternative; boundary="B2"',
      "",
      "--B2",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Bonjour en texte.",
      "--B2",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<p onclick="x()">Bonjour <b>en HTML</b></p><script>alert(1)</script><img src="https://track.example/p.gif">',
      "--B2--",
      "--B1",
      'Content-Type: text/plain; name="notes.txt"',
      'Content-Disposition: attachment; filename="notes.txt"',
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from("contenu de la pièce jointe", "utf8").toString("base64"),
      "--B1--",
      "",
    ].join("\r\n");
    await phone.append("INBOX", multipart, []);
    const out = await provider.sync({ cursor, known, ...base });
    const msg = out.upserts.find((m) => m.subject === "Devis avec pièce jointe");
    expect(msg).toBeTruthy();
    expect(msg!.bodyText).toContain("Bonjour en texte.");
    expect(msg!.bodyHtml).toContain("<b>en HTML</b>");
    expect(msg!.bodyHtml).not.toMatch(/script|onclick/);
    expect(msg!.hasAttachments).toBe(true);
    expect(msg!.attachments).toEqual([{ id: "2", filename: "notes.txt", mimeType: "text/plain", size: expect.any(Number) }]);

    const data = await provider.downloadAttachment(msg!.remoteId, msg!.attachments[0]);
    expect(data.toString("utf8")).toBe("contenu de la pièce jointe");
  });

  it("copie d'un message envoyé rangée dans « Envoyés »", async () => {
    const sentMail = "From: moi@exemple.com\r\nTo: awa@client.com\r\nSubject: Re: Devis\r\n\r\nMerci.\r\n";
    expect(await provider.saveToSent(Buffer.from(sentMail))).toBe(true);
    const sent = await phone.status("Sent", { messages: true });
    expect(sent && sent.messages).toBe(1);
  });

  it("temps réel : un nouveau message est signalé par IDLE", async () => {
    let pings = 0;
    const watcher = await watchInbox(conn, { onActivity: () => void pings++, onClose: () => {} });
    await new Promise((r) => setTimeout(r, 800));
    await phone.append("INBOX", raw("Push", "Message poussé."), []);
    for (let i = 0; i < 40 && pings === 0; i++) await new Promise((r) => setTimeout(r, 200));
    await watcher.close();
    expect(pings).toBeGreaterThan(0);
  }, 20_000);
});
