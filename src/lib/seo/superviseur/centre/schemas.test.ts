import { describe, expect, it } from "vitest";
import { devisQuerySchema, etatQuerySchema, journalQuerySchema, lancerBodySchema, regleBodySchema } from "./schemas";

describe("lancerBodySchema", () => {
  const ok = { actionId: "AUDIT_TECHNIQUE", siteIds: ["a", "b"] };

  it("accepte un lancement simple et un plafond", () => {
    expect(lancerBodySchema.parse(ok).siteIds).toEqual(["a", "b"]);
    expect(lancerBodySchema.parse({ ...ok, maxCostUsd: 2.5, declencheur: "RELANCE" }).maxCostUsd).toBe(2.5);
  });

  it("refuse le déclencheur AUTO venu du client", () => {
    expect(lancerBodySchema.safeParse({ ...ok, declencheur: "AUTO" }).success).toBe(false);
  });

  it("refuse une action inconnue, 0 site, plus de 200 sites, un site vide, un plafond négatif et un champ en trop", () => {
    expect(lancerBodySchema.safeParse({ ...ok, actionId: "NOPE" }).success).toBe(false);
    expect(lancerBodySchema.safeParse({ ...ok, siteIds: [] }).success).toBe(false);
    expect(lancerBodySchema.safeParse({ ...ok, siteIds: Array.from({ length: 201 }, (_, i) => `s${i}`) }).success).toBe(false);
    expect(lancerBodySchema.safeParse({ ...ok, siteIds: Array.from({ length: 200 }, (_, i) => `s${i}`) }).success).toBe(true);
    expect(lancerBodySchema.safeParse({ ...ok, siteIds: ["  "] }).success).toBe(false);
    expect(lancerBodySchema.safeParse({ ...ok, maxCostUsd: -1 }).success).toBe(false);
    expect(lancerBodySchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
  });
});

describe("devisQuerySchema et etatQuerySchema", () => {
  it("valident le devis", () => {
    expect(devisQuerySchema.parse({ actionId: "POSITIONS_RELEVE", siteId: "x" })).toEqual({ actionId: "POSITIONS_RELEVE", siteId: "x" });
    expect(devisQuerySchema.safeParse({ actionId: "POSITIONS_RELEVE" }).success).toBe(false);
  });

  it("découpe siteIds", () => {
    expect(etatQuerySchema.parse({ siteIds: "a, b,,c" }).siteIds).toEqual(["a", "b", "c"]);
    expect(etatQuerySchema.parse({}).siteIds).toBeUndefined();
    expect(etatQuerySchema.parse({ siteIds: "" }).siteIds).toBeUndefined();
  });
});

describe("regleBodySchema", () => {
  const ok = { siteId: null, actionId: "AUDIT_TECHNIQUE", active: true, intervalleHeures: 168, relanceAuto: true, maxRelances: 2 };

  it("accepte une règle globale et une règle par site avec plafond", () => {
    expect(regleBodySchema.parse(ok).siteId).toBeNull();
    expect(regleBodySchema.parse({ ...ok, siteId: "s1", maxCostUsd: 3 }).maxCostUsd).toBe(3);
    expect(regleBodySchema.parse({ ...ok, maxCostUsd: null }).maxCostUsd).toBeNull();
  });

  it("refuse les valeurs hors bornes", () => {
    expect(regleBodySchema.safeParse({ ...ok, intervalleHeures: 0 }).success).toBe(false);
    expect(regleBodySchema.safeParse({ ...ok, intervalleHeures: 1.5 }).success).toBe(false);
    expect(regleBodySchema.safeParse({ ...ok, intervalleHeures: 9000 }).success).toBe(false);
    expect(regleBodySchema.safeParse({ ...ok, maxRelances: 6 }).success).toBe(false);
    expect(regleBodySchema.safeParse({ ...ok, maxRelances: -1 }).success).toBe(false);
    expect(regleBodySchema.safeParse({ ...ok, actionId: "X" }).success).toBe(false);
    expect(regleBodySchema.safeParse({ ...ok, siteId: "*" }).success).toBe(true); // la valeur "*" est traitée par le service (lot B)
  });
});

describe("journalQuerySchema", () => {
  it("borne la limite", () => {
    expect(journalQuerySchema.parse({ limit: "20" }).limit).toBe(20);
    expect(journalQuerySchema.safeParse({ limit: "0" }).success).toBe(false);
    expect(journalQuerySchema.safeParse({ limit: "201" }).success).toBe(false);
    expect(journalQuerySchema.parse({}).limit).toBeUndefined();
  });
});
