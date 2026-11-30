import { createCipheriv, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { encryptJson, encryptString } from "@/lib/crypto";
import { HttpError } from "@/lib/http";

// Identifiants de compte illisibles ICI (clé de chiffrement changée, texte déchiffré non JSON) sur les chemins qui
// construisent un connecteur : envoi, synchronisation, réglage SMTP. Vrai déchiffrement (clé de test de vitest.config.mts),
// vraie fabrique de connecteurs ; la base, Gmail, IMAP et SMTP sont simulés (aucun réseau).
const state = vi.hoisted(() => ({
  email: null as unknown,
  account: null as unknown,
  remoteError: null as Error | null,
  gmailSent: [] as Buffer[],
  smtpSent: [] as Buffer[],
  verifySmtp: 0,
  writes: [] as unknown[],
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    email: {
      findUnique: vi.fn(async () => state.email),
      findMany: vi.fn(async () => []),
      update: vi.fn(async (args: unknown) => state.writes.push(args)),
    },
    account: {
      findUnique: vi.fn(async () => state.account),
      update: vi.fn(async (args: unknown) => state.writes.push(args)),
      updateMany: vi.fn(async () => ({ count: 1 })), // bail de synchronisation acquis
    },
    $transaction: vi.fn(async () => []),
  },
}));

vi.mock("@/lib/email/gmail", () => ({
  GmailProvider: class {
    constructor(readonly refreshToken: string) {}
    async sendRaw(raw: Buffer) {
      if (state.remoteError) throw state.remoteError;
      state.gmailSent.push(raw);
    }
    async sync() {
      if (state.remoteError) throw state.remoteError;
      return { upserts: [], flagUpdates: [], removedRemoteIds: [], cursor: "c", unreadCount: 0 };
    }
  },
}));

vi.mock("@/lib/email/imap", () => ({
  ImapProvider: class {
    async saveToSent() {
      return true;
    }
  },
  testImapConnection: vi.fn(),
}));

vi.mock("@/lib/email/smtp", () => ({
  sendViaSmtp: vi.fn(async (_s: unknown, _u: string, _p: string, raw: Buffer) => {
    state.smtpSent.push(raw);
  }),
  verifySmtp: vi.fn(async () => {
    state.verifySmtp++;
  }),
}));

import { updateAccount } from "@/lib/email/accounts";
import { accountConfigMessage, DEMO_SMTP_MESSAGE, unusableCredentialsMessage } from "@/lib/email/credentials";
import { sendFromAccount, sendReply } from "@/lib/email/send";
import { syncAccount } from "@/lib/email/sync";

/** Secret chiffré avec une AUTRE clé que celle de ce serveur (cas d'une ENCRYPTION_KEY changée). */
function chiffreAvecAutreCle(value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.alloc(32, 9), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

const FRAGMENT = "mdp-tres-secret-42";
const IMAP = { host: "imap.exemple.test", port: 993, secure: true };
const SMTP = { host: "smtp.exemple.test", port: 465, secure: true };

const comptes = {
  gmailIllisible: () => ({ id: "acc-g", provider: "GMAIL", email: "boite@exemple.test", senderName: null, settings: {}, credentialsEnc: chiffreAvecAutreCle({ kind: "GMAIL", refreshToken: "rt" }), syncCursor: null, unreadCount: 3 }),
  // Déchiffrable, mais pas du JSON : JSON.parse lève une SyntaxError dont le message cite le texte déchiffré.
  imapNonJson: () => ({ id: "acc-i", provider: "IMAP", email: "boite@exemple.test", senderName: null, settings: { imap: IMAP, smtp: SMTP }, credentialsEnc: encryptString(FRAGMENT), syncCursor: null, unreadCount: 0 }),
  demo: () => ({ id: "acc-d", provider: "IMAP", email: "demo@exemple.test", senderName: null, settings: { demo: true, imap: IMAP }, credentialsEnc: "", syncCursor: "demo", unreadCount: 2 }),
  // Secrets lisibles, mais réglages incohérents avec le type du compte : ce n'est PAS un échec de déchiffrement.
  imapSansReglage: () => ({ id: "acc-is", provider: "IMAP", email: "boite@exemple.test", senderName: null, settings: { smtp: SMTP }, credentialsEnc: encryptJson({ kind: "IMAP", password: FRAGMENT }), syncCursor: null, unreadCount: 0 }),
  gmailAutreType: () => ({ id: "acc-gt", provider: "GMAIL", email: "boite@exemple.test", senderName: null, settings: {}, credentialsEnc: encryptJson({ kind: "IMAP", password: FRAGMENT }), syncCursor: null, unreadCount: 0 }),
  gmailLisible: () => ({ id: "acc-ok", provider: "GMAIL", email: "boite@exemple.test", senderName: null, settings: {}, credentialsEnc: encryptJson({ kind: "GMAIL", refreshToken: "rt" }), syncCursor: null, unreadCount: 0 }),
};

const emailDe = (account: unknown) => ({
  id: "e1",
  fromName: "Client",
  fromAddress: "client@exemple.test",
  receivedAt: new Date("2026-10-01T09:00:00Z"),
  bodyText: "Bonjour",
  snippet: "Bonjour",
  messageId: "<orig@exemple.test>",
  threadId: "fil-1",
  workflow: "NONE",
  account,
});
const reponse = { to: ["a@exemple.test"], cc: [], subject: "Re: Test", text: "Merci.", includeQuote: false, markWaiting: true };

async function rejet(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpError);
  return err as HttpError;
}

