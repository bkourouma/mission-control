import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Chargeur de la synthèse imprimable contre une VRAIE base SQLite temporaire : aucun appel réseau.
 * « Recalcul en cours » = `SiteAudit.reevaluateRequestedAt` non nul (posé en base, traité par le worker).
 */

let dir: string;
let db: typeof import("@/lib/db");
let loader: typeof import("./synthese-data");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-synthese-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  loader = await import("./synthese-data");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany();
});

let counter = 0;
async function newSite(): Promise<string> {
  counter++;
  const domain = `site${counter}.example.com`;
  const site = await db.prisma.site.create({ data: { name: `Site ${counter}`, domain, scopeValue: domain } });
  return site.id;
}

type AuditSeed = {
  status?: "SUCCESS" | "FAILED";
  day: number; // jour d'octobre 2026
  score?: number | null;
  errors?: number;
  pages?: number;
  purged?: boolean;
  error?: string;
  issuesOnPages?: number; // nombre de problèmes « title-missing » (une page chacun)
};

async function addAudit(siteId: string, a: AuditSeed): Promise<string> {
  const p = db.prisma;
  const start = new Date(Date.UTC(2026, 9, a.day, 8, 0, 0));
  const audit = await p.siteAudit.create({
    data: {
      siteId,
      trigger: "MANUAL",
      status: a.status ?? "SUCCESS",
      startedAt: start,
      finishedAt: new Date(start.getTime() + 60_000),
      healthScore: a.score === undefined ? 80 : a.score,
      errorCount: a.errors ?? 0,
      pagesCrawled: a.pages ?? 0,
      error: a.error ?? null,
      detailsPurgedAt: a.purged ? new Date(Date.UTC(2026, 9, a.day + 1)) : null,
    },
  });
  const n = a.purged ? 0 : (a.issuesOnPages ?? 0);
  if (n > 0) {
    await p.auditPage.createMany({ data: Array.from({ length: n }, (_, i) => ({ auditId: audit.id, url: `https://example.com/p${i}` })) });
    const pages = await p.auditPage.findMany({ where: { auditId: audit.id }, select: { id: true } });
    await p.auditIssue.createMany({ data: pages.map((pg) => ({ auditId: audit.id, checkId: "title-missing", pageId: pg.id, severity: "ERROR" })) });
  }
  return audit.id;
}

function okView(r: Awaited<ReturnType<typeof loader.loadSynthese>>) {
  if (r.kind !== "state" || r.state.kind !== "ok") throw new Error(`état inattendu : ${JSON.stringify(r)}`);
  return r.state;
}

