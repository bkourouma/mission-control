import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { createFakeDataForSeo, TEST_NOW, type FakeDataForSeo } from "@/lib/seo/rank-collect-testkit";

/** « Relever le top 10 maintenant » contre une base SQLite temporaire et le faux serveur DataForSEO (aucun appel réel). */

let dir: string;
let db: typeof import("@/lib/db");
let rm: typeof import("@/lib/seo/serp-historique/releve-maintenant");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10-releve-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  rm = await import("@/lib/seo/serp-historique/releve-maintenant");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.seoSyncRun.deleteMany();
  await p.siteCompetitor.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
  await p.site.create({ data: { id: "siteA", name: "siteA", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
  await p.seoKeyword.create({ data: { id: "k1", siteId: "siteA", seoSiteId: "siteA", siteDomain: "exemple.com", query: "audit seo", status: "TRACKED" } });
});

const newClient = (fake: FakeDataForSeo) =>
  createDataForSeoClient({ transport: fake.transport, ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike), now: () => TEST_NOW });
const markers = () => db.prisma.dataForSeoSpend.findMany({ where: { service: "serp_pending" } });
const addSpend = (costUsd: number) => db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd, taskId: null } });
const go = (fake: FakeDataForSeo, over: Partial<Parameters<typeof rm.releverTop10Maintenant>[0]> = {}) =>
  rm.releverTop10Maintenant({ siteId: "siteA", motCleId: "k1", client: newClient(fake), now: TEST_NOW, ...over });

