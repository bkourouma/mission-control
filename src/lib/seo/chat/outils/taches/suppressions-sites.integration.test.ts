import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { ContexteOutil, OutilChat } from "../contrat";

/**
 * Outils d'archivage, de suppression et de déconnexion des sites contre une VRAIE base SQLite temporaire (services métier réels,
 * aucun appel réseau). Petits jeux de données : `deleteSite` vide ses tables lourdes en un lot chacune (pause de 5 ms par lot).
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-12-12T12:00:00.000Z");

let dir: string;
let db: typeof import("@/lib/db");
let contrat: typeof import("../contrat");
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./suppressions-sites");
let purge: typeof import("@/lib/seo/purge");
let rankCost: typeof import("@/lib/seo/rank-cost");
let commun: typeof import("./commun");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-suppressions-sites-"));
  const url = toUrl(join(dir, "suppressions.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  // Importés APRÈS DATABASE_URL : le registre et les services chargent `@/lib/db`.
  db = await import("@/lib/db");
  contrat = await import("../contrat");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  o = await import("./suppressions-sites");
  purge = await import("@/lib/seo/purge");
  rankCost = await import("@/lib/seo/rank-cost");
  commun = await import("./commun");
}, 300_000); // machine partagée : le chargement du registre peut être lent quand d'autres sessions tournent

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
const journalConsole = vi.spyOn(console, "log").mockImplementation(() => {});
afterAll(async () => {
  erreurConsole.mockRestore();
  journalConsole.mockRestore();
  await purge?.whenPurgesIdle();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await purge.whenPurgesIdle();
  const p = db.prisma;
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.seoWritingDocument.deleteMany();
  await p.seoChatConversation.deleteMany();
  await p.seoKeywordList.deleteMany();
  await p.seoAiSpend.deleteMany();
  await p.product.deleteMany();
  await p.seoChartAnnotation.deleteMany();
  await p.siteFormSource.deleteMany();
  await p.site.deleteMany();
  await p.siteFolder.deleteMany();
});

// ── Montage ───────────────────────────────────────────────────

interface OptionsSite {
  name?: string;
  archive?: boolean;
  gscProperty?: string | null;
  ga4PropertyId?: string | null;
  folderId?: string | null;
}
const mkSite = (domain: string, opts: OptionsSite = {}) =>
  db.prisma.site.create({
    data: {
      name: opts.name ?? domain,
      domain,
      scopeValue: domain,
      archivedAt: opts.archive ? NOW : null,
      gscProperty: opts.gscProperty ?? null,
      ga4PropertyId: opts.ga4PropertyId ?? null,
      folderId: opts.folderId ?? null,
    },
  });

let compteur = 0;
const unique = (prefixe: string) => `${prefixe}-${++compteur}`;

async function mkMotsCles(siteId: string, domain: string, n: number, status: "TRACKED" | "PROPOSED" = "TRACKED") {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const k = await db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: domain, query: unique("requete"), status } });
    ids.push(k.id);
  }
  return ids;
}

const mkGscDays = (siteId: string, n: number) =>
  db.prisma.gscDay.createMany({ data: Array.from({ length: n }, (_, i) => ({ siteId, date: `2026-11-${String(i + 1).padStart(2, "0")}`, clicks: 1, impressions: 10, ctr: 0.1, position: 5 })) });
const mkGa4 = (siteId: string, n: number) =>
  db.prisma.ga4DailyPage.createMany({ data: Array.from({ length: n }, (_, i) => ({ siteId, date: `2026-11-${String(i + 1).padStart(2, "0")}`, landingPage: "/", sessions: 3, conversions: 0 })) });
const mkFormSource = (siteId: string, domain: string) =>
  db.prisma.siteFormSource.create({ data: { siteId, label: "Formulaire", domain, sourceKey: unique("source"), workflowId: "wf-1", tokenHash: "empreinte" } });

function contexte(siteId: string | null = null, prisma: PrismaClient = db.prisma): ContexteOutil {
  return { prisma, maintenant: () => NOW, conversationId: "conv-1", acteur: "CHAT", siteId, plafondConfirmeUsd: null };
}

/** Étape 1 du moteur : analyse puis évaluation ; exécute seulement si aucune confirmation n'est exigée. */
async function appeler(outil: OutilChat, entrees: unknown, siteCtx: string | null = null, prisma?: PrismaClient) {
  const analyse = contrat.analyserArguments(outil, entrees);
  if (!analyse.ok) throw new Error(`analyse refusée : ${analyse.message}`);
  const evaluation = await contrat.evaluerConfirmation(outil, analyse.entrees, contexte(siteCtx, prisma));
  if (evaluation.refus || evaluation.confirmer) return { analyse, evaluation, resultat: null } as const;
  const resultat = await contrat.lancerOutil(outil, analyse.json, contexte(siteCtx, prisma));
  return { analyse, evaluation, resultat } as const;
}

