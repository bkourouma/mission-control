import { describe, expect, it } from "vitest";
import { bodyWithoutSignature, parseRecipients, withSignature } from "@/lib/email/reply-text";

describe("bodyWithoutSignature", () => {
  it("ne garde que ce que l'utilisateur a écrit", () => {
    expect(bodyWithoutSignature("Oui, validé.\n\n-- \nBaba\nEnvol IA")).toBe("Oui, validé.");
  });
  it("détecte un message réduit à la signature", () => {
    expect(bodyWithoutSignature(withSignature("", "Baba"))).toBe("");
    expect(bodyWithoutSignature("  \n")).toBe("");
  });
  it("garde tout s'il n'y a pas de signature", () => {
    expect(bodyWithoutSignature("Bonjour\ntout le monde")).toBe("Bonjour\ntout le monde");
  });
});

describe("parseRecipients", () => {
  it("accepte virgules, points-virgules, espaces et « Nom <adresse> »", () => {
    expect(parseRecipients("a@x.com, Bob <B@Y.fr>; c@z.org  d@w.io")).toEqual(["a@x.com", "b@y.fr", "c@z.org", "d@w.io"]);
  });
  it("dédoublonne et ignore le bruit", () => {
    expect(parseRecipients("a@x.com a@x.com pas-une-adresse")).toEqual(["a@x.com"]);
    expect(parseRecipients("")).toEqual([]);
  });
});
