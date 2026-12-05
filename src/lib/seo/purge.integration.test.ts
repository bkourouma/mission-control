import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { GscClient } from "@/lib/gsc";
import type { Ga4Client } from "@/lib/seo/ga4";
import { siteCreateSchema, sitePatchSchema } from "@/lib/seo/sites-schemas";

/**
 * Purge par lots au changement de propriété (purge.ts) contre une VRAIE base SQLite temporaire (migrations réelles).
 */

let dir: string;
let db: typeof import("@/lib/db");
let sites: typeof import("@/lib/seo/sites");
let purge: typeof import("@/lib/seo/purge");
let gscImport: typeof import("@/lib/seo/gsc-import");
let ga4Import: typeof import("@/lib/seo/ga4-import");
let gscQueries: typeof import("@/lib/seo/gsc-queries");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-purge-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sites = await import("@/lib/seo/sites");
  purge = await import("@/lib/seo/purge");
  gscImport = await import("@/lib/seo/gsc-import");
  ga4Import = await import("@/lib/seo/ga4-import");
  gscQueries = await import("@/lib/seo/gsc-queries");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  purge.setBackgroundPurgeEnabled(false); // par défaut rien ne part tout seul : chaque test lance la purge à la main
  await purge.whenPurgesIdle();
  await db.prisma.site.deleteMany();
});

const make = (input: Record<string, unknown>) => sites.createSite(siteCreateSchema.parse(input));
const patch = (id: string, p: Record<string, unknown>) => sites.updateSite(id, sitePatchSchema.parse(p));
const pad = (i: number) => String(i + 1).padStart(2, "0");

/** `n` lignes dans chaque table du site (clés distinctes pour respecter les index uniques). */
async function seed(siteId: string, n: number) {
  const p = db.prisma;
  const idx = Array.from({ length: n }, (_, i) => i);
  await p.gscRow.createMany({ data: idx.map((i) => ({ siteId, date: "2026-09-01", query: `q${i}`, page: `https://exemple.com/${i}`, country: "civ", device: "MOBILE", clicks: 1, impressions: 2, ctr: 0.5, position: 3 })) });
  await p.gscQueryDay.createMany({ data: idx.map((i) => ({ siteId, date: "2026-09-01", query: `q${i}`, clicks: 1, impressions: 2, positionSum: 6 })) });
  await p.gscPageDay.createMany({ data: idx.map((i) => ({ siteId, date: "2026-09-01", page: `https://exemple.com/${i}`, clicks: 1, impressions: 2, positionSum: 6 })) });
  await p.gscCountryDay.createMany({ data: idx.map((i) => ({ siteId, date: "2026-09-01", country: `c${i}`, clicks: 1, impressions: 2, positionSum: 6 })) });
  await p.gscDay.createMany({ data: idx.map((i) => ({ siteId, date: `2026-07-${pad(i)}`, device: "ALL", clicks: 1, impressions: 2, ctr: 0.5, position: 3 })) });
  await p.ga4DailyPage.createMany({ data: idx.map((i) => ({ siteId, date: "2026-09-01", landingPage: `/p${i}`, sessions: 4, conversions: 1 })) });
}

const counts = async (siteId: string) => {
  const p = db.prisma;
  const w = { where: { siteId } };
  return {
    gsc: [await p.gscRow.count(w), await p.gscQueryDay.count(w), await p.gscPageDay.count(w), await p.gscCountryDay.count(w), await p.gscDay.count(w)],
    ga4: await p.ga4DailyPage.count(w),
  };
};

const markers = (siteId: string, source?: "GSC" | "GA4") => db.prisma.seoSyncRun.findMany({ where: { siteId, attempts: 0, ...(source ? { source } : {}) } });

