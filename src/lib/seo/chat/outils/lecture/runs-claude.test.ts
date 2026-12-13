import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appeler, creerBaseTest, donneesDe, echecDe, ilYaJours, lancerComplet, MAINTENANT, type BaseTest } from "./test-utils";
import { verifierIntegrite } from "../registre";
import { lireRunClaude, lireRunsClaude, lireSessionsClaude } from "./runs-claude";

const FAUX_SECRET = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const CONTENU_PRIVE = "TRANSCRIPTION-CONFIDENTIELLE-XYZ";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface DonneesRuns {
  comptesParStatut: Record<string, number>;
  comptesParType: Record<string, number>;
  coutTotalUsd: number;
  runs: Liste<{ id: string; type: string; statut: string; depot: string | null; pr: { numero: number | null; lien: string | null } | null; coutUsd: number | null; dureeSec: number | null; modeAuthentification: string | null }>;
}
interface DonneesRun {
  statut: string;
  consigne: string | null;
  resultat: string | null;
  rapport: string | null;
  correctionCi: { tentative: number; controlesEnEchec: { nombre: number; noms: string[] } | null } | null;
  evenementsParType: Record<string, number>;
  derniersEvenements: { seq: number; type: string; extrait: string | null }[];
}
interface DonneesSessions {
  comptesParSource: Record<string, number>;
  sessions: Liste<{ id: string; source: string; etat: string; dossier: string | null; nombreEvenements: number; depot: string | null }>;
}

const entreesRuns = (surcharge: Record<string, unknown> = {}) => ({ statut: null, type: null, depot: null, siteId: null, jours: null, limite: null, ...surcharge });
const entreesSessions = (surcharge: Record<string, unknown> = {}) => ({ source: null, actives: null, depot: null, siteId: null, jours: null, limite: null, ...surcharge });

