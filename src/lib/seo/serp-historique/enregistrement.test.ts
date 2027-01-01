import { describe, expect, it, vi } from "vitest";
import type { ParsedSerp } from "@/lib/dataforseo/serp-parse";
import { creerCacheTop10, doitEnregistrerTop10, enregistrerTop10MeilleurEffort, estChute, preparerTop10, type PlanTop10 } from "./enregistrement";

const base = { prioritaire: false, positionAvant: 3, positionApres: 3 };

describe("doitEnregistrerTop10", () => {
  it("désactivé : jamais, même prioritaire ou en chute", () => {
    expect(doitEnregistrerTop10({ mode: "desactive", prioritaire: true, positionAvant: 1, positionApres: null })).toBe(false);
  });

  it("tous : toujours", () => {
    expect(doitEnregistrerTop10({ ...base, mode: "tous" })).toBe(true);
    expect(doitEnregistrerTop10({ mode: "tous", prioritaire: false, positionAvant: null, positionApres: null })).toBe(true);
  });

  it("mode inconnu : traité comme « tous » par prudence", () => {
    expect(doitEnregistrerTop10({ ...base, mode: "n-importe-quoi" })).toBe(true);
    expect(doitEnregistrerTop10({ ...base, mode: "" })).toBe(true);
  });

  it("prioritaires_et_chutes : le mot-clé prioritaire est toujours écrit", () => {
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", prioritaire: true })).toBe(true);
    expect(doitEnregistrerTop10({ mode: "prioritaires_et_chutes", prioritaire: true, positionAvant: null, positionApres: null })).toBe(true);
  });

  it("prioritaires_et_chutes : 5 places perdues pile = pas une chute, 6 = chute", () => {
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", positionAvant: 3, positionApres: 8 })).toBe(false);
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", positionAvant: 3, positionApres: 9 })).toBe(true);
  });

  it("prioritaires_et_chutes : sorti du top 100 = chute ; amélioration, stabilité, absence de relevé précédent = non", () => {
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", positionAvant: 40, positionApres: null })).toBe(true);
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", positionAvant: 20, positionApres: 2 })).toBe(false);
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", positionAvant: 4, positionApres: 4 })).toBe(false);
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", positionAvant: null, positionApres: 90 })).toBe(false);
    expect(doitEnregistrerTop10({ ...base, mode: "prioritaires_et_chutes", positionAvant: null, positionApres: null })).toBe(false);
  });
});

describe("estChute", () => {
  it("bornes", () => {
    expect(estChute(1, 6)).toBe(false);
    expect(estChute(1, 7)).toBe(true);
    expect(estChute(null, 100)).toBe(false);
    expect(estChute(100, null)).toBe(true);
  });
});

const plan: PlanTop10 = { siteId: "s", pays: "ci", keywordId: "k", appareil: "desktop", codeLieu: 2384, mode: "tous", prioritaire: false, positionAvant: null };
const parsed = { checkedAt: new Date("2026-10-21T10:00:00Z"), organic: [], features: [], featureDomains: {} } as unknown as ParsedSerp;

describe("enregistrerTop10MeilleurEffort", () => {
  it("ne lève jamais : un échec d'écriture est journalisé sans identifiant sensible et renvoyé", async () => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = { serpCheck: { findFirst: async () => null, create: async () => Promise.reject(new Error("disque plein")) } };
    const bilan = await enregistrerTop10MeilleurEffort(db as never, plan, { parsed, own: { position: 3, url: null } });
    expect(bilan).toEqual({ ecrit: false, raison: "erreur" });
    expect(erreur).toHaveBeenCalledTimes(1);
    erreur.mockRestore();
  });

  it("sans plan (orphelin ou désactivé) : rien", async () => {
    expect(await enregistrerTop10MeilleurEffort({} as never, null, { parsed, own: { position: null, url: null } })).toEqual({ ecrit: false, raison: "aucun_plan" });
  });
});

describe("preparerTop10", () => {
  it("orphelin : null, aucune lecture", async () => {
    const db = new Proxy({}, { get: () => { throw new Error("lecture inattendue"); } });
    expect(await preparerTop10(db as never, { cache: creerCacheTop10(), site: null, keywordId: "k", tags: "[]", device: "desktop", locationCode: 1 })).toBeNull();
  });

  it("lectures impossibles : repli prudent, ne lève jamais", async () => {
    const erreur = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const casse = () => Promise.reject(new Error("base indisponible"));
    const db = { seoSerpTop10Settings: { findUnique: casse }, seoSiteAlertSettings: { findUnique: casse }, seoRankCheck: { findMany: casse } };
    const p = await preparerTop10(db as never, { cache: creerCacheTop10(), site: { id: "s", country: "CI" }, keywordId: "k", tags: "[]", device: "mobile", locationCode: 7 });
    expect(p).toMatchObject({ mode: "tous", pays: "ci", appareil: "mobile", codeLieu: 7, positionAvant: null });
    erreur.mockRestore();
  });

  it("le mode du site n'est lu qu'une fois par appel (cache partagé)", async () => {
    const findUnique = vi.fn(async () => ({ mode: "desactive" }));
    const db = { seoSerpTop10Settings: { findUnique } };
    const cache = creerCacheTop10();
    const ctx = { cache, site: { id: "s", country: "ci" }, keywordId: "k", tags: "[]", device: "desktop", locationCode: 1 };
    expect(await preparerTop10(db as never, ctx)).toBeNull();
    expect(await preparerTop10(db as never, { ...ctx, keywordId: "k2" })).toBeNull();
    expect(findUnique).toHaveBeenCalledTimes(1);
  });
});

describe("preparerTop10 : position précédente", () => {
  const preparer = async (releves: { position: number | null; status: string; depthRead: number | null }[]) => {
    const db = {
      seoSerpTop10Settings: { findUnique: async () => ({ mode: "prioritaires_et_chutes" }) },
      seoSiteAlertSettings: { findUnique: async () => null },
      seoRankCheck: { findMany: async () => releves, findFirst: async () => releves[0] ?? null },
    };
    return preparerTop10(db as never, { cache: creerCacheTop10(), site: { id: "s", country: "ci" }, keywordId: "k", tags: "[]", device: "mobile", locationCode: 7 });
  };

  it("un relevé tronqué sans rang est sauté : la chute reste visible", async () => {
    const plan = await preparer([
      { position: null, status: "OK", depthRead: 18 },
      { position: 2, status: "OK", depthRead: 97 },
    ]);
    expect(plan?.positionAvant).toBe(2);
    expect(estChute(plan!.positionAvant, 40)).toBe(true);
  });

  it("données d'avant (profondeur inconnue) : le dernier relevé fait foi", async () => {
    const plan = await preparer([
      { position: null, status: "OK", depthRead: null },
      { position: 2, status: "OK", depthRead: null },
    ]);
    expect(plan?.positionAvant).toBeNull();
  });
});
