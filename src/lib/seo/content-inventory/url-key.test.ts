import { describe, expect, it } from "vitest";
import { displayPath, inventoryUrlKey } from "./url-key";

const D = "exemple.com";
const k = (raw: string) => inventoryUrlKey(raw, D);

describe("inventoryUrlKey", () => {
  it("ignore protocole, www, casse de l'hôte, barre finale, paramètres et fragment", () => {
    const ref = "exemple.com/tarifs";
    for (const u of [
      "https://exemple.com/tarifs",
      "http://www.exemple.com/tarifs/",
      "HTTPS://WWW.Exemple.COM/tarifs?utm=1&a=2",
      "https://exemple.com/tarifs#prix",
      "https://exemple.com//tarifs//",
      "//exemple.com/tarifs",
    ]) expect(k(u)).toBe(ref);
  });
  it("garde la racine", () => {
    expect(k("https://www.exemple.com")).toBe("exemple.com/");
    expect(k("https://exemple.com/?a=1")).toBe("exemple.com/");
    expect(k("/")).toBe("exemple.com/");
  });
  it("rapproche les chemins quelle que soit la casse et l'encodage", () => {
    expect(k("https://exemple.com/café")).toBe(k("https://exemple.com/caf%c3%a9"));
    expect(k("https://exemple.com/Café")).toBe(k("https://exemple.com/CAF%C3%89/"));
    expect(k("/Tarifs")).toBe(k("/tarifs"));
  });
  it("rattache un chemin GA4 au domaine du site, avec ou sans protocole", () => {
    expect(k("/tarifs")).toBe("exemple.com/tarifs");
    expect(inventoryUrlKey("/tarifs", "https://www.Exemple.com/")).toBe("exemple.com/tarifs");
  });
  it("distingue deux hôtes", () => {
    expect(k("https://blog.exemple.com/a")).not.toBe(k("https://exemple.com/a"));
  });
  it("renvoie null si vide ou illisible", () => {
    expect(k("")).toBeNull();
    expect(k("   ")).toBeNull();
    expect(k("tarifs")).toBeNull();
    expect(k("?a=1")).toBeNull();
    expect(k("https://")).toBeNull();
    expect(inventoryUrlKey("/a", "")).toBeNull();
  });
});

describe("displayPath", () => {
  it("renvoie le chemin seul", () => {
    expect(displayPath("https://exemple.com/tarifs/?a=1#x")).toBe("/tarifs");
    expect(displayPath("https://exemple.com")).toBe("/");
    expect(displayPath("/blog/")).toBe("/blog");
    expect(displayPath("https://exemple.com/caf%C3%A9")).toBe("/café");
    expect(displayPath("")).toBe("/");
  });
});
