import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Agrégats Search Console (GscQueryDay, GscPageDay, GscCountryDay) contre une VRAIE base SQLite temporaire (migrations réelles) :
 * égalité avec un calcul indépendant, réécriture d'un jour, reconstruction, déclenchement unique, et même SQL que la migration.
 */

let dir: string;
let db: typeof import("@/lib/db");
let agg: typeof import("@/lib/seo/gsc-aggregates");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gsc-agg-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  agg = await import("@/lib/seo/gsc-aggregates");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany(); // cascade : lignes et agrégats
});

type Dim = "query" | "page" | "country";
interface Row {
  date: string;
  query: string;
  page: string;
  country: string;
  device: string;
  clicks: number;
  impressions: number;
  position: number;
}

let seq = 0;
async function makeSite() {
  const n = ++seq;
  return db.prisma.site.create({ data: { name: `Site ${n}`, domain: `agg${n}.com`, scopeValue: `agg${n}.com` } });
}

const r = (date: string, query: string, page: string, country: string, device: string, clicks: number, impressions: number, position: number): Row => ({ date, query, page, country, device, clicks, impressions, position });

/** Jeu où chaque dimension regroupe plusieurs lignes (appareils, pages, pays différents). */
const DAY1 = "2026-10-01";
const DAY2 = "2026-10-02";
const ROWS: Row[] = [
  r(DAY1, "audit seo", "/a", "civ", "DESKTOP", 3, 30, 4.5),
  r(DAY1, "audit seo", "/a", "civ", "MOBILE", 1, 10, 6),
  r(DAY1, "audit seo", "/b", "fra", "DESKTOP", 2, 20, 8),
  r(DAY1, "netlinking", "/a", "fra", "MOBILE", 0, 7, 12.25),
  r(DAY2, "audit seo", "/a", "civ", "DESKTOP", 5, 50, 3),
  r(DAY2, "netlinking", "/b", "civ", "TABLET", 1, 9, 9),
];

async function seed(siteId: string, rows: Row[] = ROWS) {
  await db.prisma.gscRow.createMany({ data: rows.map((x) => ({ siteId, ...x, ctr: 0 })) });
}

interface Agg {
  date: string;
  key: string;
  clicks: number;
  impressions: number;
  positionSum: number;
}

const byDateKey = (a: Agg, b: Agg) => `${a.date}|${a.key}`.localeCompare(`${b.date}|${b.key}`);

/** Calcul indépendant (en JavaScript, sans SQL de regroupement) des agrégats attendus. */
function expected(rows: Row[], dim: Dim): Agg[] {
  const map = new Map<string, Agg>();
  for (const x of rows) {
    const k = `${x.date}|${x[dim]}`;
    const cur = map.get(k) ?? { date: x.date, key: x[dim], clicks: 0, impressions: 0, positionSum: 0 };
    cur.clicks += x.clicks;
    cur.impressions += x.impressions;
    cur.positionSum += x.position * x.impressions;
    map.set(k, cur);
  }
  return [...map.values()].sort(byDateKey);
}

async function actual(siteId: string, dim: Dim): Promise<Agg[]> {
  const where = { siteId };
  const list = dim === "query" ? await db.prisma.gscQueryDay.findMany({ where }) : dim === "page" ? await db.prisma.gscPageDay.findMany({ where }) : await db.prisma.gscCountryDay.findMany({ where });
  return list.map((x) => ({ date: x.date, key: (x as unknown as Record<Dim, string>)[dim], clicks: x.clicks, impressions: x.impressions, positionSum: x.positionSum })).sort(byDateKey);
}

async function snapshot(siteId: string) {
  return { query: await actual(siteId, "query"), page: await actual(siteId, "page"), country: await actual(siteId, "country") };
}

function expectEqualToIndependent(snap: Awaited<ReturnType<typeof snapshot>>, rows: Row[]) {
  for (const dim of ["query", "page", "country"] as const) {
    const exp = expected(rows, dim);
    const got = snap[dim];
    expect(got).toHaveLength(exp.length);
    got.forEach((g, i) => {
      expect(g).toMatchObject({ date: exp[i].date, key: exp[i].key, clicks: exp[i].clicks, impressions: exp[i].impressions });
      expect(g.positionSum).toBeCloseTo(exp[i].positionSum, 9);
    });
  }
}

