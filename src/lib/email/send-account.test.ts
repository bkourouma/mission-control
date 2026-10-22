import { simpleParser } from "mailparser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ATTACHMENTS_BYTES, buildMime, safeAttachmentName } from "@/lib/email/compose";

// Aucun réseau : la base, les fournisseurs et le transport SMTP sont simulés.
const state = vi.hoisted(() => ({
  account: null as unknown,
  demo: false,
  smtp: null as unknown,
  gmailSent: [] as Array<{ raw: Buffer; threadId?: string }>,
  smtpSent: [] as Array<{ raw: Buffer; envelope: { from: string; to: string[] } }>,
  savedToSent: 0,
  failWith: null as Error | null,
}));

vi.mock("@/lib/db", () => ({
  prisma: { account: { findUnique: vi.fn(async () => state.account) }, email: { findUnique: vi.fn(), update: vi.fn() } },
}));

vi.mock("@/lib/email/gmail", () => ({
  GmailProvider: class {
    async sendRaw(raw: Buffer, threadId?: string) {
      if (state.failWith) throw state.failWith;
      state.gmailSent.push({ raw, threadId });
    }
  },
}));

vi.mock("@/lib/email/imap", () => ({
  ImapProvider: class {
    async saveToSent() {
      state.savedToSent += 1;
      return true;
    }
  },
}));

vi.mock("@/lib/email/smtp", () => ({
  sendViaSmtp: vi.fn(async (_server: unknown, _user: string, _pass: string, raw: Buffer, envelope: { from: string; to: string[] }) => {
    if (state.failWith) throw state.failWith;
    state.smtpSent.push({ raw, envelope });
  }),
}));

vi.mock("@/lib/email/accounts", async () => {
  const { GmailProvider } = await import("@/lib/email/gmail");
  const { ImapProvider } = await import("@/lib/email/imap");
  return {
    createProviderFor: (account: { provider: string }) => {
      const Provider = (account.provider === "GMAIL" ? GmailProvider : ImapProvider) as unknown as new () => object;
      return new Provider();
    },
    readSettings: () => ({ demo: state.demo }),
    smtpConfigFor: () => state.smtp,
  };
});

import { sendFromAccount } from "@/lib/email/send";

const pdf = Buffer.from("%PDF-1.4\nrapport de test\n%%EOF");
const attachments = [{ filename: "rapport.pdf", content: pdf, contentType: "application/pdf" }];
const base = { to: ["a@client.com", "b@client.com"], subject: "Rapport SEO", text: "Bonjour,\nVoici le rapport.", attachments };
const account = (provider: "GMAIL" | "IMAP") => ({ id: "acc1", provider, email: "baba@envol.ia", senderName: "Baba" });

beforeEach(() => {
  state.account = account("GMAIL");
  state.demo = false;
  state.smtp = null;
  state.gmailSent = [];
  state.smtpSent = [];
  state.savedToSent = 0;
  state.failWith = null;
});

describe("buildMime avec pièces jointes", () => {
  it("joint un PDF lisible, identique à l'original", async () => {
    const raw = await buildMime({ from: { address: "baba@envol.ia" }, to: ["a@client.com"], subject: "Rapport", text: "Voir pièce jointe.", attachments });
    const parsed = await simpleParser(raw);
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0]).toMatchObject({ filename: "rapport.pdf", contentType: "application/pdf" });
    expect(parsed.attachments[0].content.equals(pdf)).toBe(true);
    expect(parsed.text).toContain("Voir pièce jointe.");
  });

  it("sans pièce jointe, le message n'en contient aucune", async () => {
    const parsed = await simpleParser(await buildMime({ from: { address: "baba@envol.ia" }, to: ["a@client.com"], subject: "S", text: "T" }));
    expect(parsed.attachments).toHaveLength(0);
  });

  it("refuse plus de 20 Mo de pièces jointes", async () => {
    const big = { filename: "gros.pdf", content: Buffer.alloc(MAX_ATTACHMENTS_BYTES + 1), contentType: "application/pdf" };
    await expect(buildMime({ from: { address: "baba@envol.ia" }, to: ["a@client.com"], subject: "S", text: "T", attachments: [big] })).rejects.toThrow(/20 Mo/);
  });

  it("nettoie le nom de fichier", () => {
    expect(safeAttachmentName("../../etc/passwd")).toBe("passwd");
    expect(safeAttachmentName("C:\\dossier\\rapport.pdf")).toBe("rapport.pdf");
    expect(safeAttachmentName("a\r\nb\".pdf")).toBe("ab.pdf");
    expect(safeAttachmentName("..")).toBe("piece-jointe");
    expect(safeAttachmentName("   ")).toBe("piece-jointe");
    const long = `${"x".repeat(300)}.pdf`;
    const cleaned = safeAttachmentName(long);
    expect(cleaned.length).toBe(120);
    expect(cleaned.endsWith(".pdf")).toBe(true);
  });
});

