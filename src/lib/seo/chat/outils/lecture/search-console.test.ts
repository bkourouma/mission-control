import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveMixedSourcePeriod } from "@/lib/seo/data-end";
import { GSC_LAG_DAYS, todayIso } from "@/lib/seo/period";
import { periodeGsc } from "./communs";
import { lireVueEnsembleSite } from "./sites";
import { lireTraficSite } from "./trafic";
import { lireSearchConsole, preparerGsc } from "./search-console";
import { creerBaseTest, donneesDe, echecDe, ilYaJours, jourIlYa, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

interface Dim {
  affiches: number;
  tronque: boolean;
  total: number | null;
  elements: { valeur: string; clics: number; impressions: number; clicsPrecedents: number; variationClicsPct: number | null }[];
}
interface Sortie {
  donneesJusquau: string | null;
  note: string | null;
  periode: { du: string; au: string; jours: number; joursAvecDonnees: number };
  periodePrecedente: { du: string; au: string };
  totaux: { clics: number; impressions: number; ctrPct: number | null; position: number | null };
  totauxPrecedents: { clics: number };
  variations: { clicsPct: number | null; positionPlaces: number | null };
  requetes?: Dim;
  pages?: Dim;
  pays?: Dim;
}

const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: null, jours: 7, dimension: null, limite: null, ...surcharge });

