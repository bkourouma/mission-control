import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CollectContext, CollectSite } from "./types";

/** Collecteur d'audit contre une VRAIE base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./audit");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-audit-"));
  const url = toUrl(join(dir, "collecte.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  mod = await import("./audit");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.siteCustomCheck.deleteMany();
  await db.prisma.site.deleteMany();
});

const T0 = new Date("2026-10-01T08:00:00.000Z");
const T1 = new Date("2026-10-02T08:00:00.000Z");
const T2 = new Date("2026-10-03T08:00:00.000Z");

const mkSite = (domain = "exemple.com") => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const ctxOf = (id: string, over: Partial<CollectContext> = {}, site: Partial<CollectSite> = {}): CollectContext => ({
  site: { id, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false, ...site },
  now: T2,
  since: null,
  ...over,
});

/** Crée un audit terminé : `pages` pages explorées ; `issues` = [contrôle, niveau, nombre de pages (0 = problème de site)]. */
async function mkAudit(siteId: string, finishedAt: Date, issues: Array<[string, string, number]>) {
  const audit = await db.prisma.siteAudit.create({
    data: { siteId, status: "SUCCESS", trigger: "MANUAL", startedAt: new Date(finishedAt.getTime() - 60_000), finishedAt },
  });
  const pages: Array<{ id: number; url: string }> = [];
  for (let i = 0; i < 60; i++) {
    const p = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: `https://exemple.com/page-${String(i).padStart(2, "0")}` } });
    pages.push(p);
  }
  for (const [checkId, severity, n] of issues) {
    if (n === 0) await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId, severity } });
    else for (let i = 0; i < n; i++) await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId, severity, pageId: pages[i].id } });
  }
  return audit;
}