describe("releverTop10Maintenant", () => {
  it("sans confirmation : devis à 2 tâches (défaut = les deux appareils), rien n'est écrit ni envoyé", async () => {
    const fake = createFakeDataForSeo();
    const r = await go(fake);
    expect(r.statut).toBe("devis");
    expect(r.devis).toMatchObject({ taches: 2, coutUnitaireUsd: 0.0066, coutTotalUsd: 0.0132, appareils: ["desktop", "mobile"], motCle: "audit seo", depasseLePlafond: false });
    expect(r.message).toBe("Devis : 2 tâches (ordinateur et mobile), ≈ 0,013 $. Confirmez pour lancer.");
    expect(r.reponse).toMatchObject({ dryRun: true, tasks: 2 });
    expect(fake.calls.taskPost).toBe(0);
    expect(await markers()).toHaveLength(0);
  });

  it("devis à 1 appareil puis à 2 : tâches 1 puis 2, coût exact (appareils dédoublonnés)", async () => {
    const fake = createFakeDataForSeo();
    const un = await go(fake, { appareils: ["mobile"] });
    expect(un.devis).toMatchObject({ taches: 1, coutTotalUsd: 0.0066, appareils: ["mobile"] });
    expect(un.message).toBe("Devis : 1 tâche (mobile), ≈ 0,0066 $. Confirmez pour lancer.");
    const deux = await go(fake, { appareils: ["mobile", "desktop", "mobile"] });
    expect(deux.devis).toMatchObject({ taches: 2, coutTotalUsd: 0.0132, appareils: ["desktop", "mobile"] });
    expect(fake.calls.taskPost).toBe(0);
  });

  it("confirmation fausse : toujours un devis, aucun envoi", async () => {
    const fake = createFakeDataForSeo();
    const r = await go(fake, { confirmeUsd: 0.0066 });
    expect(r.statut).toBe("devis");
    expect(r.message).toContain("ne correspond pas au devis");
    expect(fake.calls.taskPost).toBe(0);
    expect(await markers()).toHaveLength(0);
  });

  it("confirmation juste : 2 tâches postées avec les bons appareils", async () => {
    const fake = createFakeDataForSeo();
    const r = await go(fake, { confirmeUsd: 0.0132 });
    expect(r.statut).toBe("lance");
    expect(r.reponse).toMatchObject({ launched: true, tasks: 2 });
    expect(fake.calls.taskPost).toBe(1);
    expect(fake.postBodies[0]!.map((b) => [b.keyword, b.device, b.depth])).toEqual([["audit seo", "desktop", 100], ["audit seo", "mobile", 100]]);
    expect(await markers()).toHaveLength(2);
    expect(r.devis.taches).toBe(2);
  });

  it("tolérance de 0,0005 $ sur la confirmation", async () => {
    const fake = createFakeDataForSeo();
    expect((await go(fake, { confirmeUsd: 0.0136 })).statut).toBe("lance");
  });

  it("plafond insuffisant pour 2 tâches mais 1 passe : le devis le dit, confirmer le coût des deux ne lance rien, confirmer 1 tâche lance seulement celle-là", async () => {
    await addSpend(49.99); // reste 0,01 $
    const fake = createFakeDataForSeo();
    const devis = await go(fake);
    expect(devis.statut).toBe("devis");
    expect(devis.devis).toMatchObject({ taches: 1, coutTotalUsd: 0.0066, appareils: ["desktop"], depasseLePlafond: true });
    expect(devis.message).toContain("Mobile non lancé");
    const trop = await go(fake, { confirmeUsd: 0.0132 });
    expect(trop.statut).toBe("devis");
    expect(fake.calls.taskPost).toBe(0);
    const ok = await go(fake, { confirmeUsd: 0.0066 });
    expect(ok.statut).toBe("lance");
    expect(fake.postBodies[0]!.map((b) => b.device)).toEqual(["desktop"]);
  });

  it("budget épuisé : refus, même confirmé, rien n'est envoyé", async () => {
    await addSpend(50);
    const fake = createFakeDataForSeo();
    const r = await go(fake, { confirmeUsd: 0.0132 });
    expect(r.statut).toBe("refuse");
    expect(r.devis).toMatchObject({ taches: 0, coutTotalUsd: 0, depasseLePlafond: true });
    expect(r.message).toContain("budget restant insuffisant");
    expect(fake.calls.taskPost).toBe(0);
  });

  it("plafond mensuel personnalisé (monthlyCapUsd) respecté", async () => {
    const fake = createFakeDataForSeo();
    const r = await go(fake, { monthlyCapUsd: 0.0066 });
    expect(r.devis).toMatchObject({ taches: 1, depasseLePlafond: true, capUsd: 0.0066 });
  });

  it("déjà en cours : refus sans envoi", async () => {
    await db.prisma.dataForSeoSpend.createMany({
      data: [
        { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: "acc:k1:d:2384:2026-10-19" },
        { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: "acc:k1:m:2384:2026-10-19" },
      ],
    });
    const fake = createFakeDataForSeo();
    const r = await go(fake, { confirmeUsd: 0.0132 });
    expect(r.statut).toBe("refuse");
    expect(r.message).toContain("déjà en cours");
    expect(fake.calls.taskPost).toBe(0);
  });

  it("mot-clé inconnu ou d'un autre site : refus clair (not_found), sans exception", async () => {
    await db.prisma.site.create({ data: { id: "siteB", name: "siteB", domain: "autre.com", scopeValue: "autre.com", country: "ci", language: "fr" } });
    const fake = createFakeDataForSeo();
    const inconnu = await go(fake, { motCleId: "nope", confirmeUsd: 0.0132 });
    expect(inconnu.statut).toBe("refuse");
    expect(inconnu.reponse.refused.every((x) => x.reason === "not_found")).toBe(true);
    const autre = await go(fake, { siteId: "siteB" });
    expect(autre.statut).toBe("refuse");
    expect(fake.calls.taskPost).toBe(0);
  });

  it("DataForSEO non configuré : erreur 503 remontée telle quelle ; aucun appareil : 400", async () => {
    await expect(go(createFakeDataForSeo(), { client: null })).rejects.toMatchObject({ status: 503 });
    await expect(go(createFakeDataForSeo(), { appareils: [] })).rejects.toMatchObject({ status: 400 });
  });
});