let consoleError: MockInstance<typeof console.error>;
const journal = () => consoleError.mock.calls.map((c) => c.join(" ")).join("\n");

beforeEach(() => {
  state.email = null;
  state.account = null;
  state.remoteError = null;
  state.gmailSent = [];
  state.smtpSent = [];
  state.verifySmtp = 0;
  state.writes = [];
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
});

describe("réponse à un email (sendReply)", () => {
  it("compte au secret illisible (autre clé) : 409 au texte fixe, rien n'est envoyé ni écrit", async () => {
    state.email = emailDe(comptes.gmailIllisible());
    const err = await rejet(sendReply("e1", reponse));
    expect(err.status).toBe(409);
    expect(err.message).toBe(unusableCredentialsMessage("rien n'a été envoyé"));
    expect(state.gmailSent).toEqual([]);
    expect(state.writes).toEqual([]); // « en attente » n'est pas posé
    expect(journal()).toMatch(/compte acc-g : identifiants illisibles \(Déchiffrement impossible : mauvaise ENCRYPTION_KEY/);
  });

  it("secret déchiffré non JSON : 409, aucun envoi SMTP, aucun fragment du secret dans la réponse ni le journal", async () => {
    state.email = emailDe(comptes.imapNonJson());
    const err = await rejet(sendReply("e1", reponse));
    expect(err.status).toBe(409);
    expect(err.message).not.toContain(FRAGMENT);
    expect(state.smtpSent).toEqual([]);
    expect(journal()).toMatch(/SyntaxError \(détail masqué\)/);
    expect(journal()).not.toContain(FRAGMENT);
  });

  it("compte de démonstration : simulé comme avant (rien à déchiffrer, rien d'envoyé)", async () => {
    state.email = emailDe(comptes.demo());
    expect(await sendReply("e1", reponse)).toEqual({ ok: true, simulated: true, savedToSent: false });
    expect(state.gmailSent).toEqual([]);
    expect(state.smtpSent).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("refus du serveur distant : inchangé (502 « Envoi impossible »), rien n'est écrit", async () => {
    state.email = emailDe(comptes.gmailLisible());
    state.remoteError = Object.assign(new Error("Connection refused"), { code: "ECONNREFUSED" });
    const err = await rejet(sendReply("e1", reponse));
    expect(err.status).toBe(502);
    expect(err.message).toMatch(/^Envoi impossible : Connexion refusée/);
    expect(state.writes).toEqual([]);
  });

  it("cas nominal : le message part par Gmail", async () => {
    state.email = emailDe(comptes.gmailLisible());
    expect(await sendReply("e1", reponse)).toEqual({ ok: true, simulated: false, savedToSent: true });
    expect(state.gmailSent).toHaveLength(1);
  });
});

describe("nouveau message depuis un compte (sendFromAccount)", () => {
  it("compte au secret illisible : 409 au texte fixe, rien n'est envoyé", async () => {
    state.account = comptes.gmailIllisible();
    const err = await rejet(sendFromAccount({ accountId: "acc-g", to: ["a@exemple.test"], subject: "Rapport", text: "Bonjour" }));
    expect(err.status).toBe(409);
    expect(err.message).toBe(unusableCredentialsMessage("rien n'a été envoyé"));
    expect(state.gmailSent).toEqual([]);
  });
});

describe("synchronisation (syncAccount)", () => {
  it("compte au secret illisible : échec en texte fixe dans lastError (jamais le message brut), aucun serveur contacté", async () => {
    state.account = comptes.imapNonJson();
    const r = await syncAccount("acc-i");
    expect(r.ok).toBe(false);
    expect(r.error).toBe(unusableCredentialsMessage("rien n'a été synchronisé"));
    const ecrit = JSON.stringify(state.writes);
    expect(ecrit).toContain('"status":"ERROR"');
    expect(ecrit).toContain(unusableCredentialsMessage("rien n'a été synchronisé"));
    expect(ecrit).not.toContain(FRAGMENT);
    expect(journal()).not.toContain(FRAGMENT);
  });
});

describe("réglage du serveur d'envoi (updateAccount)", () => {
  it("compte au secret illisible : 409 au texte fixe (pas un 500), aucun test SMTP, rien d'écrit", async () => {
    state.account = comptes.imapNonJson();
    const err = await rejet(updateAccount("acc-i", { smtp: { ...SMTP, password: "nouveau" } }));
    expect(err.status).toBe(409);
    expect(err.message).toBe(unusableCredentialsMessage("rien n'a été modifié"));
    expect(state.verifySmtp).toBe(0);
    expect(state.writes).toEqual([]);
  });
});

describe("réglages incohérents (secret lisible) : texte fixe distinct, jamais « déchiffrés »", () => {
  it("compte IMAP sans réglage IMAP : 409 au texte des réglages IMAP, rien n'est envoyé", async () => {
    state.email = emailDe(comptes.imapSansReglage());
    const err = await rejet(sendReply("e1", reponse));
    expect(err.status).toBe(409);
    expect(err.message).toBe(accountConfigMessage("imap", "rien n'a été envoyé"));
    expect(err.message).not.toMatch(/déchiffr/);
    expect(err.message).not.toContain(FRAGMENT);
    expect(state.smtpSent).toEqual([]);
    expect(journal()).toMatch(/compte acc-is : réglages incohérents \(Ce compte n'est pas un compte IMAP\.\)/);
    expect(journal()).not.toContain(FRAGMENT);
  });

  it("compte Gmail aux identifiants d'un autre type : 409 au texte Gmail, synchronisation en échec sans « déchiffrés »", async () => {
    state.account = comptes.gmailAutreType();
    const r = await syncAccount("acc-gt");
    expect(r.ok).toBe(false);
    expect(r.error).toBe(accountConfigMessage("gmail", "rien n'a été synchronisé"));
    expect(r.error).not.toMatch(/déchiffr/);
    expect(JSON.stringify(state.writes)).not.toContain(FRAGMENT);
  });

  it("réglage SMTP sur un compte de démonstration : 400 au texte dédié, aucun test SMTP, rien d'écrit", async () => {
    state.account = comptes.demo();
    const err = await rejet(updateAccount("acc-d", { smtp: { ...SMTP, password: "nouveau" } }));
    expect(err.status).toBe(400);
    expect(err.message).toBe(DEMO_SMTP_MESSAGE);
    expect(err.message).not.toMatch(/déchiffr/);
    expect(state.verifySmtp).toBe(0);
    expect(state.writes).toEqual([]);
  });

  it("les trois textes sont distincts du texte « déchiffrés », réservé au vrai échec de lecture du secret", () => {
    const dechiffrement = unusableCredentialsMessage();
    expect(dechiffrement).toMatch(/ne peuvent pas être déchiffrés/);
    for (const m of [accountConfigMessage("imap"), accountConfigMessage("gmail"), DEMO_SMTP_MESSAGE]) {
      expect(m).not.toBe(dechiffrement);
      expect(m).not.toMatch(/déchiffr/);
    }
  });
});
