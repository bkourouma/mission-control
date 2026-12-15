import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Rétention du top 10 contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let ret: typeof import("./retention");

const NOW = new Date("2026-12-14T12:00:00Z");
const JOUR = 86_400_000;
const il = (jours: number, ms = 0) => new Date(NOW.getTime() - jours * JOUR - ms);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10-retention-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ret = await import("./retention");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.serpCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.site.create({ data: { id: "siteA", name: "A", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
  await db.prisma.seoKeyword.create({ data: { id: "k1", siteId: "siteA", seoSiteId: "siteA", siteDomain: "exemple.com", query: "audit seo", status: "TRACKED" } });
});

const add = (id: string, checkedAt: Date, codeLieu: number) =>
  db.prisma.serpCheck.create({ data: { id, keywordId: "k1", country: "ci", results: "[]", checkedAt, codeLieu } });
const ids = async () => (await db.prisma.serpCheck.findMany({ orderBy: { id: "asc" }, select: { id: true } })).map((r) => r.id);

describe("purgerTop10Anciens", () => {
  it("bornes : supprime au-delà de 180 jours, jamais à 180 jours pile ni avant", async () => {
    await add("a-181j", il(181), 2384);
    await add("b-180j+1ms", il(180, 1), 2384);
    await add("c-180j", il(180), 2384);
    await add("d-179j", il(179), 2384);
    await add("e-recent", il(0), 2384);
    expect(await ret.purgerTop10Anciens({ now: NOW })).toBe(2);
    expect(await ids()).toEqual(["c-180j", "d-179j", "e-recent"]);
  });

  it("ne touche jamais les lignes héritées (codeLieu 0), quel que soit leur âge", async () => {
    await add("h-vieille", il(2000), 0);
    await add("h-recente", il(1), 0);
    await add("n-vieille", il(400), 2250);
    expect(await ret.purgerTop10Anciens({ now: NOW })).toBe(1);
    expect(await ids()).toEqual(["h-recente", "h-vieille"]);
  });

  it("par lots : tout est supprimé, le nombre renvoyé est exact, un second passage ne fait rien", async () => {
    for (let i = 0; i < 7; i++) await add(`v-${i}`, il(200 + i), 1001);
    await add("garde", il(10), 1001);
    expect(await ret.purgerTop10Anciens({ now: NOW, lot: 3 })).toBe(7);
    expect(await ids()).toEqual(["garde"]);
    expect(await ret.purgerTop10Anciens({ now: NOW, lot: 3 })).toBe(0);
  });

  it("nombre de lignes multiple du lot : s'arrête proprement", async () => {
    for (let i = 0; i < 6; i++) await add(`v-${i}`, il(300), 1001);
    expect(await ret.purgerTop10Anciens({ now: NOW, lot: 3 })).toBe(6);
  });
});
