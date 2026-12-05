import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import type { UmamiClient } from "@/lib/umami";

/** Route « visites venues des assistants IA » contre une VRAIE base SQLite temporaire ; Umami simulé, `fetch` interdit. */

let current: UmamiClient | null = null;
vi.mock("@/lib/umami", async (orig) => ({ ...(await orig<typeof import("@/lib/umami")>()), sharedClient: () => current }));

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Appel réseau interdit dans ce test."); }));
  dir = mkdtempSync(join(tmpdir(), "mc-airef-route-"));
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
  current = null;
  await db.prisma.seoAiReferralDay.deleteMany();
  await db.prisma.site.deleteMany();
});

let n = 0;
const mkSite = (data: Record<string, unknown> = {}) => {
  n++;
  return db.prisma.site.create({ data: { name: `S${n}`, domain: `r${n}.com`, scopeValue: `r${n}.com`, umamiWebsiteId: `w-${n}`, ...data } });
};
const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const get = (siteId: string, q = "") => route.GET(new Request(`http://localhost/x${q}`), ctx(siteId));
const post = (siteId: string) => route.POST(new Request("http://localhost/x", { method: "POST" }), ctx(siteId));
const okClient = (): UmamiClient => ({ get: async <T,>() => [{ x: "chatgpt.com", y: 3 }, { x: "google.com", y: 50 }] as unknown as T });

describe("GET visites-ia", () => {
  it("404 site inconnu, 400 période inconnue", async () => {
    expect((await get("nope")).status).toBe(404);
    const s = await mkSite();
    expect((await get(s.id, "?jours=12")).status).toBe(400);
  });

  it("vide : DTO à zéro, liaison selon Umami", async () => {
    const s = await mkSite();
    const res = await get(s.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    let body = await res.json();
    expect(body.link).toBe("not_configured");
    expect(body.data).toMatchObject({ days: 28, total: 0, hasData: false, series: [] });
    current = okClient();
    expect((await (await get(s.id)).json()).link).toBe("linked");
    const unlinked = await mkSite({ umamiWebsiteId: null });
    body = await (await get(unlinked.id)).json();
    expect(body.link).toBe("not_linked");
  });

  it("avec données : total, parts, période 7 jours", async () => {
    const s = await mkSite();
    const today = new Date().toISOString().slice(0, 10);
    await db.prisma.seoAiReferralDay.createMany({
      data: [
        { siteId: s.id, day: today, source: "chatgpt", visits: 6 },
        { siteId: s.id, day: today, source: "claude", visits: 2 },
      ],
    });
    current = okClient();
    const body = await (await get(s.id, "?jours=7")).json();
    expect(body.data).toMatchObject({ days: 7, total: 8, hasData: true });
    expect(body.data.sources[0]).toMatchObject({ source: "chatgpt", visits: 6, sharePercent: 75 });
    expect(body.data.daily).toHaveLength(7);
  });
});

describe("POST visites-ia", () => {
  it("synchronise les derniers jours puis renvoie les données", async () => {
    const s = await mkSite();
    current = okClient();
    const res = await post(s.id);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sync).toMatchObject({ status: "ok", daysSynced: 3 });
    expect(body.data.total).toBe(9);
  });

  it("404 inconnu, 409 archivé, 409 non configuré / non relié, 502 Umami en panne", async () => {
    expect((await post("nope")).status).toBe(404);
    const archived = await mkSite({ archivedAt: new Date() });
    current = okClient();
    const r = await post(archived.id);
    expect(r.status).toBe(409);
    expect((await r.json()).code).toBe("site_archived");
    const s = await mkSite();
    current = null;
    expect((await (await post(s.id)).json()).code).toBe("umami_not_configured");
    const unlinked = await mkSite({ umamiWebsiteId: null });
    current = okClient();
    const u = await post(unlinked.id);
    expect(u.status).toBe(409);
    expect((await u.json()).code).toBe("umami_not_linked");
    current = { get: async () => { throw new HttpError(502, "Umami est injoignable."); } };
    const down = await post(s.id);
    expect(down.status).toBe(502);
    expect((await down.json()).error).toBe("Umami est injoignable.");
    expect(await db.prisma.seoAiReferralDay.count()).toBe(0);
  });
});
