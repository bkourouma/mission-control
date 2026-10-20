import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolvePeriod } from "@/lib/seo/period";

/**
 * Repli de l'indication INDEXED BY : la lecture « par page » vise l'index [siteId, page, date] de la table lue (GscPageDay quand le
 * site a des agrégats, GscRow sinon). Base temporaire À PART (migrations réelles) : on supprime les index visés et on vérifie que
 * les rapports restent identiques à ceux de la base intacte (plus lent, jamais en erreur).
 */

let dir: string;
let db: typeof import("@/lib/db");
let traffic: typeof import("@/lib/seo/traffic");

const NOW = new Date("2026-10-20T10:00:00Z");
const SITE_ROWS = "site-sans-agregat";
const SITE_AGG = "site-avec-agregat";
const INDEX_ROWS = "GscRow_siteId_page_date_idx";
const INDEX_AGG = "GscPageDay_siteId_page_date_clicks_impressions_positionSum_idx";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-trafic-index-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  traffic = await import("@/lib/seo/traffic");
  for (const siteId of [SITE_ROWS, SITE_AGG]) {
    await db.prisma.site.create({ data: { id: siteId, name: siteId, domain: "exemple.com", scopeValue: "exemple.com", gscProperty: "sc-domain:exemple.com" } });
    const row = (date: string, query: string, page: string, clicks: number, impressions: number, position: number) => ({
      siteId, date, query, page, country: "civ", device: "MOBILE", clicks, impressions, ctr: impressions ? clicks / impressions : 0, position,
    });
    await db.prisma.gscRow.createMany({
      data: [
        row("2026-10-01", "prix", "https://www.exemple.com/tarifs", 10, 100, 2),
        row("2026-10-02", "agence", "https://www.exemple.com/tarifs", 5, 50, 4),
        row("2026-10-03", "prix", "https://exemple.com/tarifs/", 3, 30, 3),
        row("2026-10-05", "seo", "https://www.exemple.com/blog", 2, 200, 8),
        row("2026-09-10", "prix", "https://www.exemple.com/tarifs", 8, 80, 3),
        row("2026-09-12", "ancien", "https://www.exemple.com/perdue", 4, 40, 4),
      ],
    });
  }
  await (await import("@/lib/seo/gsc-aggregates")).rebuildGscAggregates(SITE_AGG);
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("repli quand l'index visé par INDEXED BY a disparu", () => {
  it("un site lit GscRow, l'autre GscPageDay, et les deux index existent", async () => {
    expect(await db.prisma.gscPageDay.count({ where: { siteId: SITE_ROWS } })).toBe(0);
    expect(await db.prisma.gscPageDay.count({ where: { siteId: SITE_AGG } })).toBeGreaterThan(0);
    const names = (await db.prisma.$queryRawUnsafe<Array<{ name: string }>>(`SELECT name FROM sqlite_master WHERE type = 'index'`)).map((x) => x.name);
    expect(names).toEqual(expect.arrayContaining([INDEX_ROWS, INDEX_AGG]));
  });

  it("index supprimés : l'indication échoue (« no such index »), les rapports restent identiques à ceux de la base intacte", async () => {
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    const comparable = (r: unknown) => JSON.parse(JSON.stringify({ ...(r as object), siteId: "x" }));
    const intactRows = comparable(await traffic.loadTrafficReport(SITE_ROWS, period, { now: NOW }));
    const intactAgg = comparable(await traffic.loadTrafficReport(SITE_AGG, period, { now: NOW }));
    expect(intactRows.rows.length).toBeGreaterThan(0);
    expect(intactAgg).toEqual(intactRows);

    await db.prisma.$executeRawUnsafe(`DROP INDEX "${INDEX_ROWS}"`);
    await db.prisma.$executeRawUnsafe(`DROP INDEX "${INDEX_AGG}"`);
    // Preuve que le repli est nécessaire : sans l'index, SQLite refuse l'indication.
    await expect(db.prisma.$queryRawUnsafe(`SELECT page FROM GscRow INDEXED BY ${INDEX_ROWS} WHERE siteId = 'x'`)).rejects.toThrow(/no such index/i);
    await expect(db.prisma.$queryRawUnsafe(`SELECT page FROM GscPageDay INDEXED BY ${INDEX_AGG} WHERE siteId = 'x'`)).rejects.toThrow(/no such index/i);

    expect(comparable(await traffic.loadTrafficReport(SITE_ROWS, period, { now: NOW }))).toEqual(intactRows);
    expect(comparable(await traffic.loadTrafficReport(SITE_AGG, period, { now: NOW }))).toEqual(intactAgg);
  });
});