/** Ce que fait le serveur après la confirmation de l'utilisateur : exécution des entrées ENREGISTRÉES (`analyse.json`). */
async function executerApresConfirmation(outil: OutilChat, json: string, siteCtx: string | null = null, plafond = 0) {
  return contrat.lancerOutil(outil, json, { ...contexte(siteCtx), plafondConfirmeUsd: plafond });
}

function attendreEchec(r: Awaited<ReturnType<typeof executerApresConfirmation>>, code: string) {
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.code).toBe(code);
}

// ── Intégrité ─────────────────────────────────────────────────

describe("intégrité", () => {
  it("les 8 outils passent verifierIntegrite, noms exacts", () => {
    expect(verifierIntegrite(o.OUTILS_SUPPRESSIONS_SITES)).toEqual([]);
    expect(o.OUTILS_SUPPRESSIONS_SITES.map((t) => t.nom)).toEqual([
      "archiver_site",
      "desarchiver_site",
      "supprimer_site",
      "lister_dossiers_sites",
      "supprimer_dossier_sites",
      "deconnecter_wordpress",
      "deconnecter_search_console",
      "deconnecter_ga4",
    ]);
    expect(o.OUTILS_SUPPRESSIONS_SITES.filter((t) => t.genre === "LECTURE").map((t) => t.nom)).toEqual(["lister_dossiers_sites"]);
  });

  it("refuse les entrées invalides (siteId vide ou manquant, champ inconnu)", () => {
    expect(contrat.analyserArguments(o.supprimerSite, { siteId: "" }).ok).toBe(false);
    expect(contrat.analyserArguments(o.supprimerSite, {}).ok).toBe(false);
    expect(contrat.analyserArguments(o.supprimerDossierSites, { dossierId: "" }).ok).toBe(false);
    expect(contrat.analyserArguments(o.listerDossiersSites, {}).ok).toBe(true);
  });
});

// ── archiver_site ─────────────────────────────────────────────

