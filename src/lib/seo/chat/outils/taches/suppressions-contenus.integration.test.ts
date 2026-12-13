import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil, type ContexteOutil, type OutilChat } from "../contrat";

/** Outils de suppression de contenus contre une VRAIE base SQLite temporaire (services métier réels, aucun appel réseau). */

const NOW = new Date("2026-12-12T12:00:00.000Z");
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
// Importés APRÈS DATABASE_URL : le registre charge tous les services, donc `@/lib/db`.
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./suppressions-contenus");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-suppressions-"));
  const url = toUrl(join(dir, "test.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  o = await import("./suppressions-contenus");
}, 120_000);

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(async () => {
  erreurConsole.mockRestore();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let compteur = 0;
const unique = (p: string) => `${p}-${++compteur}`;

beforeEach(async () => {
  const p = db.prisma;
  await p.seoAlert.deleteMany();
  await p.seoAlertRule.deleteMany();
  await p.seoReportRun.deleteMany();
  await p.seoReport.deleteMany();
  await p.seoWritingDocument.deleteMany();
  await p.seoAutopilot.deleteMany();
  await p.claudeSession.deleteMany();
  await p.claudeRun.deleteMany();
  await p.project.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

const mkSite = (domain: string, extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });

function ctx(siteId: string | null = null, extra: Partial<ContexteOutil> = {}): ContexteOutil {
  return { prisma: db.prisma, maintenant: () => NOW, conversationId: "conv_1", acteur: "CHAT", siteId, plafondConfirmeUsd: null, ...extra };
}

/** Étape 1 du moteur : analyse puis décision. Ne lève jamais. */
async function evaluer(outil: OutilChat, args: unknown, siteCtx: string | null = null) {
  const a = analyserArguments(outil, args);
  if (!a.ok) throw new Error(`analyse refusée : ${a.message}`);
  return { analyse: a, evaluation: await evaluerConfirmation(outil, a.entrees, ctx(siteCtx)) };
}

/** Étape 2 : exécution des entrées ENREGISTRÉES (analyse.json) après la confirmation de l'utilisateur. */
async function confirmer(outil: OutilChat, args: unknown, siteCtx: string | null = null) {
  const { analyse } = await evaluer(outil, args, siteCtx);
  return lancerOutil(outil, analyse.json, ctx(siteCtx, { plafondConfirmeUsd: 0 }));
}

function codeEchec(r: Awaited<ReturnType<typeof lancerOutil>>): string {
  if (r.ok) throw new Error("échec attendu");
  return r.code;
}

// ── Intégrité ─────────────────────────────────────────────────

describe("registre", () => {
  it("passe l'intégrité et expose les six outils attendus", () => {
    expect(verifierIntegrite(o.OUTILS_SUPPRESSIONS_CONTENUS)).toEqual([]);
    expect(o.OUTILS_SUPPRESSIONS_CONTENUS.map((t) => t.nom)).toEqual([
      "supprimer_projet",
      "supprimer_document_redaction",
      "creer_regle_alerte",
      "supprimer_regle_alerte",
      "supprimer_rapport_programme",
      "lister_rapports_programmes",
    ]);
  });
});

// ── supprimer_projet ──────────────────────────────────────────

describe("supprimer_projet", () => {
  async function mkProjet(opts: { nom?: string; siteKey?: string | null; runStatus?: "SUCCESS" | "RUNNING" | "QUEUED" } = {}) {
    const p = await db.prisma.project.create({
      data: {
        name: opts.nom ?? "Refonte du site",
        milestones: { create: [{ title: "Carte 1" }, { title: "Carte 2" }, { title: "Carte 3" }] },
        repos: { create: [{ fullName: unique("alliance/depot"), siteId: opts.siteKey ?? null }, { fullName: unique("alliance/autre"), siteId: null }] },
      },
    });
    await db.prisma.claudeRun.create({ data: { projectId: p.id, title: "Run A", status: opts.runStatus ?? "SUCCESS" } });
    await db.prisma.claudeRun.create({ data: { projectId: p.id, title: "Run B", status: "SUCCESS" } });
    await db.prisma.claudeSession.create({ data: { source: "LOCAL", externalId: unique("sess"), title: "Session", projectId: p.id } });
    return p;
  }
  const compter = async () => ({
    projets: await db.prisma.project.count(),
    cartes: await db.prisma.milestone.count(),
    depots: await db.prisma.projectRepo.count(),
    runs: await db.prisma.claudeRun.count(),
    sessions: await db.prisma.claudeSession.count(),
  });

  it("exige la confirmation avec un résumé chiffré et ne supprime RIEN avant", async () => {
    const p = await mkProjet();
    const avant = await compter();
    const { evaluation } = await evaluer(o.supprimerProjet, { projetId: p.id });
    expect(evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, repli: false });
    expect(evaluation.resume).toContain("« Refonte du site »");
    expect(evaluation.resume).toContain("3 cartes");
    expect(evaluation.resume).toContain("2 dépôts reliés");
    expect(evaluation.resume).toContain("2 runs Claude");
    expect(evaluation.resume).toContain("1 session conservée");
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
    expect(await compter()).toEqual(avant);
  });

  it("supprime après confirmation : cartes, dépôts et runs partent, la session est conservée et détachée ; le rejeu est INTROUVABLE", async () => {
    const p = await mkProjet();
    const autre = await mkProjet({ nom: "Autre projet" });
    const r = await confirmer(o.supprimerProjet, { projetId: p.id });
    expect(r.ok).toBe(true);
    expect(await db.prisma.project.findUnique({ where: { id: p.id } })).toBeNull();
    expect(await db.prisma.milestone.count({ where: { projectId: p.id } })).toBe(0);
    expect(await db.prisma.projectRepo.count({ where: { projectId: p.id } })).toBe(0);
    expect(await db.prisma.claudeRun.count({ where: { projectId: p.id } })).toBe(0);
    const sessions = await db.prisma.claudeSession.findMany();
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.projectId === null)).toHaveLength(1);
    // L'autre projet est intact.
    expect(await db.prisma.milestone.count({ where: { projectId: autre.id } })).toBe(3);

    const rejeu = await confirmer(o.supprimerProjet, { projetId: p.id });
    expect(codeEchec(rejeu)).toBe("INTROUVABLE");
  });

  it("projet inconnu : refusé AVANT la carte (INTROUVABLE)", async () => {
    const { evaluation } = await evaluer(o.supprimerProjet, { projetId: "inconnu" });
    expect(evaluation.confirmer).toBe(false);
    expect(evaluation.refus?.code).toBe("INTROUVABLE");
  });

  it("run en attente ou en cours : INDISPONIBLE avant la carte, rien n'est supprimé ; à l'arrêt du run la suppression passe", async () => {
    const p = await mkProjet({ runStatus: "RUNNING" });
    const { evaluation } = await evaluer(o.supprimerProjet, { projetId: p.id });
    expect(evaluation.refus?.code).toBe("INDISPONIBLE");
    expect(evaluation.refus?.message).toContain("arreter_run_claude");
    expect(codeEchec(await confirmer(o.supprimerProjet, { projetId: p.id }))).toBe("INDISPONIBLE");
    expect(await db.prisma.project.count()).toBe(1);

    const q = await mkProjet({ nom: "File d'attente", runStatus: "QUEUED" });
    expect((await evaluer(o.supprimerProjet, { projetId: q.id })).evaluation.refus?.code).toBe("INDISPONIBLE");

    await db.prisma.claudeRun.updateMany({ where: { projectId: p.id }, data: { status: "STOPPED" } });
    expect((await evaluer(o.supprimerProjet, { projetId: p.id })).evaluation.confirmer).toBe(true);
  });

  it("périmètre : dépôt relié à un AUTRE site => NON_AUTORISE (carte et exécution) ; le site du dépôt peut supprimer", async () => {
    const siteA = await mkSite("a.test", { umamiWebsiteId: "umami-a" });
    const siteB = await mkSite("b.test");
    const p = await mkProjet({ siteKey: "umami-a" });
    const horsA = await evaluer(o.supprimerProjet, { projetId: p.id }, siteB.id);
    expect(horsA.evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(codeEchec(await confirmer(o.supprimerProjet, { projetId: p.id }, siteB.id))).toBe("NON_AUTORISE");
    expect(await db.prisma.project.count()).toBe(1);
    // Conversation du bon site (clé Umami) ou générale : carte normale.
    const ok = await evaluer(o.supprimerProjet, { projetId: p.id }, siteA.id);
    expect(ok.evaluation).toMatchObject({ confirmer: true, refus: null });
    expect((await evaluer(o.supprimerProjet, { projetId: p.id })).evaluation.confirmer).toBe(true);
  });

  it("conversation de site : projet sans dépôt relié NON_AUTORISE avant la carte et à l'exécution ; conversation générale inchangée", async () => {
    const site = await mkSite("a.test", { umamiWebsiteId: "umami-a" });
    const p = await mkProjet(); // aucun dépôt relié à un site
    const r = await evaluer(o.supprimerProjet, { projetId: p.id }, site.id);
    expect(r.evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(r.evaluation.confirmer).toBe(false);
    expect(codeEchec(await confirmer(o.supprimerProjet, { projetId: p.id }, site.id))).toBe("NON_AUTORISE");
    expect(await db.prisma.project.count()).toBe(1);
    // Projet inconnu en conversation de site : INTROUVABLE (même message qu'en conversation générale).
    expect((await evaluer(o.supprimerProjet, { projetId: "inconnu" }, site.id)).evaluation.refus?.code).toBe("INTROUVABLE");
    // Conversation générale : carte normale et suppression possible.
    expect((await evaluer(o.supprimerProjet, { projetId: p.id })).evaluation).toMatchObject({ confirmer: true, refus: null });
    expect((await confirmer(o.supprimerProjet, { projetId: p.id })).ok).toBe(true);
  });

  it("conversation de site : projet relié à CE site supprimé après confirmation ; la clé directe (identifiant du site) est acceptée", async () => {
    const site = await mkSite("a.test");
    const p = await mkProjet({ siteKey: site.id });
    expect((await evaluer(o.supprimerProjet, { projetId: p.id }, site.id)).evaluation).toMatchObject({ confirmer: true, refus: null });
    expect((await confirmer(o.supprimerProjet, { projetId: p.id }, site.id)).ok).toBe(true);
    expect(await db.prisma.project.count()).toBe(0);
  });

  it("guillemets français dans un nom de projet : remplacés par des guillemets droits dans la citation", async () => {
    const p = await mkProjet({ nom: "Refonte « et » plus" });
    const { evaluation } = await evaluer(o.supprimerProjet, { projetId: p.id });
    expect(evaluation.resume).toContain('« Refonte " et " plus »');
    expect(evaluation.resume.match(/«/g)?.length).toBe(1);
  });

  it("mentionne dans le résumé un dépôt de site de l'autopilote", async () => {
    await mkSite("a.test", { umamiWebsiteId: "umami-a" });
    await db.prisma.seoAutopilot.create({ data: { siteId: "umami-a", siteDomain: "a.test" } });
    const p = await mkProjet({ siteKey: "umami-a" });
    const { evaluation } = await evaluer(o.supprimerProjet, { projetId: p.id });
    expect(evaluation.resume).toContain("autopilote");
    expect(evaluation.resume).toContain("alliance/depot");
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
  });

  it("nom très long : résumé borné à 400 caractères", async () => {
    const p = await mkProjet({ nom: "N".repeat(300) });
    const { evaluation } = await evaluer(o.supprimerProjet, { projetId: p.id });
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
    expect(evaluation.resume).toContain("3 cartes");
  });
});

// ── supprimer_document_redaction ──────────────────────────────

describe("supprimer_document_redaction", () => {
  const mkDoc = async (siteId: string, extra: Record<string, unknown> = {}) => {
    const d = await db.prisma.seoWritingDocument.create({
      data: { siteId, siteDomain: "a.test", keyword: "agence seo abidjan", title: "Guide SEO", status: "VALIDATED", ...extra },
    });
    for (const label of ["v1", "v2"]) {
      await db.prisma.seoWritingVersion.create({ data: { documentId: d.id, kind: "MANUAL_SAVE", label, title: "Guide", content: "<p>texte</p>" } });
    }
    return d;
  };

  it("exige la confirmation avec titre, mot-clé, statut, versions et mention WordPress ; ne supprime RIEN avant", async () => {
    const site = await mkSite("a.test");
    const d = await mkDoc(site.id, { wpPostId: 42 });
    const { evaluation } = await evaluer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: d.id });
    expect(evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: site.id });
    expect(evaluation.resume).toContain("« Guide SEO »");
    expect(evaluation.resume).toContain("« agence seo abidjan »");
    expect(evaluation.resume).toContain("validé");
    expect(evaluation.resume).toContain("2 versions");
    expect(evaluation.resume).toContain("n° 42");
    expect(evaluation.resume).toContain("pas supprimé là-bas");
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
    expect(await db.prisma.seoWritingDocument.count()).toBe(1);
    expect(await db.prisma.seoWritingVersion.count()).toBe(2);
  });

  it("sans WordPress : pas de mention ; supprime après confirmation avec cascade des versions ; rejeu INTROUVABLE", async () => {
    const site = await mkSite("a.test");
    const d = await mkDoc(site.id);
    const autre = await mkDoc(site.id, { keyword: "autre" });
    const { evaluation } = await evaluer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: d.id });
    expect(evaluation.resume).not.toContain("WordPress");
    const r = await confirmer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: d.id });
    expect(r.ok).toBe(true);
    expect(await db.prisma.seoWritingDocument.findUnique({ where: { id: d.id } })).toBeNull();
    expect(await db.prisma.seoWritingVersion.count({ where: { documentId: d.id } })).toBe(0);
    expect(await db.prisma.seoWritingVersion.count({ where: { documentId: autre.id } })).toBe(2);
    expect(codeEchec(await confirmer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: d.id }))).toBe("INTROUVABLE");
  });

  it("document inconnu ou d'un autre site : INTROUVABLE avant la carte, rien n'est supprimé", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const dAutre = await mkDoc(autre.id);
    expect((await evaluer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect((await evaluer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: dAutre.id })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect(codeEchec(await confirmer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: dAutre.id }))).toBe("INTROUVABLE");
    expect(await db.prisma.seoWritingDocument.count()).toBe(1);
  });

  it("site archivé : INDISPONIBLE avant la carte et à l'exécution, rien n'est supprimé", async () => {
    const site = await mkSite("a.test", { archivedAt: new Date("2026-12-01T00:00:00.000Z") });
    const d = await mkDoc(site.id);
    const r = await evaluer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: d.id });
    expect(r.evaluation.refus?.code).toBe("INDISPONIBLE");
    expect(r.evaluation.confirmer).toBe(false);
    expect(codeEchec(await confirmer(o.supprimerDocumentRedaction, { siteId: site.id, documentId: d.id }))).toBe("INDISPONIBLE");
    expect(await db.prisma.seoWritingDocument.count()).toBe(1);
  });

  it("site inconnu : INTROUVABLE avant la carte", async () => {
    expect((await evaluer(o.supprimerDocumentRedaction, { siteId: "inconnu", documentId: "x" })).evaluation.refus?.code).toBe("INTROUVABLE");
  });

  it("site hors périmètre de la conversation : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const d = await mkDoc(autre.id);
    const r = await evaluer(o.supprimerDocumentRedaction, { siteId: autre.id, documentId: d.id }, site.id);
    expect(r.evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(codeEchec(await confirmer(o.supprimerDocumentRedaction, { siteId: autre.id, documentId: d.id }, site.id))).toBe("NON_AUTORISE");
    expect(await db.prisma.seoWritingDocument.count()).toBe(1);
  });
});

