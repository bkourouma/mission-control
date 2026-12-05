import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { siteCreateSchema } from "@/lib/seo/sites-schemas";

/**
 * Suppression d'un site et de ses données d'audit, par lots, contre une VRAIE base SQLite temporaire.
 */

let dir: string;
let sites: typeof import("@/lib/seo/sites");
let db: typeof import("@/lib/db");

const PAGES = 260;
const BATCH = 100;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-sites-del-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sites = await import("@/lib/seo/sites");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Site avec 2 audits de PAGES pages, 2 liens et 1 problème par page, 2 mesures PageSpeed par audit, réglages, surcharge et contrôle perso. */
async function seed(domain: string): Promise<string> {
  const site = await sites.createSite(siteCreateSchema.parse({ domain }));
  const siteId = site.id;
  const p = db.prisma;
  await p.siteAuditSettings.upsert({ where: { siteId }, create: { siteId }, update: {} }); // createSite en crée déjà un (hebdomadaire)
  await p.siteCheckOverride.create({ data: { siteId, checkId: "title-missing", severity: "NOTICE" } });
  await p.siteCustomCheck.create({ data: { siteId, name: "Perso", severity: "WARNING", filter: "{}" } });
  for (let a = 0; a < 2; a++) {
    const audit = await p.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS" } });
    await p.auditPage.createMany({ data: Array.from({ length: PAGES }, (_, i) => ({ auditId: audit.id, url: `https://${domain}/p${i}` })) });
    const pages = await p.auditPage.findMany({ where: { auditId: audit.id }, select: { id: true }, orderBy: { id: "asc" } });
    await p.auditLink.createMany({
      data: pages.flatMap((pg, i) => [
        { auditId: audit.id, fromPageId: pg.id, toUrl: `https://${domain}/a`, toPageId: pages[(i + 1) % PAGES].id, isInternal: true },
        { auditId: audit.id, fromPageId: pg.id, toUrl: "https://externe.test/", isInternal: false },
      ]),
    });
    await p.auditIssue.createMany({ data: pages.map((pg) => ({ auditId: audit.id, checkId: "title-missing", pageId: pg.id, severity: "ERROR" })) });
    await p.pageSpeedMeasure.createMany({
      data: [
        { siteId, auditId: audit.id, url: `https://${domain}/`, device: "MOBILE", date: `2026-10-0${a + 1}` },
        { siteId, auditId: audit.id, url: `https://${domain}/`, device: "DESKTOP", date: `2026-10-0${a + 1}` },
      ],
    });
  }
  return siteId;
}

async function counts(siteId: string) {
  const p = db.prisma;
  const viaAudit = { audit: { siteId } };
  return {
    links: await p.auditLink.count({ where: viaAudit }),
    issues: await p.auditIssue.count({ where: viaAudit }),
    pages: await p.auditPage.count({ where: viaAudit }),
    speed: await p.pageSpeedMeasure.count({ where: { siteId } }),
    audits: await p.siteAudit.count({ where: { siteId } }),
    settings: await p.siteAuditSettings.count({ where: { siteId } }),
    overrides: await p.siteCheckOverride.count({ where: { siteId } }),
    custom: await p.siteCustomCheck.count({ where: { siteId } }),
  };
}

const FULL = { links: PAGES * 4, issues: PAGES * 2, pages: PAGES * 2, speed: 4, audits: 2, settings: 1, overrides: 1, custom: 1 };
const EMPTY = { links: 0, issues: 0, pages: 0, speed: 0, audits: 0, settings: 0, overrides: 0, custom: 0 };

