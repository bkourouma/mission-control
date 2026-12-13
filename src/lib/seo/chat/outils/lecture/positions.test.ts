import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireHistoriqueMotCle, lirePositions, lireRelevesAConfirmer } from "./positions";
import { appeler, creerBaseTest, donneesDe, echecDe, lancerComplet, type BaseTest } from "./test-utils";

interface SerieSortie {
  appareil: string;
  position: number | null;
  evolutionPlaces: number | null;
  tendance: string;
  aConfirmer?: true;
  page: string | null;
}
interface SortiePositions {
  comptesSeries: { hausse: number; baisse: number; stable: number; nouveau: number; aConfirmer: number };
  motsClesTotal: number;
  motsCles: { total: number; affiches: number; tronque: boolean; elements: { motCleId: string; motCle: string; series: SerieSortie[] }[] };
}

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";
const SEMAINES = ["2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"];

describe("outils de positions (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let motA: string;
  let motB: string;
  let motB2: string;

  async function motCle(siteId: string, query: string, extra: { locationCode?: number; status?: "TRACKED" | "PROPOSED" | "REJECTED"; locationLabel?: string } = {}): Promise<string> {
    const k = await base.prisma.seoKeyword.create({
      data: { siteId, seoSiteId: siteId, siteDomain: "x.test", query, status: extra.status ?? "TRACKED", reason: SECRET, locationCode: extra.locationCode ?? null, locationLabel: extra.locationLabel ?? null, placeKey: extra.locationCode ?? 0 },
    });
    return k.id;
  }
  async function releve(siteId: string, keywordId: string, device: "mobile" | "desktop", weekStart: string, position: number | null, url: string | null = "https://a.test/page", locationCode = 2384) {
    await base.prisma.seoRankCheck.create({
      data: { siteId, keywordId, device, locationCode, languageCode: "fr", weekStart, position, url, results: position === null ? `[[1,"autre.test","${SECRET}"]]` : "[]" },
    });
  }

  beforeAll(async () => {
    base = await creerBaseTest("positions");
    siteA = (await base.prisma.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
    siteB = (await base.prisma.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
    await base.prisma.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } });
    // A : chute de 3 à 12 au dernier relevé, précédée de 4.
    motA = await motCle(siteA, "assurance auto", { locationCode: 2384, locationLabel: "Côte d'Ivoire" });
    for (const [i, p] of [3, 3, 3, 4, 12].entries()) await releve(siteA, motA, "mobile", SEMAINES[i] as string, p);
    // B : gain de 20 à 8.
    motB = await motCle(siteA, "assurance santé");
    await releve(siteA, motB, "mobile", "2026-11-09", 20);
    await releve(siteA, motB, "mobile", "2026-12-07", 8);
    // B2 : un seul relevé, non classé.
    motB2 = await motCle(siteA, "assurance voyage");
    await releve(siteA, motB2, "mobile", "2026-12-07", null);
    // Mot-clé proposé (statut différent) et mot-clé sans relevé.
    await motCle(siteA, "assurance moto", { status: "PROPOSED" });
    await motCle(siteA, "assurance vie");
    // Site B.
    const kb = await motCle(siteB, "autre site");
    await releve(siteB, kb, "mobile", "2026-12-07", 1);
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: null, jours: null, statut: null, appareil: null, lieu: null, recherche: null, tri: null, limite: null, ...surcharge });

  interface SortieSansReleve {
    motsCles: { elements: { motCleId: string }[] };
    motsClesSansReleveListe: { elements: { motCle: string; statut: string }[] };
  }

  describe("lire_positions", () => {
    it("renvoie motCleId, retrouve un mot-clé par recherche et liste ceux sans relevé (pour retirer / remettre en suivi)", async () => {
      const d = await donneesDe<SortieSansReleve>(lirePositions, entrees({ siteId: siteA, recherche: "santé" }), base.contexte());
      expect(d.motsCles.elements.map((m) => m.motCleId)).toEqual([motB]);
      const complet = await donneesDe<SortieSansReleve>(lirePositions, entrees({ siteId: siteA }), base.contexte());
      expect(complet.motsClesSansReleveListe.elements.map((m) => [m.motCle, m.statut])).toEqual([["assurance vie", "TRACKED"]]);
      const proposes = await donneesDe<SortieSansReleve>(lirePositions, entrees({ siteId: siteA, statut: "PROPOSED" }), base.contexte());
      expect(proposes.motsClesSansReleveListe.elements[0]).toMatchObject({ motCle: "assurance moto", statut: "PROPOSED" });
    });

    it("synthétise les relevés avec évolution, tendance et comptes", async () => {
      const d = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: siteA }), base.contexte());
      expect(d.motsClesTotal).toBe(4);
      expect(d.comptesSeries).toMatchObject({ hausse: 1, baisse: 1, stable: 0, nouveau: 1, aConfirmer: 1 });
      const [premier, second, troisieme] = d.motsCles.elements;
      expect(premier?.motCle).toBe("assurance auto");
      expect(premier?.series[0]).toMatchObject({ appareil: "mobile", position: 12, evolutionPlaces: -9, tendance: "baisse", aConfirmer: true });
      expect(second?.series[0]).toMatchObject({ position: null, tendance: "nouveau" });
      expect(troisieme?.motCle).toBe("assurance santé");
      expect(troisieme?.series[0]).toMatchObject({ position: 8, evolutionPlaces: 12, tendance: "hausse", });
      expect(d.motsCles.total).toBe(3);
    });

    it("trie, filtre et borne", async () => {
      const hausses = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: siteA, tri: "hausses" }), base.contexte());
      expect(hausses.motsCles.elements[0]?.motCle).toBe("assurance santé");
      const limite = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: siteA, limite: 1 }), base.contexte());
      expect(limite.motsCles).toMatchObject({ total: 3, affiches: 1, tronque: true });
      const proposes = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: siteA, statut: "PROPOSED" }), base.contexte());
      expect(proposes.motsClesTotal).toBe(1);
      expect(proposes.motsCles.total).toBe(0);
      const desktop = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: siteA, appareil: "desktop" }), base.contexte());
      expect(desktop.motsCles.total).toBe(0);
      const lieu = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: siteA, lieu: "ivoire" }), base.contexte());
      expect(lieu.motsCles.elements.map((m) => m.motCle)).toEqual(["assurance auto"]);
      const alpha = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: siteA, tri: "alphabetique" }), base.contexte());
      expect(alpha.motsCles.elements.map((m) => m.motCle)).toEqual(["assurance auto", "assurance santé", "assurance voyage"]);
    });

    it("cas vide, site inconnu, site manquant", async () => {
      const vide = await base.prisma.site.findFirstOrThrow({ where: { name: "Vide" } });
      const d = await donneesDe<SortiePositions>(lirePositions, entrees({ siteId: vide.id }), base.contexte());
      expect(d.motsClesTotal).toBe(0);
      expect(d.motsCles).toMatchObject({ total: 0, affiches: 0, tronque: false });
      expect((await echecDe(lirePositions, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
      expect((await echecDe(lirePositions, entrees(), base.contexte())).code).toBe("ENTREES_INVALIDES");
    });

    it("respecte le site de la conversation et ne fuit aucun secret", async () => {
      const d = await donneesDe<SortiePositions>(lirePositions, entrees(), base.contexte({ siteId: siteB }));
      expect(d.motsCles.elements.map((m) => m.motCle)).toEqual(["autre site"]);
      const tout = JSON.stringify(await donneesDe(lirePositions, entrees({ siteId: siteA }), base.contexte()));
      expect(tout).not.toContain(SECRET);
    });

    it("garde un texte final sous 12 000 caractères dans le pire cas", async () => {
      const site = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
      for (let i = 0; i < 60; i += 1) {
        const id = await motCle(site, `mot clé numéro ${i} ${"très long ".repeat(15)}`);
        for (const device of ["mobile", "desktop"] as const) {
          for (const [s, w] of SEMAINES.entries()) await releve(site, id, device, w, (i + s * 7) % 40 + 1, `https://gros.test/${"chemin-long/".repeat(20)}${i}`);
        }
      }
      const r = await lancerComplet(lirePositions, entrees({ siteId: site, limite: 15 }), base.contexte());
      expect(r.ok).toBe(true);
      
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain("tronqué");
    }, 60_000);
  });

  describe("lire_historique_mot_cle", () => {
    it("lit l'historique par identifiant et par texte exact", async () => {
      const d = await donneesDe<{ series: { elements: { appareil: string; releves: number; meilleurePosition: { position: number }; pirePosition: { position: number }; points: [string, number | null][] }[] } }>(
        lireHistoriqueMotCle,
        { siteId: null, motCleId: motA, texte: null, semaines: null, appareil: null },
        base.contexte(),
      );
      const s = d.series.elements[0];
      expect(s).toMatchObject({ appareil: "mobile", releves: 5, meilleurePosition: { position: 3 }, pirePosition: { position: 12 } });
      expect(s?.points[4]).toEqual(["2026-12-07", 12]);
      const parTexte = await donneesDe<{ series: { total: number } }>(lireHistoriqueMotCle, { siteId: siteA, motCleId: null, texte: "Assurance  AUTO", semaines: 2, appareil: "mobile" }, base.contexte());
      expect(parTexte.series.total).toBe(1);
    });

    it("refuse un mot-clé inconnu, d'un autre site, ou sans désignation", async () => {
      const inconnu = await echecDe(lireHistoriqueMotCle, { siteId: null, motCleId: "nope", texte: null, semaines: null, appareil: null }, base.contexte());
      expect(inconnu.code).toBe("INTROUVABLE");
      const autre = await echecDe(lireHistoriqueMotCle, { siteId: null, motCleId: motA, texte: null, semaines: null, appareil: null }, base.contexte({ siteId: siteB }));
      expect(autre.code).toBe("INTROUVABLE");
      expect((await echecDe(lireHistoriqueMotCle, { siteId: siteA, motCleId: null, texte: "absent", semaines: null, appareil: null }, base.contexte())).code).toBe("INTROUVABLE");
      expect((await echecDe(lireHistoriqueMotCle, { siteId: siteA, motCleId: null, texte: null, semaines: null, appareil: null }, base.contexte())).code).toBe("ENTREES_INVALIDES");
    });

    it("renvoie une série vide pour un mot-clé sans relevé et borne à 60 points", async () => {
      const sans = await base.prisma.seoKeyword.findFirstOrThrow({ where: { query: "assurance vie" } });
      const vide = await donneesDe<{ series: { total: number } }>(lireHistoriqueMotCle, { siteId: null, motCleId: sans.id, texte: null, semaines: null, appareil: null }, base.contexte());
      expect(vide.series.total).toBe(0);
      const site = (await base.prisma.site.create({ data: { name: "Long", domain: "long.test", scopeValue: "long.test" } })).id;
      const id = await motCle(site, "historique long");
      const lundi = new Date("2026-12-07T00:00:00Z");
      for (let i = 0; i < 70; i += 1) await releve(site, id, "mobile", new Date(lundi.getTime() - i * 7 * 86_400_000).toISOString().slice(0, 10), (i % 30) + 1);
      const d = await donneesDe<{ series: { elements: { points: unknown[] }[] } }>(lireHistoriqueMotCle, { siteId: site, motCleId: id, texte: null, semaines: 60, appareil: null }, base.contexte());
      expect(d.series.elements[0]?.points.length).toBeLessThanOrEqual(60);
      expect(d.series.elements[0]?.points.length).toBeGreaterThan(50);
      expect(JSON.stringify(d)).not.toContain(SECRET);
    });
  });

  describe("lire_releves_a_confirmer", () => {
    it("liste les baisses vues sur un seul relevé", async () => {
      const d = await donneesDe<{ seuilPlaces: number; baissesAConfirmer: { total: number; elements: { motCle: string; positionAvant: number; positionApres: number; placesPerdues: number }[] } }>(
        lireRelevesAConfirmer,
        { siteId: siteA, limite: null },
        base.contexte(),
      );
      expect(d.seuilPlaces).toBe(5);
      expect(d.baissesAConfirmer.total).toBe(1);
      expect(d.baissesAConfirmer.elements[0]).toMatchObject({ motCle: "assurance auto", positionAvant: 4, positionApres: 12, placesPerdues: 8 });
    });

    it("n'affiche plus la baisse quand l'autre appareil la confirme", async () => {
      for (const [i, p] of [3, 3, 3, 4, 14].entries()) await releve(siteA, motA, "desktop", SEMAINES[i] as string, p);
      const d = await donneesDe<{ baissesAConfirmer: { total: number } }>(lireRelevesAConfirmer, { siteId: siteA, limite: null }, base.contexte());
      expect(d.baissesAConfirmer.total).toBe(0);
    });

    it("cas vide, site inconnu et portée de la conversation", async () => {
      const d = await donneesDe<{ baissesAConfirmer: { total: number } }>(lireRelevesAConfirmer, { siteId: null, limite: null }, base.contexte({ siteId: siteB }));
      expect(d.baissesAConfirmer.total).toBe(0);
      expect((await echecDe(lireRelevesAConfirmer, { siteId: "inconnu", limite: null }, base.contexte())).code).toBe("INTROUVABLE");
      const r = await appeler(lireRelevesAConfirmer, { siteId: null, limite: 1 }, base.contexte({ siteId: siteA }));
      expect(r.ok).toBe(true);
    });
  });

  describe("plafond de lecture, semaine courante, appareil et lieu", () => {
    interface Serie2 { appareil: string; codeLieu: number; lieu: string | null; position: number | null; semaine: string; enRetard?: true; aConfirmer?: true }
    interface SortieComplete {
      semaineCourante: { desktop: string | null; mobile: string | null };
      releves: { tronque: boolean; lus: number; plafond: number };
      comptesSeries: { appareils: string[]; lieux: { codeLieu: number; lieu: string | null }[]; aConfirmer: number };
      comptesParAppareil: Record<"desktop" | "mobile", { series: number; hausse: number; baisse: number; stable: number; nouveau: number }>;
      motsCles: { elements: { motCle: string; series: Serie2[] }[] };
    }
    const nouveauSite = async (nom: string): Promise<string> => (await base.prisma.site.create({ data: { name: nom, domain: `${nom}.test`, scopeValue: `${nom}.test`, country: "ci" } })).id;

    it("au-delà du plafond, ce sont les semaines anciennes qui sautent : dernier relevé juste, troncature signalée", async () => {
      const site = await nouveauSite("plafond");
      const semaines = Array.from({ length: 16 }, (_, i) => new Date(Date.UTC(2026, 7, 24) + i * 7 * 86_400_000).toISOString().slice(0, 10));
      expect(semaines[15]).toBe("2026-12-07");
      const noms = Array.from({ length: 400 }, (_, i) => `kw${String(i).padStart(3, "0")}`);
      await base.prisma.seoKeyword.createMany({ data: noms.map((query) => ({ siteId: site, seoSiteId: site, siteDomain: "plafond.test", query, status: "TRACKED", reason: SECRET, placeKey: 2384, locationCode: 2384, locationLabel: "Côte d'Ivoire" })) });
      const ids = await base.prisma.seoKeyword.findMany({ where: { seoSiteId: site }, select: { id: true } });
      const lignes = ids.flatMap(({ id }) => (["desktop", "mobile"] as const).flatMap((device) => semaines.map((weekStart, i) => ({ siteId: site, keywordId: id, device, locationCode: 2384, languageCode: "fr", weekStart, position: 1 + i, url: "https://plafond.test/p", results: "[]" }))));
      expect(lignes.length).toBe(12_800);
      for (let i = 0; i < lignes.length; i += 2_000) await base.prisma.seoRankCheck.createMany({ data: lignes.slice(i, i + 2_000) });

      const d = await donneesDe<SortieComplete>(lirePositions, entrees({ siteId: site, jours: 90, tri: "alphabetique", limite: 3 }), base.contexte());
      expect(d.releves).toEqual({ tronque: true, lus: 12_000, plafond: 12_000 });
      for (const m of d.motsCles.elements) {
        expect(m.series).toHaveLength(2);
        for (const s of m.series) expect(s).toMatchObject({ position: 16, semaine: "2026-12-07", codeLieu: 2384, lieu: "Côte d'Ivoire" });
        expect(m.series.map((s) => s.appareil).sort()).toEqual(["desktop", "mobile"]);
      }
      expect(d.semaineCourante).toEqual({ desktop: "2026-12-07", mobile: "2026-12-07" });

      const h = await donneesDe<{ releves: { tronque: boolean }; series: { elements: { appareil: string; points: [string, number | null][] }[] } }>(
        lireHistoriqueMotCle, { siteId: site, motCleId: ids[0]?.id ?? null, texte: null, semaines: 20, appareil: null }, base.contexte());
      expect(h.releves.tronque).toBe(false);
      for (const s of h.series.elements) {
        const dates = s.points.map((p) => p[0]);
        expect([...dates].sort()).toEqual(dates);
        expect(s.points.at(-1)).toEqual(["2026-12-07", 16]);
      }
    }, 120_000);

    it("la semaine courante suit la règle des alertes : un relevé écarté la définit, la série en retard n'est pas évaluée", async () => {
      const site = await nouveauSite("semaine");
      const id = await motCle(site, "mot semaine", { locationCode: 2384, locationLabel: "Côte d'Ivoire" });
      for (const [i, p] of [3, 3, 3, 4, 14].entries()) await releve(site, id, "mobile", SEMAINES[i] as string, p);
      const avant = await donneesDe<SortieComplete>(lirePositions, entrees({ siteId: site }), base.contexte());
      expect(avant.semaineCourante.mobile).toBe("2026-12-07");
      expect(avant.comptesSeries.aConfirmer).toBe(1);

      // Relevé du lundi suivant sans position ni page de résultats lue : écarté, mais il fait de cette semaine la semaine courante.
      await base.prisma.seoRankCheck.create({ data: { siteId: site, keywordId: id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-12-14", position: null, url: null, results: "[]" } });
      const apres = await donneesDe<SortieComplete>(lirePositions, entrees({ siteId: site }), base.contexte());
      expect(apres.semaineCourante.mobile).toBe("2026-12-14");
      expect(apres.motsCles.elements[0]?.series[0]).toMatchObject({ position: 14, semaine: "2026-12-07", enRetard: true });
      expect(apres.comptesSeries.aConfirmer).toBe(0);

      // Même résultat que le chargeur des alertes (semaine courante, relevé courant écarté → couple en attente).
      const { loadRankData } = await import("@/lib/seo/alerts/rank-data");
      const alertes = await loadRankData(site, { priorityTag: "prioritaire", withCompetitors: false });
      expect(alertes.pairs).toHaveLength(0);
      expect(alertes.pending.size).toBe(1);
    });

    it("limites de semaine : dimanche 23:59 UTC et lundi 00:00 UTC tombent dans des semaines différentes (weekStartOf)", async () => {
      const site = await nouveauSite("limite");
      const id = await motCle(site, "mot limite");
      for (const w of ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"]) await releve(site, id, "desktop", w, 5);
      const points = async (maintenant: string): Promise<string[]> => {
        const d = await donneesDe<{ series: { elements: { points: [string, number | null][] }[] } }>(
          lireHistoriqueMotCle, { siteId: site, motCleId: id, texte: null, semaines: 1, appareil: null }, base.contexte({ maintenant: () => new Date(maintenant) }));
        return (d.series.elements[0]?.points ?? []).map((p) => p[0]);
      };
      // Lundi 00:00 UTC : « il y a 1 semaine » = dimanche 29/11 23:59 → semaine du 23/11 ; ce lundi-là appartient à la semaine du 30/11.
      expect(await points("2026-12-07T00:00:00Z")).toEqual(["2026-11-30", "2026-12-07"]);
      // Dimanche 23:59:59 UTC : encore la semaine du 30/11 ; 1 semaine avant = 29/11 23:59:59 → semaine du 23/11.
      expect(await points("2026-12-06T23:59:59Z")).toEqual(["2026-11-23", "2026-11-30", "2026-12-07"]);
      const { weekStartOf } = await import("@/lib/seo/rank-types");
      expect(weekStartOf(new Date("2026-12-06T23:59:59Z"))).toBe("2026-11-30");
      expect(weekStartOf(new Date("2026-12-07T00:00:00Z"))).toBe("2026-12-07");
    });

    it("n'agrège jamais ordinateur et mobile en silence : appareil et lieu partout", async () => {
      const site = await nouveauSite("appareils");
      const id = await motCle(site, "double appareil", { locationCode: 2384, locationLabel: "Côte d'Ivoire" });
      for (const [i, w] of ["2026-11-23", "2026-11-30", "2026-12-07"].entries()) {
        await releve(site, id, "desktop", w, 3 - Math.min(i, 1));
        await releve(site, id, "mobile", w, 40 + i * 5);
      }
      await releve(site, id, "desktop", "2026-12-07", 9, "https://a.test/p", 2250);
      const d = await donneesDe<SortieComplete>(lirePositions, entrees({ siteId: site }), base.contexte());
      expect(d.comptesSeries.appareils).toEqual(["desktop", "mobile"]);
      expect(d.comptesSeries.lieux.map((l) => l.codeLieu).sort()).toEqual([2250, 2384]);
      expect(d.comptesParAppareil.mobile).toMatchObject({ series: 1, baisse: 1 });
      expect(d.comptesParAppareil.desktop).toMatchObject({ series: 2, hausse: 1, nouveau: 1 });
      const series = d.motsCles.elements[0]?.series ?? [];
      for (const s of series) expect(typeof s.appareil).toBe("string");
      const mobile = series.find((s) => s.appareil === "mobile");
      expect(mobile).toMatchObject({ position: 50, codeLieu: 2384, lieu: "Côte d'Ivoire" });
      const desktop2384 = (await donneesDe<SortieComplete>(lirePositions, entrees({ siteId: site, appareil: "desktop", lieu: "2384" }), base.contexte())).motsCles.elements[0]?.series[0];
      expect(desktop2384).toMatchObject({ appareil: "desktop", position: 2, codeLieu: 2384 });

      const h = await donneesDe<{ series: { elements: { appareil: string; codeLieu: number; lieu: string | null; pirePosition: { position: number } }[] } }>(
        lireHistoriqueMotCle, { siteId: site, motCleId: id, texte: null, semaines: null, appareil: null }, base.contexte());
      expect(h.series.elements).toHaveLength(3);
      expect(h.series.elements.find((s) => s.appareil === "desktop" && s.codeLieu === 2250)).toMatchObject({ lieu: "pays FR" });
      expect(h.series.elements.find((s) => s.appareil === "mobile")).toMatchObject({ codeLieu: 2384, lieu: "Côte d'Ivoire", pirePosition: { position: 50 } });
    });
  });
});
