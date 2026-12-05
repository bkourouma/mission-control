import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Lecture des passages de robots sur une VRAIE base SQLite temporaire : regroupement « autres pages » et jour en cours. */

let dir: string;
let db: typeof import("@/lib/db");
let rd: typeof import("./read");
let siteId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-bots-read-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  rd = await import("./read");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoBotVisitDay.deleteMany();
  await db.prisma.gscPageDay.deleteMany();
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Zorbix", domain: "site-a.test", scopeValue: "site-a.test" } })).id;
});

const NOW = new Date("2026-12-05T10:00:00Z"); // samedi 5 décembre (UTC)
const visit = (day: string, path: string, status = 200, hits = 3, bot = "GPTBot") => db.prisma.seoBotVisitDay.create({ data: { siteId, day, bot, path, status, hits } });

describe("readBots", () => {
  it("le jour en cours n'est ni tracé ni compté : la série s'arrête à hier", async () => {
    await visit("2026-12-03", "/a", 200, 2);
    await visit("2026-12-04", "/a", 200, 4);
    await visit("2026-12-05", "/a", 200, 1); // jour en cours, incomplet
    const dto = await rd.readBots(siteId, 7, NOW);
    expect(dto.range.to).toBe("2026-12-04");
    const pts = dto.daily[0].points;
    expect(pts[pts.length - 1].date).toBe("2026-12-04");
    expect(pts.some((p) => p.date === "2026-12-05")).toBe(false);
    expect(dto.totals.hits).toBe(6);
    // « Dernier passage » garde le passage d'aujourd'hui.
    expect(dto.bots[0].lastDay).toBe("2026-12-05");
  });

  it("« (autres pages) » : pas dans les pages en erreur, présent et marqué dans les pages les plus lues", async () => {
    await visit("2026-12-03", "(autres pages)", 404, 50);
    await visit("2026-12-03", "(autres pages)", 200, 40);
    await visit("2026-12-03", "/cassee", 404, 5);
    const dto = await rd.readBots(siteId, 7, NOW);
    expect(dto.errorPages.map((e) => e.path)).toEqual(["/cassee"]);
    const grouped = dto.topAiPages.find((p) => p.path === "(autres pages)");
    expect(grouped?.grouped).toBe(true);
    expect(dto.topAiPages.find((p) => p.path === "/cassee")?.grouped).toBeUndefined();
  });

  it("jours regroupés : comptés sur la période, robots d'IA seulement, jour en cours exclu, 0 sans regroupement", async () => {
    await visit("2026-12-02", "/a", 200, 2);
    expect((await rd.readBots(siteId, 7, NOW)).groupedDays).toBe(0);
    await visit("2026-12-02", "(autres pages)", 200, 9);
    await visit("2026-12-02", "(autres pages)", 404, 4); // même jour : compté une fois
    await visit("2026-12-03", "(autres pages)", 200, 9);
    await visit("2026-12-04", "(autres pages)", 200, 9, "Googlebot"); // pas un robot d'IA : ignoré, comme la liste
    await visit("2026-12-05", "(autres pages)", 200, 9); // jour en cours : masqué
    await visit("2026-11-01", "(autres pages)", 200, 9); // hors période de 7 jours
    expect((await rd.readBots(siteId, 7, NOW)).groupedDays).toBe(2);
    expect((await rd.readBots(siteId, 90, NOW)).groupedDays).toBe(3);
  });
});
