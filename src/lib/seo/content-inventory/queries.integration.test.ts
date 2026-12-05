import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Inventaire de contenu contre une VRAIE base SQLite temporaire (migrations réelles). Dernier jour Search Console : 2026-11-28. */

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("./queries");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-inv-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  q = await import("./queries");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const makeSite = (id: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, ...extra } });

interface G { date: string; query: string; page: string; clicks: number; impressions: number; position: number }
const addGsc = async (siteId: string, rows: G[]) => {
  await db.prisma.gscRow.createMany({ data: rows.map((r) => ({ siteId, country: "civ", device: "DESKTOP", ctr: r.impressions ? r.clicks / r.impressions : 0, ...r })) });
  await db.prisma.gscDay.createMany({ data: [{ siteId, date: "2026-11-28", device: "ALL", clicks: 1, impressions: 1, ctr: 1, position: 1 }, { siteId, date: "2026-05-01", device: "ALL", clicks: 1, impressions: 1, ctr: 1, position: 1 }] });
};

async function addAudit(siteId: string, pages: Array<{ url: string; title?: string; statusCode?: number; indexable?: boolean; contentType?: string; wordCount?: number }>) {
  const audit = await db.prisma.siteAudit.create({ data: { siteId, status: "SUCCESS", trigger: "MANUAL", startedAt: new Date("2026-11-20T10:00:00Z"), finishedAt: new Date("2026-11-20T10:05:00Z") } });
  await db.prisma.auditPage.createMany({
    data: pages.map((p) => ({ auditId: audit.id, url: p.url, title: p.title ?? null, statusCode: p.statusCode ?? 200, indexable: p.indexable ?? true, contentType: p.contentType ?? "text/html", wordCount: p.wordCount ?? 300, depth: 1, inlinks: 2 })),
  });
  return audit;
}

const addGa4 = (siteId: string, rows: Array<{ date: string; landingPage: string; sessions: number; conversions: number }>) =>
  db.prisma.ga4DailyPage.createMany({ data: rows.map((r) => ({ siteId, ...r })) });

const byPath = <T extends { path: string }>(rows: T[], path: string): T | undefined => rows.find((r) => r.path === path);

