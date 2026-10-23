import { simpleParser } from "mailparser";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Aucun réseau ni base réelle : la base, les fournisseurs et le transport SMTP sont simulés.
const state = vi.hoisted(() => ({
  email: null as unknown,
  gmailSent: [] as Array<{ raw: Buffer; threadId?: string }>,
  smtpSent: [] as Array<{ raw: Buffer; envelope: { from: string; to: string[] } }>,
}));

vi.mock("@/lib/db", () => ({
  prisma: { account: { findUnique: vi.fn() }, email: { findUnique: vi.fn(async () => state.email), update: vi.fn() } },
}));

vi.mock("@/lib/email/gmail", () => ({
  GmailProvider: class {
    async sendRaw(raw: Buffer, threadId?: string) {
      state.gmailSent.push({ raw, threadId });
    }
  },
}));

vi.mock("@/lib/email/imap", () => ({
  ImapProvider: class {
    async saveToSent() {
      return true;
    }
  },
}));

vi.mock("@/lib/email/smtp", () => ({
  sendViaSmtp: vi.fn(async (_s: unknown, _u: string, _p: string, raw: Buffer, envelope: { from: string; to: string[] }) => {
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
    readSettings: () => ({ demo: false }),
    smtpConfigFor: () => ({ server: { host: "smtp.exemple.test", port: 465, secure: true }, username: "u", password: "x", saveToSent: false }),
  };
});

import { sendReply } from "@/lib/email/send";

const email = (provider: "GMAIL" | "IMAP") => ({
  id: "e1",
  fromName: "Client",
  fromAddress: "client@exemple.test",
  receivedAt: new Date("2026-10-01T09:00:00Z"),
  bodyText: "Bonjour",
  snippet: "Bonjour",
  messageId: "<orig@exemple.test>",
  threadId: "fil-42",
  workflow: "TODO",
  account: { id: "acc1", provider, email: "baba@envol.ia", senderName: "Baba" },
});
const input = { to: ["a@client.com"], cc: ["c@client.com"], subject: "Re: Test", text: "Merci.", includeQuote: false, markWaiting: false };

beforeEach(() => {
  state.email = email("GMAIL");
  state.gmailSent = [];
  state.smtpSent = [];
});

describe("sendReply (transport commun)", () => {
  it("Gmail : message avec à et cc, rattaché au fil de conversation", async () => {
    const res = await sendReply("e1", input);
    expect(res).toEqual({ ok: true, simulated: false, savedToSent: true });
    expect(state.gmailSent).toHaveLength(1);
    expect(state.gmailSent[0].threadId).toBe("fil-42");
    const parsed = await simpleParser(state.gmailSent[0].raw);
    expect(parsed.to && "text" in parsed.to ? parsed.to.text : "").toContain("a@client.com");
    expect(parsed.cc && "text" in parsed.cc ? parsed.cc.text : "").toContain("c@client.com");
    expect(parsed.inReplyTo).toBe("<orig@exemple.test>");
  });

  it("SMTP : l'enveloppe réunit à et cc", async () => {
    state.email = email("IMAP");
    await sendReply("e1", input);
    expect(state.smtpSent).toHaveLength(1);
    expect(state.smtpSent[0].envelope).toEqual({ from: "baba@envol.ia", to: ["a@client.com", "c@client.com"] });
  });
});