describe("updateSite : mise à jour immédiate, purge différée", () => {
  it("renvoie vite, met le site à jour, pose le marqueur et laisse l'ancien contenu jusqu'à la purge", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com", ga4PropertyId: "424242" });
    await seed(site.id, 20);
    await db.prisma.seoSyncRun.create({ data: { siteId: site.id, source: "GSC", kind: "BACKFILL", status: "SUCCESS" } });

    const t0 = Date.now();
    const up = await patch(site.id, { gscProperty: "sc-domain:nouveau.com" });
    expect(Date.now() - t0).toBeLessThan(2_000);

    expect(up.gscProperty).toBe("sc-domain:nouveau.com");
    expect(up.purging).toEqual({ gsc: true, ga4: false });
    expect(up.warnings![0]).toContain("en cours de suppression");
    const [m] = await markers(site.id, "GSC");
    expect(m).toMatchObject({ kind: "BACKFILL", status: "RUNNING", attempts: 0, error: purge.PURGE_MARKER_MESSAGE });
    // L'ancien journal est parti, l'ancien contenu est encore là.
    expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, ...purge.REAL_RUNS } })).toBe(0);
    expect(await counts(site.id)).toEqual({ gsc: [20, 20, 20, 20, 20], ga4: 20 });

    await purge.runPurge(site.id, "GSC");
    expect(await counts(site.id)).toEqual({ gsc: [0, 0, 0, 0, 0], ga4: 20 });
    expect(await markers(site.id)).toHaveLength(0);
    expect((await sites.getSite(site.id)).purging).toBeUndefined();
  });

  it("le lancement en tâche de fond vide le site sans que l'appelant attende", async () => {
    purge.setBackgroundPurgeEnabled(true);
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:exemple.com" });
    await seed(site.id, 10);
    await patch(site.id, { gscProperty: "sc-domain:nouveau.com" });
    await purge.whenPurgesIdle();
    expect((await counts(site.id)).gsc).toEqual([0, 0, 0, 0, 0]);
    expect(await markers(site.id)).toHaveLength(0);
  });

  it("A→B→C pendant la purge : un seul marqueur", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:a.com" });
    await seed(site.id, 5);
    await patch(site.id, { gscProperty: "sc-domain:b.com" });
    await patch(site.id, { gscProperty: "sc-domain:c.com" });
    expect(await markers(site.id, "GSC")).toHaveLength(1);
    await purge.runPurge(site.id, "GSC");
    expect((await counts(site.id)).gsc).toEqual([0, 0, 0, 0, 0]);
    expect(await markers(site.id)).toHaveLength(0);
  });

  it("getSite expose purging, source par source", async () => {
    const site = await make({ domain: "exemple.com", gscProperty: "sc-domain:a.com", ga4PropertyId: "1111" });
    expect((await sites.getSite(site.id)).purging).toBeUndefined();
    await patch(site.id, { ga4PropertyId: "2222" });
    expect((await sites.getSite(site.id)).purging).toEqual({ gsc: false, ga4: true });
    await patch(site.id, { gscProperty: "sc-domain:b.com" });
    expect((await sites.getSite(site.id)).purging).toEqual({ gsc: true, ga4: true });
    expect(await purge.getPurgeState(site.id)).toEqual({ gsc: true, ga4: true });
  });
});

