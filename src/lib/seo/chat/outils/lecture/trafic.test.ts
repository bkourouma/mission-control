import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireTraficSite, lireVisitesSitesSuivis, periodeTrafic } from "./trafic";
import { creerBaseTest, donneesDe, echecDe, jourIlYa, lancerComplet, type BaseTest } from "./test-utils";

interface SortieTrafic {
  periode: { du: string; au: string; jours: number; precedente: { du: string; au: string }; sourceFin: "GSC" | "GA4" | null; collecteArretee: boolean; dernierJourSearchConsole: string | null; dernierJourGa4: string | null; note: string | null };
  ga4: {
    disponible: boolean;
    donneesJusquau?: string;
    dernierJourImporte?: string;
    note?: string | null;
    periode?: { du: string; au: string; joursAvecDonnees: number };
    sessionsOrganiques?: number;
    sessionsPeriodePrecedente?: number | null;
    conversionsPeriodePrecedente?: number | null;
    variationSessionsPct?: number | null;
    conversions?: number;
    visitesParJour?: [string, number][];
    pagesArrivee?: { affiches: number; tronque: boolean; elements: { page: string; sessions: number; partPct: number | null }[] };
  };
  searchConsole: { disponible: boolean; clics?: number; donneesJusquau?: string; variationClicsPct?: number | null; variationImpressionsPct?: number | null; clicsPeriodePrecedente?: number | null; impressionsPeriodePrecedente?: number | null; periode?: { du: string; au: string } };
}

interface SortieVisites {
  periode: { du: string; au: string; libelle: string };
  totaux: { sessionsOrganiquesGa4: number | null; clicsSearchConsole: number | null; visitesAssistantsIa: number | null; passagesRobots: number | null };
  sites: { total: number; affiches: number; tronque: boolean; elements: { siteId: string; sessionsOrganiquesGa4: number | null; visitesAssistantsIa: number | null; clicsSearchConsole: number | null; passagesRobots: number | null }[] };
  sitesSansDonnees: number;
  umami: string;
}

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";
const entreesTrafic = (surcharge: Record<string, unknown> = {}) => ({ siteId: null, jours: 7, limite: null, ...surcharge });
const entreesVisites = (surcharge: Record<string, unknown> = {}) => ({ siteId: null, periode: null, jours: null, limite: null, ...surcharge });

