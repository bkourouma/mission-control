import { describe, expect, it } from "vitest";
import { disavowChoices, disavowEntryUrl, disavowFileUrl, disavowIndex, disavowListUrl, disavowPageHref, entryCountLabel, isInDisavow, type DisavowEntry } from "./disavow-logic";

const entry = (type: "domain" | "url", value: string): DisavowEntry => ({ id: value, type, value, note: null, createdAt: "2026-10-24T00:00:00.000Z" });

describe("adresses", () => {
  it("API et page", () => {
    expect(disavowListUrl("s 1")).toBe("/api/seo/s%201/backlinks/desaveu");
    expect(disavowEntryUrl("s", "a/b")).toBe("/api/seo/s/backlinks/desaveu/a%2Fb");
    expect(disavowFileUrl("s")).toBe("/api/seo/s/backlinks/desaveu/fichier");
    expect(disavowPageHref("s")).toBe("/seo/s/backlinks/desaveu");
  });
});

describe("choix d'ajout", () => {
  it("domaine : un seul choix, normalisé", () => {
    expect(disavowChoices({ kind: "domain", domain: "WWW.Spam.com" })).toEqual([{ type: "domain", value: "spam.com", label: "Tout le domaine" }]);
  });
  it("lien : la page source ou tout le domaine", () => {
    const c = disavowChoices({ kind: "link", url: "https://spam.com/p", domain: "spam.com" });
    expect(c.map((x) => [x.type, x.value])).toEqual([
      ["url", "https://spam.com/p"],
      ["domain", "spam.com"],
    ]);
  });
});

describe("lignes déjà dans la liste", () => {
  const index = disavowIndex([entry("domain", "spam.com"), entry("url", "https://autre.com/x")]);
  it("domaine", () => {
    expect(isInDisavow(index, { kind: "domain", domain: "spam.com" })).toBe(true);
    expect(isInDisavow(index, { kind: "domain", domain: "bon.com" })).toBe(false);
  });
  it("lien : par la page ou par le domaine", () => {
    expect(isInDisavow(index, { kind: "link", url: "https://autre.com/x", domain: "autre.com" })).toBe(true);
    expect(isInDisavow(index, { kind: "link", url: "https://autre.com/y", domain: "autre.com" })).toBe(false);
    expect(isInDisavow(index, { kind: "link", url: "https://spam.com/z", domain: "spam.com" })).toBe(true);
  });
  it("liste absente : rien", () => {
    expect(isInDisavow(disavowIndex(null), { kind: "domain", domain: "spam.com" })).toBe(false);
  });
});

describe("libellés", () => {
  it("pluriel", () => {
    expect(entryCountLabel(1)).toBe("1 entrée");
    expect(entryCountLabel(3)).toBe("3 entrées");
  });
});
