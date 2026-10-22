import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { OverviewLoad } from "./overview-data";
import type { OverviewDataView } from "./overview-logic";

/**
 * Chargeur serveur de la Vue d'ensemble contre une VRAIE base SQLite temporaire (aucun appel réseau).
 * « Recalcul en cours » = `SiteAudit.reevaluateRequestedAt` non nul (posé en base, traité par le worker).
 */

let dir: string;
let db: typeof import("@/lib/db");
let loader: typeof import("./overview-data");
let screen: typeof import("./overview-screen");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-overview-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  loader = await import("./overview-data");
  screen = await import("./overview-screen");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany();
});

let counter = 0;
async function addSite(extra: Record<string, unknown> = {}): Promise<string> {
  counter += 1;
  const site = await db.prisma.site.create({ data: { name: `Site ${counter}`, domain: `site${counter}.test`, scopeValue: `site${counter}.test`, country: "ci", ...extra } });
  return site.id;
}

const day = (n: number) => new Date(Date.UTC(2026, 9, n, 6, 0, 0));

type AuditSeed = {
  day: number;
  status?: "SUCCESS" | "FAILED" | "RUNNING" | "QUEUED";
  score?: number | null;
  errors?: number;
  warnings?: number;
  notices?: number;
  purged?: boolean;
  error?: string;
  pages?: string[];
  /** Problèmes : [contrôle, niveau, adresse de la page (null : problème de site)]. */
  issues?: [string, "ERROR" | "WARNING" | "NOTICE", string | null][];
};

async function addAudit(siteId: string, seed: AuditSeed): Promise<string> {
  const p = db.prisma;
  const status = seed.status ?? "SUCCESS";
  const started = day(seed.day);
  const audit = await p.siteAudit.create({
    data: {
      siteId,
      trigger: "MANUAL",
      status,
      queuedAt: started,
      startedAt: status === "QUEUED" ? null : started,
      finishedAt: status === "SUCCESS" || status === "FAILED" ? new Date(started.getTime() + 252_000) : null,
      heartbeatAt: status === "RUNNING" ? new Date() : null,
      pagesCrawled: seed.pages?.length ?? 0,
      errorCount: seed.errors ?? 0,
      warningCount: seed.warnings ?? 0,
      noticeCount: seed.notices ?? 0,
      healthScore: seed.score === undefined ? null : seed.score,
      error: seed.error ?? null,
      detailsPurgedAt: seed.purged ? started : null,
    },
  });
  if (seed.pages?.length) {
    await p.auditPage.createMany({ data: seed.pages.map((url) => ({ auditId: audit.id, url, statusCode: 200, depth: 1, responseMs: 300 })) });
  }
  if (seed.issues?.length) {
    const rows = await p.auditPage.findMany({ where: { auditId: audit.id }, select: { id: true, url: true } });
    const byUrl = new Map(rows.map((r) => [r.url, r.id]));
    await p.auditIssue.createMany({
      data: seed.issues.map(([checkId, severity, url]) => ({ auditId: audit.id, checkId, severity, pageId: url === null ? null : (byUrl.get(url) ?? null) })),
    });
  }
  return audit.id;
}

const PAGES_A = ["https://x.test/a", "https://x.test/b"];
const PAGES_B = ["https://x.test/a", "https://x.test/b", "https://x.test/c"];

function dataOf(load: OverviewLoad): OverviewDataView {
  if (load.body.kind !== "data") throw new Error(`corps « ${load.body.kind} » au lieu de « data »`);
  return load.body.data;
}

