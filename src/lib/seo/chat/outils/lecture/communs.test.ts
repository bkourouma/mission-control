import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { arrondi, comptesParEtape, ETAPES_RECOMMANDATION, etapeDe, extrait, indexSites, iso, listeBornee, periodeJours, resoudreSite, siteDePortee, valeurBornee, variationPct } from "./communs";
import { creerBaseTest, MAINTENANT, type BaseTest } from "./test-utils";

describe("communs : fonctions pures", () => {
  it("borne une valeur et applique le défaut", () => {
    expect(valeurBornee(null, 20, 50)).toBe(20);
    expect(valeurBornee(500, 20, 50)).toBe(50);
    expect(valeurBornee(0, 20, 50)).toBe(1);
    expect(valeurBornee(7.9, 20, 50)).toBe(7);
  });
  it("extrait coupe et nettoie un texte tiers", () => {
    expect(extrait("  a \n\n b  ", 50)).toBe("a b");
    expect(extrait("x".repeat(300), 10)).toBe("xxxxxxxxx…");
    expect(extrait("   ")).toBeNull();
    expect(extrait(null)).toBeNull();
  });
  it("calcule dates, variations et arrondis", () => {
    expect(iso(null)).toBeNull();
    expect(iso(MAINTENANT)).toBe("2026-12-12T12:00:00.000Z");
    expect(periodeJours(MAINTENANT, 7)).toMatchObject({ duJour: "2026-12-06", auJour: "2026-12-12", jours: 7 });
    expect(variationPct(120, 100)).toBe(20);
    expect(variationPct(5, 0)).toBeNull();
    expect(arrondi(1.23456, 2)).toBe(1.23);
    expect(arrondi(Number.NaN)).toBeNull();
  });
  it("marque une liste tronquée", () => {
    expect(listeBornee([1, 2], 5)).toEqual({ total: 5, affiches: 2, tronque: true, elements: [1, 2] });
    expect(listeBornee([1, 2], 2).tronque).toBe(false);
  });
  it("le site de portée vient de l'entrée puis de la conversation", () => {
    expect(siteDePortee({ siteId: "c" }, "e")).toBe("e");
    expect(siteDePortee({ siteId: "c" }, null)).toBe("c");
    expect(siteDePortee({ siteId: null }, null)).toBeNull();
  });
});

describe("communs : sites (base réelle)", () => {
  let base: BaseTest;
  beforeAll(async () => {
    base = await creerBaseTest("communs");
    await base.prisma.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } });
    await base.prisma.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  it("résout un site, refuse l'inconnu et l'absence de site", async () => {
    const alpha = await base.prisma.site.findFirstOrThrow({ where: { name: "Alpha" } });
    const ok = await resoudreSite(base.contexte(), alpha.id);
    expect(ok.ok && ok.site.domaine).toBe("alpha.test");
    const inconnu = await resoudreSite(base.contexte(), "nope");
    expect(!inconnu.ok && inconnu.echec.code).toBe("INTROUVABLE");
    const aucun = await resoudreSite(base.contexte(), null);
    expect(!aucun.ok && aucun.echec.code).toBe("ENTREES_INVALIDES");
    const parConversation = await resoudreSite(base.contexte({ siteId: alpha.id }), null);
    expect(parConversation.ok).toBe(true);
  });

  it("indexSites respecte le site de la conversation", async () => {
    expect((await indexSites(base.contexte())).size).toBe(2);
    const alpha = await base.prisma.site.findFirstOrThrow({ where: { name: "Alpha" } });
    expect((await indexSites(base.contexte({ siteId: alpha.id }))).size).toBe(1);
  });
});

describe("communs : étapes des recommandations", () => {
  it("compte par étape de l'écran et définit les ouvertes une seule fois", () => {
    const r = comptesParEtape({ PROPOSED: 2, APPROVED: 1, PR_OPEN: 1, READY_TO_MERGE: 3, DONE: 4, FAILED: 5, INCONNU: 9 });
    expect(r.parEtape.decide.nombre).toBe(2);
    expect(r.parEtape.running.nombre).toBe(2);
    expect(r.parEtape.ready.nombre).toBe(3);
    expect(r.parEtape.done.nombre).toBe(4);
    expect(r.parEtape.closed.nombre).toBe(5);
    expect(r.ouvertes).toBe(7);
    expect(etapeDe("VERIFYING")).toBe("running");
    expect(etapeDe("xx")).toBeNull();
  });
  it("est identique aux étapes de l'écran (STAGES)", async () => {
    const { STAGES } = await import("@/components/seo/superviseur/logic");
    expect(ETAPES_RECOMMANDATION.map((e) => ({ id: e.id, libelle: e.libelle, statuts: [...e.statuts] }))).toEqual(
      STAGES.map((s) => ({ id: s.id, libelle: s.label, statuts: [...s.statuses] })),
    );
  });
});
