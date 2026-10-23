import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Marqueurs de réalisation contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let mk: typeof import("@/lib/seo/actions/markers");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-markers-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mk = await import("@/lib/seo/actions/markers");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoTask.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (name: string) => db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", language: "fr" } });
const done = (siteId: string, title: string, completedAt: string) => db.prisma.seoTask.create({ data: { siteId, title, status: "DONE", completedAt: new Date(completedAt) } });

async function expectHttp(p: Promise<unknown>, status: number) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toMatchObject({ name: "HttpError", status });
  return (err as Error).message;
}

describe("loadTaskMarkers", () => {
  it("inclut les deux bornes (00:00:00 UTC du début, 23:59:59.999 UTC de la fin) et exclut le reste", async () => {
    const site = await mkSite("Alpha");
    await done(site.id, "veille", "2026-09-30T23:59:59.999Z");
    const first = await done(site.id, "premier", "2026-10-01T00:00:00.000Z");
    const last = await done(site.id, "dernier", "2026-10-31T23:59:59.999Z");
    await done(site.id, "lendemain", "2026-11-01T00:00:00.000Z");
    const markers = await mk.loadTaskMarkers(site.id, "2026-10-01", "2026-10-31");
    expect(markers).toEqual([
      { date: "2026-10-01", label: "premier", taskId: first.id },
      { date: "2026-10-31", label: "dernier", taskId: last.id },
    ]);
  });

  it("exclut les tâches non faites, rouvertes ou sans date, et celles d'un autre site", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const ok = await done(a.id, "ok", "2026-10-10T09:00:00Z");
    await db.prisma.seoTask.create({ data: { siteId: a.id, title: "en cours", status: "DOING", completedAt: new Date("2026-10-10T09:00:00Z") } });
    await db.prisma.seoTask.create({ data: { siteId: a.id, title: "à faire", status: "TODO" } });
    await db.prisma.seoTask.create({ data: { siteId: a.id, title: "sans date", status: "DONE" } });
    await done(b.id, "autre site", "2026-10-10T09:00:00Z");
    expect(await mk.loadTaskMarkers(a.id, "2026-10-01", "2026-10-31")).toEqual([{ date: "2026-10-10", label: "ok", taskId: ok.id }]);
  });

  it("trie par date puis par titre", async () => {
    const site = await mkSite("Alpha");
    await done(site.id, "b", "2026-10-12T00:00:00Z");
    await done(site.id, "c", "2026-10-05T00:00:00Z");
    await done(site.id, "a", "2026-10-12T20:00:00Z");
    const markers = await mk.loadTaskMarkers(site.id, "2026-10-01", "2026-10-31");
    expect(markers.map((m) => `${m.date}:${m.label}`)).toEqual(["2026-10-05:c", "2026-10-12:a", "2026-10-12:b"]);
  });

  it("plafonne la lecture à 500 tâches", async () => {
    const site = await mkSite("Alpha");
    await db.prisma.seoTask.createMany({
      data: Array.from({ length: mk.MAX_MARKER_ROWS + 20 }, (_, i) => ({ siteId: site.id, title: `t${i}`, status: "DONE", completedAt: new Date("2026-10-10T09:00:00Z") })),
    });
    expect(await mk.loadTaskMarkers(site.id, "2026-10-01", "2026-10-31")).toHaveLength(mk.MAX_MARKER_ROWS);
  });

  it("refuse un intervalle invalide avec un 400 en français", async () => {
    const site = await mkSite("Alpha");
    expect(await expectHttp(mk.loadTaskMarkers(site.id, "2026-13-01", "2026-10-31"), 400)).toBe("Dates invalides (AAAA-MM-JJ attendu).");
    expect(await expectHttp(mk.loadTaskMarkers(site.id, "2026-10-31", "2026-10-01"), 400)).toBe("La date de début doit précéder la date de fin.");
    expect(await expectHttp(mk.loadTaskMarkers(site.id, "2024-01-01", "2026-10-31"), 400)).toMatch(/trop long/);
  });

  it("accepte exactement 800 jours, refuse 801", async () => {
    const site = await mkSite("Alpha");
    // 2024-01-01 + 799 jours = 2026-03-10 (800 jours, bornes comprises)
    await expect(mk.loadTaskMarkers(site.id, "2024-01-01", "2026-03-10")).resolves.toEqual([]);
    await expectHttp(mk.loadTaskMarkers(site.id, "2024-01-01", "2026-03-11"), 400);
  });
});