// ── creer_regle_alerte ────────────────────────────────────────

describe("creer_regle_alerte", () => {
  const mkMotCle = (siteId: string, query: string) => db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "a.test", query } });
  const regle = (siteId: string, extra: Record<string, unknown> = {}) => ({
    siteId,
    nom: "Chute du mot-clé phare",
    cible: "keyword",
    motCleId: null,
    etiquette: null,
    condition: "drop",
    seuil: 5,
    appareil: null,
    actif: true,
    ...extra,
  });

  it("crée une règle sur un mot-clé du site, sans confirmation", async () => {
    const site = await mkSite("a.test");
    const mk = await mkMotCle(site.id, "agence seo");
    const { evaluation, analyse } = await evaluer(o.creerRegleAlerte, regle(site.id, { motCleId: mk.id, appareil: "mobile" }));
    expect(evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0, refus: null });
    const r = await lancerOutil(o.creerRegleAlerte, analyse.json, ctx());
    expect(r.ok).toBe(true);
    const lignes = await db.prisma.seoAlertRule.findMany();
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({ siteId: site.id, name: "Chute du mot-clé phare", target: "keyword", keywordId: mk.id, tag: null, condition: "drop", threshold: 5, device: "mobile", enabled: true });
  });

  it("crée une règle sur une étiquette (mise en minuscules par le service), inactive", async () => {
    const site = await mkSite("a.test");
    const { analyse } = await evaluer(o.creerRegleAlerte, regle(site.id, { cible: "tag", etiquette: "Prioritaires", condition: "enter_top", seuil: 10, actif: false }));
    expect((await lancerOutil(o.creerRegleAlerte, analyse.json, ctx())).ok).toBe(true);
    expect(await db.prisma.seoAlertRule.findFirstOrThrow()).toMatchObject({ target: "tag", tag: "prioritaires", keywordId: null, enabled: false, condition: "enter_top", threshold: 10 });
  });

  it("plafond de 10 règles par site : la onzième est INDISPONIBLE", async () => {
    const site = await mkSite("a.test");
    for (let i = 0; i < 10; i++) {
      const { analyse } = await evaluer(o.creerRegleAlerte, regle(site.id, { cible: "tag", etiquette: `t${i}` }));
      expect((await lancerOutil(o.creerRegleAlerte, analyse.json, ctx())).ok).toBe(true);
    }
    const { analyse } = await evaluer(o.creerRegleAlerte, regle(site.id, { cible: "tag", etiquette: "t11" }));
    expect(codeEchec(await lancerOutil(o.creerRegleAlerte, analyse.json, ctx()))).toBe("INDISPONIBLE");
    expect(await db.prisma.seoAlertRule.count()).toBe(10);
  });

  it("mot-clé d'un autre site refusé (ENTREES_INVALIDES), site inconnu INTROUVABLE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const mkAutre = await mkMotCle(autre.id, "autre requête");
    const { analyse } = await evaluer(o.creerRegleAlerte, regle(site.id, { motCleId: mkAutre.id }));
    expect(codeEchec(await lancerOutil(o.creerRegleAlerte, analyse.json, ctx()))).toBe("ENTREES_INVALIDES");
    const inconnu = await evaluer(o.creerRegleAlerte, regle("inconnu", { cible: "tag", etiquette: "x" }));
    expect(codeEchec(await lancerOutil(o.creerRegleAlerte, inconnu.analyse.json, ctx()))).toBe("INTROUVABLE");
    expect(await db.prisma.seoAlertRule.count()).toBe(0);
  });

  it("entrées invalides : champ manquant, enum inconnue, seuil hors bornes, cohérence cible/champ", async () => {
    const site = await mkSite("a.test");
    expect(analyserArguments(o.creerRegleAlerte, regle(site.id, { condition: "explose" })).ok).toBe(false);
    expect(analyserArguments(o.creerRegleAlerte, regle(site.id, { seuil: 0 })).ok).toBe(false);
    expect(analyserArguments(o.creerRegleAlerte, regle(site.id, { seuil: 101 })).ok).toBe(false);
    expect(analyserArguments(o.creerRegleAlerte, regle(site.id, { appareil: "tablette" })).ok).toBe(false);
    expect(analyserArguments(o.creerRegleAlerte, { siteId: site.id, nom: "x" }).ok).toBe(false);
    // Cohérence cible/champ : refus du service.
    const sansMotCle = await evaluer(o.creerRegleAlerte, regle(site.id));
    expect(codeEchec(await lancerOutil(o.creerRegleAlerte, sansMotCle.analyse.json, ctx()))).toBe("ENTREES_INVALIDES");
    const tagSansEtiquette = await evaluer(o.creerRegleAlerte, regle(site.id, { cible: "tag" }));
    expect(codeEchec(await lancerOutil(o.creerRegleAlerte, tagSansEtiquette.analyse.json, ctx()))).toBe("ENTREES_INVALIDES");
    const melange = await evaluer(o.creerRegleAlerte, regle(site.id, { cible: "tag", etiquette: "x", motCleId: "abc" }));
    expect(codeEchec(await lancerOutil(o.creerRegleAlerte, melange.analyse.json, ctx()))).toBe("ENTREES_INVALIDES");
    expect(await db.prisma.seoAlertRule.count()).toBe(0);
  });

  it("site hors périmètre de la conversation : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const { evaluation } = await evaluer(o.creerRegleAlerte, regle(autre.id, { cible: "tag", etiquette: "x" }), site.id);
    expect(evaluation.refus?.code).toBe("NON_AUTORISE");
  });
});

