import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireVueEnsembleSite, listerSites } from "./sites";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, jourIlYa, lancerComplet, type BaseTest } from "./test-utils";

interface SiteListe {
  id: string;
  nom: string;
  domaine: string;
  dossier: string | null;
  archive: boolean;
  depotGithub: { nom: string; prOuvertes: number | null } | null;
  services: { searchConsole: boolean; ga4: boolean; umami: boolean };
  alertesSeoOuvertes: number;
  preparation: { nombreBlocages: number; blocages: string[] } | null;
}
interface Liste {
  total: number;
  affiches: number;
  tronque: boolean;
  sites: SiteListe[];
}

describe("outils sites (base réelle)", () => {
  let base: BaseTest;
  let alphaId = "";
  let betaId = "";
  let vide = "";

  beforeAll(async () => {
    base = await creerBaseTest("sites");
    const p = base.prisma;
    const dossier = await p.siteFolder.create({ data: { name: "Clients" } });
    const alpha = await p.site.create({
      data: { name: "ImmoTopia", domain: "immotopia.cloud", scopeValue: "immotopia.cloud", gscProperty: "sc-domain:immotopia.cloud", umamiWebsiteId: "umami-alpha", folderId: dossier.id },
    });
    const beta = await p.site.create({ data: { name: "Beta Archive", domain: "beta.test", scopeValue: "beta.test", archivedAt: ilYaJours(40) } });
    const gamma = await p.site.create({ data: { name: "Gamma", domain: "gamma.test", scopeValue: "gamma.test" } });
    alphaId = alpha.id;
    betaId = beta.id;
    vide = gamma.id;

    const projet = await p.project.create({ data: { name: "Projet ImmoTopia" } });
    await p.projectRepo.create({ data: { projectId: projet.id, fullName: "acme/immotopia", siteId: "umami-alpha", defaultBranch: "master", openPrs: 2 } });
    await p.seoSiteReadiness.create({ data: { siteId: alphaId, checkedAt: ilYaJours(1), technology: "nextjs", blockers: JSON.stringify(["Aucune connexion analytique confirmée"]) } });

    await p.seoAlert.createMany({
      data: [
        { siteId: alphaId, kind: "page_error", dedupKey: "a1", subject: "/", title: "Page en erreur", severity: "critical", status: "OPEN" },
        { siteId: alphaId, kind: "traffic_drop", dedupKey: "a2", subject: "site", title: "Baisse de trafic", severity: "warning", status: "OPEN" },
        { siteId: alphaId, kind: "page_error", dedupKey: "a3", subject: "/x", title: "Ancienne", severity: "info", status: "RESOLVED" },
        { siteId: betaId, kind: "page_error", dedupKey: "b1", subject: "/", title: "Autre site", severity: "critical", status: "OPEN" },
      ],
    });

    // Collectes
    await p.seoSyncRun.create({ data: { siteId: alphaId, source: "GSC", kind: "DAILY", status: "SUCCESS", rowCount: 120, rangeTo: jourIlYa(3), startedAt: ilYaJours(1), finishedAt: ilYaJours(1) } });
    await p.seoSyncRun.create({ data: { siteId: alphaId, source: "GSC", kind: "DAILY", status: "FAILED", error: "Quota dépassé", startedAt: ilYaJours(5) } });
    await p.seoSyncRun.create({ data: { siteId: alphaId, source: "GA4", kind: "DAILY", status: "SUCCESS", startedAt: ilYaJours(2), finishedAt: ilYaJours(2) } });

    await p.siteAudit.create({ data: { siteId: alphaId, status: "SUCCESS", trigger: "MANUAL", startedAt: ilYaJours(4), finishedAt: ilYaJours(4), healthScore: 82.4, optimizationScore: 70, errorCount: 3, warningCount: 5, pagesCrawled: 40 } });

    // Search Console : 28 jours finissant il y a 3 jours (actuel) et les 28 précédents
    for (let i = 3; i < 31; i++) await p.gscDay.create({ data: { siteId: alphaId, date: jourIlYa(i), device: "ALL", clicks: 10, impressions: 100, ctr: 0.1, position: 8 } });
    for (let i = 31; i < 59; i++) await p.gscDay.create({ data: { siteId: alphaId, date: jourIlYa(i), device: "ALL", clicks: 5, impressions: 100, ctr: 0.05, position: 9 } });

    // Positions : 3 mots-clés suivis, 2 semaines
    const mots = [];
    for (const q of ["agence immobiliere", "syndic abidjan", "gestion locative"]) {
      mots.push(await p.seoKeyword.create({ data: { siteId: "umami-alpha", seoSiteId: alphaId, siteDomain: "immotopia.cloud", query: q, status: "TRACKED" } }));
    }
    const rang = async (kw: string, semaine: string, position: number | null) =>
      p.seoRankCheck.create({ data: { siteId: alphaId, keywordId: kw, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: semaine, position } });
    await rang(mots[0].id, "2026-12-07", 3);
    await rang(mots[0].id, "2026-11-30", 6);
    await rang(mots[1].id, "2026-12-07", 12);
    await rang(mots[1].id, "2026-11-30", 9);
    await rang(mots[2].id, "2026-12-07", null);
    await rang(mots[2].id, "2026-11-30", 20);

    await p.seoRecommendation.createMany({
      data: [
        { siteId: alphaId, source: "AUDIT", fingerprint: "r1", title: "R1", status: "PROPOSED", kind: "CODE" },
        { siteId: alphaId, source: "AUDIT", fingerprint: "r2", title: "R2", status: "PR_OPEN", kind: "CODE" },
        { siteId: alphaId, source: "AUDIT", fingerprint: "r3", title: "R3", status: "PROPOSED", kind: "EXTERNAL_MANUAL" },
        { siteId: alphaId, source: "AUDIT", fingerprint: "r4", title: "R4", status: "DONE", kind: "CODE" },
        { siteId: betaId, source: "AUDIT", fingerprint: "r5", title: "Autre", status: "PROPOSED", kind: "CODE" },
      ],
    });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  describe("lister_sites", () => {
    it("liste les sites actifs avec dépôt, services, alertes et préparation", async () => {
      const d = await donneesDe<Liste>(listerSites, { recherche: null, inclureArchives: null, limite: null }, base.contexte());
      expect(d.total).toBe(2);
      const alpha = d.sites.find((s) => s.id === alphaId);
      expect(alpha).toMatchObject({ nom: "ImmoTopia", dossier: "Clients", archive: false, alertesSeoOuvertes: 2 });
      expect(alpha?.depotGithub).toMatchObject({ nom: "acme/immotopia", prOuvertes: 2 });
      expect(alpha?.services).toEqual({ searchConsole: true, ga4: false, umami: true });
      expect(alpha?.preparation?.nombreBlocages).toBe(1);
      expect(d.sites.find((s) => s.id === vide)?.depotGithub).toBeNull();
      expect(d.sites.some((s) => s.id === betaId)).toBe(false);
    });

    it("renvoie les dossiers (id, nom, nombre de sites) en conversation générale, jamais dans une conversation de site", async () => {
      const dossier = await base.prisma.siteFolder.findFirstOrThrow({ where: { name: "Clients" } });
      const d = await donneesDe<Liste & { dossiers?: { id: string; nom: string; nombreSites: number }[] }>(listerSites, { recherche: null, inclureArchives: null, limite: null }, base.contexte());
      expect(d.dossiers).toEqual([{ id: dossier.id, nom: "Clients", nombreSites: 1 }]);
      expect((d.sites.find((s) => s.id === alphaId) as unknown as { dossierId: string }).dossierId).toBe(dossier.id);
      const dansSite = await donneesDe<Liste & { dossiers?: unknown }>(listerSites, { recherche: null, inclureArchives: null, limite: null }, base.contexte({ siteId: alphaId }));
      expect(dansSite.dossiers).toBeUndefined();
      expect(JSON.stringify(dansSite)).not.toContain("Clients");
    });

    it("filtre par texte et inclut les archivés à la demande", async () => {
      const d = await donneesDe<Liste>(listerSites, { recherche: "immotopia", inclureArchives: null, limite: null }, base.contexte());
      expect(d.sites.map((s) => s.id)).toEqual([alphaId]);
      const tous = await donneesDe<Liste>(listerSites, { recherche: "beta", inclureArchives: true, limite: null }, base.contexte());
      expect(tous.sites[0]).toMatchObject({ id: betaId, archive: true });
      const aucun = await donneesDe<Liste>(listerSites, { recherche: "zzz-introuvable", inclureArchives: null, limite: null }, base.contexte());
      expect(aucun).toMatchObject({ total: 0, affiches: 0, tronque: false, sites: [] });
    });

    it("borne la liste et signale la troncature", async () => {
      const d = await donneesDe<Liste>(listerSites, { recherche: null, inclureArchives: true, limite: 1 }, base.contexte());
      expect(d).toMatchObject({ total: 3, affiches: 1, tronque: true });
    });

    it("respecte le site de la conversation", async () => {
      const d = await donneesDe<Liste>(listerSites, { recherche: null, inclureArchives: true, limite: null }, base.contexte({ siteId: vide }));
      expect(d.sites.map((s) => s.id)).toEqual([vide]);
    });

    it("refuse un schéma incomplet et passe par le chemin complet du moteur", async () => {
      await expect(appeler(listerSites, { recherche: null }, base.contexte())).rejects.toThrow();
      const r = await lancerComplet(listerSites, { recherche: null, inclureArchives: true, limite: 100 }, base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
    });
  });

  describe("lire_vue_ensemble_site", () => {
    it("renvoie les chiffres du site", async () => {
      const d = await donneesDe(lireVueEnsembleSite, { siteId: alphaId }, base.contexte());
      expect(d).toMatchObject({
        site: { id: alphaId, nom: "ImmoTopia" },
        collectes: {
          searchConsole: { reliee: true, dernierSucces: { lignes: 120 }, dernierEchec: { erreur: "Quota dépassé" } },
          ga4: { reliee: false, dernierSucces: expect.anything(), dernierEchec: null },
        },
        dernierAudit: { scoreSante: 82.4, erreurs: 3 },
        positions: { motsClesSuivis: 3, semaineReleve: "2026-12-07", motsClesClasses: 2, positionMoyenne: 7.5, enHausse: 1, enBaisse: 1 },
        searchConsole: { clics: 280, clicsPrecedents: 140, variationClicsPct: 100, impressions: 2800 },
        alertesSeoOuvertes: { total: 2, parGravite: { critical: 1, warning: 1, info: 0 } },
        recommandationsOuvertes: { total: 3, parStatut: { PROPOSED: 2, PR_OPEN: 1 }, parGenre: { CODE: 2, EXTERNAL_MANUAL: 1 } },
      });
    });

    it("période précédente sans aucun jour stocké : null, pas « 0 clic » ; signale la lecture des relevés (non tronquée)", async () => {
      const id = (await base.prisma.site.create({ data: { name: "SansAvant", domain: "sansavant.test", scopeValue: "sansavant.test" } })).id;
      for (let j = 9; j >= 3; j -= 1) await base.prisma.gscDay.create({ data: { siteId: id, date: jourIlYa(j), device: "ALL", clicks: 6, impressions: 60, ctr: 0.1, position: 3 } });
      const d = await donneesDe<{ searchConsole: Record<string, unknown>; positions: { releves: { tronque: boolean; lus: number; plafond: number } } }>(lireVueEnsembleSite, { siteId: id }, base.contexte());
      expect(d.searchConsole).toMatchObject({ clics: 42, clicsPrecedents: null, impressionsPrecedentes: null, variationClicsPct: null, variationImpressionsPct: null });
      expect(d.positions.releves).toMatchObject({ tronque: false, plafond: 60_000 });
    });

    it("positions : le bloc des relevés indique le nombre de lignes lues et ne signale pas de troncature", async () => {
      const d = await donneesDe<{ positions: { releves: { tronque: boolean; lus: number; plafond: number; motsClesLus: number; motsClesPlafond: number } } }>(lireVueEnsembleSite, { siteId: alphaId }, base.contexte());
      expect(d.positions.releves.tronque).toBe(false);
      expect(d.positions.releves.lus).toBeGreaterThan(0);
      expect(d.positions.releves).toMatchObject({ plafond: 60_000, motsClesPlafond: 5000 });
    });

    it("répond sur un site sans données (valeurs vides, pas d'erreur)", async () => {
      const d = await donneesDe(lireVueEnsembleSite, { siteId: vide }, base.contexte());
      expect(d).toMatchObject({
        dernierAudit: null,
        collectes: { searchConsole: { dernierSucces: null } },
        positions: { motsClesSuivis: 0, semaineReleve: null, positionMoyenne: null },
        searchConsole: { clics: 0, variationClicsPct: null },
        alertesSeoOuvertes: { total: 0 },
        recommandationsOuvertes: { total: 0 },
      });
    });

    it("utilise le site de la conversation, refuse l'inconnu et l'absence de site", async () => {
      const d = await donneesDe(lireVueEnsembleSite, { siteId: null }, base.contexte({ siteId: alphaId }));
      expect(d).toMatchObject({ site: { id: alphaId } });
      expect((await echecDe(lireVueEnsembleSite, { siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
      expect((await echecDe(lireVueEnsembleSite, { siteId: null }, base.contexte())).code).toBe("ENTREES_INVALIDES");
    });

    it("ne montre pas les données d'un autre site que celui de la conversation", async () => {
      const d = await donneesDe(lireVueEnsembleSite, { siteId: null }, base.contexte({ siteId: betaId }));
      expect(d).toMatchObject({ alertesSeoOuvertes: { total: 1 }, recommandationsOuvertes: { total: 1 }, positions: { motsClesSuivis: 0 } });
    });

    it("reste sous la limite de taille", async () => {
      const r = await lancerComplet(lireVueEnsembleSite, { siteId: alphaId }, base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
    });
  });

  describe("positions comme l'écran et étapes des recommandations", () => {
    interface Pos {
      appareil: string | null;
      lieu: { code: number; estLieuDuSite: boolean } | null;
      semaineReleve: string | null;
      motsClesClasses: number;
      positionMoyenne: number | null;
      nonClasses: number;
      enHausse: number;
      enBaisse: number;
    }
    const lire = (siteId: string) => donneesDe<{ positions: Pos; recommandationsOuvertes: { total: number; parEtape: Record<string, { libelle: string; nombre: number }> } }>(lireVueEnsembleSite, { siteId }, base.contexte());

    it("indique l'appareil et le lieu du bloc de l'écran (desktop seul au dernier relevé, lieu du pays du site)", async () => {
      const d = await lire(alphaId);
      expect(d.positions).toMatchObject({ appareil: "desktop", lieu: { code: 2384, estLieuDuSite: true }, nonClasses: 1, motsClesClasses: 2 });
    });

    it("mobile par défaut quand les deux appareils sont relevés la même semaine, et seul l'appareil retenu compte", async () => {
      const site = await base.prisma.site.create({ data: { name: "Mobile", domain: "mobile.test", scopeValue: "mobile.test" } });
      const mot = await base.prisma.seoKeyword.create({ data: { siteId: "umami-mobile", seoSiteId: site.id, siteDomain: "mobile.test", query: "assurance", status: "TRACKED" } });
      const releve = (device: string, semaine: string, position: number | null) =>
        base.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: mot.id, device, locationCode: 2384, languageCode: "fr", weekStart: semaine, position } });
      await releve("desktop", "2026-12-07", 2);
      await releve("mobile", "2026-12-07", 9);
      await releve("mobile", "2026-11-30", 15);
      const d = await lire(site.id);
      expect(d.positions).toMatchObject({ appareil: "mobile", semaineReleve: "2026-12-07", positionMoyenne: 9, enHausse: 1, enBaisse: 0 });
    });

    it("top3, top10, position moyenne précédente et places gagnées sur des relevés connus", async () => {
      const site = await base.prisma.site.create({ data: { name: "Tops", domain: "tops.test", scopeValue: "tops.test" } });
      const positions: Array<[string, number, number | null]> = [["a", 2, 4], ["b", 8, 12], ["c", 30, 20]];
      for (const [q, actuelle, avant] of positions) {
        const mot = await base.prisma.seoKeyword.create({ data: { siteId: "umami-tops", seoSiteId: site.id, siteDomain: "tops.test", query: q, status: "TRACKED" } });
        for (const [semaine, position] of [["2026-12-07", actuelle], ["2026-11-30", avant]] as const) {
          await base.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: mot.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: semaine, position } });
        }
      }
      const d = await lire(site.id);
      // actuelle : 2, 8, 30 -> moyenne 13,3 ; précédente : 4, 12, 20 -> 12 ; gain = 12 - 13,3 = -1,3 (le site descend)
      expect(d.positions).toMatchObject({ top3: 1, top10: 2, motsClesClasses: 3, positionMoyenne: 13.3, positionMoyennePrecedente: 12, placesGagneesPositionMoyenne: -1.3 });
    });

    it("sans semaine précédente : position précédente et gain à null", async () => {
      const site = await base.prisma.site.create({ data: { name: "Seul", domain: "seul.test", scopeValue: "seul.test" } });
      const mot = await base.prisma.seoKeyword.create({ data: { siteId: "umami-seul", seoSiteId: site.id, siteDomain: "seul.test", query: "x", status: "TRACKED" } });
      await base.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: mot.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-12-07", position: 5 } });
      const d = await lire(site.id);
      expect(d.positions).toMatchObject({ top3: 0, top10: 1, positionMoyennePrecedente: null, placesGagneesPositionMoyenne: null });
    });

    it("lieu : celui du pays du site, sinon le plus fréquent", async () => {
      const site = await base.prisma.site.create({ data: { name: "Lieu", domain: "lieu.test", scopeValue: "lieu.test", country: "zz" } });
      const mot = await base.prisma.seoKeyword.create({ data: { siteId: "umami-lieu", seoSiteId: site.id, siteDomain: "lieu.test", query: "pays", status: "TRACKED", locationCode: 2250 } });
      await base.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: mot.id, device: "mobile", locationCode: 2250, languageCode: "fr", weekStart: "2026-12-07", position: 4 } });
      const d = await lire(site.id);
      expect(d.positions).toMatchObject({ appareil: "mobile", lieu: { code: 2250, estLieuDuSite: false }, positionMoyenne: 4 });
    });

    it("décompte les recommandations par étape de l'écran", async () => {
      const d = await lire(alphaId);
      expect(d.recommandationsOuvertes.total).toBe(3);
      expect(d.recommandationsOuvertes.parEtape).toMatchObject({
        decide: { libelle: "À décider", nombre: 2 },
        running: { nombre: 1 },
        ready: { libelle: "Prêt à fusionner", nombre: 0 },
        done: { nombre: 1 },
        closed: { nombre: 0 },
      });
      const site = await base.prisma.site.create({ data: { name: "Etapes", domain: "etapes.test", scopeValue: "etapes.test" } });
      let n = 0;
      for (const status of ["READY_TO_MERGE", "MERGED", "DEPLOYING", "FAILED", "VERIFYING", "DISMISSED"]) {
        n += 1;
        await base.prisma.seoRecommendation.create({ data: { siteId: site.id, source: "AUDIT", fingerprint: `e${n}`, title: `E${n}`, status, kind: "CODE" } });
      }
      const e = await lire(site.id);
      expect(e.recommandationsOuvertes.total).toBe(2); // prêt à fusionner + en cours (VERIFYING) ; DEPLOYING est terminé
      expect(e.recommandationsOuvertes.parEtape).toMatchObject({ ready: { nombre: 1 }, running: { nombre: 1 }, done: { nombre: 2 }, closed: { nombre: 2 }, decide: { nombre: 0 } });
    });
  });
  it("le nom du dossier (global) n'est pas renvoyé dans une conversation rattachée à un site", async () => {
    const alpha = await base.prisma.site.findFirstOrThrow({ where: { name: "ImmoTopia" } });
    const d = await donneesDe<Liste>(listerSites, { recherche: null, inclureArchives: null, limite: null }, base.contexte({ siteId: alpha.id }));
    expect(JSON.stringify(d)).not.toContain("Clients");
    const general = await donneesDe<Liste>(listerSites, { recherche: null, inclureArchives: null, limite: null }, base.contexte());
    expect(JSON.stringify(general)).toContain("Clients");
  });
});
