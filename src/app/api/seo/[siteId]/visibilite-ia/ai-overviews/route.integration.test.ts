import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Route AI Overviews contre une VRAIE base SQLite temporaire ; `fetch` interdit. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-aio-route-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const get = (siteId: string) => route.GET(new Request("http://localhost/x"), { params: Promise.resolve({ siteId }) });

describe("GET /visibilite-ia/ai-overviews", () => {
  it("404 site inconnu", async () => {
    expect((await get("nope")).status).toBe(404);
  });

  it("200 sans relevé, site archivé compris ; aucun appel réseau", async () => {
    const s = await db.prisma.site.create({ data: { name: "E", domain: "exemple.com", scopeValue: "exemple.com", archivedAt: new Date() } });
    const res = await get(s.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.summary).toMatchObject({ keywordsRead: 0, withOverview: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("200 avec un relevé récent", async () => {
    const s = await db.prisma.site.create({ data: { name: "E", domain: "exemple.com", scopeValue: "exemple.com" } });
    const k = await db.prisma.seoKeyword.create({ data: { siteId: s.id, seoSiteId: s.id, siteDomain: "exemple.com", query: "k", status: "TRACKED" } });
    const monday = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    await db.prisma.seoRankCheck.create({ data: { siteId: s.id, keywordId: k.id, device: "desktop", locationCode: 1, languageCode: "fr", weekStart: monday, features: '["ai_overview"]' } });
    const body = await (await get(s.id)).json();
    expect(body.summary).toMatchObject({ keywordsRead: 1, withOverview: 1, siteCited: 0 });
  });
});
