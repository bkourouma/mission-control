import { describe, expect, it } from "vitest";
import { decryptJson, decryptString, encryptJson, encryptString } from "@/lib/crypto";

describe("crypto (AES-256-GCM)", () => {
  it("chiffre puis déchiffre à l'identique", () => {
    const secret = { kind: "IMAP", password: "p@ss wörd 🔑" };
    const payload = encryptJson(secret);
    expect(payload.startsWith("v1.")).toBe(true);
    expect(payload).not.toContain("p@ss");
    expect(decryptJson(payload)).toEqual(secret);
  });

  it("produit un résultat différent à chaque chiffrement (IV aléatoire)", () => {
    expect(encryptString("même texte")).not.toBe(encryptString("même texte"));
  });

  it("détecte une altération du texte chiffré", () => {
    const parts = encryptString("secret").split(".");
    const data = Buffer.from(parts[3], "base64url");
    data[0] ^= 0xff;
    parts[3] = data.toString("base64url");
    expect(() => decryptString(parts.join("."))).toThrow(/Déchiffrement impossible/);
  });

  it("refuse un format inconnu", () => {
    expect(() => decryptString("v9.a.b.c")).toThrow(/format inconnu/);
    expect(() => decryptString("n'importe quoi")).toThrow();
  });
});