describe("loadSynthese", () => {
  it("site inconnu : introuvable", async () => {
    expect(await loader.loadSynthese("inconnu", undefined)).toEqual({ kind: "not-found" });
    expect(await loader.loadSynthese("inconnu", "un-audit")).toEqual({ kind: "not-found" });
  });

  it("aucun audit : état vide", async () => {
    const siteId = await newSite();
    expect(await loader.loadSynthese(siteId, undefined)).toEqual({ kind: "state", state: { kind: "empty" } });
  });

  it("un audit en échec seul : état vide (aucun audit lisible) ; demandé par son identifiant : message du moteur", async () => {
    const siteId = await newSite();
    const failed = await addAudit(siteId, { status: "FAILED", day: 3, score: null, error: "Le site ne répond pas." });
    expect(await loader.loadSynthese(siteId, undefined)).toEqual({ kind: "state", state: { kind: "empty" } });
    const r = await loader.loadSynthese(siteId, failed);
    expect(r).toEqual({ kind: "state", state: { kind: "message", text: "Cet audit n'est pas terminé : ses problèmes ne sont pas encore disponibles." } });
  });

  it("audit purgé demandé : message du moteur (409) repris tel quel", async () => {
    const siteId = await newSite();
    const purged = await addAudit(siteId, { day: 1, purged: true });
    const r = await loader.loadSynthese(siteId, purged);
    expect(r).toEqual({ kind: "state", state: { kind: "message", text: "Le détail de cet audit n'est plus conservé (seuls son score et ses compteurs le sont)." } });
  });

  it("audit normal sans précédent : pas de variation", async () => {
    const siteId = await newSite();
    await addAudit(siteId, { day: 5, score: 72, errors: 3, pages: 40, issuesOnPages: 3 });
    const state = okView(await loader.loadSynthese(siteId, undefined));
    expect(state.recalculating).toBe(false);
    const v = state.view;
    expect(v.score).toBe(72);
    expect(v.previousScore).toBeNull();
    expect(v.previousPagesCrawled).toBeNull();
    expect(v.counts.ERROR).toEqual({ value: 3, previous: null });
    expect(v.pagesCrawled).toBe(40);
    expect(v.topIssues).toHaveLength(1);
    expect(v.topIssues[0].checkId).toBe("title-missing");
    expect(v.topIssues[0].newCount).toBeNull();
    expect(v.speed).toEqual([]);
    expect(v.responseTime.total).toBe(0);
  });

  it("audit avec précédent : variations, score précédent et nouveaux problèmes", async () => {
    const siteId = await newSite();
    await addAudit(siteId, { day: 2, score: 60, errors: 1, pages: 30, issuesOnPages: 1 });
    await addAudit(siteId, { day: 9, score: 75, errors: 4, pages: 42, issuesOnPages: 4 });
    const v = okView(await loader.loadSynthese(siteId, undefined)).view;
    expect(v.score).toBe(75);
    expect(v.previousScore).toBe(60);
    expect(v.previousPagesCrawled).toBe(30);
    expect(v.counts.ERROR).toEqual({ value: 4, previous: 1 });
    expect(v.counts.WARNING).toEqual({ value: 0, previous: 0 });
    // mêmes adresses p0..: 1 déjà présente, 3 nouvelles
    expect(v.topIssues[0].newCount).toBe(3);
  });

  it("un audit plus ancien demandé : son précédent est celui d'avant lui", async () => {
    const siteId = await newSite();
    const first = await addAudit(siteId, { day: 2, score: 50, issuesOnPages: 1 });
    await addAudit(siteId, { day: 9, score: 75, issuesOnPages: 2 });
    const v = okView(await loader.loadSynthese(siteId, first)).view;
    expect(v.score).toBe(50);
    expect(v.previousScore).toBeNull();
  });

  it("précédent purgé : nouveaux problèmes inconnus (newCount null)", async () => {
    const siteId = await newSite();
    await addAudit(siteId, { day: 2, score: 60, errors: 1, pages: 30, purged: true });
    await addAudit(siteId, { day: 9, score: 75, errors: 2, pages: 42, issuesOnPages: 2 });
    const v = okView(await loader.loadSynthese(siteId, undefined)).view;
    expect(v.topIssues[0].newCount).toBeNull();
    expect(v.previousScore).toBe(60); // le score et les compteurs d'un audit purgé sont conservés
  });

  it("score absent : jamais 0", async () => {
    const siteId = await newSite();
    await addAudit(siteId, { day: 4, score: null, pages: 0 });
    const v = okView(await loader.loadSynthese(siteId, undefined)).view;
    expect(v.score).toBeNull();
  });

  it("?audit= d'un AUTRE site : introuvable", async () => {
    const mine = await newSite();
    const other = await newSite();
    const foreign = await addAudit(other, { day: 3, issuesOnPages: 1 });
    await addAudit(mine, { day: 3 });
    expect(await loader.loadSynthese(mine, foreign)).toEqual({ kind: "not-found" });
  });

  it("?audit= inexistant : introuvable", async () => {
    const siteId = await newSite();
    expect(await loader.loadSynthese(siteId, "nexistepas")).toEqual({ kind: "not-found" });
  });

  it("recalcul en cours : exposé pour que la page prévienne avant impression", async () => {
    const siteId = await newSite();
    const auditId = await addAudit(siteId, { day: 6, issuesOnPages: 1 });
    await db.prisma.siteAudit.update({ where: { id: auditId }, data: { reevaluateRequestedAt: new Date() } });
    expect(okView(await loader.loadSynthese(siteId, undefined)).recalculating).toBe(true);
    await db.prisma.siteAudit.update({ where: { id: auditId }, data: { reevaluateRequestedAt: null } });
    expect(okView(await loader.loadSynthese(siteId, undefined)).recalculating).toBe(false);
  });

  it("audit partiel : la notice vient de siteFacts ; absente si siteFacts est nul ou corrompu", async () => {
    const siteId = await newSite();
    const auditId = await addAudit(siteId, { day: 6, issuesOnPages: 1 });
    expect(okView(await loader.loadSynthese(siteId, undefined)).view.partialAudit).toBeNull();
    await db.prisma.siteAudit.update({ where: { id: auditId }, data: { siteFacts: JSON.stringify({ crawl: { stoppedByTimeBudget: true, pagesNotCrawled: 1234 } }) } });
    expect(okView(await loader.loadSynthese(siteId, undefined)).view.partialAudit).toEqual({ stoppedByTimeBudget: true, pagesNotCrawled: 1234, crawlDelayIncompatible: null });
    await db.prisma.siteAudit.update({ where: { id: auditId }, data: { siteFacts: "{pas du json" } });
    expect(okView(await loader.loadSynthese(siteId, undefined)).view.partialAudit).toBeNull();
  });

  it("erreur inattendue : message générique en français, sans fuite", async () => {
    const siteId = await newSite();
    await addAudit(siteId, { day: 6 });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const find = vi.spyOn(db.prisma.siteAudit, "findFirst").mockRejectedValue(new Error("secret interne /chemin"));
    const r = await loader.loadSynthese(siteId, undefined);
    find.mockRestore();
    spy.mockRestore();
    expect(r.kind).toBe("state");
    if (r.kind === "state" && r.state.kind === "message") expect(r.state.text).not.toContain("secret");
    else throw new Error("message attendu");
  });
});
