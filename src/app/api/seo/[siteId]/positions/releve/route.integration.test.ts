import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { createFakeDataForSeo, type FakeDataForSeo } from "@/lib/seo/rank-collect-testkit";

/** Route des relevés de positions à la demande, contre une vraie base SQLite temporaire et le faux serveur DataForSEO (aucun appel réel). */

const holder: { client: DataForSeoClient | null } = { client: null };
vi.mock("@/lib/seo/rank-client", () => ({ getRankClient: () => holder.client }));

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let fake: FakeDataForSeo;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-releve-route-"));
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
  const { createDataForSeoClient } = await import("@/lib/dataforseo/client");
  const { createPrismaSpendLedger } = await import("@/lib/dataforseo/spend-prisma");
  const p = db.prisma;
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
  fake = createFakeDataForSeo();
  holder.client = createDataForSeoClient({ transport: fake.transport, ledger: createPrismaSpendLedger(db.prisma as never) });
});

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const get = (siteId: string) => route.GET(new Request("http://localhost/api/seo/x/positions/releve"), ctx(siteId));
const post = (siteId: string, body: unknown) =>
  route.POST(new Request("http://localhost/api/seo/x/positions/releve", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(siteId));

async function seed(count = 12) {
  const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const k = await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: `mot ${i}`, status: "TRACKED" } });
    ids.push(k.id);
  }
  return { site, ids };
}

describe("POST /api/seo/[siteId]/positions/releve", () => {
  it("400 : aucun mot-clé, 11 mots-clés, appareil invalide, corps illisible, types invalides", async () => {
    const { site, ids } = await seed();
    const none = await post(site.id, { keywordIds: [], device: "desktop" });
    expect(none.status).toBe(400);
    expect((await none.json()).error).toBe("Choisissez entre 1 et 10 mots-clés.");
    const eleven = await post(site.id, { keywordIds: ids.slice(0, 11), device: "desktop" });
    expect(eleven.status).toBe(400);
    expect((await eleven.json()).error).toBe("Choisissez entre 1 et 10 mots-clés.");
    expect((await post(site.id, { keywordIds: [ids[0]], device: "tablet" })).status).toBe(400);
    expect((await post(site.id, { keywordIds: [""], device: "desktop" })).status).toBe(400);
    expect((await post(site.id, { keywordIds: "k1", device: "desktop" })).status).toBe(400);
    expect((await post(site.id, { keywordIds: [ids[0]], device: "desktop", dryRun: "oui" })).status).toBe(400);
    expect((await post(site.id, "pas du json")).status).toBe(400);
    expect(fake.calls.taskPost).toBe(0);
  });

  it("404 : site inconnu", async () => {
    const res = await post("inconnu", { keywordIds: ["k1"], device: "desktop" });
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Site introuvable.");
    expect((await get("inconnu")).status).toBe(404);
  });

  it("503 sans identifiants DataForSEO (client absent), aucune écriture", async () => {
    const { site, ids } = await seed(2);
    holder.client = null;
    const res = await post(site.id, { keywordIds: [ids[0]], device: "desktop" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("DATAFORSEO_LOGIN");
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  it("200 : simulation puis demande réelle (10 mots-clés au plus), puis état", async () => {
    const { site, ids } = await seed();
    const dry = await post(site.id, { keywordIds: ids.slice(0, 3), device: "mobile", dryRun: true });
    expect(dry.status).toBe(200);
    expect(await dry.json()).toMatchObject({ dryRun: true, launched: false, runId: null, estimatedUsd: 0.0198, unitCostUsd: 0.0066 });
    expect(fake.calls.taskPost).toBe(0);

    const res = await post(site.id, { keywordIds: ids.slice(0, 10), device: "mobile" });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ dryRun: false, launched: true, estimatedUsd: 0.066, refused: [] });
    expect(body.accepted).toHaveLength(10);
    expect(fake.calls.taskPost).toBe(1);
    expect(fake.postBodies[0]).toHaveLength(10);
    expect(fake.postBodies[0]!.every((b) => b.priority === 1 && b.device === "mobile")).toBe(true);

    const state = await (await get(site.id)).json();
    expect(state.runs).toHaveLength(1);
    expect(state.runs[0]).toMatchObject({ id: body.runId, device: "mobile", status: "running" });
  });
});

describe("POST : montant confirmé à l'écran", () => {
  it("409 si le devis recalculé dépasse le montant accepté (rien envoyé ni écrit), 200 sinon", async () => {
    const { site, ids } = await seed(3);
    const higher = await post(site.id, { keywordIds: ids, device: "mobile", acceptedUsd: 0.0132 });
    expect(higher.status).toBe(409);
    expect((await higher.json()).error).toContain("Le devis a changé");
    expect(fake.calls.taskPost).toBe(0);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
    const ok = await post(site.id, { keywordIds: ids, device: "mobile", acceptedUsd: 0.0198 });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ launched: true });
    expect(fake.calls.taskPost).toBe(1);
  });
});

describe("GET /api/seo/[siteId]/positions/releve", () => {
  it("structure RelevesState, sans cache", async () => {
    const { site, ids } = await seed(3);
    const res = await get(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["budget", "configured", "keywords", "runs", "unitCostUsd", "weekly"]);
    expect(body).toMatchObject({ configured: false, unitCostUsd: 0.0066, runs: [] });
    expect(body.budget).toMatchObject({ capUsd: 50, spentUsd: 0, remainingUsd: 50, paused: false });
    expect(body.keywords).toHaveLength(3);
    expect(body.keywords[0]).toEqual({ id: ids[0], query: "mot 0", hasPlace: true, lastCheckedAt: { desktop: null, mobile: null } });
    expect(Object.keys(body.weekly).sort()).toEqual(["collected", "expected", "failures", "lastCheckedAt", "message", "missing", "pending", "status", "weekStart"]);
    expect(body.weekly.status).toBe("idle");
    expect(JSON.stringify(body)).not.toMatch(/mdp-test|Authorization/i);
  });

  it("un échec global de lecture de la liste DataForSEO apparaît sur la page de chaque site", async () => {
    const { site } = await seed(2);
    const other = await db.prisma.site.create({ data: { name: "Autre", domain: "autre.com", scopeValue: "autre.com", country: "ci", language: "fr" } });
    const { recordRankEvent } = await import("@/lib/seo/rank-events");
    await recordRankEvent(db.prisma as never, {
      type: "failure",
      siteId: null,
      at: new Date().toISOString(),
      tag: null,
      source: "list",
      message: "La liste des relevés prêts n'a pas pu être lue chez DataForSEO.",
      onDemand: false,
    });
    for (const id of [site.id, other.id]) {
      const body = await (await get(id)).json();
      expect(body.weekly.failures).toEqual([{ at: expect.any(String), query: null, message: "La liste des relevés prêts n'a pas pu être lue chez DataForSEO." }]);
    }
  });
});
