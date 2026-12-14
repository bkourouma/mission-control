import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireAuditTechnique, lireDonneesStructurees, lireIndexation, lireVitessePagespeed } from "./audit";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, jourIlYa, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";

const SECRET = "sk-or-v1-abcdefghijklmnopqrstuvwxyz0123456789";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface SortieAudit {
  audit: { id: string; statut: string; scoreSante: number; erreurs: number; detailsPurges: boolean } | null;
  evolution: { deltaScoreSante: number | null; deltaErreurs: number; deltaAvertissements: number; detailPrecedentDisponible: boolean } | null;
  problemesParControle: Liste<{ controle: string; libelle: string; gravite: string; occurrences: number; variation: number | null }>;
  nouveauxControles: Liste<{ controle: string; occurrences: number }> | null;
  auditPlusRecentPurge: { id: string; scoreSante: number | null } | null;
  note: string | null;
  pagesLesPlusTouchees: { page: string; erreurs: number; controles: string[] }[];
  historique: unknown[];
}
interface SortieVitesse {
  mesuresEnregistrees: number;
  parAppareil: { appareil: string; pagesMesurees: number; scoreMoyen: number | null; tendance: { sens: string | null }; piresPages: { page: string; score: number }[]; repartitionScores: { bon: number; ameliorer: number; mauvais: number } }[];
  vitesseReelleVisiteurs: { metrique: string; appareil: string; echantillons: number; partBonnePct: number | null }[];
}
interface SortieStructurees {
  total: number;
  erreurs: number;
  parType: Liste<{ type: string; erreurs: number; avertissements: number }>;
  exemples: Liste<{ type: string; page: string; message: string }>;
}
interface SortieIndexation {
  sondes: { total: number; enEchec: number; pages: Liste<{ page: string; dernierCodeHttp: number | null }> };
  pagesSurveillees: { total: number; derniersChangements: Liste<unknown> };
  soumissionsIndexNow: Liste<{ urlsEnvoyees: number; reussie: boolean }>;
}

