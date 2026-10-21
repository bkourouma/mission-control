import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Routes GET /api/seo/[siteId]/audit/speed et /page contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let summaryRoute: typeof import("./route");
let pageRoute: typeof import("./page/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-speedroutes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  summaryRoute = await import("./route");
  pageRoute = await import("./page/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.pageSpeedMeasure.deleteMany();
  await db.prisma.site.deleteMany();
});

const get = (path: string) => new NextRequest(`http://localhost/api/seo${path}`);
const ctx = <T>(siteId: string) => ({ params: Promise.resolve({ siteId }) }) as unknown as T;
const mkSite = () => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
const today = new Date().toISOString().slice(0, 10);

describe("GET /audit/speed", () => {
  it("200 avec la synthèse, sans la clé PageSpeed, en no-store", async () => {
    const secret = "AIzaSy-SECRET-ROUTE-KEY";
    const previous = process.env.PAGESPEED_API_KEY;
    process.env.PAGESPEED_API_KEY = secret;
    try {
      const site = await mkSite();
      await db.prisma.pageSpeedMeasure.create({ data: { siteId: site.id, url: "https://exemple.com/", device: "MOBILE", date: today, labScore: 92 } });
      const res = await summaryRoute.GET(get(`/${site.id}/audit/speed`), ctx<Parameters<typeof summaryRoute.GET>[1]>(site.id));
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const text = await res.text();
      expect(text).not.toContain(secret);
      const body = JSON.parse(text);
      expect(body.overview.home.mobile.lab.score).toBe(92);
      expect(body.keyState.configured).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.PAGESPEED_API_KEY;
      else process.env.PAGESPEED_API_KEY = previous;
    }
  });

  it("404 « Site introuvable. » pour un site inconnu", async () => {
    const res = await summaryRoute.GET(get("/zzz/audit/speed"), ctx<Parameters<typeof summaryRoute.GET>[1]>("zzz"));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Site introuvable.");
  });
});

describe("GET /audit/speed/page", () => {
  const call = (siteId: string, query: string) =>
    pageRoute.GET(get(`/${siteId}/audit/speed/page${query}`), ctx<Parameters<typeof pageRoute.GET>[1]>(siteId));
  const q = (params: Record<string, string>) => `?${new URLSearchParams(params).toString()}`;

  it("200 : historique des deux appareils, sans détail si aucun appareil", async () => {
    const site = await mkSite();
    await db.prisma.pageSpeedMeasure.create({ data: { siteId: site.id, url: "https://exemple.com/a", device: "MOBILE", date: today, labScore: 70 } });
    await db.prisma.pageSpeedMeasure.create({ data: { siteId: site.id, url: "https://exemple.com/a", device: "DESKTOP", date: today, labScore: 90 } });
    const res = await call(site.id, q({ url: "https://exemple.com/a" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.history.MOBILE).toHaveLength(1);
    expect(body.history.DESKTOP).toHaveLength(1);
    expect(body.detail).toBeNull();
  });

  it("200 : appareil demandé, avec détail du jour (ou le plus récent)", async () => {
    const site = await mkSite();
    await db.prisma.pageSpeedMeasure.create({ data: { siteId: site.id, url: "https://exemple.com/a", device: "MOBILE", date: today, labScore: 70 } });
    await db.prisma.pageSpeedMeasure.create({ data: { siteId: site.id, url: "https://exemple.com/a", device: "DESKTOP", date: today, labScore: 90 } });
    const res = await call(site.id, q({ url: "https://exemple.com/a#frag", device: "DESKTOP", date: today, days: "30" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body.history)).toEqual(["DESKTOP"]);
    expect(body.detail.lab.score).toBe(90);
    const older = await (await call(site.id, q({ url: "https://exemple.com/a", device: "MOBILE", date: "2020-01-01" }))).json();
    expect(older.detail.date).toBe(today);
  });

  it("400 en français sans url, avec une url invalide, un appareil, une date ou des jours invalides", async () => {
    const site = await mkSite();
    const sans = await call(site.id, "");
    expect(sans.status).toBe(400);
    expect((await sans.json()).error).toBe("L'adresse de la page (url) est obligatoire.");
    expect((await call(site.id, q({ url: "pas une url" }))).status).toBe(400);
    const dev = await call(site.id, q({ url: "https://exemple.com/", device: "TABLETTE" }));
    expect(dev.status).toBe(400);
    expect((await dev.json()).error).toBe("L'appareil doit être MOBILE ou DESKTOP.");
    expect((await call(site.id, q({ url: "https://exemple.com/", date: "hier" }))).status).toBe(400);
    expect((await call(site.id, q({ url: "https://exemple.com/", days: "400" }))).status).toBe(400);
  });

  it("404 « Site introuvable. » pour un site inconnu", async () => {
    const res = await call("zzz", q({ url: "https://exemple.com/" }));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Site introuvable.");
  });
});