describe("sendFromAccount", () => {
  it("Gmail : envoie par l'API, sans fil de conversation, avec la pièce jointe", async () => {
    const res = await sendFromAccount({ accountId: "acc1", ...base });
    expect(res).toEqual({ ok: true, simulated: false, savedToSent: true });
    expect(state.gmailSent).toHaveLength(1);
    expect(state.gmailSent[0].threadId).toBeUndefined();
    const parsed = await simpleParser(state.gmailSent[0].raw);
    expect(parsed.subject).toBe("Rapport SEO");
    expect(parsed.attachments[0].content.equals(pdf)).toBe(true);
    expect(parsed.inReplyTo).toBeUndefined();
  });

  it("SMTP : l'enveloppe contient tous les destinataires et une copie est rangée dans Envoyés", async () => {
    state.account = account("IMAP");
    state.smtp = { server: { host: "smtp.exemple.test", port: 465, secure: true }, username: "u", password: "mot-de-passe-secret", saveToSent: true };
    const res = await sendFromAccount({ accountId: "acc1", ...base });
    expect(res).toEqual({ ok: true, simulated: false, savedToSent: true });
    expect(state.smtpSent).toHaveLength(1);
    expect(state.smtpSent[0].envelope).toEqual({ from: "baba@envol.ia", to: ["a@client.com", "b@client.com"] });
    expect(state.savedToSent).toBe(1);
  });

  it("compte de démonstration : rien n'est envoyé", async () => {
    state.demo = true;
    const res = await sendFromAccount({ accountId: "acc1", ...base });
    expect(res).toEqual({ ok: true, simulated: true, savedToSent: false });
    expect(state.gmailSent).toHaveLength(0);
    expect(state.smtpSent).toHaveLength(0);
  });

  it("compte introuvable : 404 en français", async () => {
    state.account = null;
    await expect(sendFromAccount({ accountId: "inconnu", ...base })).rejects.toMatchObject({ status: 404, message: "Compte e-mail introuvable." });
  });

  it("aucun destinataire : 400", async () => {
    await expect(sendFromAccount({ accountId: "acc1", ...base, to: ["  ", ""] })).rejects.toMatchObject({ status: 400 });
  });

  it("refuse une adresse avec saut de ligne (injection d'en-tête) ou de forme invalide, sans rien envoyer", async () => {
    const invalid = ["a@client.com\r\nBcc: autre@client.com", "a@client.com\nX: y", "sans-arobase", "a@b", "a b@client.com", "<a@client.com>", "a@client.com,b@client.com", '"a"@client.com'];
    for (const address of invalid) {
      await expect(sendFromAccount({ accountId: "acc1", ...base, to: [address] })).rejects.toMatchObject({ status: 400, message: "Une adresse de destinataire est invalide." });
    }
    expect(state.gmailSent).toHaveLength(0);
    expect(state.smtpSent).toHaveLength(0);
  });

  it("IMAP sans serveur d'envoi : 400 explicite", async () => {
    state.account = account("IMAP");
    state.smtp = null;
    await expect(sendFromAccount({ accountId: "acc1", ...base })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("SMTP") });
  });

  it("échec du transport : 502 sans fuite de secret", async () => {
    state.account = account("IMAP");
    state.smtp = { server: { host: "smtp.exemple.test", port: 465, secure: true }, username: "u", password: "mot-de-passe-secret", saveToSent: false };
    state.failWith = Object.assign(new Error("Connexion refusée"), { code: "ECONNREFUSED" });
    const err = (await sendFromAccount({ accountId: "acc1", ...base }).catch((e: unknown) => e)) as { status: number; message: string };
    expect(err).toMatchObject({ status: 502 });
    expect(err.message).toContain("Envoi impossible");
    expect(err.message).not.toContain("mot-de-passe-secret");
  });

  it("pièces jointes trop lourdes : 400", async () => {
    const big = [{ filename: "gros.pdf", content: Buffer.alloc(MAX_ATTACHMENTS_BYTES + 1), contentType: "application/pdf" }];
    await expect(sendFromAccount({ accountId: "acc1", ...base, attachments: big })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("20 Mo") });
  });
});