describe("loadOverview (base temporaire)", () => {
  it("site sans aucun audit : état « aucun audit », pas de recalcul", async () => {
    const siteId = await addSite();
    const load = await loader.loadOverview(siteId);
    expect(load.body).toEqual({ kind: "none" });
    expect(load.recalculating).toBe(false);
    expect(load.panel.activeRun).toBeNull();
    expect(load.panel.lastRun).toBeNull();
    expect(load.panel.archived).toBe(false);
  });

  it("dernier audit réussi purgé : état « purgé »", async () => {
    const siteId = await addSite();
    await addAudit(siteId, { day: 10, score: 80, errors: 3, purged: true });
    const load = await loader.loadOverview(siteId);
    expect(load.body).toEqual({ kind: "purged" });
    expect(load.panel.lastRun?.detailsPurged).toBe(true);
  });

  it("seul audit en échec : état « échec » avec son message", async () => {
    const siteId = await addSite();
    await addAudit(siteId, { day: 10, status: "FAILED", error: "Le site n'a pas répondu pendant l'exploration." });
    const load = await loader.loadOverview(siteId);
    expect(load.body).toEqual({ kind: "failed", message: "Le site n'a pas répondu pendant l'exploration." });
    expect(load.panel.lastRun?.status).toBe("FAILED");
  });

  it("audit réussi avec audit précédent : score, variations, problèmes et nouveaux problèmes", async () => {
    const siteId = await addSite();
    await addAudit(siteId, { day: 5, score: 70, errors: 1, warnings: 0, notices: 0, pages: PAGES_A, issues: [["title-missing", "ERROR", "https://x.test/a"]] });
    const currentId = await addAudit(siteId, {
      day: 12,
      score: 82.5,
      errors: 3,
      warnings: 0,
      notices: 0,
      pages: PAGES_B,
      issues: [
        ["title-missing", "ERROR", "https://x.test/a"],
        ["title-missing", "ERROR", "https://x.test/c"],
        ["h1-missing", "ERROR", "https://x.test/b"],
      ],
    });
    const load = await loader.loadOverview(siteId);
    const data = dataOf(load);
    expect(data.auditId).toBe(currentId);
    expect(data.score).toBe(82.5);
    expect(data.hasPrevious).toBe(true);
    expect(data.previousScore).toBe(70);
    expect(data.counts.ERROR).toEqual({ value: 3, previous: 1 });
    expect(data.counts.WARNING).toEqual({ value: 0, previous: 0 });
    expect(data.pagesCrawled).toBe(3);
    expect(data.duration).toBe("4 min 12 s");
    expect(data.scorePoints).toHaveLength(2);
    expect(data.distributions).toHaveLength(3);
    expect(data.reports.length).toBeGreaterThan(0);
    const title = data.issues.find((i) => i.checkId === "title-missing");
    expect(title).toMatchObject({ occurrences: 2, pages: 2, newCount: 1 });
    const h1 = data.issues.find((i) => i.checkId === "h1-missing");
    expect(h1).toMatchObject({ occurrences: 1, pages: 1, newCount: 1 });
    expect(load.recalculating).toBe(false);
  });

  it("premier audit : pas d'audit précédent, nouveaux problèmes absents", async () => {
    const siteId = await addSite();
    await addAudit(siteId, { day: 12, score: 90, errors: 1, pages: PAGES_A, issues: [["title-missing", "ERROR", "https://x.test/a"]] });
    const data = dataOf(await loader.loadOverview(siteId));
    expect(data.hasPrevious).toBe(false);
    expect(data.previousScore).toBeNull();
    expect(data.counts.ERROR.previous).toBeNull();
    expect(data.issues[0].newCount).toBeNull();
  });

  it("recalcul en cours : propagé", async () => {
    const siteId = await addSite();
    const id = await addAudit(siteId, { day: 12, score: 90, errors: 1, pages: PAGES_A, issues: [["title-missing", "ERROR", "https://x.test/a"]] });
    await db.prisma.siteAudit.update({ where: { id }, data: { reevaluateRequestedAt: new Date() } });
    const load = await loader.loadOverview(siteId);
    expect(load.recalculating).toBe(true);
    expect(load.body.kind).toBe("data");
  });

  it("audit précédent purgé : variations sur les compteurs conservés, « — » pour les nouveaux problèmes", async () => {
    const siteId = await addSite();
    await addAudit(siteId, { day: 5, score: 60, errors: 5, warnings: 2, notices: 1, purged: true });
    await addAudit(siteId, { day: 12, score: 75, errors: 2, pages: PAGES_A, issues: [["title-missing", "ERROR", "https://x.test/a"], ["title-missing", "ERROR", "https://x.test/b"]] });
    const load = await loader.loadOverview(siteId);
    const data = dataOf(load);
    expect(data.hasPrevious).toBe(true);
    expect(data.previousScore).toBe(60);
    expect(data.counts.ERROR).toEqual({ value: 2, previous: 5 });
    expect(data.counts.WARNING).toEqual({ value: 0, previous: 2 });
    // Le moteur ne peut pas comparer avec un audit sans détail : aucun nouveau problème calculable.
    expect(data.issues).not.toHaveLength(0);
    for (const issue of data.issues) expect(issue.newCount).toBeNull();
    const html = renderToStaticMarkup(createElement(screen.OverviewScreen, { siteId, body: load.body })).replace(/[  ]/g, " ");
    expect(html).toMatch(/audit précédent">—<\/span>/);
    expect(html).not.toMatch(/nouveaux?<\/span>/);
  });

  it("un audit récent en échec ne masque pas le dernier audit réussi", async () => {
    const siteId = await addSite();
    const okId = await addAudit(siteId, { day: 10, score: 88, errors: 1, pages: PAGES_A, issues: [["title-missing", "ERROR", "https://x.test/a"]] });
    await addAudit(siteId, { day: 14, status: "FAILED", error: "Exploration interrompue." });
    const load = await loader.loadOverview(siteId);
    expect(dataOf(load).auditId).toBe(okId);
    expect(load.panel.lastRun?.status).toBe("FAILED");
    expect(load.panel.lastRun?.error).toBe("Exploration interrompue.");
  });

  it("audit en cours : alimente le panneau sans masquer le dernier audit réussi", async () => {
    const siteId = await addSite();
    const okId = await addAudit(siteId, { day: 10, score: 88, errors: 1, pages: PAGES_A, issues: [["title-missing", "ERROR", "https://x.test/a"]] });
    const runningId = await addAudit(siteId, { day: 14, status: "RUNNING" });
    const load = await loader.loadOverview(siteId);
    expect(load.panel.activeRun?.id).toBe(runningId);
    expect(load.panel.activeRun?.status).toBe("RUNNING");
    expect(dataOf(load).auditId).toBe(okId);
  });

  it("pages tronquées du robot et site archivé dans le panneau", async () => {
    const siteId = await addSite({ archivedAt: new Date() });
    const id = await addAudit(siteId, { day: 10, score: 88, pages: PAGES_A });
    await db.prisma.siteAudit.update({ where: { id }, data: { siteFacts: JSON.stringify({ crawl: { truncatedPages: 4 } }) } });
    const load = await loader.loadOverview(siteId);
    expect(load.panel.truncatedPages).toBe(4);
    expect(load.panel.archived).toBe(true);
    expect(load.panel.scheduleText).toBeNull();
  });

  it("audit partiel : la notice vient de siteFacts ; absente si siteFacts est nul ou corrompu", async () => {
    const siteId = await addSite();
    const id = await addAudit(siteId, { day: 10, score: 88, pages: PAGES_A });
    expect(dataOf(await loader.loadOverview(siteId)).partialAudit).toBeNull();
    await db.prisma.siteAudit.update({ where: { id }, data: { siteFacts: JSON.stringify({ crawl: { stoppedByTimeBudget: true, pagesNotCrawled: 1234 } }) } });
    expect(dataOf(await loader.loadOverview(siteId)).partialAudit).toEqual({ stoppedByTimeBudget: true, pagesNotCrawled: 1234, crawlDelayIncompatible: null });
    await db.prisma.siteAudit.update({ where: { id }, data: { siteFacts: "{pas du json" } });
    expect(dataOf(await loader.loadOverview(siteId)).partialAudit).toBeNull();
  });

  it("site inconnu : ne lève jamais, état d'erreur au message du 404", async () => {
    const load = await loader.loadOverview("site-qui-n-existe-pas");
    expect(load.body.kind).toBe("error");
    if (load.body.kind === "error") expect(load.body.message).toBe("Site introuvable.");
    expect(load.recalculating).toBe(false);
    expect(load.panel.activeRun).toBeNull();
  });
});
