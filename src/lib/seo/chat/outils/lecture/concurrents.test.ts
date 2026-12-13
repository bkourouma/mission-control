import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireConcurrents } from "./concurrents";
import { creerBaseTest, donneesDe, echecDe, ilYaJours, lancerComplet, type BaseTest } from "./test-utils";

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface Sortie {
  concurrents: Liste<{
    domaine: string;
    dernierInstantane: { mois: string; traficOrganiqueEstime: number | null; top10: number | null } | null;
    variationDepuisLeMoisPrecedent: { traficPct: number | null; top10Delta: number | null } | null;
    pagesSurveillees: number;
    nouvellesPagesSur30Jours: number;
    mois?: unknown[];
  }>;
  nouvellesPages: Liste<{ domaine: string; page: string; titre: string | null }>;
  nouvellesPagesParConcurrent: { domaine: string; pages: number }[];
}

describe("lire_concurrents (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let siteVide: string;

  beforeAll(async () => {
    base = await creerBaseTest("concurrents");
    const p = base.prisma;
    siteA = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
    siteB = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
    siteVide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;
    await p.siteCompetitor.create({ data: { siteId: siteA, domain: "rival.test", name: "Rival", sitemapStatus: "ok" } });
    await p.siteCompetitor.create({ data: { siteId: siteA, domain: "autre.test" } });
    await p.siteCompetitor.create({ data: { siteId: siteB, domain: "b-rival.test" } });
    const snap = (domain: string, month: string, trafic: number, top10: number) =>
      p.seoCompetitorSnapshot.create({ data: { siteId: siteA, domain, month, organicTraffic: trafic, keywordsCount: 100, top3: 5, top10, authority: 40, referringDomains: 80 } });
    await snap("rival.test", "2026-10", 1000, 20);
    await snap("rival.test", "2026-11", 1200, 25);
    await snap("rival.test", "2026-12", 1500, 30);
    await p.seoCompetitorPage.create({ data: { siteId: siteA, domain: "rival.test", url: "https://rival.test/nouveau", title: `Titre ${"t".repeat(300)} ${SECRET}`, firstSeenAt: ilYaJours(3) } });
    await p.seoCompetitorPage.create({ data: { siteId: siteA, domain: "rival.test", url: "https://rival.test/ancien", title: "Ancien", firstSeenAt: ilYaJours(100) } });
    await p.seoCompetitorPage.create({ data: { siteId: siteA, domain: "autre.test", url: "https://autre.test/x", firstSeenAt: ilYaJours(1) } });
    await p.seoCompetitorPage.create({ data: { siteId: siteB, domain: "b-rival.test", url: "https://b-rival.test/y", firstSeenAt: ilYaJours(1) } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, vue: null, domaine: null, jours: null, limite: null, ...surcharge });

  it("résume les concurrents avec dernier instantané, variation et pages", async () => {
    const d = await donneesDe<Sortie>(lireConcurrents, entrees(), base.contexte());
    expect(d.concurrents.total).toBe(2);
    const rival = d.concurrents.elements.find((c) => c.domaine === "rival.test");
    expect(rival?.dernierInstantane).toMatchObject({ mois: "2026-12", traficOrganiqueEstime: 1500, top10: 30 });
    expect(rival?.variationDepuisLeMoisPrecedent).toMatchObject({ traficPct: 25, top10Delta: 5 });
    expect(rival).toMatchObject({ pagesSurveillees: 2, nouvellesPagesSur30Jours: 1 });
    expect(d.concurrents.elements.find((c) => c.domaine === "autre.test")?.dernierInstantane).toBeNull();
  });

  it("renvoie l'id de chaque concurrent (concurrentId de retirer_concurrent), en vues resume et historique", async () => {
    const ligne = await base.prisma.siteCompetitor.findFirstOrThrow({ where: { siteId: siteA, domain: "rival.test" } });
    const resume = await donneesDe<{ concurrents: { elements: { id: string; domaine: string }[] } }>(lireConcurrents, entrees(), base.contexte());
    expect(resume.concurrents.elements.find((c) => c.domaine === "rival.test")?.id).toBe(ligne.id);
    const histo = await donneesDe<{ concurrents: { elements: { id: string }[] } }>(lireConcurrents, entrees({ vue: "historique", domaine: "rival.test" }), base.contexte());
    expect(histo.concurrents.elements[0]?.id).toBe(ligne.id);
  });

  it("donne l'historique d'un concurrent et filtre par domaine", async () => {
    const d = await donneesDe<Sortie>(lireConcurrents, entrees({ vue: "historique", domaine: "https://www.rival.test".replace("https://www.", "") }), base.contexte());
    expect(d.concurrents.elements).toHaveLength(1);
    expect(d.concurrents.elements[0]?.mois).toHaveLength(3);
  });

  it("liste les nouvelles pages concurrentes sur la période, textes tiers coupés", async () => {
    const d = await donneesDe<Sortie>(lireConcurrents, entrees({ vue: "pages", jours: 30 }), base.contexte());
    expect(d.nouvellesPages.total).toBe(2);
    expect(d.nouvellesPages.elements.every((x) => (x.titre?.length ?? 0) <= 200)).toBe(true);
    const longue = await donneesDe<Sortie>(lireConcurrents, entrees({ vue: "pages", jours: 180, limite: 1 }), base.contexte());
    expect(longue.nouvellesPages).toMatchObject({ total: 3, affiches: 1, tronque: true });
    expect(longue.nouvellesPagesParConcurrent[0]).toMatchObject({ domaine: "rival.test", pages: 2 });
  });

  it("répond vide sans concurrent, INTROUVABLE pour un site inconnu, et respecte la conversation", async () => {
    expect((await donneesDe<Sortie>(lireConcurrents, entrees({ siteId: siteVide }), base.contexte())).concurrents.total).toBe(0);
    expect((await echecDe(lireConcurrents, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
    const b = await donneesDe<Sortie>(lireConcurrents, entrees({ siteId: null }), base.contexte({ siteId: siteB }));
    expect(b.concurrents.elements.map((c) => c.domaine)).toEqual(["b-rival.test"]);
    expect((await lancerComplet(lireConcurrents, entrees(), base.contexte({ siteId: siteB }))).ok).toBe(false);
  });

  it("borne la liste des concurrents", async () => {
    const d = await donneesDe<Sortie>(lireConcurrents, entrees({ limite: 1 }), base.contexte());
    expect(d.concurrents).toMatchObject({ total: 2, affiches: 1, tronque: true });
  });

  it("reste sous 12 000 caractères dans le pire cas, sans secret", async () => {
    const gros = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
    for (let i = 0; i < 40; i++) {
      const domain = `concurrent-${i}-${"d".repeat(60)}.test`;
      await base.prisma.siteCompetitor.create({ data: { siteId: gros, domain, name: "N".repeat(200) } });
      for (const m of ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]) await base.prisma.seoCompetitorSnapshot.create({ data: { siteId: gros, domain, month: m, organicTraffic: 1234.5, keywordsCount: 10, top3: 1, top10: 2, authority: 3, referringDomains: 4 } });
      for (let j = 0; j < 3; j++) await base.prisma.seoCompetitorPage.create({ data: { siteId: gros, domain, url: `https://${domain}/${"u".repeat(300)}${j}`, title: "T".repeat(400), firstSeenAt: ilYaJours(j) } });
    }
    for (const vue of ["resume", "historique", "pages"]) {
      const r = await lancerComplet(lireConcurrents, entrees({ siteId: gros, vue, limite: 20 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain("tronqué");
      expect(r.texteModele).not.toContain(SECRET);
    }
  }, 60_000);
});
