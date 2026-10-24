import { describe, expect, it } from "vitest";
import { contentHashOf, contentHashOfHtml, isRunStale, normalizeForHash } from "./fingerprint";

describe("fingerprint", () => {
  it("est déterministe et hexadécimal sur 64 caractères", () => {
    expect(contentHashOf("Bonjour le monde")).toBe(contentHashOf("Bonjour le monde"));
    expect(contentHashOf("Bonjour")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("ignore espaces multiples, sauts de ligne et espaces insécables", () => {
    expect(contentHashOf("a  b\n\nc d ")).toBe(contentHashOf("a b c d"));
    expect(normalizeForHash("  a \n b  ")).toBe("a b");
  });

  it("est sensible à un mot changé et à la casse", () => {
    expect(contentHashOf("un chat")).not.toBe(contentHashOf("un chien"));
    expect(contentHashOf("Chat")).not.toBe(contentHashOf("chat"));
  });

  it("normalise en NFC", () => {
    expect(contentHashOf("été")).toBe(contentHashOf("été"));
  });

  it("garde une empreinte stable pour un texte vide", () => {
    expect(contentHashOf("")).toBe(contentHashOf("   \n "));
  });

  it("donne la même empreinte pour du HTML équivalent", () => {
    expect(contentHashOfHtml("<p>a</p><p>b</p>")).toBe(contentHashOfHtml("<p>a</p>\n<p>b</p>"));
  });

  it("détecte un relevé périmé", () => {
    const hash = contentHashOf("texte initial");
    expect(isRunStale(hash, "texte  initial\n")).toBe(false);
    expect(isRunStale(hash, "texte modifié")).toBe(true);
  });
});
