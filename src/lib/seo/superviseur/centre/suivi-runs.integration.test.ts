import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RunRef } from "./suivi-runs";

/** Lecture de l'état des runs contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-11-30T12:00:00.000Z");
const ilYa = (min: number) => new Date(NOW.getTime() - min * 60_000);

let dir: string;
let db: typeof import("@/lib/db");
let suivi: typeof import("./suivi-runs");
let events: typeof import("@/lib/seo/rank-events");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-suivi-"));
  const url = toUrl(join(dir, "suivi.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  suivi = await import("./suivi-runs");
  events = await import("@/lib/seo/rank-events");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoSupervisorPass.deleteMany();
  await p.claudeRun.deleteMany();
  await p.dataForSeoSpend.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

const mkSite = (domain: string, extra: { umamiWebsiteId?: string } = {}) =>
  db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const lire = async (refs: RunRef[]) => suivi.lireRuns(refs, { now: NOW });
const un = async (ref: RunRef) => (await lire([ref])).get(suivi.cleRun(ref));

describe("lireRuns", () => {
  it("renvoie une table vide sans refs et ignore les actions sans run suivable", async () => {
    expect((await lire([])).size).toBe(0);
    const s = await mkSite("a.test");
    const r = await lire([
      { actionId: "IDEES_ACTUALISER", siteId: s.id, refId: "x" },
      { actionId: "VITESSE_PAGESPEED", siteId: s.id, refId: "y" },
    ]);
    expect(r.size).toBe(0);
  });

  it("passage du superviseur : en cours, abandonné, fini avec erreurs", async () => {
    const s = await mkSite("a.test");
    const enCours = await db.prisma.seoSupervisorPass.create({ data: { startedAt: ilYa(5) } });
    const vieux = await db.prisma.seoSupervisorPass.create({ data: { startedAt: ilYa(120) } });
    const fini = await db.prisma.seoSupervisorPass.create({
      data: { startedAt: ilYa(30), finishedAt: ilYa(25), sitesChecked: 3, newRecommendations: 2, errors: "site-b : délai dépassé" },
    });
    const ref = (refId: string): RunRef => ({ actionId: "PASSAGE_SUPERVISEUR", siteId: s.id, refId });
    expect((await un(ref(enCours.id)))?.statut).toBe("EN_COURS");
    const ab = await un(ref(vieux.id));
    expect(ab?.statut).toBe("ECHEC");
    expect(ab?.message).toContain("abandonné");
    const ok = await un(ref(fini.id));
    expect(ok?.statut).toBe("OK");
    expect(ok?.message).toBe("3 sites, 2 nouvelles recommandations ; erreurs : site-b : délai dépassé");
    expect(ok?.finishedAt).toEqual(ilYa(25));
  });

  it("audit technique : tous les statuts, et refus d'un run d'un autre site", async () => {
    const s = await mkSite("a.test");
    const autre = await mkSite("b.test");
    const mk = (status: "QUEUED" | "RUNNING" | "SUCCESS" | "FAILED" | "CANCELED", extra: object = {}) =>
      db.prisma.siteAudit.create({ data: { siteId: s.id, status, trigger: "MANUAL", ...extra } });
    const q = await mk("QUEUED");
    const r = await mk("RUNNING");
    const ok = await mk("SUCCESS", { healthScore: 82.4, errorCount: 3, finishedAt: ilYa(1) });
    const ko = await mk("FAILED", { error: "Site injoignable\nligne de trace" });
    const an = await mk("CANCELED");
    const ref = (id: string, siteId = s.id): RunRef => ({ actionId: "AUDIT_TECHNIQUE", siteId, refId: id });
    expect((await un(ref(q.id)))?.statut).toBe("EN_FILE");
    expect((await un(ref(r.id)))?.statut).toBe("EN_COURS");
    expect(await un(ref(ok.id))).toMatchObject({ statut: "OK", message: "score de santé 82, 3 erreurs" });
    expect(await un(ref(ko.id))).toMatchObject({ statut: "ECHEC", message: "Site injoignable" });
    expect((await un(ref(an.id)))?.statut).toBe("ECHEC");
    expect(await un(ref(ok.id, autre.id))).toBeUndefined();
  });

  it("Search Console, originalité, visibilité IA et rapports", async () => {
    const s = await mkSite("a.test");
    const sync = (status: "RUNNING" | "SUCCESS" | "RETRYING" | "FAILED", extra: object = {}) =>
      db.prisma.seoSyncRun.create({ data: { siteId: s.id, source: "GSC", kind: "DAILY", status, ...extra } });
    const sOk = await sync("SUCCESS", { rowCount: 120, finishedAt: ilYa(2) });
    const sKo = await sync("FAILED", { error: "Accès refusé par Google." });
    const sRun = await sync("RUNNING");
    expect(await un({ actionId: "SEARCH_CONSOLE_SYNC", siteId: s.id, refId: sOk.id })).toMatchObject({ statut: "OK", message: "120 lignes importées" });
    expect(await un({ actionId: "SEARCH_CONSOLE_SYNC", siteId: s.id, refId: sKo.id })).toMatchObject({ statut: "ECHEC", message: "Accès refusé par Google." });
    expect((await un({ actionId: "SEARCH_CONSOLE_SYNC", siteId: s.id, refId: sRun.id }))?.statut).toBe("EN_COURS");

    const scan = await db.prisma.seoPageOriginalityScan.create({ data: { siteId: s.id, status: "DONE", origin: "audit", pagesScored: 7, finishedAt: ilYa(3) } });
    expect(await un({ actionId: "ORIGINALITE_PAGES", siteId: s.id, refId: scan.id })).toMatchObject({ statut: "OK", message: "7 pages analysées" });
    const scanKo = await db.prisma.seoPageOriginalityScan.create({ data: { siteId: s.id, status: "FAILED", origin: "audit", error: "Aucune page lisible." } });
    expect((await un({ actionId: "ORIGINALITE_PAGES", siteId: s.id, refId: scanKo.id }))?.statut).toBe("ECHEC");

    const ia = (state: string, extra: object = {}) => db.prisma.seoAiVisibilityRun.create({ data: { siteId: s.id, state, costUsd: 0.42, ...extra } });
    const iaStop = await ia("STOPPED");
    const iaOk = await ia("DONE", { finishedAt: ilYa(4) });
    expect(await un({ actionId: "VISIBILITE_IA", siteId: s.id, refId: iaStop.id })).toMatchObject({ statut: "ECHEC", message: "Relevé interrompu.", costUsd: 0.42 });
    expect(await un({ actionId: "VISIBILITE_IA", siteId: s.id, refId: iaOk.id })).toMatchObject({ statut: "OK", costUsd: 0.42 });

    const rapport = await db.prisma.seoReport.create({ data: { siteId: s.id, name: "Mensuel" } });
    const run = (status: string, k: string, extra: object = {}) =>
      db.prisma.seoReportRun.create({ data: { reportId: rapport.id, siteId: s.id, periodStart: "2026-10-01", periodEnd: "2026-10-31", status, dedupKey: k, ...extra } });
    const rR = await run("READY", "k1");
    const rS = await run("SENT", "k2");
    const rF = await run("FAILED", "k3", { error: "Aucun destinataire." });
    const rD = await run("DRAFT", "k4");
    const st = async (id: string) => (await un({ actionId: "RAPPORTS_PRODUIRE", siteId: s.id, refId: id }))?.statut;
    expect([await st(rR.id), await st(rS.id), await st(rF.id), await st(rD.id)]).toEqual(["OK", "OK", "ECHEC", "EN_COURS"]);
  });

  it("agent SEO : cherche par id, vérifie le lien Umami et ignore les autres types de run", async () => {
    const s = await mkSite("a.test", { umamiWebsiteId: "umami-a" });
    const autre = await mkSite("b.test", { umamiWebsiteId: "umami-b" });
    const run = await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "umami-a", title: "Analyse", status: "SUCCESS", costUsd: 1.25, finishedAt: ilYa(1) } });
    const ko = await db.prisma.claudeRun.create({ data: { kind: "SEO_AUDIT", siteId: "umami-a", title: "Analyse", status: "FAILED", error: "Relais indisponible" } });
    const issue = await db.prisma.claudeRun.create({ data: { kind: "ISSUE", siteId: "umami-a", title: "Issue", status: "SUCCESS" } });
    const ref = (refId: string, siteId = s.id): RunRef => ({ actionId: "AGENT_SEO", siteId, refId });
    expect(await un(ref(run.id))).toMatchObject({ statut: "OK", costUsd: 1.25 });
    expect(await un(ref(ko.id))).toMatchObject({ statut: "ECHEC", message: "Relais indisponible" });
    expect(await un(ref(issue.id))).toBeUndefined();
    expect(await un(ref(run.id, autre.id))).toBeUndefined();
  });

  it("backlinks : un instantané existant vaut OK ; un identifiant inconnu est absent", async () => {
    const s = await mkSite("a.test");
    const snap = await db.prisma.seoBacklinkSnapshot.create({ data: { siteId: s.id, date: "2026-11-29", totalBacklinks: 12, costUsd: 0.05 } });
    expect(await un({ actionId: "BACKLINKS_RELEVE", siteId: s.id, refId: snap.id })).toMatchObject({ statut: "OK", costUsd: 0.05 });
    expect(await un({ actionId: "BACKLINKS_RELEVE", siteId: s.id, refId: "inconnu" })).toBeUndefined();
  });

  it("positions : lit le journal des relevés (en cours, puis terminé)", async () => {
    const s = await mkSite("a.test");
    const kw = await db.prisma.seoKeyword.create({ data: { siteId: s.id, seoSiteId: s.id, siteDomain: "a.test", query: "agence web", status: "TRACKED" } });
    const tag = `acc:${kw.id}:d:2384:2026-11-30:od`;
    const id = await events.recordRankEvent(db.prisma as never, { type: "request", siteId: s.id, at: new Date().toISOString(), device: "desktop", tags: [tag], estimatedUsd: 0.006 });
    expect(id).not.toBeNull();
    const ref: RunRef = { actionId: "POSITIONS_RELEVE", siteId: s.id, refId: String(id) };
    const enCours = (await suivi.lireRuns([ref], { now: new Date() })).get(suivi.cleRun(ref));
    expect(enCours).toMatchObject({ statut: "EN_COURS", costUsd: 0.006 });
    await events.recordRankEvent(db.prisma as never, { type: "done", siteId: s.id, at: new Date().toISOString(), tag, checkedAt: new Date().toISOString() });
    const fini = (await suivi.lireRuns([ref], { now: new Date() })).get(suivi.cleRun(ref));
    expect(fini?.statut).toBe("OK");
    expect(fini?.finishedAt).toBeInstanceOf(Date);
  });

  it("un run introuvable est absent ; une action en erreur n'empêche pas les autres", async () => {
    const s = await mkSite("a.test");
    const audit = await db.prisma.siteAudit.create({ data: { siteId: s.id, status: "RUNNING", trigger: "MANUAL" } });
    const refs: RunRef[] = [
      { actionId: "AUDIT_TECHNIQUE", siteId: s.id, refId: "fantome" },
      { actionId: "AUDIT_TECHNIQUE", siteId: s.id, refId: audit.id },
      { actionId: "POSITIONS_RELEVE", siteId: "site-inconnu", refId: "1" },
    ];
    const r = await lire(refs);
    expect(r.has(suivi.cleRun(refs[0]!))).toBe(false);
    expect(r.get(suivi.cleRun(refs[1]!))?.statut).toBe("EN_COURS");
    expect(r.has(suivi.cleRun(refs[2]!))).toBe(false);
  });
});