describe("runPurge", () => {
  it("vide toutes les tables du site en plusieurs lots, sans toucher un autre site ni l'autre source, puis retire le marqueur", async () => {
    const a = await make({ domain: "a.com", gscProperty: "sc-domain:a.com", ga4PropertyId: "1111" });
    const b = await make({ domain: "b.com", gscProperty: "sc-domain:b.com", ga4PropertyId: "2222" });
    await seed(a.id, 10);
    await seed(b.id, 10);
    await patch(a.id, { gscProperty: "sc-domain:nouveau.com" });

    const sql = vi.spyOn(db.prisma, "$executeRawUnsafe");
    expect(await purge.runPurge(a.id, "GSC", { batchRows: 3, pauseMs: 0 })).toBe(true);
    // 10 lignes par lots de 3 : 3+3+3+1 puis une passe vide = 5 passes par table, 5 tables ; + 1 passe vide sur SeoCtrCurve.
    expect(sql.mock.calls.length).toBe(26);
    expect(await counts(a.id)).toEqual({ gsc: [0, 0, 0, 0, 0], ga4: 10 });
    expect(await counts(b.id)).toEqual({ gsc: [10, 10, 10, 10, 10], ga4: 10 });
    expect(await markers(a.id)).toHaveLength(0);
  });

  it("la courbe de clics calibrée (calculée sur Search Console) part avec la purge GSC, pas avec la purge GA4 ni pour un autre site", async () => {
    const a = await make({ domain: "a.com", gscProperty: "sc-domain:a.com", ga4PropertyId: "1111" });
    const b = await make({ domain: "b.com", gscProperty: "sc-domain:b.com" });
    const points = JSON.stringify(Array.from({ length: 20 }, (_, i) => 0.3 / (i + 1)));
    for (const siteId of [a.id, b.id]) {
      await db.prisma.seoCtrCurve.createMany({ data: ["all", "desktop", "mobile"].map((device) => ({ siteId, device, points, sampleImpressions: 1000 })) });
    }
    const curves = (siteId: string) => db.prisma.seoCtrCurve.count({ where: { siteId } });

    await patch(a.id, { ga4PropertyId: "2222" });
    await purge.runPurge(a.id, "GA4", { pauseMs: 0 });
    expect(await curves(a.id)).toBe(3);

    await patch(a.id, { gscProperty: "sc-domain:nouveau.com" });
    await purge.runPurge(a.id, "GSC", { batchRows: 2, pauseMs: 0 });
    expect(await curves(a.id)).toBe(0);
    expect(await curves(b.id)).toBe(3);
    expect(await markers(a.id)).toHaveLength(0);
  });

  it("le signe de vie du marqueur est rafraîchi à chaque lot", async () => {
    const site = await make({ domain: "a.com", gscProperty: "sc-domain:a.com" });
    await seed(site.id, 6);
    await patch(site.id, { gscProperty: "sc-domain:b.com" });
    await db.prisma.seoSyncRun.updateMany({ where: { siteId: site.id, attempts: 0 }, data: { heartbeatAt: new Date(0) } });
    const beats: number[] = [];
    let tick = 1_000_000;
    // Le marqueur est relu juste avant sa suppression : on observe les battements via les instants fournis.
    await purge.runPurge(site.id, "GSC", {
      batchRows: 2,
      pauseMs: 0,
      now: () => {
        beats.push(tick);
        return new Date(tick++);
      },
    });
    expect(beats.length).toBeGreaterThanOrEqual(10); // 3 lots de 2 lignes par table, 5 tables
    expect(await markers(site.id)).toHaveLength(0);
  });

  it("une erreur en cours de purge laisse le marqueur, la reprise va jusqu'au bout", async () => {
    const site = await make({ domain: "a.com", gscProperty: "sc-domain:a.com" });
    await seed(site.id, 4);
    await patch(site.id, { gscProperty: "sc-domain:b.com" });
    const spy = vi.spyOn(db.prisma, "$executeRawUnsafe").mockRejectedValueOnce(new Error("disque plein"));
    await expect(purge.runPurge(site.id, "GSC", { pauseMs: 0 })).rejects.toThrow("disque plein");
    expect(await markers(site.id, "GSC")).toHaveLength(1);
    spy.mockRestore();
    expect(await purge.runPurge(site.id, "GSC", { pauseMs: 0 })).toBe(true);
    expect(await markers(site.id)).toHaveLength(0);
  });

  it("deleteSite emporte le marqueur en cascade", async () => {
    const site = await make({ domain: "a.com", gscProperty: "sc-domain:a.com" });
    await patch(site.id, { gscProperty: "sc-domain:b.com" });
    await sites.deleteSite(site.id);
    expect(await db.prisma.seoSyncRun.count({ where: { attempts: 0 } })).toBe(0);
  });
});

describe("reprise par le worker", () => {
  it("reprend un marqueur au signe de vie périmé, pas un marqueur frais", async () => {
    const stale = await make({ domain: "a.com", gscProperty: "sc-domain:a.com" });
    const fresh = await make({ domain: "b.com", gscProperty: "sc-domain:b.com" });
    await seed(stale.id, 4);
    await seed(fresh.id, 4);
    await patch(stale.id, { gscProperty: "sc-domain:a2.com" });
    await patch(fresh.id, { gscProperty: "sc-domain:b2.com" });
    await db.prisma.seoSyncRun.updateMany({ where: { siteId: stale.id, attempts: 0 }, data: { heartbeatAt: new Date(Date.now() - purge.PURGE_STALE_MS - 5_000) } });

    expect(await purge.runPendingPurges({ pauseMs: 0 })).toBe(1);
    expect((await counts(stale.id)).gsc).toEqual([0, 0, 0, 0, 0]);
    expect(await markers(stale.id)).toHaveLength(0);
    expect((await counts(fresh.id)).gsc).toEqual([4, 4, 4, 4, 4]);
    expect(await markers(fresh.id, "GSC")).toHaveLength(1);

    // Plus rien de périmé : aucune purge.
    expect(await purge.runPendingPurges({ pauseMs: 0 })).toBe(0);
  });
});

