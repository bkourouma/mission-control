import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DataForSeoClient } from "@/lib/dataforseo/client";
import { createFakeDataForSeo, type FakeDataForSeo } from "@/lib/seo/rank-collect-testkit";

/** Routes du top 10 d'un mot-clé, contre une vraie base SQLite temporaire et le faux serveur DataForSEO (aucun appel réel). */

const holder: { client: DataForSeoClient | null } = { client: null };
vi.mock("@/lib/seo/rank-client", () => ({ getRankClient: () => holder.client }));

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let fake: FakeDataForSeo;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10-route-"));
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
  await p.serpCheck.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoSerpTop10Settings.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
  fake = createFakeDataForSeo();
  holder.client = createDataForSeoClient({ transport: fake.transport, ledger: createPrismaSpendLedger(db.prisma as never) });
});

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const URL_ = "http://localhost/api/seo/x/positions/top10";
const get = (siteId: string, qs = "") => route.GET(new Request(`${URL_}${qs}`), ctx(siteId));
const post = (siteId: string, body: unknown) => route.POST(new Request(URL_, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(siteId));
const spendRows = () => db.prisma.dataForSeoSpend.count();

async function seedSite(id: string, extra: Record<string, unknown> = {}) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr", ...extra } });
  await db.prisma.seoKeyword.create({ data: { id: `${id}-k1`, siteId: id, seoSiteId: id, siteDomain: `${id}.com`, query: `mot ${id}`, status: "TRACKED" } });
}