describe("archiver_site", () => {
  it("exige la confirmation avec un résumé chiffré (nom, domaine, mots-clés suivis, réversible) et n'archive RIEN avant", async () => {
    const site = await mkSite("alpha.test", { name: "Alpha" });
    await mkMotsCles(site.id, site.domain, 3);
    await mkMotsCles(site.id, site.domain, 1, "PROPOSED");
    const r = await appeler(o.archiverSite, { siteId: site.id });
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: site.id });
    expect(r.evaluation.resume).toContain("Archiver le site « Alpha » (alpha.test), réversible");
    expect(r.evaluation.resume).toContain("3 mots-clés suivis ne seront plus relevés");
    expect(r.evaluation.resume.length).toBeLessThanOrEqual(400);
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).archivedAt).toBeNull();
  });

  it("archive après confirmation (entrées enregistrées) ; rejouer ou réévaluer donne INDISPONIBLE", async () => {
    const site = await mkSite("alpha.test");
    const { analyse } = await appeler(o.archiverSite, { siteId: site.id });
    const r = await executerApresConfirmation(o.archiverSite, analyse.json);
    expect(r.ok).toBe(true);
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).archivedAt).not.toBeNull();
    attendreEchec(await executerApresConfirmation(o.archiverSite, analyse.json), "INDISPONIBLE");
    expect((await appeler(o.archiverSite, { siteId: site.id })).evaluation.refus?.code).toBe("INDISPONIBLE");
  });

  it("site inconnu INTROUVABLE avant la carte ; site hors périmètre NON_AUTORISE", async () => {
    const site = await mkSite("alpha.test");
    const autre = await mkSite("beta.test");
    expect((await appeler(o.archiverSite, { siteId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect((await appeler(o.archiverSite, { siteId: autre.id }, site.id)).evaluation.refus?.code).toBe("NON_AUTORISE");
    attendreEchec(await executerApresConfirmation(o.archiverSite, JSON.stringify({ siteId: autre.id }), site.id), "NON_AUTORISE");
    expect(await db.prisma.site.count({ where: { archivedAt: { not: null } } })).toBe(0);
  });
});

// ── desarchiver_site ──────────────────────────────────────────

describe("desarchiver_site", () => {
  it("sans mot-clé suivi ni visibilité IA planifiée : coût 0, exécuté sans confirmation", async () => {
    const site = await mkSite("alpha.test", { archive: true });
    await mkMotsCles(site.id, site.domain, 2, "PROPOSED");
    const r = await appeler(o.desarchiverSite, { siteId: site.id });
    expect(r.evaluation).toMatchObject({ confirmer: false, coutEstimeUsd: 0, refus: null });
    expect(r.resultat?.ok).toBe(true);
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).archivedAt).toBeNull();
  });

  it("avec des mots-clés suivis : confirmation avec le coût du premier relevé (estimateAddCost), rien d'écrit avant", async () => {
    const site = await mkSite("alpha.test", { name: "Alpha", archive: true });
    await mkMotsCles(site.id, site.domain, 2);
    const attendu = rankCost.estimateAddCost(2, await rankCost.loadAddCostBudget({ prisma: db.prisma, now: NOW }));
    expect(attendu.firstUsd).toBeGreaterThan(0);
    const r = await appeler(o.desarchiverSite, { siteId: site.id });
    expect(r.evaluation).toMatchObject({ confirmer: true, refus: null, siteId: site.id });
    expect(r.evaluation.coutEstimeUsd).toBeCloseTo(attendu.firstUsd, 6);
    expect(r.evaluation.resume).toContain("Désarchiver le site « Alpha » (alpha.test)");
    expect(r.evaluation.resume).toContain("2 mots-clés suivis");
    expect(r.evaluation.resume).toContain(`premier relevé estimé ${commun.dollars(attendu.firstUsd)}`);
    expect(r.evaluation.resume.length).toBeLessThanOrEqual(400);
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).archivedAt).not.toBeNull();
    const exec = await executerApresConfirmation(o.desarchiverSite, r.analyse.json, null, r.evaluation.coutEstimeUsd ?? 0);
    expect(exec.ok).toBe(true);
    expect(exec.coutReelUsd).toBeNull();
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).archivedAt).toBeNull();
    // Rejouer : le site n'est plus archivé, refus lisible.
    attendreEchec(await executerApresConfirmation(o.desarchiverSite, r.analyse.json), "INDISPONIBLE");
  });

  it("une visibilité IA planifiée relancée compte dans le coût (plafond par relevé), même sans mot-clé suivi", async () => {
    const site = await mkSite("alpha.test", { archive: true });
    await db.prisma.seoAiVisibilitySchedule.create({ data: { siteId: site.id, frequency: "weekly", maxCostUsd: 2 } });
    const r = await appeler(o.desarchiverSite, { siteId: site.id });
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 2 });
    expect(r.evaluation.resume).toContain("visibilité IA planifiée (2,00 $ au plus par relevé)");
  });

  it("site non archivé : refus lisible avant la carte ; site inconnu INTROUVABLE", async () => {
    const site = await mkSite("alpha.test");
    const r = await appeler(o.desarchiverSite, { siteId: site.id });
    expect(r.evaluation.refus?.code).toBe("INDISPONIBLE");
    expect(r.evaluation.refus?.message).toContain("pas archivé");
    expect((await appeler(o.desarchiverSite, { siteId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
  });
});

// ── supprimer_site ────────────────────────────────────────────

/** Site « Beta » complet : données emportées en cascade et données conservées détachées. */
async function mkSiteComplet() {
  const site = await mkSite("beta.test", { name: "Beta" });
  const p = db.prisma;
  await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
  await p.siteAudit.create({ data: { siteId: site.id, trigger: "SCHEDULED", status: "RUNNING" } });
  for (let i = 0; i < 3; i++) await p.seoTask.create({ data: { siteId: site.id, title: `Tâche ${i}` } });
  await p.seoRecommendation.create({ data: { siteId: site.id, source: "AGENT", fingerprint: unique("empreinte"), title: "Recommandation" } });
  await p.seoIdea.create({ data: { siteId: site.id, type: "content", source: "gsc", dedupKey: unique("idee"), title: "Idée" } });
  await p.seoAlert.create({ data: { siteId: site.id, kind: "page_error", dedupKey: unique("alerte"), subject: "/", title: "Alerte" } });
  await p.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.test" } });
  await mkGscDays(site.id, 4);
  await mkGa4(site.id, 2);
  await p.seoChartAnnotation.create({ data: { siteId: site.id, date: "2026-12-01", type: "content", label: "Note" } });
  await p.seoWordPressConnection.create({ data: { siteId: site.id, url: "https://beta.test", credentialsEnc: "chiffre" } });
  const motsCles = await mkMotsCles(site.id, site.domain, 2);
  for (const [i, keywordId] of [motsCles[0], motsCles[0], motsCles[1]].entries()) {
    await p.seoRankCheck.create({ data: { keywordId, siteId: site.id, device: i === 1 ? "mobile" : "desktop", locationCode: 2384, languageCode: "fr", weekStart: "2026-12-07" } });
  }
  const doc = await p.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: site.domain, keyword: "mot-clé" } });
  const conv = await p.seoChatConversation.create({ data: { siteId: site.id } });
  const liste = await p.seoKeywordList.create({ data: { siteId: site.id, name: "Liste Beta" } });
  for (let i = 0; i < 2; i++) await p.seoAiSpend.create({ data: { siteId: site.id, month: "2026-12", usage: "chat", model: "modele", costUsd: 0.01 } });
  const produit = await p.product.create({ data: { name: "Produit Beta", siteId: site.id } });
  return { site, motsCles, doc, conv, liste, produit };
}

