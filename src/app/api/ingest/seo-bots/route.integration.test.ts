import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** POST /api/ingest/seo-bots contre une VRAIE base SQLite temporaire ; `fetch` est interdit (aucun appel réseau). */

const TOKEN = "jeton-de-test-robots";
const GPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.1; +https://openai.com/gptbot)";
const GOOGLE = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
const today = new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Appel réseau interdit dans ce test."); }));
  dir = mkdtempSync(join(tmpdir(), "mc-ingest-bots-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.INGEST_TOKEN = TOKEN;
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
  await db.prisma.site.deleteMany();
});

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const send = (body: unknown, token: string | null = TOKEN, extra: Record<string, string> = {}) =>
  route.POST(
    new Request("http://localhost/api/ingest/seo-bots", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
const entry = (over: Record<string, unknown> = {}) => ({ day: today, userAgent: GPT, path: "/tarifs", status: 200, hits: 1, ...over });
const rows = () => db.prisma.seoBotVisitDay.findMany({ orderBy: [{ bot: "asc" }, { path: "asc" }, { status: "asc" }] });

describe("protection et validation", () => {
  it("sans jeton : 401 ; jeton faux : 401", async () => {
    const site = await mkSite();
    expect((await send({ siteId: site.id, entries: [entry()] }, null)).status).toBe(401);
    expect((await send({ siteId: site.id, entries: [entry()] }, "mauvais")).status).toBe(401);
    expect(await rows()).toHaveLength(0);
  });

  it("corps trop gros : 413", async () => {
    const res = await send({ siteId: "x", entries: [entry()] }, TOKEN, { "content-length": "5000000" });
    expect(res.status).toBe(413);
  });

  it("schéma invalide : 400", async () => {
    const site = await mkSite();
    for (const body of [
      "pas du json",
      {},
      { siteId: site.id },
      { siteId: site.id, entries: [] },
      { siteId: site.id, entries: [entry({ day: "2026-02-31" })] },
      { siteId: site.id, entries: [entry({ status: 99 })] },
      { siteId: site.id, entries: [entry({ status: 600 })] },
      { siteId: site.id, entries: [entry({ hits: 0 })] },
      { siteId: site.id, entries: [entry({ hits: 1.5 })] },
      { siteId: site.id, entries: [entry({ userAgent: "x".repeat(501) })] },
      { siteId: site.id, entries: [entry({ ip: "1.2.3.4" })] },
      { siteId: site.id, extra: 1, entries: [entry()] },
      { siteId: site.id, entries: Array.from({ length: 2001 }, () => entry()) },
    ]) {
      expect((await send(body)).status, JSON.stringify(body).slice(0, 80)).toBe(400);
    }
    expect(await rows()).toHaveLength(0);
  });

  it("site inconnu ou archivé : 404", async () => {
    expect((await send({ siteId: "nope", entries: [entry()] })).status).toBe(404);
    const archived = await mkSite({ archivedAt: new Date() });
    expect((await send({ siteId: archived.id, entries: [entry()] })).status).toBe(404);
  });
});

describe("agrégation", () => {
  it("classe, normalise, agrège et incrémente au second envoi", async () => {
    const site = await mkSite();
    const body = {
      siteId: site.id,
      entries: [
        entry({ hits: 2 }),
        entry({ path: "/tarifs?utm=x#a", hits: 3 }),
        entry({ status: 404, path: "/absent" }),
        entry({ userAgent: GOOGLE, path: "/" }),
        entry({ userAgent: CHROME }),
        entry({ day: "1999-01-01" }),
        entry({ path: "pas-un-chemin" }),
        entry({ userAgent: GPT.toLowerCase(), hits: 1 }),
      ],
    };
    const res = await send(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ accepted: 5, ignored: 3, hits: 8 });
    const first = await rows();
    expect(first.map((r) => [r.bot, r.path, r.status, r.hits, r.day])).toEqual([
      ["GPTBot", "/absent", 404, 1, today],
      ["GPTBot", "/tarifs", 200, 6, today],
      ["Googlebot", "/", 200, 1, today],
    ]);
    // Second envoi : les compteurs s'additionnent (pas de reçu de lot).
    expect((await send(body)).status).toBe(200);
    const second = await rows();
    expect(second.map((r) => r.hits)).toEqual([2, 12, 2]);
    expect(second).toHaveLength(3);
  });

  it("ne stocke ni IP ni agent brut", async () => {
    const site = await mkSite();
    await send({ siteId: site.id, entries: [entry()] });
    const [row] = await rows();
    expect(Object.keys(row).sort()).toEqual(["bot", "day", "hits", "id", "path", "siteId", "status"]);
    expect(JSON.stringify(row)).not.toContain("Mozilla");
  });

  it("agent inconnu seul : rien de stocké, réponse 200 avec tout ignoré", async () => {
    const site = await mkSite();
    const res = await send({ siteId: site.id, entries: [entry({ userAgent: CHROME }), entry({ userAgent: "curl/8" })] });
    expect(await res.json()).toEqual({ accepted: 0, ignored: 2, hits: 0 });
    expect(await rows()).toHaveLength(0);
  });

  it("hits par défaut = 1", async () => {
    const site = await mkSite();
    const { hits: _h, ...noHits } = entry();
    void _h;
    await send({ siteId: site.id, entries: [noHits] });
    expect((await rows())[0].hits).toBe(1);
  });
});
