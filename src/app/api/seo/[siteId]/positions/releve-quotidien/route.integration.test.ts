import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Route du relevé quotidien optionnel, contre une vraie base SQLite temporaire. Aucun appel DataForSEO (jamais de client). */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-daily-route-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoRankDailyTask.deleteMany();
  await p.seoRankDailySettings.deleteMany();
  await p.seoSiteAlertSettings.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
});

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const URL_ = "http://localhost/api/seo/x/positions/releve-quotidien";
const get = (siteId: string) => route.GET(new Request(URL_), ctx(siteId));
const put = (siteId: string, body: unknown) => route.PUT(new Request(URL_, { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(siteId));
const rows = () => db.prisma.seoRankDailySettings.count();

async function seed(id = "siteA", prioritaires = 3, extra: Record<string, unknown> = {}) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr", ...extra } });
  for (let i = 0; i < prioritaires; i++) {
    await db.prisma.seoKeyword.create({ data: { id: `${id}-k${i}`, siteId: id, seoSiteId: id, siteDomain: `${id}.com`, query: `mot ${id} ${i}`, status: "TRACKED", tags: JSON.stringify(["prioritaire"]) } });
  }
}

describe("/api/seo/[siteId]/positions/releve-quotidien", () => {
  it("GET sans ligne : désactivé par défaut, devis fourni, rien n'est créé, no-store", async () => {
    await seed();
    const res = await get("siteA");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { status } = await res.json();
    expect(status.settings.enabled).toBe(false);
    expect(status.settings.monthlyCapUsd).toBe(2);
    expect(status.quote.keywords).toBe(3);
    expect(status.quote.maxMonthlyUsd).toBeCloseTo(1.188, 4);
    expect(Array.isArray(status.quote.lines)).toBe(true);
    expect(await rows()).toBe(0);
  });

  it("404 : site inconnu (GET et PUT)", async () => {
    expect((await get("inconnu")).status).toBe(404);
    expect((await put("inconnu", { enabled: false })).status).toBe(404);
  });

  it("activation sans confirmation : 409 confirmation_required avec le devis actuel, rien d'enregistré", async () => {
    await seed();
    const res = await put("siteA", { enabled: true });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("confirmation_required");
    expect(body.error).toMatch(/Confirmez/);
    expect(body.quote.maxMonthlyUsd).toBeCloseTo(1.188, 4);
    expect(await rows()).toBe(0);
  });

  it("confirmation correcte : 200, option active avec devis confirmé", async () => {
    await seed();
    const res = await put("siteA", { enabled: true, confirmedQuoteUsd: 1.188 });
    expect(res.status).toBe(200);
    const { status } = await res.json();
    expect(status.settings.enabled).toBe(true);
    expect(status.settings.acceptedQuoteUsd).toBeCloseTo(1.188, 4);
    expect((await get("siteA").then((r) => r.json())).status.settings.enabled).toBe(true);
  });

  it("devis périmé : 409 quote_changed avec le nouveau devis, option inchangée", async () => {
    await seed();
    const res = await put("siteA", { enabled: true, confirmedQuoteUsd: 0.5 });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("quote_changed");
    expect(body.quote.maxMonthlyUsd).toBeCloseTo(1.188, 4);
    expect(await rows()).toBe(0);
  });

  it("aucun mot-clé prioritaire : 409 no_priority_keywords", async () => {
    await seed("siteA", 0);
    const res = await put("siteA", { enabled: true, confirmedQuoteUsd: 0 });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("no_priority_keywords");
  });

  it("désactivation libre, sans confirmation", async () => {
    await seed();
    await put("siteA", { enabled: true, confirmedQuoteUsd: 1.188 });
    const res = await put("siteA", { enabled: false });
    expect(res.status).toBe(200);
    const { status } = await res.json();
    expect(status.settings.enabled).toBe(false);
    expect(status.settings.acceptedQuoteUsd).toBeNull();
  });

  it("plafond hors bornes, champ inconnu, types invalides, JSON illisible : 400", async () => {
    await seed();
    for (const body of [{ monthlyCapUsd: 0.01 }, { monthlyCapUsd: 51 }, { monthlyCapUsd: "2" }, { enabled: "oui" }, { enabled: true, pirate: 1 }, "pas du json"]) {
      const res = await put("siteA", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect(await rows()).toBe(0);
  });

  it("corps trop gros : refusé", async () => {
    await seed();
    const res = await put("siteA", { enabled: false, x: "a".repeat(20_000) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("site archivé : activation refusée en 409, désactivation acceptée", async () => {
    await seed("siteA", 3, { archivedAt: new Date() });
    const res = await put("siteA", { enabled: true, confirmedQuoteUsd: 1.188 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/archivé/);
    expect((await put("siteA", { enabled: false })).status).toBe(200);
  });

  it("isolation : activer un site ne change ni ne montre l'autre", async () => {
    await seed("siteA", 3);
    await seed("siteB", 1);
    await put("siteA", { enabled: true, confirmedQuoteUsd: 1.188 });
    const b = (await get("siteB").then((r) => r.json())).status;
    expect(b.settings.enabled).toBe(false);
    expect(b.quote.keywords).toBe(1);
    expect(b.siteId).toBe("siteB");
    // Le devis de A ne vaut pas pour B.
    const res = await put("siteB", { enabled: true, confirmedQuoteUsd: 1.188 });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("quote_changed");
    expect(await db.prisma.seoRankDailySettings.count({ where: { siteId: "siteB" } })).toBe(0);
  });
});
