import { simpleParser, type ParsedMail } from "mailparser";
import { SMTPServer } from "smtp-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMime, buildReplyText, quoteOriginal } from "@/lib/email/compose";
import { sendViaSmtp, verifySmtp } from "@/lib/email/smtp";

/**
 * Test d'intégration : envoi d'une VRAIE réponse (construction MIME + transport nodemailer)
 * vers un VRAI serveur SMTP local qui capture ce qu'il reçoit.
 */

interface Captured {
  mailFrom: string;
  rcptTo: string[];
  mail: ParsedMail;
}
const received: Captured[] = [];
let server: SMTPServer;
let port: number;

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: false,
    allowInsecureAuth: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth(auth, _session, cb) {
      if (auth.username === "baba" && auth.password === "secret") cb(null, { user: auth.username });
      else cb(new Error("Invalid credentials"));
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on("data", (c: Buffer) => chunks.push(c));
      stream.on("end", () => {
        void simpleParser(Buffer.concat(chunks)).then((mail) => {
          received.push({ mailFrom: session.envelope.mailFrom ? session.envelope.mailFrom.address : "", rcptTo: session.envelope.rcptTo.map((r) => r.address), mail });
          cb();
        });
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const smtp = () => ({ host: "127.0.0.1", port, secure: false });

describe("envoi SMTP réel", () => {
  it("vérifie les identifiants sans rien envoyer", async () => {
    await expect(verifySmtp(smtp(), "baba", "secret")).resolves.toBeUndefined();
    await expect(verifySmtp(smtp(), "baba", "mauvais")).rejects.toThrow(/Invalid credentials|535/);
    expect(received).toHaveLength(0);
  });

  it("envoie une réponse complète : signature, citation, fil de conversation, cc", async () => {
    const original = { fromName: "Awa Diallo", fromAddress: "awa@client.com", receivedAt: new Date("2026-03-12T10:04:00"), bodyText: "Peux-tu valider le devis ?" };
    const text = buildReplyText("Oui, validé.\n\n-- \nBaba Kourouma\nEnvol IA", quoteOriginal(original));
    const raw = await buildMime({
      from: { name: "Baba Kourouma", address: "baba@envol.ia" },
      to: ["awa@client.com"],
      cc: ["compta@client.com"],
      subject: "Re: Devis 2026-118",
      text,
      inReplyTo: "<orig-42@client.com>",
    });

    await sendViaSmtp(smtp(), "baba", "secret", raw, { from: "baba@envol.ia", to: ["awa@client.com", "compta@client.com"] });

    expect(received).toHaveLength(1);
    const { mailFrom, rcptTo, mail } = received[0];
    expect(mailFrom).toBe("baba@envol.ia");
    expect(rcptTo).toEqual(["awa@client.com", "compta@client.com"]); // à + cc dans l'enveloppe
    expect(mail.subject).toBe("Re: Devis 2026-118");
    expect(mail.from?.value[0]).toMatchObject({ name: "Baba Kourouma", address: "baba@envol.ia" });
    expect(mail.inReplyTo).toBe("<orig-42@client.com>");
    expect(mail.references).toContain("<orig-42@client.com>");
    expect(mail.text).toContain("Oui, validé.");
    expect(mail.text).toContain("-- \nBaba Kourouma\nEnvol IA");
    expect(mail.text).toContain("> Peux-tu valider le devis ?");
  });

  it("refuse l'envoi avec un mauvais mot de passe", async () => {
    const raw = await buildMime({ from: { address: "baba@envol.ia" }, to: ["x@y.com"], subject: "s", text: "t" });
    await expect(sendViaSmtp(smtp(), "baba", "mauvais", raw, { from: "baba@envol.ia", to: ["x@y.com"] })).rejects.toThrow();
    expect(received).toHaveLength(1); // toujours le seul message précédent
  });
});
