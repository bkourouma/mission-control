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

  describe("fiabilité du dernier relevé", () => {
    it("transmet la profondeur lue et signale un relevé faible", async () => {
      const site = (await base.prisma.site.create({ data: { name: "Faible", domain: "faible.test", scopeValue: "faible.test" } })).id;
      const k = await motCle(site, "faible");
      await releve(site, k, "mobile", "2026-11-30", 4);
      await releve(site, k, "mobile", "2026-12-07", 25);
      await base.prisma.seoRankCheck.updateMany({ where: { keywordId: k, weekStart: "2026-12-07" }, data: { status: "SUSPECT", confirmStatus: "FAILED", depthRead: 30, checkedAt: new Date("2026-12-07T06:00:00.000Z") } });
      const sortie = JSON.stringify(await donneesDe(lirePositions, entrees({ siteId: site }), base.contexte()));
      expect(sortie).toContain('"profondeurLue":30');
      expect(sortie).toContain('"releveFaible":true');
      const historique = JSON.stringify(await donneesDe(lireHistoriqueMotCle, { siteId: site, motCleId: k, texte: null, semaines: null, appareil: null }, base.contexte()));
      expect(historique).toContain('"releveFaible":true');
    });
  });

  describe("mêmes conclusions que les alertes", () => {
    it("relevé tronqué et relevé faible : le chat et les alertes disent la même chose", async () => {
      const site = (await base.prisma.site.create({ data: { name: "Accord", domain: "accord.test", scopeValue: "accord.test", country: "CI" } })).id;
      const cas: Array<[string, number | null, Record<string, unknown>]> = [
        ["tronque loin", null, { depthRead: 30 }],
        ["tronque court", null, { depthRead: 5 }],
        ["faible", 25, { status: "SUSPECT", confirmStatus: "FAILED" }],
        ["en attente", 25, { status: "SUSPECT", confirmStatus: "PENDING", checkedAt: new Date("2026-12-12T06:00:00.000Z") }],
      ];
      for (const [query, position, data] of cas) {
        const k = await motCle(site, query);
        await releve(site, k, "mobile", "2026-11-30", 4);
        await releve(site, k, "mobile", "2026-12-07", position);
        await base.prisma.seoRankCheck.updateMany({ where: { keywordId: k, weekStart: "2026-12-07" }, data });
      }
      const { loadRankData } = await import("@/lib/seo/alerts/rank-data");
      const { assessDecline, leftTop10, lostAtLeast } = await import("@/lib/seo/alerts/rank-rules");
      const { pairs } = await loadRankData(site, { priorityTag: "", withCompetitors: false, now: base.contexte().maintenant() });
      const alertes = pairs.filter((p) => [lostAtLeast(5), leftTop10].some((t) => assessDecline(p, t).status === "unconfirmed")).map((p) => p.query).sort();
      const chat = await donneesDe<{ baissesAConfirmer: { elements: { motCle: string }[] } }>(lireRelevesAConfirmer, { siteId: site, limite: null }, base.contexte());
      expect(alertes).toContain("tronque loin");
      expect(alertes).toContain("faible");
      expect(chat.baissesAConfirmer.elements.map((l) => l.motCle).sort()).toEqual(alertes);
    });
  });

  describe("rupture de méthode du 28/12/2026", () => {
    const avertissement = async (semaines: [string, string]) => {
      const site = (await base.prisma.site.create({ data: { name: `Rupture ${semaines[0]}`, domain: `r${semaines[0]}.test`, scopeValue: `r${semaines[0]}.test` } })).id;
      const k = await motCle(site, "rupture");
      await releve(site, k, "mobile", semaines[0], 3);
      await releve(site, k, "mobile", semaines[1], 30);
      const ctx = { ...base.contexte(), maintenant: () => new Date(`${semaines[1]}T12:00:00Z`) };
      const sorties: (string | undefined)[] = [];
      for (const [outil, e] of [[lirePositions, entrees({ siteId: site })], [lireRelevesAConfirmer, { siteId: site, limite: null }], [lireHistoriqueMotCle, { siteId: site, motCleId: k, texte: null, semaines: null, appareil: null }]] as const) {
        sorties.push((await donneesDe<{ avertissementMethode?: string }>(outil as typeof lirePositions, e as never, ctx)).avertissementMethode);
      }
      return sorties;
    };

    it("variation à cheval : champ d'avertissement", async () => {
      for (const a of await avertissement(["2026-12-21", "2026-12-28"])) expect(a).toContain("deux méthodes différentes");
    });

    it("après la rupture : aucun champ", async () => {
      expect(await avertissement(["2027-01-04", "2027-01-11"])).toEqual([undefined, undefined, undefined]);
    });
  });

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
      expect(s?.points[4]).toEqual(["2026-12-07", 12, 0]);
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

      const h = await donneesDe<{ releves: { tronque: boolean }; series: { elements: { appareil: string; points: [string, number | null, number | null][] }[] } }>(
        lireHistoriqueMotCle, { siteId: site, motCleId: ids[0]?.id ?? null, texte: null, semaines: 20, appareil: null }, base.contexte());
      expect(h.releves.tronque).toBe(false);
      for (const s of h.series.elements) {
        const dates = s.points.map((p) => p[0]);
        expect([...dates].sort()).toEqual(dates);
        expect(s.points.at(-1)).toEqual(["2026-12-07", 16, 0]);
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

  describe("pages classées et changements de page dans l'historique", () => {
    interface PointsSerie {
      appareil: string;
      codeLieu: number;
      points: [string, number | null, number | null][];
      pagesClassees: string[];
      pagesClasseesTronquees?: true;
      dernierePosition: { page: string | null } | null;
      changementsPage: { total: number; affiches: number; tronque: boolean; elements: { date: string; pageAvant: string | null; pageApres: string | null; positionAvant: number | null; positionApres: number | null; annotationsProches: { date: string; pr?: number; depot?: string; pageTouchee: string }[] }[] };
    }
    interface SortieHist {
      sortieReduite?: true;
      note: string;
      series: { total: number; elements: PointsSerie[] };
    }
    const nouveauSite = async (nom: string): Promise<string> => (await base.prisma.site.create({ data: { name: nom, domain: `${nom}.test`, scopeValue: `${nom}.test` } })).id;
    const histo = (site: string, id: string, extra: Record<string, unknown> = {}) =>
      ({ siteId: site, motCleId: id, texte: null, semaines: null, appareil: null, ...extra });

    it("chaque point porte l'indice de sa page ; sans URL = null ; changements datés avec mise en ligne proche et sans fausse corrélation", async () => {
      const site = await nouveauSite("histpage");
      const id = await motCle(site, "mot page");
      const A = "https://histpage.test/a";
      const B = "https://histpage.test/b/";
      for (const [w, p, u] of [["2026-11-09", 5, A], ["2026-11-16", 6, A], ["2026-11-23", 7, null], ["2026-11-30", 4, B], ["2026-12-07", 3, B]] as const) await releve(site, id, "mobile", w, p, u);
      await base.prisma.rankedPageChange.create({ data: { siteId: site, motCleId: id, appareil: "mobile", codeLieu: 2384, date: "2026-11-30", pageAvant: A, pageApres: B, positionAvant: 7, positionApres: 4 } });
      // Hors période (26 semaines) : ignoré.
      await base.prisma.rankedPageChange.create({ data: { siteId: site, motCleId: id, appareil: "mobile", codeLieu: 2384, date: "2026-02-02", pageAvant: B, pageApres: A, positionAvant: 7, positionApres: 4 } });
      // Autre appareil : une série sans relevé n'est pas inventée.
      await base.prisma.rankedPageChange.create({ data: { siteId: site, motCleId: id, appareil: "desktop", codeLieu: 2384, date: "2026-11-30", pageAvant: A, pageApres: B, positionAvant: null, positionApres: 4 } });
      const detail = (pages: string[]) => JSON.stringify({ pr: 12, depot: "org/repo", pages, pagesProbables: [] });
      await base.prisma.seoChartAnnotation.create({ data: { siteId: site, date: "2026-11-27", type: "deploy", label: "PR n°12", source: "autopilot", ref: "pr:org/repo#12", detail: detail(["https://histpage.test/b"]) } });
      await base.prisma.seoChartAnnotation.create({ data: { siteId: site, date: "2026-11-28", type: "deploy", label: "PR n°13", source: "autopilot", ref: "pr:org/repo#13", detail: detail(["https://histpage.test/contact"]) } });
      await base.prisma.seoChartAnnotation.create({ data: { siteId: site, date: "2026-11-15", type: "deploy", label: "PR n°14", source: "autopilot", ref: "pr:org/repo#14", detail: detail(["https://histpage.test/b"]) } });

      const d = await donneesDe<SortieHist>(lireHistoriqueMotCle, histo(site, id), base.contexte());
      expect(d.series.total).toBe(1);
      const s = d.series.elements[0] as PointsSerie;
      expect(s.appareil).toBe("mobile");
      expect(s.pagesClassees).toEqual(["/b/", "/a"]);
      expect(s.points).toEqual([["2026-11-09", 5, 1], ["2026-11-16", 6, 1], ["2026-11-23", 7, null], ["2026-11-30", 4, 0], ["2026-12-07", 3, 0]]);
      expect(s.dernierePosition?.page).toBe("https://histpage.test/b/");
      expect(s.changementsPage.total).toBe(1);
      expect(s.changementsPage.elements).toHaveLength(1);
      expect(s.changementsPage.elements[0]).toMatchObject({ date: "2026-11-30", pageAvant: "/a", pageApres: "/b/", positionAvant: 7, positionApres: 4 });
      expect(s.changementsPage.elements[0]?.annotationsProches).toEqual([{ date: "2026-11-27", libelle: "PR n°12", pr: 12, depot: "org/repo", pageTouchee: "/b" }]);
      expect(d.note).toContain("JAMAIS une preuve de cause");
      expect(d.sortieReduite).toBeUndefined();

      // Filtre appareil : seul le desktop (changement sans relevé desktop = aucune série).
      const desktop = await donneesDe<SortieHist>(lireHistoriqueMotCle, histo(site, id, { appareil: "desktop" }), base.contexte());
      expect(desktop.series.total).toBe(0);
    });

    it("un relevé sans URL n'est jamais compté comme un changement, et un mot-clé sans changement a une liste vide", async () => {
      const site = await nouveauSite("histsans");
      const id = await motCle(site, "sans changement");
      await releve(site, id, "mobile", "2026-11-30", 9, null);
      await releve(site, id, "mobile", "2026-12-07", 8, "https://histsans.test/p");
      const d = await donneesDe<SortieHist>(lireHistoriqueMotCle, histo(site, id), base.contexte());
      const s = d.series.elements[0] as PointsSerie;
      expect(s.points).toEqual([["2026-11-30", 9, null], ["2026-12-07", 8, 0]]);
      expect(s.changementsPage).toMatchObject({ total: 0, affiches: 0, tronque: false, elements: [] });
    });

    it("limite à 8 pages classées (signalé), changements à 20 par série", async () => {
      const site = await nouveauSite("histhuit");
      const id = await motCle(site, "dix pages");
      const lundi = new Date("2026-12-07T00:00:00Z");
      const semaine = (i: number) => new Date(lundi.getTime() - i * 7 * 86_400_000).toISOString().slice(0, 10);
      for (let i = 0; i < 24; i += 1) await releve(site, id, "mobile", semaine(i), 5, `https://histhuit.test/p${i % 10}`);
      for (let i = 0; i < 23; i += 1) await base.prisma.rankedPageChange.create({ data: { siteId: site, motCleId: id, appareil: "mobile", codeLieu: 2384, date: semaine(i), pageAvant: `https://histhuit.test/p${(i + 1) % 10}`, pageApres: `https://histhuit.test/p${i % 10}`, positionAvant: 5, positionApres: 5 } });
      const d = await donneesDe<SortieHist>(lireHistoriqueMotCle, histo(site, id, { semaines: 26 }), base.contexte());
      const s = d.series.elements[0] as PointsSerie;
      expect(s.pagesClassees).toHaveLength(8);
      expect(s.pagesClasseesTronquees).toBe(true);
      expect(s.points.filter((p) => p[2] === null).length).toBeGreaterThan(0);
      expect(s.changementsPage).toMatchObject({ total: 23, affiches: 20, tronque: true });
      expect(s.changementsPage.elements[0]?.date).toBe("2026-12-07");
    });

    it("sortie réduite par étapes, JSON valide sous 12 000 caractères (2 appareils × 4 lieux × 60 points, URL longues, changements nombreux)", async () => {
      const site = await nouveauSite("histgros");
      const id = await motCle(site, "gros historique");
      const lundi = new Date("2026-12-07T00:00:00Z");
      const semaine = (i: number) => new Date(lundi.getTime() - i * 7 * 86_400_000).toISOString().slice(0, 10);
      const url = (i: number) => `https://histgros.test/${"chemin-long/".repeat(25)}p${i % 12}`;
      const donnees: { siteId: string; keywordId: string; device: string; locationCode: number; languageCode: string; weekStart: string; position: number; url: string; results: string }[] = [];
      const changements: { siteId: string; motCleId: string; appareil: string; codeLieu: number; date: string; pageAvant: string; pageApres: string; positionAvant: number; positionApres: number }[] = [];
      for (const device of ["desktop", "mobile"]) {
        for (const lieu of [2384, 2250, 2840, 2826]) {
          for (let i = 0; i < 60; i += 1) {
            donnees.push({ siteId: site, keywordId: id, device, locationCode: lieu, languageCode: "fr", weekStart: semaine(i), position: (i % 30) + 1, url: url(i), results: "[]" });
            if (i < 20) changements.push({ siteId: site, motCleId: id, appareil: device, codeLieu: lieu, date: semaine(i), pageAvant: url(i + 1), pageApres: url(i), positionAvant: 4, positionApres: 3 });
          }
        }
      }
      await base.prisma.seoRankCheck.createMany({ data: donnees });
      await base.prisma.rankedPageChange.createMany({ data: changements });
      for (let i = 0; i < 20; i += 1) {
        await base.prisma.seoChartAnnotation.create({ data: { siteId: site, date: semaine(i), type: "deploy", label: `PR ${"libellé long ".repeat(10)}${i}`, source: "autopilot", ref: `pr:org/repo#${i}`, detail: JSON.stringify({ pr: i + 1, depot: "org/repo", pages: [url(i), url(i + 1)], pagesProbables: [] }) } });
      }
      const r = await lancerComplet(lireHistoriqueMotCle, histo(site, id, { semaines: 60 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain(SECRET);
      const d = await donneesDe<SortieHist>(lireHistoriqueMotCle, histo(site, id, { semaines: 60 }), base.contexte());
      const json = JSON.stringify(d);
      expect(json.length).toBeLessThanOrEqual(12_000);
      expect(() => JSON.parse(json)).not.toThrow();
      expect(d.sortieReduite).toBe(true);
      expect(d.series.elements.length).toBeGreaterThan(0);
      // Les points gardés sont les plus récents, dans l'ordre chronologique, et leurs indices restent valides.
      for (const s of d.series.elements) {
        expect(s.points.at(-1)?.[0]).toBe("2026-12-07");
        for (const p of s.points) expect(p[2] === null || p[2] < s.pagesClassees.length).toBe(true);
        expect(s.points.map((p) => p[0])).toEqual([...s.points.map((p) => p[0])].sort());
      }
    }, 120_000);
  });
});