describe("loadInventory", () => {
  it("site introuvable : null", async () => {
    expect(await q.loadInventory("nope")).toBeNull();
  });

  it("site complet : rapprochement http / www / barre finale / paramètres, statuts attendus", async () => {
    await makeSite("full", { gscProperty: "sc-domain:full.com", ga4PropertyId: "123" });
    const s = "full";
    await addAudit(s, [
      { url: "https://full.com/riz", title: "Le riz", wordCount: 800 },
      { url: "https://full.com/", title: "Accueil" },
      { url: "https://full.com/vide", title: "Page vide" },
      { url: "https://full.com/logo.png", contentType: "image/png" },
      { url: "https://full.com/sauce-a" },
      { url: "https://full.com/sauce-b" },
    ]);
    await addGsc(s, [
      // /riz : 100 clics avant, 22 maintenant (déclin) ; deux écritures de l'adresse
      { date: "2026-07-10", query: "riz", page: "http://www.full.com/riz/", clicks: 100, impressions: 1000, position: 4 },
      { date: "2026-10-10", query: "riz", page: "http://www.full.com/riz/", clicks: 20, impressions: 400, position: 5 },
      { date: "2026-11-05", query: "riz", page: "https://full.com/riz?utm=x", clicks: 2, impressions: 200, position: 6 },
      // accueil : stable
      { date: "2026-07-12", query: "marque", page: "https://full.com/", clicks: 40, impressions: 800, position: 1 },
      { date: "2026-10-12", query: "marque", page: "https://full.com/", clicks: 40, impressions: 800, position: 1 },
      // cannibalisation
      { date: "2026-11-10", query: "sauce", page: "https://full.com/sauce-a", clicks: 5, impressions: 600, position: 2 },
      { date: "2026-11-10", query: "sauce", page: "https://full.com/sauce-b", clicks: 1, impressions: 400, position: 2 },
    ]);
    await addGa4(s, [
      { date: "2026-11-01", landingPage: "/riz", sessions: 20, conversions: 1 },
      { date: "2026-11-02", landingPage: "/riz/", sessions: 10, conversions: 2 },
      { date: "2026-11-03", landingPage: "/tarifs", sessions: 5, conversions: 0 },
      { date: "2026-01-01", landingPage: "/riz", sessions: 999, conversions: 99 }, // hors fenêtre de 90 jours
    ]);

    const inv = await q.loadInventory(s);
    expect(inv).not.toBeNull();
    const d = inv!;
    expect(d.site).toMatchObject({ id: s, domain: "full.com", archived: false });
    expect(d.sources).toEqual({ hasAudit: true, hasGsc: true, hasGa4: true, gscProperty: true, ga4Property: true });
    expect(d.audit?.finishedAt).toBe("2026-11-20T10:05:00.000Z");
    expect(d.windows).toMatchObject({ gsc90: { from: "2026-08-31", to: "2026-11-28" }, gscPrevious90: { from: "2026-06-02", to: "2026-08-30" }, gsc28: { from: "2026-11-01", to: "2026-11-28" } });
    expect(d.windows?.ga4).toEqual({ from: "2026-08-06", to: "2026-11-03" });

    // l'image est ignorée ; /riz, /riz/ et ?utm sont une seule ligne
    expect(d.rows.map((r) => r.path).sort()).toEqual(["/", "/riz", "/sauce-a", "/sauce-b", "/tarifs", "/vide"]);

    const riz = byPath(d.rows, "/riz")!;
    expect(riz.status).toBe("a-rafraichir");
    expect(riz.gsc).toMatchObject({ clicks90: 22, previousClicks90: 100, declining: true, clicks28: 2 });
    expect(riz.ga4).toEqual({ sessions90: 30, conversions90: 3 });
    expect(riz.audit?.title).toBe("Le riz");
    expect(riz.signals.strikingQueries).toContain("riz");

    expect(byPath(d.rows, "/")!.status).toBe("performant");
    expect(byPath(d.rows, "/vide")!.status).toBe("sans-trafic");
    expect(byPath(d.rows, "/sauce-b")!.status).toBe("a-fusionner");
    const tarifs = byPath(d.rows, "/tarifs")!;
    expect(tarifs.audit).toBeNull();
    expect(tarifs.ga4?.sessions90).toBe(5);
    expect(tarifs.status).toBe("a-surveiller");
  });

  it("site sans Search Console : tout « non évalué », GA4 et audit conservés", async () => {
    await makeSite("nogsc");
    await addAudit("nogsc", [{ url: "https://nogsc.com/a" }]);
    await addGa4("nogsc", [{ date: "2026-11-03", landingPage: "/a", sessions: 7, conversions: 1 }]);
    const d = (await q.loadInventory("nogsc"))!;
    expect(d.sources).toMatchObject({ hasAudit: true, hasGsc: false, hasGa4: true, gscProperty: false });
    expect(d.windows).toBeNull();
    expect(d.ga4Window).toEqual({ from: "2026-08-06", to: "2026-11-03" });
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]).toMatchObject({ path: "/a", status: "non-evalue", gsc: null });
    expect(d.rows[0].ga4?.sessions90).toBe(7);
  });

  it("site sans audit : lignes issues de Search Console seule", async () => {
    await makeSite("noaudit");
    await addGsc("noaudit", [{ date: "2026-10-10", query: "x", page: "https://noaudit.com/p", clicks: 5, impressions: 100, position: 1 }]);
    const d = (await q.loadInventory("noaudit"))!;
    expect(d.sources).toMatchObject({ hasAudit: false, hasGsc: true, hasGa4: false });
    expect(d.audit).toBeNull();
    expect(d.windows?.ga4).toBeNull();
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]).toMatchObject({ path: "/p", status: "performant", audit: null, ga4: null });
  });

  it("site sans GA4 : ga4 nul partout, le reste est évalué", async () => {
    await makeSite("noga4");
    await addAudit("noga4", [{ url: "https://noga4.com/a" }, { url: "https://noga4.com/b", indexable: false }]);
    await addGsc("noga4", [{ date: "2026-10-10", query: "x", page: "https://noga4.com/a", clicks: 3, impressions: 90, position: 1 }]);
    const d = (await q.loadInventory("noga4"))!;
    expect(d.sources.hasGa4).toBe(false);
    expect(d.rows.every((r) => r.ga4 === null)).toBe(true);
    expect(byPath(d.rows, "/a")!.status).toBe("performant");
    expect(byPath(d.rows, "/b")!.status).toBe("a-surveiller");
  });

  it("audit purgé ou en échec ignoré ; aucune source : aucune ligne", async () => {
    await makeSite("empty");
    await db.prisma.siteAudit.create({ data: { siteId: "empty", status: "SUCCESS", trigger: "MANUAL", startedAt: new Date("2026-11-01"), detailsPurgedAt: new Date("2026-11-30") } });
    await db.prisma.siteAudit.create({ data: { siteId: "empty", status: "FAILED", trigger: "MANUAL", startedAt: new Date("2026-11-02") } });
    const d = (await q.loadInventory("empty"))!;
    expect(d.sources).toMatchObject({ hasAudit: false, hasGsc: false, hasGa4: false });
    expect(d.rows).toEqual([]);
  });
});
