/**
 * `lire_indice_visibilite` : mêmes chiffres que l'écran Positions (Paysage). Base réelle ; l'écran est appelé par ses propres fonctions
 * (`loadRankContext` + `loadLandscapeView`, `src/lib/seo/rank-queries.ts`) sur la MÊME base : toute divergence = l'IA annoncerait un
 * autre chiffre que celui que l'utilisateur voit.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireIndiceVisibilite } from "./indice-visibilite";
import { creerBaseTest, donneesDe, echecDe, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

describe("lire_indice_visibilite (base réelle, comparée à l'écran)", () => {
  let base: BaseTest;
  let siteId: string;
  let autreSiteId: string;
  let motAuto: string;

  const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: null, appareil: null, lieu: null, periode: null, tri: null, limite: null, semaines: null, ...surcharge });

  async function motCle(site: string, query: string, volume: number | null, releves: Array<[string, number | null]>, device = "mobile"): Promise<string> {
    const k = await base.prisma.seoKeyword.create({ data: { siteId: site, seoSiteId: site, siteDomain: "x.test", query, status: "TRACKED", reason: SECRET, placeKey: 0 } });
    if (volume !== null) await base.prisma.seoKeywordMetric.create({ data: { query, locationCode: 2384, languageCode: "fr", volume } });
    for (const [weekStart, position] of releves) {
      await base.prisma.seoRankCheck.create({
        data: { siteId: site, keywordId: k.id, device, locationCode: 2384, languageCode: "fr", weekStart, position, url: position === null ? null : "https://x.test/p", results: "[]", checkedAt: new Date(`${weekStart}T08:00:00Z`) },
      });
    }
    return k.id;
  }

  beforeAll(async () => {
    base = await creerBaseTest("indice-visibilite");
    siteId = (await base.prisma.site.create({ data: { name: "Immo", domain: "immo.test", scopeValue: "immo.test", country: "ci", language: "fr" } })).id;
    autreSiteId = (await base.prisma.site.create({ data: { name: "Autre", domain: "autre.test", scopeValue: "autre.test", country: "ci", language: "fr" } })).id;
    // Période précédente : semaine du 2026-11-02 ; période courante : semaines du 11-16 au 12-07 (28 jours au 2026-12-12).
    motAuto = await motCle(siteId, "assurance auto", 1000, [["2026-11-02", 2], ["2026-11-23", 4], ["2026-12-07", 9]]);
    await motCle(siteId, "assurance santé", 300, [["2026-11-02", 6], ["2026-12-07", 6]]);
    await motCle(siteId, "assurance vie", null, [["2026-11-02", 15], ["2026-12-07", null]]);
    await motCle(siteId, "assurance moto", 150, [["2026-12-07", 3]]);
    await motCle(autreSiteId, "mot de l'autre site", 5000, [["2026-12-07", 1]]);
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  async function ecran(search: URLSearchParams = new URLSearchParams()) {
    // Import dynamique : `rank-queries` charge `@/lib/db`, qui doit viser la base de test (DATABASE_URL posé par `creerBaseTest`).
    const { loadLandscapeView, loadRankContext } = await import("@/lib/seo/rank-queries");
    const contexte = await loadRankContext(siteId, search, MAINTENANT);
    if (!contexte) throw new Error("site introuvable");
    return { contexte, vue: await loadLandscapeView(contexte) };
  }

  it("indice actuel, précédent, variation, courbes, trafic estimé et position moyenne = ceux de l'écran", async () => {
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId }), base.contexte());
    const { vue } = await ecran();
    expect(vue.visibility.value).not.toBeNull();
    expect(d.disponible).toBe(true);
    expect(d.visibilite.valeurPct).toBe(vue.visibility.value);
    expect(d.visibilite.valeurPrecedentePct).toBe(vue.visibility.previous);
    expect(d.visibilite.variationPoints).toBe(Math.round(((vue.visibility.value as number) - (vue.visibility.previous as number)) * 10) / 10);
    expect(d.visibilite.courbeSemaines).toEqual(vue.visibility.sparkline);
    expect(d.visibilite.courbePeriodePrecedente).toEqual(vue.visibility.previousSparkline);
    expect(d.semaineDesChiffres).toBe(vue.week);
    expect(d.autresIndicateursEcran.traficEstimeParMois.valeur).toBe(vue.estimatedTraffic.value);
    expect(d.autresIndicateursEcran.positionMoyenneDesClasses.valeur).toBe(vue.averagePosition.value);
    expect(d.autresIndicateursEcran.mouvements).toEqual(vue.moves);
    expect(d.autresIndicateursEcran.variations.map((v: Obj) => v.visibilitePoints)).toEqual(vue.variations.map((v) => v.visibilityPoints));
    expect(d.appareil).toBe(vue.device);
  });

  it("l'historique hebdomadaire reprend les valeurs de la courbe de l'écran (même ordre, mêmes semaines)", async () => {
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId }), base.contexte());
    const { vue } = await ecran();
    const semainesCourantes = (d.historiqueHebdomadaire as Obj[]).filter((h) => h.semaine >= d.periode.du && h.semaine <= d.periode.au).map((h) => h.visibilitePct);
    expect(semainesCourantes).toEqual(vue.visibility.sparkline);
  });

  it("les mots-clés responsables sont classés par impact, avec volume, CTR et contributions cohérents", async () => {
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId }), base.contexte());
    const lignes = d.motsCles.elements as Obj[];
    expect(lignes[0]).toMatchObject({ motCleId: motAuto, motCle: "assurance auto", volume: 1000, position: 9, positionAvant: 2 });
    expect(lignes[0].ctr).toBeCloseTo(0.02, 4);
    expect(lignes[0].ctrAvant).toBeCloseTo(0.15, 4);
    expect(lignes[0].variationPoints).toBeLessThan(0);
    // Tri croissant des variations ; une ligne sans volume est marquée à poids estimé.
    const variations = lignes.map((l) => l.variationPoints as number);
    expect([...variations].sort((a, b) => a - b)).toEqual(variations);
    expect(lignes.find((l) => l.motCle === "assurance vie")).toMatchObject({ volume: null, poidsEstime: true });
    // La somme de TOUTES les variations = la variation de l'indice (aux arrondis près).
    expect(Math.abs(d.decomposition.total - d.visibilite.variationPoints)).toBeLessThan(0.3);
    expect(d.motsCles.total).toBe(4);
    // Le mot-clé relevé seulement maintenant est signalé, et le mot-clé de l'autre site est absent.
    expect(lignes.find((l) => l.motCle === "assurance moto")).toMatchObject({ releveSeulement: "maintenant", positionAvant: null });
    expect(lignes.some((l) => String(l.motCle).includes("autre site"))).toBe(false);
  });

  it("tri hausses / poids et limite bornée", async () => {
    const hausses = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId, tri: "hausses", limite: 2 }), base.contexte());
    expect(hausses.motsCles.affiches).toBe(2);
    expect(hausses.motsCles.tronque).toBe(true);
    const v = (hausses.motsCles.elements as Obj[]).map((l) => l.variationPoints as number);
    expect([...v].sort((a, b) => b - a)).toEqual(v);
    const poids = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId, tri: "poids" }), base.contexte());
    expect((poids.motsCles.elements as Obj[])[0]?.motCle).toBe("assurance auto");
  });

  it("courbe calibrée enregistrée et récente : mêmes chiffres que l'écran ; courbe ancienne : l'outil n'écrit rien", async () => {
    const points = Array.from({ length: 20 }, (_, i) => Math.round((0.4 / (i + 1)) * 1e4) / 1e4);
    // L'écran (tests précédents) a enregistré des courbes standard en les recalculant : on les remplace.
    await base.prisma.seoCtrCurve.deleteMany({ where: { siteId } });
    // Le recalcul de l'écran est évité seulement si les trois courbes (all, desktop, mobile) sont récentes.
    for (const device of ["all", "desktop", "mobile"]) await base.prisma.seoCtrCurve.create({ data: { siteId, device, points: JSON.stringify(points), sampleImpressions: device === "mobile" ? 5000 : 0, computedAt: MAINTENANT } });
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId }), base.contexte());
    const { vue } = await ecran();
    expect(vue.ctrCurve?.source).toBe("calibrated");
    expect(d.courbe.source).toBe("calibrated");
    expect(d.visibilite.valeurPct).toBe(vue.visibility.value);
    expect(d.visibilite.valeurPrecedentePct).toBe(vue.visibility.previous);
    // Courbe de 30 jours : l'écran la recalculerait (écriture) ; l'outil la lit telle quelle, le dit, et ne modifie rien.
    const ancienne = new Date(MAINTENANT.getTime() - 30 * 86_400_000);
    await base.prisma.seoCtrCurve.updateMany({ where: { siteId }, data: { computedAt: ancienne } });
    const avant = await base.prisma.seoCtrCurve.findMany({ where: { siteId }, orderBy: { id: "asc" } });
    const d2 = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId }), base.contexte());
    expect(d2.courbe.ancienneDeJours).toBe(30);
    expect(d2.visibilite.valeurPct).toBe(d.visibilite.valeurPct);
    expect(await base.prisma.seoCtrCurve.findMany({ where: { siteId }, orderBy: { id: "asc" } })).toEqual(avant);
    await base.prisma.seoCtrCurve.deleteMany({ where: { siteId } });
  });

  it("appareil sans relevé : réponse claire, sans chiffre inventé", async () => {
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId, appareil: "desktop" }), base.contexte());
    expect(d.disponible).toBe(false);
    expect(d.raison).toBe("no-data-for-settings");
    expect(d.appareilsAvecReleves).toEqual(["mobile"]);
  });

  it("site inconnu, et site de la conversation par défaut", async () => {
    const r = await echecDe(lireIndiceVisibilite, entrees({ siteId: "inconnu" }), base.contexte());
    expect(r.code).toBe("INTROUVABLE");
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees(), base.contexte({ siteId }));
    expect(d.site.id).toBe(siteId);
  });

  it("résultat borné (12 000 caractères) et sans secret", async () => {
    const r = await lancerComplet(lireIndiceVisibilite, entrees({ siteId, limite: 15, semaines: 16 }), base.contexte());
    expect(JSON.stringify(r).length).toBeLessThan(12_000);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it("pire cas (15 mots-clés à noms longs, 16 semaines) : sortie < 12 000 caractères, JSON valide et non tronqué", async () => {
    const longSite = (await base.prisma.site.create({ data: { name: "Long", domain: "long.test", scopeValue: "long.test", country: "ci", language: "fr" } })).id;
    const lundis: string[] = [];
    for (let i = 0; i < 16; i++) lundis.push(new Date(Date.UTC(2026, 8, 7) + i * 7 * 86_400_000).toISOString().slice(0, 10));
    for (let k = 0; k < 20; k++) {
      const nom = `assurance habitation très longue requête numéro ${String(k).padStart(2, "0")} zone ${"x".repeat(12)}`;
      expect(nom.length).toBeGreaterThan(45);
      await motCle(longSite, nom, 100 + k * 37, lundis.map((w, i) => [w, ((k + i * 3) % 40) + 1] as [string, number | null]));
    }
    const r = await lancerComplet(lireIndiceVisibilite, entrees({ siteId: longSite, limite: 15, semaines: 16 }), base.contexte());
    expect(r.ok).toBe(true);
    expect(r.texteModele.length).toBeLessThan(12_000);
    const debut = r.texteModele.indexOf("{");
    const fin = r.texteModele.lastIndexOf("}");
    const json = JSON.parse(r.texteModele.slice(debut, fin + 1)) as Obj;
    expect(json.motsCles.affiches).toBe(15);
    expect(json.motsCles.total).toBe(20);
    expect(json.historiqueHebdomadaire.length).toBeGreaterThan(5);
    // Les entrées hors bornes sont refusées plutôt que d'allonger la sortie.
    await expect(donneesDe(lireIndiceVisibilite, entrees({ siteId: longSite, limite: 25 }), base.contexte())).rejects.toThrow();
  });

  it("mot-clé mesuré avant mais non mesuré maintenant : rangé à part, nombres exclus annoncés", async () => {
    const site = (await base.prisma.site.create({ data: { name: "Partiel", domain: "partiel.test", scopeValue: "partiel.test", country: "ci", language: "fr" } })).id;
    await motCle(site, "devis toiture", 500, [["2026-11-02", 3], ["2026-12-07", 3]]);
    const tronque = await motCle(site, "devis façade", 400, [["2026-11-02", 2], ["2026-12-07", null]]);
    await base.prisma.seoRankCheck.updateMany({ where: { keywordId: tronque, weekStart: "2026-12-07" }, data: { depthRead: 18 } });
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId: site }), base.contexte());
    expect(d.visibilite).toMatchObject({ motsClesExclusMaintenant: 1, motsClesExclusAvant: 0 });
    expect(d.decomposition.nonMesuresCetteSemaine.motsCles).toBe(1);
    expect(d.decomposition.plusReleves.motsCles).toBe(0);
    const ligne = (d.motsCles.elements as Obj[]).find((l) => l.motCleId === tronque)!;
    expect(ligne.etat).toBe("non mesuré cette semaine");
    expect(ligne.releveSeulement).toBeUndefined();
  });

  it("mot-clé non mesuré avant et mesuré maintenant : rangé à part, jamais un nouveau relevé ni un gain", async () => {
    const site = (await base.prisma.site.create({ data: { name: "Retour", domain: "retour.test", scopeValue: "retour.test", country: "ci", language: "fr" } })).id;
    await motCle(site, "devis peinture", 500, [["2026-11-02", 3], ["2026-12-07", 3]]);
    const revenu = await motCle(site, "devis carrelage", 400, [["2026-11-02", null], ["2026-12-07", 2]]);
    await base.prisma.seoRankCheck.updateMany({ where: { keywordId: revenu, weekStart: "2026-11-02" }, data: { depthRead: 18 } });
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId: site }), base.contexte());
    expect(d.visibilite).toMatchObject({ motsClesExclusMaintenant: 0, motsClesExclusAvant: 1 });
    expect(d.decomposition.nouvellementReleves.motsCles).toBe(0);
    expect(d.decomposition.nonMesuresSemainePrecedente.motsCles).toBe(1);
    const ligne = (d.motsCles.elements as Obj[]).find((l) => l.motCleId === revenu)!;
    expect(ligne.etat).toBe("non mesuré la semaine précédente");
    expect(ligne.releveSeulement).toBeUndefined();
    expect(d.note).toContain("n'est pas un gain de positions");
    expect(Math.abs(d.decomposition.total - d.visibilite.variationPoints)).toBeLessThan(0.3);
  });

  it("la décomposition expose l'écart d'arrondi avec la variation de l'indice", async () => {
    const d = await donneesDe<Obj>(lireIndiceVisibilite, entrees({ siteId }), base.contexte());
    expect(d.decomposition.noteArrondi).toContain("arrondi");
    expect(d.decomposition.ecartAvecVariationIndicePoints).toBeCloseTo(d.decomposition.total - d.visibilite.variationPoints, 2);
    expect(Math.abs(d.decomposition.ecartAvecVariationIndicePoints)).toBeLessThan(0.3);
  });
});
