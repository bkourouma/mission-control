import { describe, expect, it } from "vitest";
import { fingerprintOf, keyOf, normalizeKey } from "./empreinte";

describe("normalizeKey", () => {
  it("met en minuscules", () => {
    expect(normalizeKey("Title-Missing")).toBe("title-missing");
  });

  it("retire les accents", () => {
    expect(normalizeKey("Référencement Éclair À côté")).toBe("referencement eclair a cote");
  });

  it("réduit les espaces multiples et retire ceux des bords", () => {
    expect(normalizeKey("  une   clé \t\n  longue  ")).toBe("une cle longue");
  });

  it("retire le fragment d'URL", () => {
    expect(normalizeKey("https://exemple.fr/page#section-2")).toBe("https://exemple.fr/page");
    expect(normalizeKey("https://exemple.fr/page/#haut")).toBe("https://exemple.fr/page");
  });

  it("retire les barres finales", () => {
    expect(normalizeKey("https://exemple.fr/page/")).toBe("https://exemple.fr/page");
    expect(normalizeKey("https://exemple.fr/page///")).toBe("https://exemple.fr/page");
  });

  it("conserve les barres internes", () => {
    expect(normalizeKey("/a/b/c")).toBe("/a/b/c");
  });

  it("tronque à 500 caractères", () => {
    expect(normalizeKey("a".repeat(800))).toHaveLength(500);
    expect(normalizeKey("a".repeat(500))).toHaveLength(500);
    expect(normalizeKey("a".repeat(499))).toHaveLength(499);
  });

  it("renvoie une chaîne vide pour une entrée vide", () => {
    expect(normalizeKey("")).toBe("");
    expect(normalizeKey("   ")).toBe("");
  });

  it("est idempotente", () => {
    const brut = "  Été  /Page/#Ancre ";
    expect(normalizeKey(normalizeKey(brut))).toBe(normalizeKey(brut));
  });
});

describe("keyOf", () => {
  it("assemble les morceaux normalisés avec une barre verticale", () => {
    expect(keyOf("Règle-Titre", "/Page/")).toBe("regle-titre|/page");
  });

  it("écarte les morceaux vides, null et undefined", () => {
    expect(keyOf("a", null, "", undefined, "  ", "b")).toBe("a|b");
    expect(keyOf(null, undefined, "")).toBe("");
    expect(keyOf()).toBe("");
  });

  it("respecte l'ordre des morceaux", () => {
    expect(keyOf("a", "b")).not.toBe(keyOf("b", "a"));
    expect(keyOf("b", "a")).toBe("b|a");
  });
});

describe("fingerprintOf", () => {
  const base = { siteId: "site-1", source: "AUDIT", key: "title-manquant|/page" } as const;

  it("produit 32 caractères hexadécimaux", () => {
    expect(fingerprintOf(base)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("est stable d'un appel à l'autre", () => {
    expect(fingerprintOf(base)).toBe(fingerprintOf({ ...base }));
  });

  it("change si le site change", () => {
    expect(fingerprintOf({ ...base, siteId: "site-2" })).not.toBe(fingerprintOf(base));
  });

  it("change si la source change", () => {
    expect(fingerprintOf({ ...base, source: "ALERT" })).not.toBe(fingerprintOf(base));
  });

  it("change si la clé change", () => {
    expect(fingerprintOf({ ...base, key: "title-manquant|/autre" })).not.toBe(fingerprintOf(base));
  });

  it("ne confond pas site, source et clé décalés", () => {
    const a = fingerprintOf({ siteId: "ab", source: "AUDIT", key: "c" });
    const b = fingerprintOf({ siteId: "a", source: "AUDIT", key: "bc" });
    expect(a).not.toBe(b);
  });

  it("ignore la casse, les accents, les espaces, le fragment et la barre finale de la clé", () => {
    const ref = fingerprintOf({ ...base, key: "Référence  Page /page" });
    expect(fingerprintOf({ ...base, key: "reference page /page/" })).toBe(ref);
    expect(fingerprintOf({ ...base, key: "  RÉFÉRENCE PAGE /PAGE#bas " })).toBe(ref);
  });
});