// ── supprimer_regle_alerte ────────────────────────────────────

describe("supprimer_regle_alerte", () => {
  async function mkRegle(siteId: string, nom = "Chute du mot-clé phare") {
    const r = await db.prisma.seoAlertRule.create({ data: { siteId, name: nom, target: "tag", tag: "prio", condition: "drop", threshold: 5 } });
    for (let i = 0; i < 3; i++) {
      await db.prisma.seoAlert.create({ data: { siteId, kind: "custom", dedupKey: unique("dk"), subject: "mot", title: "Chute", ruleId: r.id } });
    }
    return r;
  }

  it("exige la confirmation (nom, condition, 3 alertes conservées) et ne supprime RIEN avant", async () => {
    const site = await mkSite("a.test");
    const r = await mkRegle(site.id);
    const { evaluation } = await evaluer(o.supprimerRegleAlerte, { siteId: site.id, regleId: r.id });
    expect(evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: site.id });
    expect(evaluation.resume).toContain("« Chute du mot-clé phare »");
    expect(evaluation.resume).toContain("Perd 5 places ou plus");
    expect(evaluation.resume).toContain("3 alertes déjà créées par elle sont conservées");
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
    expect(await db.prisma.seoAlertRule.count()).toBe(1);
    expect(await db.prisma.seoAlert.count()).toBe(3);
  });

  it("supprime après confirmation : la règle disparaît, les alertes restent (ruleId à null) ; rejeu INTROUVABLE", async () => {
    const site = await mkSite("a.test");
    const r = await mkRegle(site.id);
    const autre = await mkRegle(site.id, "Autre règle");
    expect((await confirmer(o.supprimerRegleAlerte, { siteId: site.id, regleId: r.id })).ok).toBe(true);
    expect(await db.prisma.seoAlertRule.findUnique({ where: { id: r.id } })).toBeNull();
    expect(await db.prisma.seoAlertRule.findUnique({ where: { id: autre.id } })).not.toBeNull();
    expect(await db.prisma.seoAlert.count()).toBe(6);
    expect(await db.prisma.seoAlert.count({ where: { ruleId: null } })).toBe(3);
    expect(codeEchec(await confirmer(o.supprimerRegleAlerte, { siteId: site.id, regleId: r.id }))).toBe("INTROUVABLE");
  });

  it("règle inconnue ou d'un autre site : INTROUVABLE avant la carte", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const rAutre = await mkRegle(autre.id);
    expect((await evaluer(o.supprimerRegleAlerte, { siteId: site.id, regleId: "inconnue" })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect((await evaluer(o.supprimerRegleAlerte, { siteId: site.id, regleId: rAutre.id })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect(codeEchec(await confirmer(o.supprimerRegleAlerte, { siteId: site.id, regleId: rAutre.id }))).toBe("INTROUVABLE");
    expect(await db.prisma.seoAlertRule.count()).toBe(1);
  });

  it("site hors périmètre de la conversation : NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const r = await mkRegle(autre.id);
    expect((await evaluer(o.supprimerRegleAlerte, { siteId: autre.id, regleId: r.id }, site.id)).evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoAlertRule.count()).toBe(1);
  });
});

// ── supprimer_rapport_programme et lister_rapports_programmes ──

describe("rapports programmés", () => {
  async function mkRapport(siteId: string, nom = "Rapport mensuel") {
    const r = await db.prisma.seoReport.create({
      data: { siteId, name: nom, schedule: "monthly", recipients: JSON.stringify(["secret1@exemple.com", "secret2@exemple.com"]) },
    });
    await db.prisma.seoReportRun.create({ data: { reportId: r.id, siteId, periodStart: "2026-10-01", periodEnd: "2026-10-31", dedupKey: unique("dk"), status: "SENT", sentAt: NOW } });
    await db.prisma.seoReportRun.create({ data: { reportId: r.id, siteId, periodStart: "2026-11-01", periodEnd: "2026-11-30", dedupKey: unique("dk"), status: "DRAFT" } });
    return r;
  }

  it("supprimer : confirmation avec nom, fréquence, exécutions et nombre de destinataires (jamais les adresses) ; rien avant", async () => {
    const site = await mkSite("a.test");
    const r = await mkRapport(site.id);
    const { evaluation } = await evaluer(o.supprimerRapportProgramme, { siteId: site.id, rapportId: r.id });
    expect(evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: site.id });
    expect(evaluation.resume).toContain("« Rapport mensuel »");
    expect(evaluation.resume).toContain("mensuel");
    expect(evaluation.resume).toContain("2 rapports produits");
    expect(evaluation.resume).toContain("2 destinataires");
    expect(evaluation.resume).not.toContain("exemple.com");
    expect(evaluation.resume.length).toBeLessThanOrEqual(400);
    expect(await db.prisma.seoReport.count()).toBe(1);
    expect(await db.prisma.seoReportRun.count()).toBe(2);
  });

  it("supprimer : après confirmation le rapport et ses exécutions partent (cascade), les autres sont intacts ; rejeu INTROUVABLE", async () => {
    const site = await mkSite("a.test");
    const r = await mkRapport(site.id);
    const autre = await mkRapport(site.id, "Autre rapport");
    expect((await confirmer(o.supprimerRapportProgramme, { siteId: site.id, rapportId: r.id })).ok).toBe(true);
    expect(await db.prisma.seoReport.findUnique({ where: { id: r.id } })).toBeNull();
    expect(await db.prisma.seoReportRun.count({ where: { reportId: r.id } })).toBe(0);
    expect(await db.prisma.seoReportRun.count({ where: { reportId: autre.id } })).toBe(2);
    expect(codeEchec(await confirmer(o.supprimerRapportProgramme, { siteId: site.id, rapportId: r.id }))).toBe("INTROUVABLE");
  });

  it("supprimer : rapport inconnu ou d'un autre site INTROUVABLE avant la carte ; site hors périmètre NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const rAutre = await mkRapport(autre.id);
    expect((await evaluer(o.supprimerRapportProgramme, { siteId: site.id, rapportId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect((await evaluer(o.supprimerRapportProgramme, { siteId: site.id, rapportId: rAutre.id })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect(codeEchec(await confirmer(o.supprimerRapportProgramme, { siteId: site.id, rapportId: rAutre.id }))).toBe("INTROUVABLE");
    expect((await evaluer(o.supprimerRapportProgramme, { siteId: autre.id, rapportId: rAutre.id }, site.id)).evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoReport.count()).toBe(1);
  });

  it("lister : lecture sans confirmation, id, nom, fréquence, dernier rapport, destinataires en nombre, limite respectée", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const r1 = await mkRapport(site.id, "Premier");
    await mkRapport(site.id, "Second");
    await mkRapport(autre.id, "Étranger");
    const { evaluation, analyse } = await evaluer(o.listerRapportsProgrammes, { siteId: site.id, limite: null });
    expect(evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0, refus: null });
    const r = await lancerOutil(o.listerRapportsProgrammes, analyse.json, ctx());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const donnees = JSON.parse(r.texteModele.slice(r.texteModele.indexOf("{"), r.texteModele.lastIndexOf("}") + 1)) as { rapports: Array<{ id: string; nom: string; frequence: string; destinataires: number; dernierRapport: unknown }>; total: number };
    expect(donnees.total).toBe(2);
    expect(donnees.rapports.map((x) => x.nom).sort()).toEqual(["Premier", "Second"]);
    expect(donnees.rapports.find((x) => x.id === r1.id)).toMatchObject({ frequence: "monthly", destinataires: 2 });
    expect(r.texteModele).not.toContain("exemple.com");
    expect(r.texteModele).not.toContain("Étranger");

    const un = await evaluer(o.listerRapportsProgrammes, { siteId: site.id, limite: 1 });
    const r2 = await lancerOutil(o.listerRapportsProgrammes, un.analyse.json, ctx());
    expect(r2.ok && JSON.parse(r2.texteModele.slice(r2.texteModele.indexOf("{"), r2.texteModele.lastIndexOf("}") + 1)).rapports).toHaveLength(1);
    expect(analyserArguments(o.listerRapportsProgrammes, { siteId: site.id, limite: 51 }).ok).toBe(false);
    expect(analyserArguments(o.listerRapportsProgrammes, { siteId: site.id, limite: 0 }).ok).toBe(false);
  });

  it("lister : site inconnu INTROUVABLE, site hors périmètre NON_AUTORISE", async () => {
    const site = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const inconnu = await evaluer(o.listerRapportsProgrammes, { siteId: "inconnu", limite: null });
    expect(codeEchec(await lancerOutil(o.listerRapportsProgrammes, inconnu.analyse.json, ctx()))).toBe("INTROUVABLE");
    expect((await evaluer(o.listerRapportsProgrammes, { siteId: autre.id, limite: null }, site.id)).evaluation.refus?.code).toBe("NON_AUTORISE");
  });
});
