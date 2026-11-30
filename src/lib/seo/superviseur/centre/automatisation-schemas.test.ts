import { describe, expect, it } from "vitest";
import { regleSuppressionQuerySchema } from "./automatisation-schemas";

describe("regleSuppressionQuerySchema", () => {
  it.each([
    ["absent", undefined],
    ["vide", ""],
    ["étoile entourée d'espaces", " * "],
    ["étoile", "*"],
  ])("siteId %s vise la règle globale (null)", (_nom, siteId) => {
    expect(regleSuppressionQuerySchema.parse({ actionId: "AUDIT_TECHNIQUE", siteId })).toEqual({ actionId: "AUDIT_TECHNIQUE", siteId: null });
  });

  it("conserve l'identifiant d'un site (sans espaces autour)", () => {
    expect(regleSuppressionQuerySchema.parse({ actionId: "POSITIONS_RELEVE", siteId: " site-1 " }).siteId).toBe("site-1");
  });

  it("refuse une action inconnue ou absente", () => {
    expect(regleSuppressionQuerySchema.safeParse({ actionId: "NOPE" }).success).toBe(false);
    expect(regleSuppressionQuerySchema.safeParse({}).success).toBe(false);
  });

  it("refuse une clé inconnue", () => {
    expect(regleSuppressionQuerySchema.safeParse({ actionId: "AUDIT_TECHNIQUE", extra: 1 }).success).toBe(false);
  });
});
