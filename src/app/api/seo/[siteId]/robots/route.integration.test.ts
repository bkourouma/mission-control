import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotsDto } from "@/lib/seo/bots/types";

/** GET /api/seo/[siteId]/robots contre une VRAIE base SQLite temporaire ; `fetch` est interdit. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Appel réseau interdit dans ce test."); }));
  dir = mkdtempSync(join(tmpdir(), "mc-robots-read-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoBotVisitDay.deleteMany();
  await db.prisma.gscPageDay.deleteMany();
  await db.prisma.site.deleteMany();
});

const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
const mkSite = () => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
const get = (siteId: string, query = "") => route.GET(new Request(`http://localhost/api/seo/${siteId}/robots${query}`), { params: Promise.resolve({ siteId }) });
const visit = (siteId: string, bot: string, path: string, status: number, hits: number, d = day(1)) =>
  db.prisma.seoBotVisitDay.create({ data: { siteId, bot, path, status, hits, day: d } });
const gsc = (siteId: string, page: string, clicks: number, impressions: number, d = day(3)) =>
  db.prisma.gscPageDay.create({ data: { siteId, page, clicks, impressions, positionSum: 0, date: d } });

describe("GET robots", () => {
  it("404 pour un site inconnu, 400 pour une période invalide", async () => {
    expect((await get("nope")).status).toBe(404);
    const site = await mkSite();
    for (const q of ["?jours=14", "?jours=abc", "?jours=0"]) expect((await get(site.id, q)).status, q).toBe(400);
  });

  it("tables vides : DTO vide, 28 jours par défaut, sans cache", async () => {
    const site = await mkSite();
    const res = await get(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const dto = (await res.json()) as BotsDto;
    expect(dto).toMatchObject({ days: 28, hasData: false, everHadData: false, bots: [], daily: [], topAiPages: [], statuses: [], errorPages: [], missedPages: [], hasGscData: false });
    expect(dto.totals.hits).toBe(0);
    // Jours pleins seulement : la période s'arrête hier, le jour en cours est exclu.
    expect(dto.range).toEqual({ from: day(28), to: day(1) });
  });

  it("passages hors période : hasData faux mais everHadData vrai", async () => {
    const site = await mkSite();
    await visit(site.id, "GPTBot", "/a", 200, 5, day(60));
    const dto = (await (await get(site.id, "?jours=7")).json()) as BotsDto;
    expect(dto).toMatchObject({ days: 7, hasData: false, everHadData: true });
    const wide = (await (await get(site.id, "?jours=90")).json()) as BotsDto;
    expect(wide.hasData).toBe(true);
    expect(wide.totals.hits).toBe(5);
  });

  it("avec données : totaux, robots, courbes, pages IA, statuts, erreurs, pages jamais visitées", async () => {
    const site = await mkSite();
    const id = site.id;
    await visit(id, "GPTBot", "/tarifs", 200, 10);
    await visit(id, "GPTBot", "/tarifs", 200, 4, day(2));
    await visit(id, "ClaudeBot", "/tarifs", 200, 3);
    await visit(id, "ClaudeBot", "/cassee", 404, 2);
    await visit(id, "Googlebot", "/", 200, 20);
    await visit(id, "Googlebot", "/serveur", 503, 1);
    await visit(id, "CCBot", "/", 301, 5);
    await gsc(id, "https://www.exemple.com/tarifs", 50, 900);
    await gsc(id, "https://www.exemple.com/tarifs/", 5, 100); // même page, barre finale
    await gsc(id, "https://www.exemple.com/jamais-vue", 40, 700);
    await gsc(id, "https://www.exemple.com/", 30, 500); // visitée par Googlebot et CCBot seulement : pas un robot IA
    await gsc(id, "https://www.exemple.com/rien", 0, 0);

    const dto = (await (await get(id)).json()) as BotsDto;
    expect(dto.hasData).toBe(true);
    expect(dto.totals).toMatchObject({ hits: 45, aiHits: 19, searchHits: 21, otherHits: 5, errorHits: 3 });
    expect(dto.totals.errorShare).toBeCloseTo(3 / 45);
    expect(dto.bots.map((b) => [b.bot, b.family, b.hits, b.errorHits])).toEqual([
      ["Googlebot", "moteur de recherche", 21, 1],
      ["GPTBot", "IA", 14, 0],
      ["CCBot", "autre", 5, 0],
      ["ClaudeBot", "IA", 5, 2],
    ]);
    expect(dto.bots[1]).toMatchObject({ publisher: "OpenAI", lastDay: day(1) });
    const gpt = dto.daily.find((s) => s.bot === "GPTBot")!;
    expect(gpt.points).toHaveLength(28);
    expect(gpt.points.some((p) => p.date === day(0))).toBe(false);
    expect(gpt.points.find((p) => p.date === day(1))?.value).toBe(10);
    expect(gpt.points.find((p) => p.date === day(2))?.value).toBe(4);
    expect(gpt.points.find((p) => p.date === day(5))?.value).toBe(0);
    expect(dto.topAiPages.map((p) => [p.path, p.hits, p.bots])).toEqual([
      ["/tarifs", 17, ["ClaudeBot", "GPTBot"]],
      ["/cassee", 2, ["ClaudeBot"]],
    ]);
    expect(dto.statuses.map((s) => [s.status, s.hits])).toEqual([[200, 37], [301, 5], [404, 2], [503, 1]]);
    expect(dto.errorPages.map((e) => [e.path, e.status, e.hits, e.bots])).toEqual([
      ["/cassee", 404, 2, ["ClaudeBot"]],
      ["/serveur", 503, 1, ["Googlebot"]],
    ]);
    expect(dto.hasGscData).toBe(true);
    expect(dto.missedPages).toEqual([
      { path: "/jamais-vue", clicks: 40, impressions: 700 },
      { path: "/", clicks: 30, impressions: 500 },
    ]);
  });

  it("isole les sites entre eux", async () => {
    const a = await mkSite();
    const b = await db.prisma.site.create({ data: { name: "Autre", domain: "autre.com", scopeValue: "autre.com" } });
    await visit(a.id, "GPTBot", "/a", 200, 1);
    const dto = (await (await get(b.id)).json()) as BotsDto;
    expect(dto.hasData).toBe(false);
  });
});
