import { simpleParser } from "mailparser";
import { describe, expect, it } from "vitest";
import { buildMime, buildReplyText, quoteOriginal, replySubject, withSignature } from "@/lib/email/compose";

describe("replySubject", () => {
  it("préfixe une fois seulement", () => {
    expect(replySubject("Devis")).toBe("Re: Devis");
    expect(replySubject("Re: Devis")).toBe("Re: Devis");
    expect(replySubject("RE : Devis")).toBe("RE : Devis");
    expect(replySubject("  ")).toBe("Re: (sans objet)");
  });
});

describe("withSignature", () => {
  it("ajoute le séparateur « -- » et la signature", () => {
    expect(withSignature("Bonjour,\n\nMerci.\n", "Baba Kourouma\nEnvol IA")).toBe("Bonjour,\n\nMerci.\n\n-- \nBaba Kourouma\nEnvol IA");
  });
  it("ne change rien sans signature", () => {
    expect(withSignature("Salut", "  ")).toBe("Salut");
    expect(withSignature("Salut", null)).toBe("Salut");
  });
});

describe("quoteOriginal / buildReplyText", () => {
  const original = { fromName: "Awa Diallo", fromAddress: "awa@client.com", receivedAt: new Date("2026-03-12T10:04:00"), bodyText: "Bonjour,\n\nPeux-tu valider le devis ?" };
  it("cite le message avec « > » et une ligne d'introduction", () => {
    expect(quoteOriginal(original)).toBe("Le 12 mars 2026 à 10:04, Awa Diallo <awa@client.com> a écrit :\n> Bonjour,\n>\n> Peux-tu valider le devis ?");
  });
  it("tronque les très longs messages", () => {
    const long = Array.from({ length: 200 }, (_, i) => `ligne ${i}`).join("\n");
    const q = quoteOriginal({ ...original, bodyText: long });
    expect(q.split("\n").length).toBeLessThanOrEqual(63);
    expect(q.endsWith("> […]")).toBe(true);
  });
  it("place la citation après la réponse", () => {
    expect(buildReplyText("Oui, validé.", "Le … a écrit :\n> x")).toBe("Oui, validé.\n\nLe … a écrit :\n> x\n");
    expect(buildReplyText("Oui.\n\n")).toBe("Oui.\n");
  });
});

describe("buildMime", () => {
  it("produit un message valide avec fil de conversation, destinataires et accents", async () => {
    const raw = await buildMime({
      from: { name: "Baba Kourouma", address: "baba@envol.ia" },
      to: ["awa@client.com"],
      cc: ["compta@client.com"],
      subject: "Re: Réunion déplacée",
      text: "Bien reçu, merci.\n\n-- \nBaba",
      inReplyTo: "<orig-1@mail>",
      references: ["<root@mail>"],
    });
    const parsed = await simpleParser(raw);
    expect(parsed.subject).toBe("Re: Réunion déplacée");
    expect(parsed.from?.value[0]).toMatchObject({ name: "Baba Kourouma", address: "baba@envol.ia" });
    expect(parsed.to).toBeTruthy();
    expect(parsed.cc).toBeTruthy();
    expect(parsed.inReplyTo).toBe("<orig-1@mail>");
    expect(parsed.references).toEqual(["<root@mail>", "<orig-1@mail>"]);
    expect(parsed.messageId).toMatch(/^<[\w-]+@envol\.ia>$/);
    expect(parsed.date).toBeInstanceOf(Date);
    expect(parsed.text).toContain("Bien reçu, merci.");
    expect(parsed.text).toContain("-- \nBaba");
  });
});