describe("lire_search_console (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let siteVide: string;
  let siteAncien: string;

  async function jours(siteId: string, depuis: number, jusqua: number, valeurs: { clicks: number; impressions: number; position: number }) {
    for (let j = depuis; j >= jusqua; j -= 1) {
      await base.prisma.gscDay.create({ data: { siteId, date: jourIlYa(j), device: "ALL", clicks: valeurs.clicks, impressions: valeurs.impressions, ctr: valeurs.clicks / valeurs.impressions, position: valeurs.position } });
    }
  }

  beforeAll(async () => {
    base = await creerBaseTest("gsc");
    const creer = async (name: string) => (await base.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.test`, scopeValue: `${name.toLowerCase()}.test` } })).id;
    siteA = await creer("Alpha");
    siteB = await creer("Beta");
    siteVide = await creer("Vide");
    siteAncien = await creer("Ancien");
    // Dernier jour importé : il y a 3 jours (2026-12-09) ; période de 7 jours = du 03 au 09 ; précédente = du 26/11 au 02/12.
    await jours(siteA, 16, 10, { clicks: 5, impressions: 50, position: 8 });
    await jours(siteA, 9, 3, { clicks: 10, impressions: 100, position: 4 });
    await jours(siteB, 5, 3, { clicks: 1, impressions: 10, position: 20 });
    await jours(siteAncien, 60, 40, { clicks: 3, impressions: 30, position: 9 });
    for (let j = 9; j >= 3; j -= 1) {
      const date = jourIlYa(j);
      await base.prisma.gscQueryDay.createMany({
        data: [
          { siteId: siteA, date, query: "assurance auto", clicks: 6, impressions: 60, positionSum: 60 * 3 },
          { siteId: siteA, date, query: "assurance santé", clicks: 4, impressions: 40, positionSum: 40 * 6 },
        ],
      });
      await base.prisma.gscPageDay.create({ data: { siteId: siteA, date, page: "https://alpha.test/auto", clicks: 10, impressions: 100, positionSum: 400 } });
      await base.prisma.gscCountryDay.createMany({
        data: [
          { siteId: siteA, date, country: "civ", clicks: 8, impressions: 80, positionSum: 320 },
          { siteId: siteA, date, country: "fra", clicks: 2, impressions: 20, positionSum: 80 },
        ],
      });
    }
    for (let j = 16; j >= 10; j -= 1) {
      await base.prisma.gscQueryDay.create({ data: { siteId: siteA, date: jourIlYa(j), query: "assurance auto", clicks: 5, impressions: 50, positionSum: 400 } });
    }
    await base.prisma.gscQueryDay.create({ data: { siteId: siteB, date: jourIlYa(4), query: "requête de B", clicks: 1, impressions: 10, positionSum: 200 } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  it("résume la période, la compare à la précédente et note la fin des données", async () => {
    const d = await donneesDe<Sortie>(lireSearchConsole, entrees({ siteId: siteA }), base.contexte());
    expect(d.donneesJusquau).toBe(jourIlYa(3));
    expect(d.periode).toMatchObject({ du: jourIlYa(9), au: jourIlYa(3), jours: 7, joursAvecDonnees: 7 });
    expect(d.periodePrecedente).toMatchObject({ du: jourIlYa(16), au: jourIlYa(10) });
    expect(d.totaux).toMatchObject({ clics: 70, impressions: 700, ctrPct: 10, position: 4 });
    expect(d.totauxPrecedents.clics).toBe(35);
    expect(d.variations).toMatchObject({ clicsPct: 100, positionPlaces: -4 });
    expect(d.note).toContain("dernier jour importé");
    // Résumé : requêtes, pages, pays avec comparaison.
    expect(d.requetes?.elements[0]).toMatchObject({ valeur: "assurance auto", clics: 42, clicsPrecedents: 35, variationClicsPct: 20 });
    expect(d.requetes?.elements[1]).toMatchObject({ valeur: "assurance santé", clicsPrecedents: 0, variationClicsPct: null });
    expect(d.pages?.elements[0]?.valeur).toBe("https://alpha.test/auto");
    expect(d.pays?.elements.map((p) => p.valeur)).toEqual(["civ", "fra"]);
  });

  it("détaille une seule dimension et borne la liste", async () => {
    const d = await donneesDe<Sortie>(lireSearchConsole, entrees({ siteId: siteA, dimension: "requetes", limite: 1 }), base.contexte());
    expect(d.pages).toBeUndefined();
    expect(d.requetes).toMatchObject({ affiches: 1, tronque: true });
    const pays = await donneesDe<Sortie>(lireSearchConsole, entrees({ siteId: siteA, dimension: "pays", limite: 5 }), base.contexte());
    expect(pays.pays?.tronque).toBe(false);
    expect(pays.requetes).toBeUndefined();
  });

  it("gère l'absence de données et une collecte arrêtée", async () => {
    const vide = await donneesDe<Sortie>(lireSearchConsole, entrees({ siteId: siteVide }), base.contexte());
    expect(vide.donneesJusquau).toBeNull();
    expect(vide.note).toContain("Aucune donnée");
    const ancien = await donneesDe<Sortie>(lireSearchConsole, entrees({ siteId: siteAncien }), base.contexte());
    expect(ancien.donneesJusquau).toBe(jourIlYa(40));
    expect(ancien.note).toContain("arrêtée");
    expect(ancien.totaux.clics).toBe(0);
  });

  it("refuse un site inconnu ou absent et respecte le site de la conversation", async () => {
    expect((await echecDe(lireSearchConsole, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
    expect((await echecDe(lireSearchConsole, entrees(), base.contexte())).code).toBe("ENTREES_INVALIDES");
    const d = await donneesDe<Sortie>(lireSearchConsole, entrees({ dimension: "requetes" }), base.contexte({ siteId: siteB }));
    expect(d.requetes?.elements.map((r) => r.valeur)).toEqual(["requête de B"]);
    expect(d.totaux.clics).toBe(3);
  });

  it("garde un texte final sous 12 000 caractères et masque un secret présent dans une requête", async () => {
    const site = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
    await jours(site, 9, 3, { clicks: 100, impressions: 1000, position: 5 });
    const date = jourIlYa(5);
    await base.prisma.gscQueryDay.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({ siteId: site, date, query: `${i === 0 ? SECRET : "requête"} ${"très longue ".repeat(40)} ${i}`, clicks: 100 - i, impressions: 500, positionSum: 2500 })),
    });
    await base.prisma.gscPageDay.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({ siteId: site, date, page: `https://gros.test/${"chemin-tres-long/".repeat(30)}${i}`, clicks: 100 - i, impressions: 500, positionSum: 2500 })),
    });
    for (const dimension of ["requetes", "pages"] as const) {
      const r = await lancerComplet(lireSearchConsole, entrees({ siteId: site, dimension, limite: 25 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain(SECRET);
    }
    const resume = await lancerComplet(lireSearchConsole, entrees({ siteId: site }), base.contexte());
    expect(resume.texteModele.length).toBeLessThan(12_000);
  }, 60_000);

describe("période partagée (periodeGsc) et portée du site (base réelle)", () => {

  async function siteAvecDernierJour(nom: string, dernier: string | null, extra: Record<string, unknown> = {}): Promise<string> {
    const site = await base.prisma.site.create({ data: { name: nom, domain: `${nom.toLowerCase()}.test`, scopeValue: `${nom.toLowerCase()}.test`, ...extra } });
    if (dernier) await base.prisma.gscDay.create({ data: { siteId: site.id, date: dernier, device: "ALL", clicks: 1000, impressions: 10_000, ctr: 0.1, position: 5 } });
    return site.id;
  }

  it("retard normal : fin théorique au jour du Pacifique moins 2 jours, ramenée au dernier jour importé", async () => {
    const id = await siteAvecDernierJour("Retard", "2026-12-09");
    const p = await periodeGsc(base.prisma, id, new Date("2026-12-12T12:00:00.000Z"), 28);
    expect(p.finTheorique).toBe("2026-12-10");
    expect(p.courante).toEqual({ from: "2026-11-12", to: "2026-12-09" });
    expect(p.precedente).toEqual({ from: "2026-10-15", to: "2026-11-11" });
    expect(p).toMatchObject({ decalee: true, arretee: false, dernierJour: "2026-12-09" });
    expect(p.note).toContain("2026-12-09");
  });

  it("données à jour : pas de décalage ; aucune donnée : fenêtres théoriques", async () => {
    const aJour = await siteAvecDernierJour("AJour", "2026-12-10");
    expect(await periodeGsc(base.prisma, aJour, new Date("2026-12-12T12:00:00.000Z"), 28)).toMatchObject({ decalee: false, arretee: false, note: null, courante: { to: "2026-12-10" } });
    const vide = await siteAvecDernierJour("Sans", null);
    expect(await periodeGsc(base.prisma, vide, new Date("2026-12-12T12:00:00.000Z"), 28)).toMatchObject({ dernierJour: null, premierJour: null, arretee: false, courante: { to: "2026-12-10" } });
  });

  it("collecte arrêtée : période non décalée, pas de comparaison", async () => {
    const id = await siteAvecDernierJour("Arret", "2026-12-03");
    const p = await periodeGsc(base.prisma, id, new Date("2026-12-12T12:00:00.000Z"), 28);
    expect(p).toMatchObject({ arretee: true, decalee: false, precedente: null, courante: { to: "2026-12-10" } });
    expect(p.note).toContain("arrêtée");
  });

  it("est identique à resolveMixedSourcePeriod de l'écran sur plusieurs dates", async () => {
    const cas: Array<[string, string | null]> = [
      ["2026-12-12T12:00:00.000Z", "2026-12-09"],
      ["2026-12-12T03:00:00.000Z", "2026-12-08"],
      ["2026-12-12T08:30:00.000Z", "2026-12-12"],
      ["2027-01-01T01:00:00.000Z", "2026-12-30"],
      ["2026-12-12T12:00:00.000Z", "2026-11-20"],
      ["2026-03-01T00:30:00.000Z", null],
    ];
    let n = 0;
    for (const [maintenant, dernier] of cas) {
      n += 1;
      const id = await siteAvecDernierJour(`Egal${n}`, dernier);
      const now = new Date(maintenant);
      const p = await periodeGsc(base.prisma, id, now, 28);
      const ecran = resolveMixedSourcePeriod({ key: "28d", compare: true, today: todayIso(now, "America/Los_Angeles"), lagDays: GSC_LAG_DAYS, latest: dernier });
      expect(p.courante).toEqual(ecran.period.current);
      expect(p.precedente).toEqual(ecran.stale ? null : ecran.period.previous);
      expect(p.arretee).toBe(ecran.stale);
    }
  });

  it("la vue d'ensemble, lire_search_console et lire_trafic_site donnent les mêmes clics, impressions et dates", async () => {
    const id = await siteAvecDernierJour("Memes", null);
    for (let j = 3; j <= 60; j += 1) await base.prisma.gscDay.create({ data: { siteId: id, date: jourIlYa(j), device: "ALL", clicks: j, impressions: j * 10, ctr: 0.1, position: 6 } });
    const gsc = await donneesDe<{ totaux: { clics: number; impressions: number }; periode: { du: string; au: string; jours: number }; periodePrecedente: { du: string; au: string } }>(
      lireSearchConsole,
      { siteId: id, jours: 28, dimension: null, limite: null },
      base.contexte(),
    );
    const vue = await donneesDe<{ searchConsole: { clics: number; impressions: number; periode: { du: string; au: string; jours: number }; periodePrecedente: { du: string; au: string }; donneesJusquau: string } }>(
      lireVueEnsembleSite,
      { siteId: id },
      base.contexte(),
    );
    const trafic = await donneesDe<{ searchConsole: { clics: number; periode: { du: string; au: string } } }>(lireTraficSite, { siteId: id, jours: 28, limite: null }, base.contexte());
    expect(vue.searchConsole.clics).toBe(gsc.totaux.clics);
    expect(vue.searchConsole.impressions).toBe(gsc.totaux.impressions);
    expect(trafic.searchConsole.clics).toBe(gsc.totaux.clics);
    expect(gsc.periode).toMatchObject(vue.searchConsole.periode);
    expect(gsc.periodePrecedente).toMatchObject(vue.searchConsole.periodePrecedente);
    expect(trafic.searchConsole.periode).toEqual({ du: gsc.periode.du, au: gsc.periode.au, jours: 28 });
    expect(vue.searchConsole.donneesJusquau).toBe(jourIlYa(3));
    expect(gsc.periode.au).toBe(jourIlYa(3));
  });

  describe("portée restreinte", () => {
    const jour = () => jourIlYa(3);
    const page = (siteId: string, url: string, clicks: number, impressions: number, positionSum: number) =>
      base.prisma.gscPageDay.create({ data: { siteId, date: jour(), page: url, clicks, impressions, positionSum } });

    it("sous-dossier : totaux et pages de la portée seulement (casse respectée, /blogger exclu, www et http inclus)", async () => {
      const id = await siteAvecDernierJour("Dossier", jour(), { scope: "SUBFOLDER", scopeValue: "dossier.test/blog" });
      await page(id, "https://dossier.test/blog", 10, 100, 300);
      await page(id, "https://dossier.test/blog/a", 5, 50, 100);
      await page(id, "https://www.dossier.test/blog/b", 2, 20, 40);
      await page(id, "http://dossier.test/blog/c?x=1", 1, 10, 20);
      await page(id, "https://dossier.test/Blog/x", 40, 400, 800);
      await page(id, "https://dossier.test/blogger", 50, 500, 900);
      await page(id, "https://dossier.test/autre", 60, 600, 1000);
      await base.prisma.gscRow.createMany({
        data: [
          { siteId: id, date: jour(), query: "q dans", page: "https://dossier.test/blog/a", country: "civ", device: "MOBILE", clicks: 5, impressions: 50, ctr: 0.1, position: 2 },
          { siteId: id, date: jour(), query: "q hors", page: "https://dossier.test/blogger", country: "fra", device: "MOBILE", clicks: 50, impressions: 500, ctr: 0.1, position: 2 },
        ],
      });
      const d = await donneesDe<Sortie & { portee: { type: string; valeur: string; restreinte: boolean }; avertissementPortee: string | null; requetes: Dim; pages: Dim; pays: Dim }>(
        lireSearchConsole,
        { siteId: id, jours: 7, dimension: null, limite: null },
        base.contexte(),
      );
      expect(d.portee).toEqual({ type: "sous-dossier", valeur: "dossier.test/blog", restreinte: true });
      // 10 + 5 + 2 + 1 = 18 clics ; 100 + 50 + 20 + 10 = 180 impressions ; position = (300 + 100 + 40 + 20) / 180.
      expect(d.totaux).toMatchObject({ clics: 18, impressions: 180, position: 2.6 });
      expect(d.pages.elements.map((p) => p.valeur)).toEqual(["https://dossier.test/blog", "https://dossier.test/blog/a", "https://www.dossier.test/blog/b", "http://dossier.test/blog/c?x=1"]);
      expect(d.requetes.elements.map((r) => [r.valeur, r.clics])).toEqual([["q dans", 5]]);
      expect(d.requetes.elements[0]).toMatchObject({ position: null });
      expect(d.pays.elements.map((r) => r.valeur)).toEqual(["civ"]);
      const vue = await donneesDe<{ searchConsole: { clics: number; portee: { type: string } } }>(lireVueEnsembleSite, { siteId: id }, base.contexte());
      expect(vue.searchConsole.clics).toBe(18); // même filtre de pages que lire_search_console
    });

    it("URL : cette page seule (barre finale et paramètres inclus, pas les pages en dessous)", async () => {
      const id = await siteAvecDernierJour("Page", jour(), { scope: "URL", scopeValue: "https://page.test/offre" });
      await page(id, "https://page.test/offre", 3, 30, 60);
      await page(id, "https://page.test/offre/", 2, 20, 40);
      await page(id, "https://page.test/offre?x=1", 1, 10, 20);
      await page(id, "https://page.test/offre/sous", 9, 90, 90);
      const d = await donneesDe<Sortie & { portee: { type: string } }>(lireSearchConsole, { siteId: id, jours: 7, dimension: "pages", limite: null }, base.contexte());
      expect(d.portee.type).toBe("url");
      expect(d.totaux).toMatchObject({ clics: 6, impressions: 60 });
    });

    it("propriété entière inchangée (domaine) et absence d'agrégats par page : note explicite, totaux de la propriété entière", async () => {
      const domaine = await siteAvecDernierJour("Domaine", jour());
      const d1 = await donneesDe<Sortie & { portee: { type: string; restreinte: boolean }; avertissementPortee: string | null }>(lireSearchConsole, { siteId: domaine, jours: 7, dimension: null, limite: null }, base.contexte());
      expect(d1.portee).toMatchObject({ type: "domaine", restreinte: false });
      expect(d1.avertissementPortee).toBeNull();
      expect(d1.totaux.clics).toBe(1000);
      const sansAgregats = await siteAvecDernierJour("SansAgregats", jour(), { scope: "SUBFOLDER", scopeValue: "sansagregats.test/blog" });
      const d2 = await donneesDe<Sortie & { avertissementPortee: string | null }>(lireSearchConsole, { siteId: sansAgregats, jours: 7, dimension: null, limite: null }, base.contexte());
      expect(d2.totaux.clics).toBe(1000);
      expect(d2.avertissementPortee).toContain("propriété entière");
    });

    it("plafond de pages de la portée : avertissement renvoyé et totaux sous-estimés signalés (plafond abaissé à 2)", async () => {
      const id = await siteAvecDernierJour("Plafond", jour(), { scope: "SUBFOLDER", scopeValue: "plafond.test/blog" });
      await page(id, "https://plafond.test/blog/a", 30, 300, 600);
      await page(id, "https://plafond.test/blog/b", 20, 200, 400);
      await page(id, "https://plafond.test/blog/c", 10, 100, 200);
      const c = await preparerGsc(base.prisma, id, MAINTENANT, 7, 2);
      expect(c.pagesTronquees).toBe(true);
      expect(c.pages).toEqual(["https://plafond.test/blog/a", "https://plafond.test/blog/b"]);
      expect(c.avertissementPortee).toContain("plus de 2 pages");
      expect(c.avertissementPortee).toContain("sous-estimés");
      // Au plafond exact : pas d'avertissement.
      const exact = await preparerGsc(base.prisma, id, MAINTENANT, 7, 3);
      expect(exact.pagesTronquees).toBe(false);
      expect(exact.avertissementPortee).toBeNull();
      // Les totaux de l'outil restent ceux des pages retenues par défaut (plafond de 5 000) : 60 clics.
      const d = await donneesDe<Sortie & { avertissementPortee: string | null }>(lireSearchConsole, { siteId: id, jours: 7, dimension: null, limite: null }, base.contexte());
      expect(d.totaux.clics).toBe(60);
      expect(d.avertissementPortee).toBeNull();
    });

    it("trafic : les sessions GA4 sont filtrées par chemin selon la portée", async () => {
      const id = await siteAvecDernierJour("Ga", jour(), { scope: "SUBFOLDER", scopeValue: "ga.test/blog" });
      await page(id, "https://ga.test/blog/a", 4, 40, 80);
      for (const [chemin, sessions] of [["/blog/a", 7], ["/blog", 3], ["/Blog/x", 50], ["/blogger", 60], ["/autre", 70]] as const) {
        await base.prisma.ga4DailyPage.create({ data: { siteId: id, date: ilYaJours(3).toISOString().slice(0, 10), landingPage: chemin, sessions, conversions: 0 } });
      }
      const t = await donneesDe<{ ga4: { sessionsOrganiques: number; portee: { restreinte: boolean } }; searchConsole: { clics: number } }>(lireTraficSite, { siteId: id, jours: 7, limite: null }, base.contexte());
      expect(t.ga4.sessionsOrganiques).toBe(10);
      expect(t.ga4.portee.restreinte).toBe(true);
      expect(t.searchConsole.clics).toBe(4);
    });
  });

  it("période précédente sans aucun jour stocké : totaux précédents et variations null, requêtes sans comparaison (pas de « 0 clic »)", async () => {
    const id = await siteAvecDernierJour("SansAvant", jourIlYa(3));
    for (let j = 9; j >= 3; j -= 1) {
      await base.prisma.gscDay.upsert({ where: { siteId_date_device: { siteId: id, date: jourIlYa(j), device: "ALL" } }, update: {}, create: { siteId: id, date: jourIlYa(j), device: "ALL", clicks: 7, impressions: 70, ctr: 0.1, position: 3 } });
      await base.prisma.gscQueryDay.create({ data: { siteId: id, date: jourIlYa(j), query: "requete seule", clicks: 7, impressions: 70, positionSum: 210 } });
    }
    const d = await donneesDe<Sortie & { periodePrecedente: { du: string; au: string; joursAvecDonnees: number }; requetes: { elements: { clicsPrecedents: number | null; variationClicsPct: number | null }[] } }>(
      lireSearchConsole,
      { siteId: id, jours: 7, dimension: "requetes", limite: null },
      base.contexte(),
    );
    expect(d.totaux.clics).toBeGreaterThan(0);
    expect(d.totauxPrecedents).toBeNull();
    expect(d.variations).toBeNull();
    expect(d.periodePrecedente).toMatchObject({ du: jourIlYa(16), au: jourIlYa(10), joursAvecDonnees: 0 });
    expect(d.requetes.elements[0]).toMatchObject({ clicsPrecedents: null, variationClicsPct: null });
  });

  it("MAINTENANT sert d'horloge fixe", () => {
    expect(MAINTENANT.toISOString()).toBe("2026-12-12T12:00:00.000Z");
  });
});
});