describe("supprimer_site", () => {
  it("exige la confirmation avec le résumé chiffré (perdu / conservé) et ne supprime RIEN avant", async () => {
    const { site } = await mkSiteComplet();
    const avant = { audits: await db.prisma.siteAudit.count(), taches: await db.prisma.seoTask.count(), gsc: await db.prisma.gscDay.count() };
    const r = await appeler(o.supprimerSite, { siteId: site.id });
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: site.id });
    const resume = r.evaluation.resume;
    expect(resume).toBe(
      "Supprimer DÉFINITIVEMENT le site « Beta » (beta.test), irréversible. Perdus : 2 audits, 3 tâches, 1 recommandation, 1 idée, 1 alerte, 1 concurrent, " +
        "4 jours Search Console, 2 lignes GA4, 1 annotation et les autres données du site. " +
        "Conservés, détachés du site : 2 mots-clés (orphelins, avec 3 relevés), 1 document de rédaction, 1 conversation du chat, 1 liste de mots-clés, 2 dépenses IA, 1 produit.",
    );
    expect(resume.length).toBeLessThanOrEqual(400);
    expect(await db.prisma.site.count({ where: { id: site.id } })).toBe(1);
    expect({ audits: await db.prisma.siteAudit.count(), taches: await db.prisma.seoTask.count(), gsc: await db.prisma.gscDay.count() }).toEqual(avant);
  });

  it("supprime après confirmation : cascades constatées, mots-clés / relevés / documents / conversation conservés détachés ; rejouer = INTROUVABLE", async () => {
    const { site, motsCles, doc, conv, liste, produit } = await mkSiteComplet();
    const temoin = await mkSite("temoin.test");
    await db.prisma.seoTask.create({ data: { siteId: temoin.id, title: "Garder" } });
    const { analyse } = await appeler(o.supprimerSite, { siteId: site.id }, site.id);
    const r = await executerApresConfirmation(o.supprimerSite, analyse.json, site.id);
    expect(r.ok).toBe(true);
    const p = db.prisma;
    const w = { where: { siteId: site.id } };
    expect(await p.site.count({ where: { id: site.id } })).toBe(0);
    expect([
      await p.siteAudit.count(w),
      await p.seoTask.count(w),
      await p.seoRecommendation.count(w),
      await p.seoIdea.count(w),
      await p.seoAlert.count(w),
      await p.siteCompetitor.count(w),
      await p.gscDay.count(w),
      await p.ga4DailyPage.count(w),
      await p.seoChartAnnotation.count(w),
      await p.seoWordPressConnection.count(w),
    ]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    // Conservés, détachés.
    const kws = await p.seoKeyword.findMany({ where: { id: { in: motsCles } } });
    expect(kws).toHaveLength(2);
    expect(kws.every((k) => k.seoSiteId === null)).toBe(true);
    const releves = await p.seoRankCheck.findMany({ where: { keywordId: { in: motsCles } } });
    expect(releves).toHaveLength(3);
    expect(releves.every((c) => c.siteId === null)).toBe(true);
    expect((await p.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } })).siteId).toBeNull();
    expect((await p.seoChatConversation.findUniqueOrThrow({ where: { id: conv.id } })).siteId).toBeNull();
    // Listes de mots-clés (deviennent globales), dépenses IA et produits : conservés, détachés.
    expect((await p.seoKeywordList.findUniqueOrThrow({ where: { id: liste.id } })).siteId).toBeNull();
    const depenses = await p.seoAiSpend.findMany();
    expect(depenses).toHaveLength(2);
    expect(depenses.every((x) => x.siteId === null)).toBe(true);
    expect((await p.product.findUniqueOrThrow({ where: { id: produit.id } })).siteId).toBeNull();
    // Un autre site n'est pas touché.
    expect(await p.seoTask.count({ where: { siteId: temoin.id } })).toBe(1);
    // Rejouer après suppression : refus lisible, pas d'exception.
    const encore = await executerApresConfirmation(o.supprimerSite, analyse.json, site.id);
    attendreEchec(encore, "INTROUVABLE");
    if (!encore.ok) expect(encore.message).toContain("n'existe pas");
    expect((await appeler(o.supprimerSite, { siteId: site.id })).evaluation.refus?.code).toBe("INTROUVABLE");
  });

  it("une source de formulaires du CRM (Restrict) : refus AVANT la carte et à l'exécution, rien n'est supprimé", async () => {
    const { site } = await mkSiteComplet();
    await mkFormSource(site.id, site.domain);
    const r = await appeler(o.supprimerSite, { siteId: site.id });
    expect(r.evaluation.confirmer).toBe(false);
    expect(r.evaluation.refus?.code).toBe("INDISPONIBLE");
    expect(r.evaluation.refus?.message).toContain("source de formulaires");
    attendreEchec(await executerApresConfirmation(o.supprimerSite, r.analyse.json), "INDISPONIBLE");
    expect(await db.prisma.site.count({ where: { id: site.id } })).toBe(1);
    expect(await db.prisma.siteAudit.count({ where: { siteId: site.id } })).toBe(2);
  });

  it("une source rattachée ENTRE la carte et la confirmation est revérifiée à l'exécution", async () => {
    const site = await mkSite("beta.test");
    const { analyse, evaluation } = await appeler(o.supprimerSite, { siteId: site.id });
    expect(evaluation.confirmer).toBe(true);
    await mkFormSource(site.id, site.domain);
    attendreEchec(await executerApresConfirmation(o.supprimerSite, analyse.json), "INDISPONIBLE");
    expect(await db.prisma.site.count({ where: { id: site.id } })).toBe(1);
  });

  it("site inconnu INTROUVABLE avant la carte ; site hors périmètre NON_AUTORISE ; site archivé supprimable", async () => {
    const site = await mkSite("alpha.test");
    const archive = await mkSite("z.test", { archive: true });
    expect((await appeler(o.supprimerSite, { siteId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect((await appeler(o.supprimerSite, { siteId: archive.id }, site.id)).evaluation.refus?.code).toBe("NON_AUTORISE");
    attendreEchec(await executerApresConfirmation(o.supprimerSite, JSON.stringify({ siteId: archive.id }), site.id), "NON_AUTORISE");
    expect(await db.prisma.site.count()).toBe(2);
    const r = await appeler(o.supprimerSite, { siteId: archive.id });
    expect(r.evaluation.confirmer).toBe(true);
    expect(r.evaluation.resume).toContain("Aucun mot-clé ni document à conserver.");
    expect((await executerApresConfirmation(o.supprimerSite, r.analyse.json)).ok).toBe(true);
    expect(await db.prisma.site.count()).toBe(1);
  });

  it("un nom de site contenant « et » est cité avec des guillemets droits à l'intérieur", async () => {
    const site = await mkSite("guill.test", { name: "Mon « site » piégé" });
    const { evaluation } = await appeler(o.supprimerSite, { siteId: site.id });
    expect(evaluation.resume).toContain('« Mon " site " piégé » (guill.test)');
    expect(evaluation.resume).not.toMatch(/«\s*site|site\s*»/);
  });

  it("résumé ≤ 400 caractères même avec un nom, un domaine et des comptes énormes : conservés toujours affichés", () => {
    const grand = 123_456_789;
    const d = {
      audits: grand, taches: grand, recommandations: grand, idees: grand, alertes: grand, concurrents: grand, reglesAlerte: grand, rapports: grand,
      invitesIa: grand, joursSearchConsole: grand, lignesGa4: grand, annotations: grand, wordpress: 1, motsCles: grand, releves: grand, documents: grand, conversations: grand,
      listesMotsCles: grand, depensesIa: grand, produits: grand,
    };
    const resume = o.resumeSuppressionSite({ name: "N".repeat(200), domain: `${"d".repeat(200)}.test` }, d);
    expect(resume.length).toBeLessThanOrEqual(400);
    expect(resume).toContain("irréversible");
    expect(resume).toContain(`${grand} audits`);
    expect(resume).toContain("et les autres données du site.");
    expect(resume).toContain(`Conservés, détachés du site : ${grand} mots-clés`);
    // Trop long avec toutes les données détachées : les plus rares sont regroupées, mots-clés et documents jamais retirés.
    expect(resume).toContain(`${grand} documents de rédaction, et d'autres données détachées.`);
  });
});

// ── Dossiers ──────────────────────────────────────────────────

describe("lister_dossiers_sites et supprimer_dossier_sites", () => {
  it("liste les dossiers (id, nom, nombre de sites)", async () => {
    const dossier = await db.prisma.siteFolder.create({ data: { name: "Clients", position: 0 } });
    await mkSite("a.test", { folderId: dossier.id });
    const r = await appeler(o.listerDossiersSites, {});
    expect(r.evaluation).toMatchObject({ confirmer: false, refus: null });
    expect(r.resultat?.ok).toBe(true);
    expect(r.resultat?.texteModele).toContain(`"id":"${dossier.id}","nom":"Clients","nombreSites":1`);
  });

  it("exige la confirmation (nom, nombre de sites), ne supprime rien avant ; après : sites « Sans dossier », rien d'autre supprimé", async () => {
    const dossier = await db.prisma.siteFolder.create({ data: { name: "Clients", position: 0 } });
    const autre = await db.prisma.siteFolder.create({ data: { name: "Interne", position: 1 } });
    const a = await mkSite("a.test", { folderId: dossier.id });
    const b = await mkSite("b.test", { folderId: dossier.id, archive: true });
    const r = await appeler(o.supprimerDossierSites, { dossierId: dossier.id });
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: null });
    expect(r.evaluation.resume).toBe("Supprimer le dossier « Clients » : 2 sites passent « Sans dossier » ; aucun site ni aucune donnée n'est supprimé.");
    expect(await db.prisma.siteFolder.count()).toBe(2);
    const exec = await executerApresConfirmation(o.supprimerDossierSites, r.analyse.json);
    expect(exec.ok).toBe(true);
    expect(await db.prisma.siteFolder.findMany({ select: { id: true, position: true } })).toEqual([{ id: autre.id, position: 0 }]);
    const sites = await db.prisma.site.findMany({ where: { id: { in: [a.id, b.id] } } });
    expect(sites).toHaveLength(2);
    expect(sites.every((s) => s.folderId === null)).toBe(true);
    attendreEchec(await executerApresConfirmation(o.supprimerDossierSites, r.analyse.json), "INTROUVABLE");
  });

  it("refusé dans une discussion rattachée à un site (dossier global) : NON_AUTORISE avant la carte et à l'exécution", async () => {
    const dossier = await db.prisma.siteFolder.create({ data: { name: "Clients", position: 0 } });
    const site = await mkSite("a.test", { folderId: dossier.id });
    const r = await appeler(o.supprimerDossierSites, { dossierId: dossier.id }, site.id);
    expect(r.evaluation.refus?.code).toBe("NON_AUTORISE");
    attendreEchec(await executerApresConfirmation(o.supprimerDossierSites, r.analyse.json, site.id), "NON_AUTORISE");
    expect(await db.prisma.siteFolder.count()).toBe(1);
  });

  it("dossier inconnu : INTROUVABLE avant la carte", async () => {
    expect((await appeler(o.supprimerDossierSites, { dossierId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
  });
});

// ── deconnecter_wordpress ─────────────────────────────────────

const SECRET = "IDENTIFIANTS-CHIFFRES-NE-JAMAIS-LIRE";

/** Prisma espionné : note chaque lecture de la connexion WordPress (pour vérifier qu'aucun secret n'est sélectionné). */
function prismaEspion() {
  const lectures: unknown[] = [];
  const cible = db.prisma as unknown as Record<string | symbol, unknown>;
  const proxy = new Proxy(cible, {
    get(target, prop) {
      const valeur = Reflect.get(target, prop);
      if (prop !== "seoWordPressConnection") return typeof valeur === "function" ? (valeur as (...a: unknown[]) => unknown).bind(target) : valeur;
      const delegue = valeur as Record<string, (...a: unknown[]) => unknown>;
      return new Proxy(delegue, {
        get(d, methode) {
          const f = Reflect.get(d, methode) as unknown;
          if (typeof f !== "function") return f;
          return (...args: unknown[]) => {
            lectures.push({ methode, args: args[0] });
            return (f as (...a: unknown[]) => unknown).apply(d, args);
          };
        },
      });
    },
  });
  return { prisma: proxy as unknown as PrismaClient, lectures };
}

describe("deconnecter_wordpress", () => {
  it("exige la confirmation (résumé du serveur), ne lit que l'identifiant de la ligne, ne renvoie aucun secret", async () => {
    const site = await mkSite("g.test", { name: "Gamma" });
    await db.prisma.seoWordPressConnection.create({ data: { siteId: site.id, url: "https://g.test", credentialsEnc: SECRET } });
    const espion = prismaEspion();
    const r = await appeler(o.deconnecterWordpress, { siteId: site.id }, null, espion.prisma);
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null });
    expect(r.evaluation.resume).toBe(
      "Retirer la liaison WordPress du site « Gamma » (g.test) : la publication automatique d'articles ne fonctionnera plus tant qu'elle n'est pas reconfigurée (Paramètres › WordPress).",
    );
    expect(espion.lectures).toEqual([{ methode: "findUnique", args: { where: { siteId: site.id }, select: { id: true } } }]);
    expect(await db.prisma.seoWordPressConnection.count()).toBe(1);
    const exec = await executerApresConfirmation(o.deconnecterWordpress, r.analyse.json);
    expect(exec.ok).toBe(true);
    expect(exec.texteModele).not.toContain(SECRET);
    expect(await db.prisma.seoWordPressConnection.count()).toBe(0);
    attendreEchec(await executerApresConfirmation(o.deconnecterWordpress, r.analyse.json), "INTROUVABLE");
  });

  it("sans liaison ou site inconnu : INTROUVABLE avant la carte ; site archivé accepté (comme le service)", async () => {
    const site = await mkSite("g.test");
    expect((await appeler(o.deconnecterWordpress, { siteId: site.id })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect((await appeler(o.deconnecterWordpress, { siteId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
    const archive = await mkSite("z.test", { archive: true });
    await db.prisma.seoWordPressConnection.create({ data: { siteId: archive.id, url: "https://z.test", credentialsEnc: SECRET } });
    const r = await appeler(o.deconnecterWordpress, { siteId: archive.id });
    expect(r.evaluation.confirmer).toBe(true);
    expect((await executerApresConfirmation(o.deconnecterWordpress, r.analyse.json)).ok).toBe(true);
    expect(await db.prisma.seoWordPressConnection.count()).toBe(0);
  });

  it("site hors périmètre : NON_AUTORISE", async () => {
    const site = await mkSite("g.test");
    const autre = await mkSite("h.test");
    await db.prisma.seoWordPressConnection.create({ data: { siteId: autre.id, url: "https://h.test", credentialsEnc: SECRET } });
    expect((await appeler(o.deconnecterWordpress, { siteId: autre.id }, site.id)).evaluation.refus?.code).toBe("NON_AUTORISE");
    expect(await db.prisma.seoWordPressConnection.count()).toBe(1);
  });
});

// ── deconnecter_search_console / deconnecter_ga4 ──────────────

describe("deconnecter_search_console", () => {
  it("exige la confirmation avec les lignes purgées, n'écrit rien avant ; après : propriété retirée, données purgées (ce site seulement)", async () => {
    const site = await mkSite("h.test", { name: "Eta", gscProperty: "sc-domain:h.test" });
    const temoin = await mkSite("t.test", { gscProperty: "sc-domain:t.test" });
    await mkGscDays(site.id, 3);
    await db.prisma.gscPageDay.create({ data: { siteId: site.id, date: "2026-11-01", page: "https://h.test/", clicks: 1, impressions: 3, positionSum: 9 } });
    await mkGscDays(temoin.id, 2);
    const r = await appeler(o.deconnecterSearchConsole, { siteId: site.id });
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null, siteId: site.id });
    expect(r.evaluation.resume).toBe(
      "Déconnecter Search Console du site « Eta » (h.test) : données importées SUPPRIMÉES, irréversible (3 jours de synthèse, 1 ligne détaillée). " +
        "Imports arrêtés jusqu'à une nouvelle propriété (réimport complet).",
    );
    expect(await db.prisma.gscDay.count({ where: { siteId: site.id } })).toBe(3);
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).gscProperty).toBe("sc-domain:h.test");
    const exec = await executerApresConfirmation(o.deconnecterSearchConsole, r.analyse.json);
    expect(exec.ok).toBe(true);
    await purge.whenPurgesIdle();
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).gscProperty).toBeNull();
    expect(await db.prisma.gscDay.count({ where: { siteId: site.id } })).toBe(0);
    expect(await db.prisma.gscPageDay.count({ where: { siteId: site.id } })).toBe(0);
    expect(await db.prisma.gscDay.count({ where: { siteId: temoin.id } })).toBe(2);
    // Rejouer : plus de propriété, refus lisible.
    attendreEchec(await executerApresConfirmation(o.deconnecterSearchConsole, r.analyse.json), "INDISPONIBLE");
  });

  it("propriété vide ou site inconnu : refus avant la carte ; hors périmètre NON_AUTORISE", async () => {
    const site = await mkSite("h.test");
    const autre = await mkSite("i.test", { gscProperty: "sc-domain:i.test" });
    expect((await appeler(o.deconnecterSearchConsole, { siteId: site.id })).evaluation.refus?.code).toBe("INDISPONIBLE");
    expect((await appeler(o.deconnecterSearchConsole, { siteId: "inconnu" })).evaluation.refus?.code).toBe("INTROUVABLE");
    expect((await appeler(o.deconnecterSearchConsole, { siteId: autre.id }, site.id)).evaluation.refus?.code).toBe("NON_AUTORISE");
  });
});

describe("deconnecter_ga4", () => {
  it("exige la confirmation avec les lignes GA4 purgées ; après : propriété retirée, lignes purgées", async () => {
    const site = await mkSite("k.test", { name: "Kappa", ga4PropertyId: "123456" });
    await mkGa4(site.id, 2);
    const r = await appeler(o.deconnecterGa4, { siteId: site.id });
    expect(r.evaluation).toMatchObject({ confirmer: true, coutEstimeUsd: 0, refus: null });
    expect(r.evaluation.resume).toBe(
      "Déconnecter GA4 du site « Kappa » (k.test) : données importées SUPPRIMÉES, irréversible (2 lignes GA4 par page et par jour). Imports arrêtés jusqu'à une nouvelle propriété (réimport complet).",
    );
    expect(await db.prisma.ga4DailyPage.count()).toBe(2);
    const exec = await executerApresConfirmation(o.deconnecterGa4, r.analyse.json);
    expect(exec.ok).toBe(true);
    await purge.whenPurgesIdle();
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).ga4PropertyId).toBeNull();
    expect(await db.prisma.ga4DailyPage.count()).toBe(0);
    attendreEchec(await executerApresConfirmation(o.deconnecterGa4, r.analyse.json), "INDISPONIBLE");
  });

  it("propriété vide : refus lisible avant la carte", async () => {
    const site = await mkSite("k.test");
    const r = await appeler(o.deconnecterGa4, { siteId: site.id });
    expect(r.evaluation.refus?.code).toBe("INDISPONIBLE");
    expect(r.evaluation.refus?.message).toContain("GA4");
  });
});