describe("outils de trafic (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let siteVide: string;

  beforeAll(async () => {
    base = await creerBaseTest("trafic");
    const creer = async (name: string) => (await base.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.test`, scopeValue: `${name.toLowerCase()}.test` } })).id;
    siteA = await creer("Alpha");
    siteB = await creer("Beta");
    siteVide = await creer("Vide");
    // GA4 : dernier jour importé = il y a 2 jours (10/12). Search Console s'arrête 3 jours avant (09/12) : la période UNIQUE (écran Trafic)
    // finit donc le 09/12, du 03 au 09 ; précédente : du 26/11 au 02/12.
    for (let j = 15; j >= 2; j -= 1) {
      const date = jourIlYa(j);
      const courant = j <= 8;
      await base.prisma.ga4DailyPage.createMany({
        data: [
          { siteId: siteA, date, landingPage: "/", sessions: courant ? 10 : 4, conversions: courant ? 1 : 0 },
          { siteId: siteA, date, landingPage: "/tarifs", sessions: courant ? 5 : 2, conversions: 0 },
        ],
      });
    }
    await base.prisma.ga4DailyPage.create({ data: { siteId: siteB, date: jourIlYa(3), landingPage: "/b", sessions: 7, conversions: 0 } });
    // Search Console.
    for (let j = 12; j >= 3; j -= 1) {
      await base.prisma.gscDay.create({ data: { siteId: siteA, date: jourIlYa(j), device: "ALL", clicks: 10, impressions: 100, ctr: 0.1, position: 5 } });
    }
    // Visites assistants IA, robots (secret semé dans un chemin : jamais lu).
    await base.prisma.seoAiReferralDay.createMany({
      data: [
        { siteId: siteA, day: jourIlYa(5), source: "chatgpt", visits: 6 },
        { siteId: siteA, day: jourIlYa(4), source: "perplexity", visits: 2 },
        { siteId: siteB, day: jourIlYa(1), source: "claude", visits: 1 },
        { siteId: siteA, day: jourIlYa(40), source: "chatgpt", visits: 99 },
      ],
    });
    await base.prisma.seoBotVisitDay.createMany({
      data: [
        { siteId: siteA, day: jourIlYa(5), bot: "GPTBot", path: `/${SECRET}`, status: 200, hits: 12 },
        { siteId: siteA, day: jourIlYa(5), bot: "Googlebot", path: "/", status: 200, hits: 30 },
      ],
    });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  describe("lire_trafic_site", () => {
    it("résume GA4 et Search Console avec comparaison et fin des données", async () => {
      const d = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic({ siteId: siteA }), base.contexte());
      expect(d.ga4).toMatchObject({ disponible: true, donneesJusquau: jourIlYa(2), dernierJourImporte: jourIlYa(2), sessionsOrganiques: 96, sessionsPeriodePrecedente: 36, variationSessionsPct: 166.7, conversions: 6 });
      expect(d.ga4.note).toBeNull();
      expect(d.ga4.periode).toMatchObject({ du: jourIlYa(9), au: jourIlYa(3), joursAvecDonnees: 7 });
      expect(d.periode).toMatchObject({ du: jourIlYa(9), au: jourIlYa(3), jours: 7, sourceFin: "GSC", collecteArretee: false, dernierJourSearchConsole: jourIlYa(3), dernierJourGa4: jourIlYa(2) });
      expect(d.searchConsole.periode).toMatchObject({ du: d.periode.du, au: d.periode.au });
      expect(d.ga4.visitesParJour).toHaveLength(7);
      expect(d.ga4.visitesParJour?.[0]).toEqual([jourIlYa(9), 6]);
      expect(d.ga4.pagesArrivee?.elements[0]).toMatchObject({ page: "/", sessions: 64, partPct: 66.7 });
      expect(d.searchConsole).toMatchObject({ disponible: true, donneesJusquau: jourIlYa(3), clics: 70 });
    });

    it("n'invente pas de variation quand la période précédente n'a aucun jour stocké (GA4 et Search Console)", async () => {
      const id = (await base.prisma.site.create({ data: { name: "SansAvant", domain: "sansavant.test", scopeValue: "sansavant.test" } })).id;
      for (let j = 8; j >= 3; j -= 1) {
        await base.prisma.ga4DailyPage.create({ data: { siteId: id, date: jourIlYa(j), landingPage: "/", sessions: 5, conversions: 1 } });
        await base.prisma.gscDay.create({ data: { siteId: id, date: jourIlYa(j), device: "ALL", clicks: 4, impressions: 40, ctr: 0.1, position: 3 } });
      }
      const d = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic({ siteId: id }), base.contexte());
      expect(d.ga4).toMatchObject({ sessionsOrganiques: 30, sessionsPeriodePrecedente: null, variationSessionsPct: null, conversionsPeriodePrecedente: null });
      expect(d.searchConsole).toMatchObject({ clics: 24, clicsPeriodePrecedente: null, impressionsPeriodePrecedente: null, variationClicsPct: null, variationImpressionsPct: null });
      expect(d.periode.precedente).toEqual({ du: jourIlYa(16), au: jourIlYa(10) });
    });

    describe("période unique identique à l'écran Trafic", () => {
      const NOW = new Date("2026-12-12T12:00:00.000Z"); // = MAINTENANT ; jour du Pacifique : 12/12, fin théorique : 10/12
      let n = 0;
      async function site(gsc: string | null, ga4: string | null, rangeTo: string | null = null): Promise<string> {
        n += 1;
        const id = (await base.prisma.site.create({ data: { name: `Unique${n}`, domain: `unique${n}.test`, scopeValue: `unique${n}.test` } })).id;
        if (gsc) await base.prisma.gscDay.create({ data: { siteId: id, date: gsc, device: "ALL", clicks: 1, impressions: 10, ctr: 0.1, position: 4 } });
        if (ga4) await base.prisma.ga4DailyPage.create({ data: { siteId: id, date: ga4, landingPage: "/", sessions: 1, conversions: 0 } });
        if (rangeTo) await base.prisma.seoSyncRun.create({ data: { siteId: id, source: "GA4", kind: "DAILY", status: "SUCCESS", startedAt: NOW, rangeFrom: "2026-01-01", rangeTo } });
        return id;
      }
      const cas: Array<[string, string | null, string | null, string | null]> = [
        ["GSC à jour", "2026-12-10", "2026-12-09", null],
        ["GSC en retard", "2026-12-08", "2026-12-10", null],
        ["GSC arrêtée", "2026-12-01", "2026-12-10", null],
        ["GA4 seule", null, "2026-12-09", null],
        ["GA4 seule arrêtée", null, "2026-11-20", null],
        ["GA4 : fin de plage de la collecte plus récente que la dernière ligne", null, "2026-12-05", "2026-12-09"],
        ["aucune donnée", null, null, null],
      ];
      it.each(cas)("%s : mêmes dates que resolveTrafficPeriodWithEnd", async (_nom, gsc, ga4, rangeTo) => {
        const id = await site(gsc, ga4, rangeTo);
        const { resolveTrafficPeriodWithEnd } = await import("@/lib/seo/traffic");
        for (const [cle, jours] of [["7d", 7], ["28d", 28]] as const) {
          const ecran = await resolveTrafficPeriodWithEnd(id, { key: cle, compare: true }, NOW);
          const outil = await periodeTrafic(base.prisma, id, NOW, jours);
          expect(outil.courante).toEqual(ecran.period.current);
          expect(outil.precedente).toEqual(ecran.period.previous);
          expect(outil.sourceFin).toBe(ecran.source);
          expect(outil.dernierJourGa4).toBe(ecran.lastDays.ga4);
          expect(outil.dernierJourGsc).toBe(ecran.lastDays.clicks);
          expect(outil.decalee).toBe(ecran.dataEnd.capped);
        }
      }, 60_000);

      it("valeurs calculées : GSC en retard, GA4 seule, collecte arrêtée", async () => {
        const retard = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic({ siteId: await site("2026-12-08", "2026-12-10") }), base.contexte());
        expect(retard.periode).toMatchObject({ du: "2026-12-02", au: "2026-12-08", sourceFin: "GSC", collecteArretee: false });
        const ga4Seule = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic({ siteId: await site(null, "2026-12-09") }), base.contexte());
        expect(ga4Seule.periode).toMatchObject({ du: "2026-12-03", au: "2026-12-09", sourceFin: "GA4" });
        expect(ga4Seule.ga4).toMatchObject({ dernierJourImporte: "2026-12-09", sessionsOrganiques: 1 });
        const arretee = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic({ siteId: await site("2026-12-01", "2026-12-10") }), base.contexte());
        expect(arretee.periode).toMatchObject({ du: "2026-12-04", au: "2026-12-10", sourceFin: null, collecteArretee: true });
        expect(arretee.periode.note).toContain("arrêtée");
      });
    });

    it("borne les pages d'arrivée", async () => {
      const d = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic({ siteId: siteA, limite: 1 }), base.contexte());
      expect(d.ga4.pagesArrivee).toMatchObject({ affiches: 1, tronque: true });
    });

    it("renvoie un état vide explicite, refuse un site inconnu et respecte la conversation", async () => {
      const vide = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic({ siteId: siteVide }), base.contexte());
      expect(vide.ga4.disponible).toBe(false);
      expect(vide.searchConsole.disponible).toBe(false);
      expect((await echecDe(lireTraficSite, entreesTrafic({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
      expect((await echecDe(lireTraficSite, entreesTrafic(), base.contexte())).code).toBe("ENTREES_INVALIDES");
      const b = await donneesDe<SortieTrafic>(lireTraficSite, entreesTrafic(), base.contexte({ siteId: siteB }));
      expect(b.ga4.sessionsOrganiques).toBe(7);
      expect(b.searchConsole.disponible).toBe(false);
    });

    it("garde un texte final sous 12 000 caractères (90 jours, 25 pages longues)", async () => {
      const site = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
      for (let j = 120; j >= 2; j -= 1) {
        await base.prisma.ga4DailyPage.createMany({
          data: Array.from({ length: 3 }, (_, i) => ({ siteId: site, date: jourIlYa(j), landingPage: `/${"page-tres-longue/".repeat(25)}${i}`, sessions: 100 + i, conversions: 1.5 })),
        });
      }
      const r = await lancerComplet(lireTraficSite, entreesTrafic({ siteId: site, jours: 90, limite: 25 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      await base.prisma.site.delete({ where: { id: site } });
    }, 60_000);
  });

  describe("lire_visites_sites_suivis", () => {
    it("répond « combien de visites ce mois-ci » avec les données stockées et signale Umami", async () => {
      const d = await donneesDe<SortieVisites>(lireVisitesSitesSuivis, entreesVisites({ siteId: siteA }), base.contexte());
      expect(d.periode).toMatchObject({ du: "2026-12-01", au: "2026-12-12", libelle: "mois en cours" });
      // 10 jours de GA4 dans le mois (du 01 au 10) : 7 jours de 15 + 3 jours de 6 ; seuls les jours >= 1er décembre comptent.
      expect(d.totaux.sessionsOrganiquesGa4).toBe(105 + 6 * 3);
      expect(d.totaux.clicsSearchConsole).toBe(90);
      expect(d.totaux.visitesAssistantsIa).toBe(8);
      expect(d.totaux.passagesRobots).toBe(42);
      expect(d.umami).toContain("PAS stockées");
      expect(JSON.stringify(d)).not.toContain(SECRET);
    });

    it("liste les sites visibles, borne la liste et respecte la conversation", async () => {
      const tous = await donneesDe<SortieVisites>(lireVisitesSitesSuivis, entreesVisites({ limite: 1 }), base.contexte());
      expect(tous.sites).toMatchObject({ affiches: 1, tronque: true });
      expect(tous.sites.elements[0]?.siteId).toBe(siteA);
      expect(tous.sitesSansDonnees).toBeGreaterThanOrEqual(1);
      const b = await donneesDe<SortieVisites>(lireVisitesSitesSuivis, entreesVisites(), base.contexte({ siteId: siteB }));
      expect(b.sites.total).toBe(1);
      expect(b.sites.elements[0]).toMatchObject({ siteId: siteB, sessionsOrganiquesGa4: 7, visitesAssistantsIa: 1, clicsSearchConsole: null });
    });

    it("gère les périodes (mois précédent, N jours) et le cas sans donnée (INDISPONIBLE)", async () => {
      const precedent = await echecDe(lireVisitesSitesSuivis, entreesVisites({ siteId: siteB, periode: "mois_precedent" }), base.contexte());
      expect(precedent.code).toBe("INDISPONIBLE");
      expect(precedent.message).toContain("Umami");
      const jours = await donneesDe<SortieVisites>(lireVisitesSitesSuivis, entreesVisites({ siteId: siteA, periode: "jours", jours: 7 }), base.contexte());
      expect(jours.periode).toMatchObject({ du: jourIlYa(6), libelle: "7 derniers jours" });
      expect(jours.totaux.visitesAssistantsIa).toBe(8);
      expect((await echecDe(lireVisitesSitesSuivis, entreesVisites({ siteId: siteVide }), base.contexte())).code).toBe("INDISPONIBLE");
      expect((await echecDe(lireVisitesSitesSuivis, entreesVisites({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
    });

    it("reste sous 12 000 caractères avec 40 sites", async () => {
      for (let i = 0; i < 35; i += 1) {
        const id = (await base.prisma.site.create({ data: { name: `Site numéro ${i} ${"long ".repeat(20)}`, domain: `s${i}.${"long".repeat(20)}.test`, scopeValue: `s${i}.test` } })).id;
        await base.prisma.ga4DailyPage.create({ data: { siteId: id, date: jourIlYa(2), landingPage: "/", sessions: i + 1, conversions: 0 } });
      }
      const r = await lancerComplet(lireVisitesSitesSuivis, entreesVisites({ limite: 30 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
    }, 60_000);
  });
});
