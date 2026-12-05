import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Route de planification contre une VRAIE base SQLite temporaire ; `fetch` interdit. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  delete process.env.OPENROUTER_API_KEY;
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-aivis-sched-route-"));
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
  await db.prisma.seoAiVisibilitySchedule.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const get = (siteId: string) => route.GET(new Request("http://localhost/x"), ctx(siteId));
const put = (siteId: string, body: unknown) =>
  route.PUT(new Request("http://localhost/x", { method: "PUT", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(siteId));

describe("GET / PUT planification", () => {
  it("GET : 404 site inconnu ; défaut sans ligne créée", async () => {
    expect((await get("nope")).status).toBe(404);
    const s = await mkSite();
    const res = await get(s.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.schedule).toMatchObject({ exists: false, frequency: "none", maxCostUsd: null });
    expect(body).toHaveProperty("remainingUsd");
    expect(await db.prisma.seoAiVisibilitySchedule.count()).toBe(0);
  });

  it("PUT : enregistre puis GET relit", async () => {
    const s = await mkSite();
    const res = await put(s.id, { frequency: "monthly", day: 10, maxCostUsd: 3 });
    expect(res.status).toBe(200);
    const saved = (await res.json()).schedule;
    expect(saved).toMatchObject({ frequency: "monthly", day: 10, maxCostUsd: 3, exists: true });
    expect(saved.nextRunAt).toBeTruthy();
    expect((await (await get(s.id)).json()).schedule.nextRunAt).toBe(saved.nextRunAt);
  });

  it("PUT : 400 sans coût maximal, jour hors bornes, JSON invalide ; rien n'est écrit", async () => {
    const s = await mkSite();
    const noCost = await put(s.id, { frequency: "weekly", day: 1, maxCostUsd: null });
    expect(noCost.status).toBe(400);
    expect((await noCost.json()).error).toMatch(/coût maximal/);
    expect((await put(s.id, { frequency: "weekly", day: 9, maxCostUsd: 1 })).status).toBe(400);
    expect((await put(s.id, "{pas du json")).status).toBe(400);
    expect(await db.prisma.seoAiVisibilitySchedule.count()).toBe(0);
  });

  it("PUT : 404 site inconnu, 409 site_archived", async () => {
    expect((await put("nope", { frequency: "none" })).status).toBe(404);
    const s = await mkSite({ archivedAt: new Date() });
    const res = await put(s.id, { frequency: "none" });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("site_archived");
  });
});