describe("replaceDayAggregates", () => {
  it("écrit, pour un jour, clics, impressions et positionSum égaux à un calcul indépendant (requêtes, pages, pays)", async () => {
    const site = await makeSite();
    await seed(site.id);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    expectEqualToIndependent(await snapshot(site.id), ROWS.filter((x) => x.date === DAY1));
  });

  it("rejouer un jour ne double rien et ne touche pas les autres jours ni les autres sites", async () => {
    const site = await makeSite();
    const other = await makeSite();
    await seed(site.id);
    await seed(other.id);
    for (const s of [site.id, other.id]) {
      await agg.replaceDayAggregates(db.prisma, s, DAY1);
      await agg.replaceDayAggregates(db.prisma, s, DAY2);
    }
    const before = await snapshot(site.id);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    expect(await snapshot(site.id)).toEqual(before);
    expectEqualToIndependent(await snapshot(other.id), ROWS);
  });

  it("un jour redevenu vide voit ses agrégats vidés, les autres jours restent", async () => {
    const site = await makeSite();
    await seed(site.id);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY2);
    await db.prisma.gscRow.deleteMany({ where: { siteId: site.id, date: DAY1 } });
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    const snap = await snapshot(site.id);
    expect(snap.query.every((x) => x.date === DAY2)).toBe(true);
    expectEqualToIndependent(snap, ROWS.filter((x) => x.date === DAY2));
  });

  it("un jour révisé est remplacé par les nouvelles valeurs", async () => {
    const site = await makeSite();
    await seed(site.id);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    await db.prisma.gscRow.updateMany({ where: { siteId: site.id, date: DAY1, query: "netlinking" }, data: { clicks: 9, impressions: 70 } });
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    const revised = ROWS.filter((x) => x.date === DAY1).map((x) => (x.query === "netlinking" ? { ...x, clicks: 9, impressions: 70 } : x));
    expectEqualToIndependent(await snapshot(site.id), revised);
  });
});

describe("rebuildGscAggregates", () => {
  it("donne exactement les mêmes lignes que l'écriture jour par jour", async () => {
    const site = await makeSite();
    await seed(site.id);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY2);
    const byDay = await snapshot(site.id);

    const result = await agg.rebuildGscAggregates(site.id);
    expect(result.sourceRows).toBe(ROWS.length);
    expect(await snapshot(site.id)).toEqual(byDay);
    expectEqualToIndependent(byDay, ROWS);
  });

  it("ne touche que le site demandé", async () => {
    const site = await makeSite();
    const other = await makeSite();
    await seed(site.id);
    await seed(other.id);
    await agg.rebuildGscAggregates(other.id);
    await agg.rebuildGscAggregates(site.id);
    expectEqualToIndependent(await snapshot(other.id), ROWS);
    expectEqualToIndependent(await snapshot(site.id), ROWS);
  });
});

describe("ensureGscAggregates", () => {
  it("ne fait rien sans ligne GscRow", async () => {
    const site = await makeSite();
    expect(await agg.needsAggregateRebuild(site.id)).toBe(false);
    expect(await agg.ensureGscAggregates(site.id)).toBe(false);
    expect((await snapshot(site.id)).query).toHaveLength(0);
  });

  it("reconstruit quand les agrégats sont vides alors que GscRow ne l'est pas, et une seule fois", async () => {
    const site = await makeSite();
    await seed(site.id);
    expect(await agg.needsAggregateRebuild(site.id)).toBe(true);
    expect(await agg.ensureGscAggregates(site.id)).toBe(true);
    expectEqualToIndependent(await snapshot(site.id), ROWS);
    expect(await agg.needsAggregateRebuild(site.id)).toBe(false);
    expect(await agg.ensureGscAggregates(site.id)).toBe(false);
  });

  it("ne reconstruit pas quand des agrégats existent déjà (même incomplets)", async () => {
    const site = await makeSite();
    await seed(site.id);
    await agg.replaceDayAggregates(db.prisma, site.id, DAY1); // seul le jour 1 est agrégé
    const before = await snapshot(site.id);
    expect(await agg.ensureGscAggregates(site.id)).toBe(false);
    expect(await snapshot(site.id)).toEqual(before);
  });
});

describe("migration seo_agregats", () => {
  it("le SQL de reprise de la migration donne les mêmes lignes que la reconstruction", async () => {
    const site = await makeSite();
    await seed(site.id);
    await agg.rebuildGscAggregates(site.id);
    const rebuilt = await snapshot(site.id);

    const migrations = join(process.cwd(), "prisma", "migrations");
    const name = readdirSync(migrations).find((d) => d.endsWith("_seo_agregats"));
    expect(name).toBeTruthy();
    const sql = readFileSync(join(migrations, name!, "migration.sql"), "utf8");
    const resume = sql.slice(sql.indexOf("-- Reprise"));
    const inserts = resume
      .split(";")
      .map((part) => part.replace(/^\s*--.*$/gm, "").trim())
      .filter((part) => part.startsWith("INSERT INTO"));
    expect(inserts).toHaveLength(3);

    await db.prisma.$executeRawUnsafe(`DELETE FROM "GscQueryDay"`);
    await db.prisma.$executeRawUnsafe(`DELETE FROM "GscPageDay"`);
    await db.prisma.$executeRawUnsafe(`DELETE FROM "GscCountryDay"`);
    for (const stmt of inserts) await db.prisma.$executeRawUnsafe(stmt);
    expect(await snapshot(site.id)).toEqual(rebuilt);
  });
});