describe("GET /api/seo/[siteId]/positions/top10", () => {
  it("200 : lecture du mot-clé, sans cache, sans écriture ni appel DataForSEO", async () => {
    await seedSite("siteA");
    const res = await get("siteA", "?motCleId=siteA-k1&appareil=mobile&semaines=4");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const { lecture } = await res.json();
    expect(lecture.motCle).toMatchObject({ id: "siteA-k1", requete: "mot siteA" });
    expect(lecture.semaines).toBe(4);
    expect(lecture.releves).toEqual([]);
    expect(lecture.reglage).toBe("tous");
    expect(await db.prisma.seoSerpTop10Settings.count()).toBe(0);
    expect(fake.calls).toEqual({ taskPost: 0, tasksReady: 0, taskGet: 0 });
  });

  it("400 : motCleId absent ou vide, appareil ou semaines invalides", async () => {
    await seedSite("siteA");
    for (const qs of ["", "?motCleId=", "?motCleId=siteA-k1&appareil=tablet", "?motCleId=siteA-k1&semaines=0", "?motCleId=siteA-k1&semaines=27", "?motCleId=siteA-k1&semaines=2.5", "?motCleId=siteA-k1&semaines=abc"]) {
      const res = await get("siteA", qs);
      expect(res.status, qs).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("404 : mot-clé inconnu, mot-clé d'un autre site, site inconnu", async () => {
    await seedSite("siteA");
    await seedSite("siteB");
    const inconnu = await get("siteA", "?motCleId=nope");
    expect(inconnu.status).toBe(404);
    expect((await inconnu.json()).error).toBe("Mot-clé introuvable.");
    const autre = await get("siteA", "?motCleId=siteB-k1");
    expect(autre.status).toBe(404);
    expect((await autre.json()).error).toBe("Mot-clé introuvable.");
    expect((await get("fantome", "?motCleId=siteA-k1")).status).toBe(404);
  });
});

describe("POST /api/seo/[siteId]/positions/top10", () => {
  it("sans confirmation : statut « devis », rien envoyé, aucune dépense ni journal", async () => {
    await seedSite("siteA");
    const res = await post("siteA", { motCleId: "siteA-k1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.statut).toBe("devis");
    expect(body.devis.appareils).toEqual(["desktop", "mobile"]);
    expect(body.devis.taches).toBe(2);
    expect(body.devis.coutTotalUsd).toBeGreaterThan(0);
    expect(fake.calls.taskPost).toBe(0);
    expect(await spendRows()).toBe(0);
  });

  it("mauvaise confirmation : devis, rien envoyé", async () => {
    await seedSite("siteA");
    const devis = (await (await post("siteA", { motCleId: "siteA-k1" })).json()).devis;
    const res = await post("siteA", { motCleId: "siteA-k1", confirmeUsd: devis.coutTotalUsd + 1 });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.statut).toBe("devis");
    expect(body.message).toContain("ne correspond pas au devis");
    expect(fake.calls.taskPost).toBe(0);
    expect(await spendRows()).toBe(0);
  });

  it("confirmation exacte : lancement via le client simulé, deux appareils par défaut", async () => {
    await seedSite("siteA");
    const devis = (await (await post("siteA", { motCleId: "siteA-k1" })).json()).devis;
    const res = await post("siteA", { motCleId: "siteA-k1", confirmeUsd: devis.coutTotalUsd });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.statut).toBe("lance");
    expect(body.reponse.launched).toBe(true);
    expect(fake.calls.taskPost).toBeGreaterThanOrEqual(1);
    const envoyes = fake.postBodies.flat();
    expect(envoyes).toHaveLength(2);
    expect(envoyes.map((b) => b.device).sort()).toEqual(["desktop", "mobile"]);
  });

  it("un seul appareil demandé : un seul envoi", async () => {
    await seedSite("siteA");
    const devis = (await (await post("siteA", { motCleId: "siteA-k1", appareils: ["mobile"] })).json()).devis;
    expect(devis.taches).toBe(1);
    const body = await (await post("siteA", { motCleId: "siteA-k1", appareils: ["mobile"], confirmeUsd: devis.coutTotalUsd })).json();
    expect(body.statut).toBe("lance");
    expect(fake.postBodies.flat().map((b) => b.device)).toEqual(["mobile"]);
  });

  it("plafond mensuel atteint : refusé, rien envoyé", async () => {
    await seedSite("siteA");
    const now = new Date();
    await db.prisma.dataForSeoSpend.create({ data: { month: now.toISOString().slice(0, 7), createdAt: now, service: "serp_task_post", costUsd: 1000, taskId: null } });
    const body = await (await post("siteA", { motCleId: "siteA-k1", confirmeUsd: 0.012 })).json();
    expect(body.statut).toBe("refuse");
    expect(body.message).toMatch(/^Aucun relevé possible/);
    expect(fake.calls.taskPost).toBe(0);
  });

  it("400 : corps invalide, champ inconnu, appareils invalides ou en double, confirmation négative", async () => {
    await seedSite("siteA");
    const k = "siteA-k1";
    const bad: unknown[] = [
      "pas du json",
      {},
      { motCleId: "" },
      { motCleId: 12 },
      { motCleId: k, extra: 1 },
      { motCleId: k, appareils: [] },
      { motCleId: k, appareils: ["tablet"] },
      { motCleId: k, appareils: ["desktop", "desktop"] },
      { motCleId: k, appareils: ["desktop", "mobile", "mobile"] },
      { motCleId: k, appareils: "desktop" },
      { motCleId: k, confirmeUsd: -1 },
      { motCleId: k, confirmeUsd: "0.01" },
      { motCleId: k, confirmeUsd: null },
    ];
    for (const b of bad) {
      const res = await post("siteA", b);
      expect(res.status, JSON.stringify(b)).toBe(400);
    }
    expect((await post("siteA", { motCleId: k, pad: "x".repeat(20_000) })).status).toBe(400);
    expect(fake.calls.taskPost).toBe(0);
  });

  it("404 : site inconnu, mot-clé inconnu, mot-clé d'un autre site (rien envoyé)", async () => {
    await seedSite("siteA");
    await seedSite("siteB");
    expect((await post("fantome", { motCleId: "siteA-k1" })).status).toBe(404);
    expect((await post("siteA", { motCleId: "nope" })).status).toBe(404);
    const autre = await post("siteA", { motCleId: "siteB-k1", confirmeUsd: 0.012 });
    expect(autre.status).toBe(404);
    expect((await autre.json()).error).toBe("Mot-clé introuvable.");
    expect(fake.calls.taskPost).toBe(0);
    expect(await spendRows()).toBe(0);
  });

  it("409 : site archivé, rien envoyé", async () => {
    await seedSite("siteA", { archivedAt: new Date() });
    const res = await post("siteA", { motCleId: "siteA-k1", confirmeUsd: 0.012 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("Ce site est archivé : aucun relevé ne peut être lancé.");
    expect(fake.calls.taskPost).toBe(0);
  });

  it("503 sans identifiants DataForSEO (client absent)", async () => {
    await seedSite("siteA");
    holder.client = null;
    const res = await post("siteA", { motCleId: "siteA-k1" });
    expect(res.status).toBe(503);
    expect(await spendRows()).toBe(0);
  });
});