describe("collecteAudit", () => {
  it("cas nominal : une candidate par contrôle, remarques ignorées, tri priorité puis pages", async () => {
    const site = await mkSite();
    await mkAudit(site.id, T1, [
      ["page-http-4xx", "ERROR", 12],
      ["cert-expired", "ERROR", 0],
      ["internal-link-http", "WARNING", 1],
      ["canonical-http", "WARNING", 60],
      ["site-no-organization-schema", "NOTICE", 0],
    ]);
    const r = await mod.collecteAudit(ctxOf(site.id));
    expect(mod.INCLURE_REMARQUES).toBe(false);
    expect(r.source).toBe("AUDIT");
    expect(r.unchanged).toBe(false);
    expect(r.candidates.map((c) => c.sourceRef)).toEqual(["page-http-4xx", "cert-expired", "canonical-http", "internal-link-http"]);
    expect(r.candidates.map((c) => c.priority)).toEqual(["HIGH", "HIGH", "MEDIUM", "MEDIUM"]);

    const [quatre, cert, canon, lien] = r.candidates;
    expect(quatre.title).toBe("Pages en erreur 4xx (12 pages)");
    expect(quatre.rationale).toBe("12 occurrences sur 12 pages (niveau Erreur)");
    expect(quatre.detail).toContain("Comment corriger :");
    expect(quatre.detail).toContain("https://exemple.com/page-00");
    expect(quatre.detail).not.toContain("https://exemple.com/page-05");
    expect(quatre.pageUrl).toBeNull();
    expect(quatre.effort).toBe("MEDIUM");
    expect(quatre.kind).toBe("CODE");
    expect(quatre.siteId).toBe(site.id);
    expect(quatre.source).toBe("AUDIT");

    expect(cert.kind).toBe("EXTERNAL_MANUAL"); // contrôle de site du rapport HTTPS
    expect(cert.effort).toBe("MEDIUM");
    expect(canon.effort).toBe("LARGE");
    expect(lien.effort).toBe("SMALL");
    expect(lien.pageUrl).toBe("https://exemple.com/page-00");
    expect(lien.title).toBe("Liens internes vers des pages HTTP (1 page)");
  });

  it("utilise le nom d'un contrôle personnalisé", async () => {
    const site = await mkSite();
    const custom = await db.prisma.siteCustomCheck.create({ data: { siteId: site.id, name: "Pages sans prix", severity: "WARNING", filter: "{}" } });
    await mkAudit(site.id, T1, [[`custom:${custom.id}`, "WARNING", 3]]);
    const r = await mod.collecteAudit(ctxOf(site.id));
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0].title).toBe("Pages sans prix (3 pages)");
    expect(r.candidates[0].effort).toBe("SMALL");
    expect(r.candidates[0].kind).toBe("CODE");
  });

  it("site sans audit : aucune candidate", async () => {
    const site = await mkSite();
    const r = await mod.collecteAudit(ctxOf(site.id));
    expect(r).toEqual({ source: "AUDIT", unchanged: false, candidates: [] });
  });

  it("clés stables : mêmes clés à deux lectures et après un nouvel audit", async () => {
    const site = await mkSite();
    await mkAudit(site.id, T0, [["page-http-4xx", "ERROR", 4], ["canonical-http", "WARNING", 2]]);
    const a = await mod.collecteAudit(ctxOf(site.id));
    const b = await mod.collecteAudit(ctxOf(site.id));
    expect(b.candidates.map((c) => c.key)).toEqual(a.candidates.map((c) => c.key));
    await mkAudit(site.id, T1, [["page-http-4xx", "ERROR", 9], ["canonical-http", "WARNING", 2]]);
    const c = await mod.collecteAudit(ctxOf(site.id));
    expect(c.candidates.map((x) => x.key).sort()).toEqual(a.candidates.map((x) => x.key).sort());
    expect(c.candidates[0].title).toBe("Pages en erreur 4xx (9 pages)");
  });

  it("since : inchangé quand l'audit est plus ancien, relu quand il est plus récent", async () => {
    const site = await mkSite();
    await mkAudit(site.id, T1, [["page-http-4xx", "ERROR", 2]]);
    const rien = await mod.collecteAudit(ctxOf(site.id, { since: T2 }));
    expect(rien).toEqual({ source: "AUDIT", unchanged: true, candidates: [] });
    const egal = await mod.collecteAudit(ctxOf(site.id, { since: T1 }));
    expect(egal.unchanged).toBe(true);
    const change = await mod.collecteAudit(ctxOf(site.id, { since: T0 }));
    expect(change.unchanged).toBe(false);
    expect(change.candidates).toHaveLength(1);
  });

  it("since : relu si une réévaluation est en cours, ou si un contrôle personnalisé ou les réglages ont changé depuis", async () => {
    const site = await mkSite();
    const audit = await mkAudit(site.id, T1, [["page-http-4xx", "ERROR", 2]]);
    expect((await mod.collecteAudit(ctxOf(site.id, { since: T2 }))).unchanged).toBe(true);

    await db.prisma.siteAudit.update({ where: { id: audit.id }, data: { reevaluateRequestedAt: T2 } });
    expect((await mod.collecteAudit(ctxOf(site.id, { since: T2 }))).unchanged).toBe(false);
    await db.prisma.siteAudit.update({ where: { id: audit.id }, data: { reevaluateRequestedAt: null } });
    expect((await mod.collecteAudit(ctxOf(site.id, { since: T2 }))).unchanged).toBe(true);

    const custom = await db.prisma.siteCustomCheck.create({ data: { siteId: site.id, name: "Mon contrôle", severity: "WARNING", filter: "{}" } });
    const apres = new Date(custom.updatedAt.getTime() - 1000);
    expect((await mod.collecteAudit(ctxOf(site.id, { since: apres }))).unchanged).toBe(false);
    expect((await mod.collecteAudit(ctxOf(site.id, { since: new Date(custom.updatedAt.getTime() + 1000) }))).unchanged).toBe(true);
    await db.prisma.siteCustomCheck.deleteMany();

    const settings = await db.prisma.siteAuditSettings.create({ data: { siteId: site.id } });
    expect((await mod.collecteAudit(ctxOf(site.id, { since: new Date(settings.updatedAt.getTime() - 1000) }))).unchanged).toBe(false);
  });
});