describe("runs et sessions Claude (base réelle)", () => {
  let base: BaseTest;
  let siteA: string;
  let siteB: string;
  let runSucces: string;
  let runPrFix: string;
  let runSiteB: string;

  beforeAll(async () => {
    base = await creerBaseTest("runs-claude");
    const p = base.prisma;
    const a = await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test", umamiWebsiteId: "umami-alpha" } });
    const b = await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } });
    siteA = a.id;
    siteB = b.id;
    const projet = await p.project.create({ data: { name: "Projet Alpha" } });
    await p.projectRepo.create({ data: { projectId: projet.id, fullName: "org/alpha", siteId: "umami-alpha" } });

    // Run ISSUE sur le dépôt du site A (sans siteId : relié par son dépôt), PR ouverte.
    const r1 = await p.claudeRun.create({
      data: {
        kind: "ISSUE",
        projectId: projet.id,
        repo: "org/alpha",
        title: "Corriger le titre",
        body: `Consigne ${"longue ".repeat(100)} ${FAUX_SECRET}`,
        status: "SUCCESS",
        branch: "claude/fix-titre",
        prUrl: "https://github.com/org/alpha/pull/12",
        prNumber: 12,
        summary: `Terminé. ${"résumé ".repeat(120)}`,
        costUsd: 1.25,
        turns: 14,
        model: "claude-sonnet",
        authMode: "API",
        eventCount: 12,
        startedAt: ilYaJours(1),
        finishedAt: new Date(ilYaJours(1).getTime() + 150_000),
        createdAt: ilYaJours(1),
        dossier: `DOSSIER-BRUT ${FAUX_SECRET}`,
      },
    });
    runSucces = r1.id;
    // Run SEO_AUDIT désignant le site A par son identifiant Umami.
    await p.claudeRun.create({
      data: { kind: "SEO_AUDIT", siteId: "umami-alpha", siteDomain: "alpha.test", title: "Analyse SEO", status: "FAILED", error: `échec ${FAUX_SECRET}`, costUsd: 0.5, createdAt: ilYaJours(2), report: JSON.stringify({ resume: "rapport ".repeat(100) }) },
    });
    // Run PR_FIX en cours avec contrôles en échec.
    const r3 = await p.claudeRun.create({
      data: {
        kind: "PR_FIX",
        projectId: projet.id,
        repo: "org/alpha",
        title: "Corriger la CI",
        status: "RUNNING",
        fixAttempt: 2,
        fixMaxAttempts: 3,
        fixFailures: JSON.stringify([{ name: "build", url: "https://x", logTail: `LOG-BRUT ${FAUX_SECRET}` }, { name: "tests" }]),
        createdAt: ilYaJours(0),
      },
    });
    runPrFix = r3.id;
    // Run du site B et run ancien (hors période).
    const r4 = await p.claudeRun.create({ data: { kind: "SUPERVISEUR", siteId: siteB, siteDomain: "beta.test", repo: "org/beta", title: "Mission B", status: "QUEUED", createdAt: ilYaJours(3) } });
    runSiteB = r4.id;
    await p.claudeRun.create({ data: { kind: "ISSUE", repo: "org/alpha", title: "Ancien", status: "SUCCESS", costUsd: 10, createdAt: ilYaJours(40) } });

    // Événements du run 1 : 15 événements, dont un texte avec un secret et un contenu brut long.
    for (let i = 1; i <= 15; i++) {
      await p.claudeRunEvent.create({
        data: {
          runId: r1.id,
          seq: i,
          kind: i === 15 ? "result" : i % 2 ? "tool_use" : "tool_result",
          tool: i % 2 ? "Edit" : null,
          title: `Edit src/fichier-${i}.ts`,
          detail: i === 15 ? `Fini. ${FAUX_SECRET} ${"détail ".repeat(200)}` : `${CONTENU_PRIVE} ${"x".repeat(500)}`,
        },
      });
    }

    // Sessions : PC vivante liée au dépôt du site A, PC fermée, cloud avec PR ouverte sur le site B, ancienne.
    const s1 = await p.claudeSession.create({
      data: {
        source: "LOCAL",
        externalId: "local-1",
        repo: "org/alpha",
        title: "Session du PC",
        cwd: "C:\\Users\\Moi\\Projets\\alpha",
        host: "PC-BUREAU",
        live: true,
        lastText: CONTENU_PRIVE,
        lastSeenAt: new Date(MAINTENANT.getTime() - 10_000),
        lastActivityAt: new Date(MAINTENANT.getTime() - 5_000),
        startedAt: ilYaJours(0),
      },
    });
    await p.claudeSession.create({ data: { source: "LOCAL", externalId: "local-2", repo: "org/alpha", title: "Session fermée", live: false, lastActivityAt: ilYaJours(5) } });
    await p.claudeSession.create({
      data: { source: "CLOUD", externalId: "org/beta#claude/x", repo: "org/beta", title: "Session cloud", prNumber: 3, prState: "OPEN", prUrl: "https://github.com/org/beta/pull/3", sessionUrl: "https://claude.ai/code/session_abc", lastActivityAt: ilYaJours(1) },
    });
    await p.claudeSession.create({ data: { source: "CLOUD", externalId: "org/beta#old", repo: "org/beta", title: "Ancienne", lastActivityAt: ilYaJours(200), createdAt: ilYaJours(200) } });
    for (let i = 1; i <= 4; i++) await p.claudeSessionEvent.create({ data: { sessionId: s1.id, seq: i, kind: "text", title: "Message", detail: CONTENU_PRIVE, at: ilYaJours(0) } });
  }, 120_000);
  afterAll(async () => {
    await base?.fermer();
  });

  it("le contrat des trois outils est valide (schéma strict, genre lecture)", () => {
    expect(verifierIntegrite([lireRunsClaude, lireRunClaude, lireSessionsClaude])).toEqual([]);
  });

  describe("lire_runs_claude", () => {
    it("liste sur 7 jours par défaut avec comptes, coût et PR", async () => {
      const d = await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns(), base.contexte());
      expect(d.runs.total).toBe(4);
      expect(d.comptesParStatut).toMatchObject({ SUCCESS: 1, FAILED: 1, RUNNING: 1, QUEUED: 1 });
      expect(d.coutTotalUsd).toBe(1.75);
      expect(d.comptesParType).toMatchObject({ ISSUE: 1, SEO_AUDIT: 1, PR_FIX: 1, SUPERVISEUR: 1 });
      const issue = d.runs.elements.find((r) => r.id === runSucces);
      expect(issue).toMatchObject({ statut: "SUCCESS", depot: "org/alpha", coutUsd: 1.25, dureeSec: 150, modeAuthentification: "API" });
      expect(issue?.pr).toEqual({ numero: 12, lien: "https://github.com/org/alpha/pull/12" });
    });

    it("filtres statut, type, dépôt et période", async () => {
      expect((await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ statut: "RUNNING" }), base.contexte())).runs.elements.map((r) => r.id)).toEqual([runPrFix]);
      expect((await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ type: "SEO_AUDIT" }), base.contexte())).runs.total).toBe(1);
      expect((await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ depot: "ORG/Alpha" }), base.contexte())).runs.total).toBe(2);
      const large = await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ jours: 90 }), base.contexte());
      expect(large.runs.total).toBe(5);
      expect(large.coutTotalUsd).toBe(11.75);
    });

    it("filtre par site : id du site, identifiant Umami et dépôt relié", async () => {
      const d = await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ siteId: siteA }), base.contexte());
      expect(d.runs.elements.map((r) => r.type).sort()).toEqual(["ISSUE", "PR_FIX", "SEO_AUDIT"]);
      const b = await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ siteId: siteB }), base.contexte());
      expect(b.runs.elements.map((r) => r.id)).toEqual([runSiteB]);
    });

    it("site inconnu : INTROUVABLE ; aucun résultat : liste vide réussie", async () => {
      expect((await echecDe(lireRunsClaude, entreesRuns({ siteId: "nope" }), base.contexte())).code).toBe("INTROUVABLE");
      const vide = await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ depot: "n/existe-pas" }), base.contexte());
      expect(vide.runs).toMatchObject({ total: 0, affiches: 0, tronque: false });
      expect(vide.coutTotalUsd).toBe(0);
    });

    it("limite : liste tronquée avec le vrai total", async () => {
      const d = await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns({ limite: 2 }), base.contexte());
      expect(d.runs).toMatchObject({ total: 4, affiches: 2, tronque: true });
    });

    it("une conversation rattachée au site A ne voit pas les runs du site B", async () => {
      const d = await donneesDe<DonneesRuns>(lireRunsClaude, entreesRuns(), base.contexte({ siteId: siteA }));
      expect(d.runs.elements.some((r) => r.id === runSiteB)).toBe(false);
      expect(d.runs.total).toBe(3);
    });

    it("ne renvoie ni dossier ni contenu brut ni secret", async () => {
      const r = await appeler(lireRunsClaude, entreesRuns(), base.contexte());
      const json = JSON.stringify(r);
      expect(json).not.toContain("DOSSIER-BRUT");
      expect(json).not.toContain("LOG-BRUT");
      expect(json).not.toContain(FAUX_SECRET);
    });
  });

  describe("lire_run_claude", () => {
    it("détail borné : extraits courts masqués, 10 derniers événements", async () => {
      const r = await appeler(lireRunClaude, { runId: runSucces }, base.contexte());
      expect(r.ok).toBe(true);
      const d = r.ok ? (r.donnees as DonneesRun) : null;
      expect(d?.statut).toBe("SUCCESS");
      expect(d?.derniersEvenements).toHaveLength(10);
      expect(d?.derniersEvenements.map((v) => v.seq)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
      expect(d?.evenementsParType).toMatchObject({ result: 1 });
      expect(d?.consigne?.length).toBeLessThanOrEqual(300);
      expect(d?.resultat?.length).toBeLessThanOrEqual(300);
      for (const v of d?.derniersEvenements ?? []) expect((v.extrait ?? "").length).toBeLessThanOrEqual(200);
      const json = JSON.stringify(r);
      expect(json).not.toContain(FAUX_SECRET);
      expect(json).not.toContain("DOSSIER-BRUT");
      expect(json).not.toContain(CONTENU_PRIVE);
    });

    it("rapport en extrait court ; correction de CI : nombre et noms seulement", async () => {
      const avecRapport = await base.prisma.claudeRun.findFirstOrThrow({ where: { kind: "SEO_AUDIT" }, select: { id: true } });
      const rapport = await donneesDe<DonneesRun>(lireRunClaude, { runId: avecRapport.id }, base.contexte());
      expect((rapport.rapport ?? "").length).toBeLessThanOrEqual(300);
      const fix = await donneesDe<DonneesRun>(lireRunClaude, { runId: runPrFix }, base.contexte());
      expect(fix.correctionCi).toMatchObject({ tentative: 2, controlesEnEchec: { nombre: 2, noms: ["build", "tests"] } });
      expect(JSON.stringify(fix)).not.toContain("LOG-BRUT");
    });

    it("run inconnu : INTROUVABLE ; run d'un autre site : INTROUVABLE pour la conversation du site A", async () => {
      expect((await echecDe(lireRunClaude, { runId: "inconnu" }, base.contexte())).code).toBe("INTROUVABLE");
      expect((await echecDe(lireRunClaude, { runId: runSiteB }, base.contexte({ siteId: siteA }))).code).toBe("INTROUVABLE");
      expect((await appeler(lireRunClaude, { runId: runSucces }, base.contexte({ siteId: siteA }))).ok).toBe(true);
    });

    it("run sans événement : réponse réussie et vide", async () => {
      const d = await donneesDe<DonneesRun>(lireRunClaude, { runId: runSiteB }, base.contexte());
      expect(d.derniersEvenements).toEqual([]);
      expect(d.evenementsParType).toEqual({});
    });
  });

  describe("lire_sessions_claude", () => {
    it("métadonnées seulement : état, dossier court, nombre d'événements", async () => {
      const r = await appeler(lireSessionsClaude, entreesSessions(), base.contexte());
      expect(r.ok).toBe(true);
      const d = r.ok ? (r.donnees as DonneesSessions) : null;
      expect(d?.sessions.total).toBe(3);
      expect(d?.comptesParSource).toMatchObject({ LOCAL: 2, CLOUD: 1 });
      const pc = d?.sessions.elements.find((s) => s.source === "LOCAL" && s.etat === "WORKING");
      expect(pc).toMatchObject({ dossier: "alpha", nombreEvenements: 4, depot: "org/alpha" });
      const json = JSON.stringify(r);
      expect(json).not.toContain(CONTENU_PRIVE);
      expect(json).not.toContain("Users");
    });

    it("sessions actives, filtre de source, de dépôt et de période", async () => {
      const actives = await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions({ actives: true }), base.contexte());
      expect(actives.sessions.elements.map((s) => s.source).sort()).toEqual(["CLOUD", "LOCAL"]);
      expect((await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions({ source: "CLOUD" }), base.contexte())).sessions.total).toBe(1);
      expect((await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions({ depot: "alpha" }), base.contexte())).sessions.total).toBe(2);
      expect((await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions({ jours: 90 }), base.contexte())).sessions.total).toBe(3);
    });

    it("vide, site inconnu, limite, et portée par site", async () => {
      expect((await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions({ depot: "n/existe-pas" }), base.contexte())).sessions).toMatchObject({ total: 0, tronque: false });
      expect((await echecDe(lireSessionsClaude, entreesSessions({ siteId: "nope" }), base.contexte())).code).toBe("INTROUVABLE");
      expect((await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions({ limite: 1 }), base.contexte())).sessions).toMatchObject({ total: 3, affiches: 1, tronque: true });
      const siteDeA = await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions(), base.contexte({ siteId: siteA }));
      expect(siteDeA.sessions.elements.every((s) => s.depot === "org/alpha")).toBe(true);
      expect(siteDeA.sessions.total).toBe(2);
      // Le site B n'a aucun dépôt relié : aucune session visible.
      expect((await donneesDe<DonneesSessions>(lireSessionsClaude, entreesSessions(), base.contexte({ siteId: siteB }))).sessions.total).toBe(0);
    });
  });

  describe("volumineux", () => {
    it("le texte final reste sous 12 000 caractères", async () => {
      const p = base.prisma;
      await p.claudeRun.createMany({
        data: Array.from({ length: 60 }, (_, i) => ({
          kind: "ISSUE" as const,
          repo: "organisation-avec-un-nom-long/depot-avec-un-nom-long",
          title: `Run volumineux ${i} ${"t".repeat(300)}`,
          status: "FAILED" as const,
          error: "e".repeat(400),
          branch: `claude/branche-${i}-${"b".repeat(80)}`,
          prUrl: "https://github.com/organisation-avec-un-nom-long/depot-avec-un-nom-long/pull/123",
          prNumber: 123,
          costUsd: 1.234567,
          model: "claude-sonnet-5-5",
          authMode: "SUBSCRIPTION",
          createdAt: ilYaJours(0),
        })),
      });
      await p.claudeSession.createMany({
        data: Array.from({ length: 60 }, (_, i) => ({
          source: "CLOUD" as const,
          externalId: `org/depot-long#claude/b-${i}`,
          repo: "organisation-avec-un-nom-long/depot-avec-un-nom-long",
          title: `Session volumineuse ${i} ${"s".repeat(300)}`,
          branch: `claude/branche-${i}-${"b".repeat(80)}`,
          prNumber: 5,
          prState: "OPEN",
          prUrl: "https://github.com/organisation-avec-un-nom-long/depot-avec-un-nom-long/pull/5",
          sessionUrl: "https://claude.ai/code/session_ABCDEFGHIJKLMNOPQRSTUVWX",
          lastActivityAt: ilYaJours(0),
        })),
      });
      const runs = await lancerComplet(lireRunsClaude, entreesRuns({ limite: 12 }), base.contexte());
      expect(runs.texteModele.length).toBeLessThan(12_000);
      expect(runs.texteModele).not.toContain("résultat tronqué");
      const sessions = await lancerComplet(lireSessionsClaude, entreesSessions({ limite: 12 }), base.contexte());
      expect(sessions.texteModele.length).toBeLessThan(12_000);
      expect(sessions.texteModele).not.toContain("résultat tronqué");
      const detail = await lancerComplet(lireRunClaude, { runId: runSucces }, base.contexte());
      expect(detail.texteModele.length).toBeLessThan(12_000);
    });
  });

  describe("non-fuite entre sites", () => {
    it("un run d’un autre site sur un dépôt relié au site A, et ses textes, ne sortent pas dans la conversation de A", async () => {
      await base.prisma.claudeRun.create({
        data: { kind: "SUPERVISEUR", repo: "org/alpha", siteId: siteB, siteDomain: "beta.test", title: "Titre de Beta", status: "FAILED", error: "échec sur beta.test", createdAt: ilYaJours(1) },
      });
      const a = await lancerComplet(lireRunsClaude, entreesRuns({ type: "SUPERVISEUR" }), base.contexte({ siteId: siteA }));
      expect(a.ok).toBe(true);
      expect(a.texteModele).not.toContain("beta.test");
      expect(a.texteModele).not.toContain("Titre de Beta");
      const general = await lancerComplet(lireRunsClaude, entreesRuns({ type: "SUPERVISEUR" }), base.contexte({ siteId: null }));
      expect(general.texteModele).toContain("beta.test");
    });

    it("le nom du projet (peut couvrir plusieurs sites) n’est donné qu’en discussion générale", async () => {
      const a = await donneesDe<{ projet: { id: string; nom: string | null } | null }>(lireRunClaude, { runId: runSucces }, base.contexte({ siteId: siteA }));
      expect(a.projet).toMatchObject({ nom: null });
      const general = await donneesDe<{ projet: { nom: string | null } | null }>(lireRunClaude, { runId: runSucces }, base.contexte({ siteId: null }));
      expect(general.projet).toMatchObject({ nom: "Projet Alpha" });
      const sessions = await lancerComplet(lireSessionsClaude, entreesSessions(), base.contexte({ siteId: siteA }));
      expect(sessions.texteModele).not.toContain("Projet Alpha");
    });
  });
});