describe("imports pendant une purge", () => {
  const NOW = new Date("2026-10-20T12:00:00Z");
  const forbidden = () => {
    throw new Error("le client ne doit pas être appelé");
  };

  it("requestGscSync, runGscImports et runGa4Imports n'importent rien ; les marqueurs ne sont ni marqués FAILED ni réutilisés", async () => {
    const gscClient = { serviceAccount: "x", request: vi.fn(forbidden) } as unknown as GscClient;
    const ga4Client = { serviceAccount: "x", request: vi.fn(forbidden) } as unknown as Ga4Client;
    const site = await make({ domain: "a.com", gscProperty: "sc-domain:a.com", ga4PropertyId: "1111" });
    await patch(site.id, { gscProperty: "sc-domain:b.com", ga4PropertyId: "2222" });
    const old = new Date(Date.now() - 3 * 3_600_000); // marqueurs très anciens : jamais pris pour des collectes abandonnées
    await db.prisma.seoSyncRun.updateMany({ where: { siteId: site.id }, data: { heartbeatAt: old, startedAt: old } });

    expect(await gscImport.requestGscSync(site.id, { client: gscClient })).toEqual({ started: false, runId: null, reason: "already-running" });
    expect(await gscImport.runGscImports({ client: gscClient, now: () => NOW, sleep: async () => {} })).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(await ga4Import.runGa4Imports({ client: ga4Client, now: NOW })).toEqual({ sites: 0, rows: 0, failures: 0 });

    expect(gscClient.request).not.toHaveBeenCalled();
    expect(ga4Client.request).not.toHaveBeenCalled();
    const runs = await db.prisma.seoSyncRun.findMany({ where: { siteId: site.id } });
    expect(runs).toHaveLength(2);
    expect(runs.every((r) => r.attempts === 0 && r.status === "RUNNING" && r.finishedAt === null && r.error === purge.PURGE_MARKER_MESSAGE)).toBe(true);
  });

  it("les lectures du journal ignorent les marqueurs et signalent la purge", async () => {
    const site = await make({ domain: "a.com", gscProperty: "sc-domain:a.com" });
    await patch(site.id, { gscProperty: "sc-domain:b.com" });
    expect(await gscQueries.getGscSyncState(site.id)).toMatchObject({ latest: null, lastSuccess: null, running: false, backfillDone: false, purging: true });
    await purge.runPurge(site.id, "GSC", { pauseMs: 0 });
    expect((await gscQueries.getGscSyncState(site.id)).purging).toBe(false);
  });

  it("un import GSC en vol dont le journal a été supprimé par le changement de propriété n'écrit plus rien", async () => {
    const site = await make({ domain: "a.com", gscProperty: "sc-domain:a.com" });
    const day = "2026-10-10";
    // Google répond après que la propriété a changé : le journal a disparu au moment d'écrire le jour.
    const request = vi.fn(async (_m: string, _u: string, body?: unknown) => {
      await patch(site.id, { gscProperty: "sc-domain:b.com" });
      const dims = (body as { dimensions: string[] }).dimensions;
      const keys = dims.length === 1 ? [day] : dims.length === 2 ? [day, "MOBILE"] : [day, "q", "https://a.com/", "civ", "MOBILE"];
      return { rows: [{ keys, clicks: 1, impressions: 2, ctr: 0.5, position: 3 }] };
    });
    const client = { serviceAccount: "x", request } as unknown as GscClient;
    const summary = await gscImport.runGscImports({ client, now: () => NOW, sleep: async () => {}, throttleMs: 0, backoffMs: [0, 0], chunkDays: 400 });
    expect(summary.failures).toBe(0);
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id } })).toBe(0);
    expect(await db.prisma.gscDay.count({ where: { siteId: site.id } })).toBe(0);
    expect((await db.prisma.seoSyncRun.findMany({ where: { siteId: site.id } })).map((r) => r.attempts)).toEqual([0]); // seul reste le marqueur
  });

  it("un import GA4 en vol dont le journal a été supprimé n'écrit plus rien", async () => {
    const site = await make({ domain: "a.com", ga4PropertyId: "111111" });
    const request = vi.fn(async () => {
      await patch(site.id, { ga4PropertyId: "222222" });
      return { rows: [{ dimensionValues: [{ value: "20260801" }, { value: "/" }], metricValues: [{ value: "3" }, { value: "1" }] }] };
    });
    const client = { serviceAccount: "x", request } as unknown as Ga4Client;
    const summary = await ga4Import.runGa4Imports({ client, now: NOW, sleep: async () => {} });
    expect(summary.failures).toBe(0);
    expect(await db.prisma.ga4DailyPage.count({ where: { siteId: site.id } })).toBe(0);
    expect((await db.prisma.seoSyncRun.findMany({ where: { siteId: site.id } })).map((r) => r.attempts)).toEqual([0]);
  });

  it("après la purge, les imports de la nouvelle propriété reprennent", async () => {
    const site = await make({ domain: "a.com", ga4PropertyId: "111111" });
    await patch(site.id, { ga4PropertyId: "222222" });
    await purge.runPurge(site.id, "GA4", { pauseMs: 0 });
    const request = vi.fn(async () => ({ rows: [] }));
    await ga4Import.runGa4Imports({ client: { serviceAccount: "x", request } as unknown as Ga4Client, now: NOW, sleep: async () => {} });
    expect(request).toHaveBeenCalled();
  });
});
