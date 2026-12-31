import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireReleveQuotidien } from "./releve-quotidien";
import { OUTILS_LECTURE } from "./index";
import { creerBaseTest, donneesDe, echecDe, lancerComplet, type BaseTest } from "./test-utils";

describe("lire_releve_quotidien (base réelle)", () => {
  let base: BaseTest;
  beforeAll(async () => {
    base = await creerBaseTest("releve-quotidien");
    for (const id of ["sA", "sB"]) {
      await base.prisma.site.create({ data: { id, name: id, domain: `${id}.test`, scopeValue: `${id}.test`, country: "ci", language: "fr" } });
    }
    for (let i = 0; i < 3; i++) {
      await base.prisma.seoKeyword.create({ data: { id: `a${i}`, siteId: "sA", seoSiteId: "sA", siteDomain: "sA.test", query: `mot ${i}`, status: "TRACKED", tags: JSON.stringify(["prioritaire"]) } });
    }
  });
  afterAll(() => base.fermer());

  it("est enregistré, en lecture, groupe positions-mots-cles", () => {
    expect(OUTILS_LECTURE).toContain(lireReleveQuotidien);
    expect(lireReleveQuotidien.genre).toBe("LECTURE");
    expect(lireReleveQuotidien.groupe).toBe("positions-mots-cles");
  });

  it("sans ligne : désactivé, devis chiffré, rien n'est créé", async () => {
    const d = await donneesDe<{ active: boolean; plafondOptionUsd: number; devis: { motsClesPrioritaires: number; coutMensuelMaxUsd: number; lignes: string[] } }>(lireReleveQuotidien, { siteId: "sA" }, base.contexte());
    expect(d.active).toBe(false);
    expect(d.plafondOptionUsd).toBe(2);
    expect(d.devis.motsClesPrioritaires).toBe(3);
    expect(d.devis.coutMensuelMaxUsd).toBeCloseTo(1.188, 4);
    expect(d.devis.lignes.length).toBeGreaterThan(0);
    expect(await base.prisma.seoRankDailySettings.count()).toBe(0);
  });

  it("sans siteId : site de la conversation ; autre site refusé ; site inconnu introuvable", async () => {
    const d = await donneesDe<{ site: { id: string } }>(lireReleveQuotidien, { siteId: null }, base.contexte({ siteId: "sA" }));
    expect(d.site.id).toBe("sA");
    expect((await echecDe(lireReleveQuotidien, { siteId: "inconnu" }, base.contexte())).code).toBe("INTROUVABLE");
    const b = await donneesDe<{ devis: { motsClesPrioritaires: number } }>(lireReleveQuotidien, { siteId: "sB" }, base.contexte());
    expect(b.devis.motsClesPrioritaires).toBe(0);
  });

  it("passe par le chemin réel du moteur", async () => {
    const r = await lancerComplet(lireReleveQuotidien, { siteId: "sA" }, base.contexte());
    expect(r.ok).toBe(true);
  });
});
