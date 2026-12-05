import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Plafond de pages distinctes par site et par jour, sur une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let ing: typeof import("./ingest");
let siteId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-bots-ingest-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  ing = await import("./ingest");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoBotVisitDay.deleteMany();
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Zorbix", domain: "site-a.test", scopeValue: "site-a.test" } })).id;
});

const NOW = new Date("2026-12-07T10:00:00Z");
const UA = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)";
const entry = (path: string, day = "2026-12-06", hits = 1) => ({ day, userAgent: UA, path, status: 200, hits });
const paths = (n: number, prefix = "/p") => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

describe("plafond de chemins distincts par site et par jour", () => {
  it("au-delà du plafond, les chemins inconnus sont regroupés sous « autres pages » (hits additionnés)", async () => {
    const cap = ing.BOT_MAX_PATHS_PER_DAY;
    const batch = [...paths(cap + 5).map((p) => entry(p)), entry("/p0", "2026-12-06", 2)];
    const r = await ing.ingestBotVisits({ siteId, entries: batch }, NOW);
    expect(r.accepted).toBe(cap + 6);
    const rows = await db.prisma.seoBotVisitDay.findMany({ where: { siteId } });
    expect(new Set(rows.map((x) => x.path)).size).toBe(cap + 1);
    expect(rows.find((x) => x.path === ing.BOT_OTHER_PAGES_PATH)?.hits).toBe(5);
    expect(rows.find((x) => x.path === "/p0")?.hits).toBe(3);
    expect(rows.reduce((s, x) => s + x.hits, 0)).toBe(cap + 5 + 2); // aucun passage perdu

    // Lot suivant, même jour : un chemin déjà connu continue d'être compté, un nouveau va sous « autres pages ».
    await ing.ingestBotVisits({ siteId, entries: [entry("/p1", "2026-12-06", 4), entry("/nouvelle", "2026-12-06", 7)] }, NOW);
    const after = await db.prisma.seoBotVisitDay.findMany({ where: { siteId } });
    expect(after.find((x) => x.path === "/p1")?.hits).toBe(5);
    expect(after.find((x) => x.path === "/nouvelle")).toBeUndefined();
    expect(after.find((x) => x.path === ing.BOT_OTHER_PAGES_PATH)?.hits).toBe(12);
  });

  it("le plafond est propre à chaque jour", async () => {
    const cap = ing.BOT_MAX_PATHS_PER_DAY;
    await ing.ingestBotVisits({ siteId, entries: paths(cap + 1).map((p) => entry(p, "2026-12-05")) }, NOW);
    await ing.ingestBotVisits({ siteId, entries: [entry("/nouvelle", "2026-12-06")] }, NOW);
    expect(await db.prisma.seoBotVisitDay.count({ where: { siteId, day: "2026-12-06", path: "/nouvelle" } })).toBe(1);
  });
});