describe("outils d'audit technique (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let siteVide: string;
  let auditA: string;

  beforeAll(async () => {
    base = await creerBaseTest("audit");
    const p = base.prisma;
    siteA = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
    siteB = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
    siteVide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;
    // Réglages d'audit avec un faux identifiant : ne doit JAMAIS ressortir.
    await p.siteAuditSettings.create({ data: { siteId: siteA, httpCredentials: SECRET } });

    // Audit précédent (score 70) puis audit courant (score 82).
    await p.siteAudit.create({ data: { siteId: siteA, status: "SUCCESS", trigger: "SCHEDULED", queuedAt: ilYaJours(10), healthScore: 70, errorCount: 9, pagesCrawled: 5 } });
    auditA = (await p.siteAudit.create({ data: { siteId: siteA, status: "SUCCESS", trigger: "SCHEDULED", queuedAt: ilYaJours(1), finishedAt: ilYaJours(1), healthScore: 82, optimizationScore: 75, errorCount: 4, warningCount: 2, noticeCount: 1, pagesCrawled: 3, pagesDiscovered: 3 } })).id;
    const page1 = await p.auditPage.create({ data: { auditId: auditA, url: "https://alpha.test/a?x=1", statusCode: 404, title: `Titre <${SECRET}>` } });
    const page2 = await p.auditPage.create({ data: { auditId: auditA, url: "https://alpha.test/b", statusCode: 200, title: "B" } });
    for (const checkId of ["broken-link", "title-missing", "h1-missing"]) await p.auditIssue.create({ data: { auditId: auditA, checkId, pageId: page1.id, severity: "ERROR", detail: SECRET } });
    await p.auditIssue.create({ data: { auditId: auditA, checkId: "title-missing", pageId: page2.id, severity: "ERROR" } });
    await p.auditIssue.create({ data: { auditId: auditA, checkId: "meta-description-missing", pageId: page2.id, severity: "WARNING" } });
    await p.auditIssue.create({ data: { auditId: auditA, checkId: "site-check", pageId: null, severity: "NOTICE" } });
    await p.auditStructuredIssue.create({ data: { auditId: auditA, pageId: page1.id, type: "Product", property: "offers", severity: "error", code: "missing-offers", message: "Propriété requise absente : offers.", value: SECRET } });
    await p.auditStructuredIssue.create({ data: { auditId: auditA, pageId: page2.id, type: "FAQPage", severity: "warning", code: "faq-short", message: "x".repeat(400) } });
    // Audit du site B.
    await p.siteAudit.create({ data: { siteId: siteB, status: "SUCCESS", trigger: "MANUAL", queuedAt: ilYaJours(2), healthScore: 40, errorCount: 50 } });

    // Vitesse : deux dates pour mobile, une pour desktop.
    const ps = (url: string, device: "MOBILE" | "DESKTOP", jours: number, labScore: number | null, extra: Record<string, unknown> = {}) =>
      p.pageSpeedMeasure.create({ data: { siteId: siteA, url, device, date: jourIlYa(jours), labScore, labLcpMs: 3000, labCls: 0.1, labTbtMs: 200, ...extra } });
    await ps("https://alpha.test/", "MOBILE", 20, 30);
    await ps("https://alpha.test/", "MOBILE", 2, 70);
    await ps("https://alpha.test/lent", "MOBILE", 2, 30);
    await ps("https://alpha.test/", "DESKTOP", 2, 95);
    await ps("https://alpha.test/err", "MOBILE", 2, null, { error: "délai dépassé" });
    await p.seoWebVitalDay.create({ data: { siteId: siteA, day: jourIlYa(3), path: "/", device: "mobile", metric: "LCP", p75: 2400, goodCount: 8, needsImprovementCount: 1, poorCount: 1, samples: 10 } });
    await p.pageSpeedMeasure.create({ data: { siteId: siteB, url: "https://beta.test/", device: "MOBILE", date: jourIlYa(1), labScore: 10 } });

    // Indexation.
    await p.seoPageProbe.create({ data: { siteId: siteA, url: "https://alpha.test/", lastStatus: 200, failures: 0, lastCheckedAt: ilYaJours(1) } });
    await p.seoPageProbe.create({ data: { siteId: siteA, url: "https://alpha.test/cassee", lastStatus: 500, failures: 3, lastCheckedAt: ilYaJours(1), lastError: "Erreur serveur" } });
    await p.seoPageWatch.create({ data: { siteId: siteA, url: "https://alpha.test/", lastChangedAt: ilYaJours(2), lastStatus: 200, leaseToken: SECRET, lastResult: SECRET } });
    await p.seoPageWatch.create({ data: { siteId: siteA, url: "https://alpha.test/b", consecutiveErrors: 2 } });
    await p.seoIndexNowSubmission.create({ data: { siteId: siteA, urlCount: 12, httpStatus: 200, ok: true, createdAt: ilYaJours(1), urlsSample: SECRET } });
    await p.seoIndexNowSubmission.create({ data: { siteId: siteA, urlCount: 3, httpStatus: 403, ok: false, error: "Clé refusée", createdAt: ilYaJours(5) } });
    await p.seoPageProbeDay.create({ data: { siteId: siteA, day: jourIlYa(1), claimed: 4 } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  describe("lire_audit_technique", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, auditId: null, limitePages: null, ...surcharge });

    it("synthétise le dernier audit réussi, ses problèmes et ses pages les plus touchées", async () => {
      const d = await donneesDe<SortieAudit>(lireAuditTechnique, entrees(), base.contexte());
      expect(d.audit).toMatchObject({ id: auditA, statut: "SUCCESS", scoreSante: 82, erreurs: 4, detailsPurges: false });
      expect(d.evolution?.deltaScoreSante).toBe(12);
      const premier = d.problemesParControle.elements[0];
      expect(premier).toMatchObject({ controle: "title-missing", gravite: "erreur", occurrences: 2 });
      expect(premier?.libelle).not.toBe("title-missing");
      expect(d.problemesParControle.total).toBe(5);
      expect(d.pagesLesPlusTouchees[0]).toMatchObject({ page: "/a?x=1", erreurs: 3 });
      expect(d.pagesLesPlusTouchees[0]?.controles.length).toBe(3);
      expect(d.historique).toHaveLength(2);
    });
    it("lit un audit par identifiant et refuse celui d'un autre site", async () => {
      const autre = await base.prisma.siteAudit.findFirstOrThrow({ where: { siteId: siteB } });
      expect((await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ auditId: auditA }), base.contexte())).audit?.id).toBe(auditA);
      expect((await echecDe(lireAuditTechnique, entrees({ auditId: autre.id }), base.contexte())).code).toBe("INTROUVABLE");
    });
    it("renvoie une réponse vide pour un site sans audit, et INTROUVABLE pour un site inconnu", async () => {
      const d = await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ siteId: siteVide }), base.contexte());
      expect(d.audit).toBeNull();
      expect((await echecDe(lireAuditTechnique, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
    });
    it("borne le nombre de pages et respecte le site de la conversation", async () => {
      const d = await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ limitePages: 1 }), base.contexte());
      expect(d.pagesLesPlusTouchees).toHaveLength(1);
      const parConversation = await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ siteId: null }), base.contexte({ siteId: siteB }));
      expect(parConversation.audit?.scoreSante).toBe(40);
      const refus = await lancerComplet(lireAuditTechnique, entrees({ siteId: siteA }), base.contexte({ siteId: siteB }));
      expect(refus.ok).toBe(false);
    });
    it("ne laisse échapper aucun secret et reste compact dans le pire cas", async () => {
      const r = await lancerComplet(lireAuditTechnique, entrees({ limitePages: 15 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele).not.toContain(SECRET);
      expect(r.texteModele.length).toBeLessThan(12_000);
    });
    it("ignore l'audit purgé plus récent (règle de l'écran) et le signale", async () => {
      const site = (await base.prisma.site.create({ data: { name: "Purge", domain: "purge.test", scopeValue: "purge.test" } })).id;
      const lisible = await base.prisma.siteAudit.create({ data: { siteId: site, status: "SUCCESS", trigger: "SCHEDULED", queuedAt: ilYaJours(10), startedAt: ilYaJours(10), healthScore: 60, errorCount: 3 } });
      const purge = await base.prisma.siteAudit.create({ data: { siteId: site, status: "SUCCESS", trigger: "SCHEDULED", queuedAt: ilYaJours(1), startedAt: ilYaJours(1), healthScore: 90, errorCount: 1, detailsPurgedAt: ilYaJours(0) } });
      const d = await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ siteId: site }), base.contexte());
      expect(d.audit).toMatchObject({ id: lisible.id, scoreSante: 60, detailsPurges: false });
      expect(d.auditPlusRecentPurge).toMatchObject({ id: purge.id, scoreSante: 90 });
      expect(d.note).toContain("plus récent");
      // Tous purgés : on retombe sur le dernier audit réussi, même purgé.
      await base.prisma.siteAudit.update({ where: { id: lisible.id }, data: { detailsPurgedAt: ilYaJours(0) } });
      const tous = await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ siteId: site }), base.contexte());
      expect(tous.audit).toMatchObject({ id: purge.id, detailsPurges: true });
      expect(tous.auditPlusRecentPurge).toBeNull();
    });
    it("exclut les contrôles informatifs, donne la variation par contrôle, les nouveaux contrôles et le delta des compteurs", async () => {
      const site = (await base.prisma.site.create({ data: { name: "Variation", domain: "variation.test", scopeValue: "variation.test" } })).id;
      const avant = await base.prisma.siteAudit.create({ data: { siteId: site, status: "SUCCESS", trigger: "SCHEDULED", queuedAt: ilYaJours(10), startedAt: ilYaJours(10), healthScore: 50, errorCount: 2, warningCount: 5 } });
      const apres = await base.prisma.siteAudit.create({ data: { siteId: site, status: "SUCCESS", trigger: "SCHEDULED", queuedAt: ilYaJours(1), startedAt: ilYaJours(1), healthScore: 55, errorCount: 3, warningCount: 1 } });
      const creer = async (auditId: string, checkId: string, severity: string, n: number) => {
        const page = await base.prisma.auditPage.create({ data: { auditId, url: `https://variation.test/${checkId}`, statusCode: 200 } });
        for (let i = 0; i < n; i++) await base.prisma.auditIssue.create({ data: { auditId, checkId, pageId: page.id, severity } });
      };
      await creer(avant.id, "title-missing", "ERROR", 2);
      await creer(apres.id, "title-missing", "ERROR", 3);
      await creer(apres.id, "h1-missing", "ERROR", 1);
      await creer(apres.id, "response-fast", "NOTICE", 4);
      const d = await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ siteId: site }), base.contexte());
      const ids = d.problemesParControle.elements.map((x) => x.controle);
      expect(ids).not.toContain("response-fast");
      expect(d.problemesParControle.total).toBe(2);
      expect(d.problemesParControle.elements.find((x) => x.controle === "title-missing")).toMatchObject({ occurrences: 3, variation: 1 });
      expect(d.problemesParControle.elements.find((x) => x.controle === "h1-missing")).toMatchObject({ occurrences: 1, variation: 1 });
      expect(d.nouveauxControles).toMatchObject({ total: 1 });
      expect(d.nouveauxControles?.elements[0]).toMatchObject({ controle: "h1-missing", occurrences: 1 });
      expect(d.evolution).toMatchObject({ deltaErreurs: 1, deltaAvertissements: -4, detailPrecedentDisponible: true });
      // Sans audit précédent exploitable : pas de variation.
      const seul = await donneesDe<SortieAudit>(lireAuditTechnique, entrees({ auditId: avant.id, siteId: site }), base.contexte());
      expect(seul.nouveauxControles).toBeNull();
      expect(seul.problemesParControle.elements[0]?.variation).toBeNull();
    });
    it("reste sous 12 000 caractères avec beaucoup de contrôles et de pages", async () => {
      const gros = (await base.prisma.site.create({ data: { name: "Gros", domain: "gros.test", scopeValue: "gros.test" } })).id;
      const audit = await base.prisma.siteAudit.create({ data: { siteId: gros, status: "SUCCESS", trigger: "MANUAL", queuedAt: ilYaJours(1), healthScore: 10, errorCount: 999 } });
      for (let i = 0; i < 15; i++) {
        const page = await base.prisma.auditPage.create({ data: { auditId: audit.id, url: `https://gros.test/${"p".repeat(300)}${i}`, statusCode: 500, title: "T".repeat(500) } });
        for (const c of ["broken-link", "title-missing", "h1-missing", "meta-description-missing", "canonical-missing"]) await base.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: c, pageId: page.id, severity: "ERROR" } });
      }
      for (let i = 0; i < 40; i++) await base.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: `controle-inconnu-${i}-${"c".repeat(150)}`, pageId: null, severity: "WARNING" } });
      const r = await lancerComplet(lireAuditTechnique, entrees({ siteId: gros, limitePages: 15 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele.length).toBeLessThan(12_000);
      expect(r.texteModele).not.toContain("tronqué");
    }, 60_000);
  });

  describe("lire_vitesse_pagespeed", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, appareil: null, jours: null, limitePires: null, ...surcharge });

    it("synthétise la vitesse par appareil avec tendance, pires pages et vitesse réelle", async () => {
      const d = await donneesDe<SortieVitesse>(lireVitessePagespeed, entrees(), base.contexte());
      expect(d.mesuresEnregistrees).toBe(5);
      const mobile = d.parAppareil.find((a) => a.appareil === "mobile");
      expect(mobile).toMatchObject({ pagesMesurees: 2, scoreMoyen: 50 });
      expect(mobile?.tendance.sens).toBe("hausse");
      expect(mobile?.piresPages[0]).toMatchObject({ page: "/lent", score: 30 });
      expect(mobile?.repartitionScores).toEqual({ bon: 0, ameliorer: 1, mauvais: 1 });
      expect(d.parAppareil.find((a) => a.appareil === "desktop")?.scoreMoyen).toBe(95);
      expect(d.vitesseReelleVisiteurs[0]).toMatchObject({ metrique: "LCP", appareil: "mobile", echantillons: 10, partBonnePct: 80 });
    });
    it("filtre par appareil, période et limite", async () => {
      const d = await donneesDe<SortieVitesse>(lireVitessePagespeed, entrees({ appareil: "desktop" }), base.contexte());
      expect(d.parAppareil).toHaveLength(1);
      const court = await donneesDe<SortieVitesse>(lireVitessePagespeed, entrees({ jours: 5, limitePires: 1 }), base.contexte());
      expect(court.mesuresEnregistrees).toBe(4);
      expect(court.parAppareil.find((a) => a.appareil === "mobile")?.piresPages).toHaveLength(1);
    });
    it("répond vide sans mesure, INTROUVABLE pour un site inconnu, et respecte la conversation", async () => {
      const d = await donneesDe<SortieVitesse>(lireVitessePagespeed, entrees({ siteId: siteVide }), base.contexte());
      expect(d.mesuresEnregistrees).toBe(0);
      expect((await echecDe(lireVitessePagespeed, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
      const b = await donneesDe<SortieVitesse>(lireVitessePagespeed, entrees({ siteId: null }), base.contexte({ siteId: siteB }));
      expect(b.parAppareil.find((a) => a.appareil === "mobile")?.scoreMoyen).toBe(10);
    });
    it("passe le moteur complet sous la limite de taille", async () => {
      const r = await lancerComplet(lireVitessePagespeed, entrees({ limitePires: 15 }), base.contexte());
      expect(r.ok && r.texteModele.length < 12_000).toBe(true);
    });
  });

  describe("lire_donnees_structurees", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, auditId: null, gravite: null, limite: null, ...surcharge });

    it("compte les problèmes par gravité et par type, avec des exemples courts", async () => {
      const d = await donneesDe<SortieStructurees>(lireDonneesStructurees, entrees(), base.contexte());
      expect(d).toMatchObject({ total: 2, erreurs: 1 });
      expect(d.parType.elements[0]).toMatchObject({ type: "Product", erreurs: 1 });
      expect(d.exemples.total).toBe(2);
      expect(d.exemples.elements.every((x) => x.message.length <= 200)).toBe(true);
      expect(d.exemples.elements[0]?.page).toBe("/a?x=1");
    });
    it("filtre la gravité, borne les exemples et gère les cas vides et inconnus", async () => {
      const d = await donneesDe<SortieStructurees>(lireDonneesStructurees, entrees({ gravite: "warning", limite: 1 }), base.contexte());
      expect(d.exemples).toMatchObject({ total: 1, affiches: 1, tronque: false });
      expect((await donneesDe<SortieStructurees>(lireDonneesStructurees, entrees({ siteId: siteVide }), base.contexte())).total).toBe(0);
      expect((await echecDe(lireDonneesStructurees, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
      const b = await donneesDe<SortieStructurees>(lireDonneesStructurees, entrees({ siteId: null }), base.contexte({ siteId: siteB }));
      expect(b.total).toBe(0);
    });
    it("ne laisse échapper aucun secret", async () => {
      const r = await lancerComplet(lireDonneesStructurees, entrees(), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele).not.toContain(SECRET);
    });
  });

  describe("lire_indexation", () => {
    const entrees = (surcharge: Record<string, unknown> = {}) => ({ siteId: siteA, limite: null, ...surcharge });

    it("résume sondes, pages surveillées et soumissions IndexNow", async () => {
      const d = await donneesDe<SortieIndexation>(lireIndexation, entrees(), base.contexte());
      expect(d.sondes).toMatchObject({ total: 2, enEchec: 1 });
      expect(d.sondes.pages.elements[0]).toMatchObject({ page: "/cassee", dernierCodeHttp: 500 });
      expect(d.pagesSurveillees).toMatchObject({ total: 2 });
      expect(d.pagesSurveillees.derniersChangements.total).toBe(1);
      expect(d.soumissionsIndexNow.total).toBe(2);
      expect(d.soumissionsIndexNow.elements[0]).toMatchObject({ urlsEnvoyees: 12, reussie: true });
    });
    it("borne les listes, gère le vide, l'inconnu et la conversation", async () => {
      const d = await donneesDe<SortieIndexation>(lireIndexation, entrees({ limite: 1 }), base.contexte());
      expect(d.sondes.pages).toMatchObject({ total: 2, affiches: 1, tronque: true });
      expect((await donneesDe<SortieIndexation>(lireIndexation, entrees({ siteId: siteVide }), base.contexte())).sondes.total).toBe(0);
      expect((await echecDe(lireIndexation, entrees({ siteId: "inconnu" }), base.contexte())).code).toBe("INTROUVABLE");
      expect((await donneesDe<SortieIndexation>(lireIndexation, entrees({ siteId: null }), base.contexte({ siteId: siteB }))).sondes.total).toBe(0);
    });
    it("ne laisse échapper aucun secret (jeton de bail, résultat brut, échantillon d'URL)", async () => {
      const r = await lancerComplet(lireIndexation, entrees({ limite: 30 }), base.contexte());
      expect(r.ok).toBe(true);
      expect(r.texteModele).not.toContain(SECRET);
    });
    it("refuse des entrées invalides au schéma", async () => {
      await expect(appeler(lireIndexation, { siteId: siteA }, base.contexte())).rejects.toThrow();
      expect(MAINTENANT.getTime()).toBeGreaterThan(0);
    });
  });
});