describe("deleteSite : données d'audit", () => {
  it("supprime tout du site, laisse un autre site intact et conserve les mots-clés", async () => {
    const a = await seed("a.example.com");
    const b = await seed("b.example.com");
    await db.prisma.seoKeyword.create({ data: { siteId: "u-1", siteDomain: "a.example.com", seoSiteId: a, query: "mot" } });
    expect(await counts(a)).toEqual(FULL);

    await sites.deleteSite(a, { batchRows: BATCH, pauseMs: 0 });

    expect(await db.prisma.site.count({ where: { id: a } })).toBe(0);
    expect(await counts(a)).toEqual(EMPTY);
    expect(await counts(b)).toEqual(FULL);
    const kw = await db.prisma.seoKeyword.findMany();
    expect(kw).toHaveLength(1);
    expect(kw[0].seoSiteId).toBeNull();
  }, 60_000);

  it("supprime par lots, enfants avant parents", async () => {
    const a = await seed("lots.example.com");
    const spy = vi.spyOn(db.prisma, "$executeRawUnsafe");
    await sites.deleteSite(a, { batchRows: BATCH, pauseMs: 0 });

    const calls = spy.mock.calls.map(([sql, , size]) => ({ table: /FROM "(\w+)" WHERE rowid/.exec(String(sql))?.[1] ?? "", size }));
    const order = calls.map((c) => c.table).filter((t, i, arr) => i === 0 || t !== arr[i - 1]);
    // Puis les mesures journalières volumineuses du chantier « seo-rivaliser » (vides ici : une passe chacune).
    expect(order).toEqual(["AuditLink", "AuditIssue", "AuditPage", "PageSpeedMeasure", "SiteAudit", "SeoBotVisitDay", "SeoWebVitalDay"]);
    expect(calls.every((c) => c.size === BATCH)).toBe(true);
    // Lots pleins, puis un lot partiel, puis un appel qui ne trouve plus rien.
    const nb = (t: string) => calls.filter((c) => c.table === t).length;
    expect(nb("AuditLink")).toBe(Math.ceil((PAGES * 4) / BATCH) + 1);
    expect(nb("AuditIssue")).toBe(Math.ceil((PAGES * 2) / BATCH) + 1);
    expect(nb("AuditPage")).toBe(Math.ceil((PAGES * 2) / BATCH) + 1);
  }, 60_000);

  it("une erreur en cours de route laisse le site en place ; un nouvel appel termine le travail", async () => {
    const a = await seed("panne.example.com");
    const b = await seed("autre.example.com");
    const real = db.prisma.$executeRawUnsafe.bind(db.prisma);
    let n = 0;
    const spy = vi.spyOn(db.prisma, "$executeRawUnsafe").mockImplementation(((sql: string, ...values: unknown[]) => {
      n++;
      if (n === 8) return Promise.reject(new Error("panne injectée"));
      return real(sql, ...values);
    }) as typeof db.prisma.$executeRawUnsafe);

    await expect(sites.deleteSite(a, { batchRows: BATCH, pauseMs: 0 })).rejects.toThrow("panne injectée");
    expect(await db.prisma.site.count({ where: { id: a } })).toBe(1);
    const partial = await counts(a);
    expect(partial.links).toBeLessThan(FULL.links);
    expect(partial.settings).toBe(1);

    spy.mockRestore();
    await sites.deleteSite(a, { batchRows: BATCH, pauseMs: 0 });
    expect(await db.prisma.site.count({ where: { id: a } })).toBe(0);
    expect(await counts(a)).toEqual(EMPTY);
    expect(await counts(b)).toEqual(FULL);
  }, 60_000);

  it("site inconnu : 404 sans rien toucher", async () => {
    const b = await seed("intact.example.com");
    const err = await sites.deleteSite("inconnu", { pauseMs: 0 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(404);
    expect(await counts(b)).toEqual(FULL);
  });

  it("un audit en cours est d'abord annulé, puis supprimé avec le reste", async () => {
    const a = await seed("encours.example.com");
    const running = await db.prisma.siteAudit.create({ data: { siteId: a, trigger: "MANUAL", status: "RUNNING" } });
    await db.prisma.auditPage.createMany({ data: Array.from({ length: 5 }, (_, i) => ({ auditId: running.id, url: `https://encours.example.com/r${i}` })) });
    const spy = vi.spyOn(db.prisma.siteAudit, "updateMany");

    await sites.deleteSite(a, { batchRows: BATCH, pauseMs: 0 });

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toMatchObject({ where: { siteId: a, status: { in: ["QUEUED", "RUNNING"] } }, data: { status: "CANCELED" } });
    expect(await counts(a)).toEqual(EMPTY);
    expect(await db.prisma.auditPage.count({ where: { auditId: running.id } })).toBe(0);
  }, 60_000);
});
