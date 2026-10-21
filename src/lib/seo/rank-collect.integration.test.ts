import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { createFakeDataForSeo, TEST_NOW, type FakeDataForSeo, type FakeDataForSeoOptions } from "@/lib/seo/rank-collect-testkit";
import { parseFeatureHolders, parseRankResults, parseSerpFeatures } from "@/lib/seo/rank-types";

/**
 * Collecte hebdomadaire des positions contre une VRAIE base SQLite temporaire (migrations réelles), le VRAI client DataForSEO
 * et un faux serveur DataForSEO (aucun réseau). Chaque appel à `collectRanks` ci-dessous est un « passage » du worker : aucun
 * état mémoire n'est conservé d'un passage à l'autre, hormis le refroidissement quand le test le passe explicitement.
 */

let dir: string;
let db: typeof import("@/lib/db");
let rc: typeof import("@/lib/seo/rank-collect");

const WEEK = "2026-10-19";
const HOUR = 3_600_000;
const ENV_OK = { DATAFORSEO_LOGIN: "login-test", DATAFORSEO_PASSWORD: "mdp-test" };

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankcollect-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  rc = await import("@/lib/seo/rank-collect");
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
});

// ─────────────────────────────────────────────────────────────
// Données
// ─────────────────────────────────────────────────────────────

async function addSite(id: string, extra: Record<string, unknown> = {}) {
  return db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr", ...extra } });
}

async function addKeyword(id: string, siteId: string, query: string, extra: Record<string, unknown> = {}) {
  return db.prisma.seoKeyword.create({
    data: { id, siteId, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, Number(id.replace(/\D/g, "")) || 0)), ...extra },
  });
}

/** Site principal : 2 mots-clés suivis (dont un avec son propre lieu) + 1 proposé = 4 tâches attendues. */
async function seedMain() {
  await addSite("siteA", { createdAt: new Date("2026-01-01T00:00:00Z") });
  await addKeyword("k1", "siteA", "audit seo");
  await addKeyword("k2", "siteA", "agence web", { locationCode: 2250, languageCode: "fr" });
  await addKeyword("k3", "siteA", "mot proposé", { status: "PROPOSED" });
}

/** Cas écartés du plan : site archivé, site en purge, pays inconnu. */
async function seedExcluded() {
  await addSite("siteArch", { archivedAt: new Date("2026-09-01T00:00:00Z"), createdAt: new Date("2026-01-02T00:00:00Z") });
  await addKeyword("k4", "siteArch", "mot archivé");
  await addSite("sitePurge", { createdAt: new Date("2026-01-03T00:00:00Z") });
  await db.prisma.seoSyncRun.create({ data: { siteId: "sitePurge", source: "GSC", kind: "BACKFILL", status: "RUNNING", attempts: 0 } });
  await addKeyword("k5", "sitePurge", "mot en purge");
  await addSite("siteZz", { country: "zz", createdAt: new Date("2026-01-04T00:00:00Z") });
  await addKeyword("k6", "siteZz", "mot sans pays");
}

function newClient(fake: FakeDataForSeo, now: Date = TEST_NOW) {
  return createDataForSeoClient({
    transport: fake.transport,
    ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike),
    now: () => now,
  });
}

/** Un passage du worker : client neuf, aucun état mémoire (le refroidissement est celui que le test fournit). */
function pass(fake: FakeDataForSeo, now: Date = TEST_NOW, extra: Record<string, unknown> = {}) {
  return rc.collectRanks({ client: newClient(fake, now), now, cooldown: new Map(), ...extra });
}

const markers = () => db.prisma.dataForSeoSpend.findMany({ where: { service: "serp_pending" } });
const checks = () => db.prisma.seoRankCheck.findMany({ orderBy: [{ keywordId: "asc" }, { device: "asc" }, { weekStart: "asc" }] });
const addSpend = (costUsd: number) =>
  db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd, taskId: null } });
const fakeServer = (opts?: FakeDataForSeoOptions) => createFakeDataForSeo(opts);

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

describe("collectRanks", () => {
  it("(1) sans client : not_configured et aucun appel", async () => {
    await seedMain();
    const fake = fakeServer();
    const report = await rc.collectRanks({ client: null, now: TEST_NOW });
    expect(report.state).toBe("not_configured");
    expect(report.weekStart).toBe(WEEK);
    expect(report.error).toContain("DATAFORSEO_LOGIN");
    expect(fake.calls).toEqual({ taskPost: 0, tasksReady: 0, taskGet: 0 });
    expect(await markers()).toHaveLength(0);
  });

  it("(2) plan : seuls les mots-clés suivis de sites actifs, lieu du mot-clé prioritaire, file standard top 100", async () => {
    await seedMain();
    await seedExcluded();
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report).toMatchObject({ state: "ok", planned: 4, posted: 4, uncertain: 0, failed: 0, skippedNoLocation: 1, ingested: 0, capReached: false });
    expect(fake.calls.taskPost).toBe(1);

    const body = fake.postBodies[0]!;
    expect(body).toHaveLength(4);
    expect(body.map((b) => b.tag)).toEqual([
      `acc:k1:d:2384:${WEEK}`,
      `acc:k1:m:2384:${WEEK}`,
      `acc:k2:d:2250:${WEEK}`,
      `acc:k2:m:2250:${WEEK}`,
    ]);
    expect(body.every((b) => b.depth === 100 && b.priority === 1)).toBe(true);
    expect(body.map((b) => [b.keyword, b.device, b.os, b.location_code, b.language_code])).toEqual([
      ["audit seo", "desktop", "windows", 2384, "fr"],
      ["audit seo", "mobile", "android", 2384, "fr"],
      ["agence web", "desktop", "windows", 2250, "fr"],
      ["agence web", "mobile", "android", 2250, "fr"],
    ]);
    // Marqueurs : un par tâche postée, coût nul, mois UTC ; la dépense ne les compte pas ; rien dans SeoRankCheck.
    const m = await markers();
    expect(m.map((x) => x.taskId).sort()).toEqual(body.map((b) => b.tag as string).sort());
    expect(m.every((x) => x.costUsd === 0 && x.month === "2026-10")).toBe(true);
    expect(await checks()).toHaveLength(0);
    const spent = await db.prisma.dataForSeoSpend.aggregate({ _sum: { costUsd: true } });
    expect(spent._sum.costUsd).toBeCloseTo(0.024, 6);
  });

  it("(2b) maxTasks coupe le plan dans l'ordre stable", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake, TEST_NOW, { maxTasks: 3 });
    expect(report.planned).toBe(3);
    expect(fake.tasks.map((t) => t.tag)).toEqual([`acc:k1:d:2384:${WEEK}`, `acc:k1:m:2384:${WEEK}`, `acc:k2:d:2250:${WEEK}`]);
  });

  it("(3) ingestion : une ligne par combinaison, tous les champs", async () => {
    await seedMain();
    const fake = fakeServer();
    await pass(fake);
    const report = await pass(fake);
    expect(report).toMatchObject({ ingested: 4, ingestErrors: 0, planned: 0, posted: 0 });
    const rows = await checks();
    expect(rows).toHaveLength(4);
    const byKey = new Map(rows.map((r) => [`${r.keywordId}:${r.device}`, r]));
    for (const [key, position] of [["k1:desktop", 3], ["k1:mobile", 5], ["k2:desktop", 3], ["k2:mobile", 5]] as const) {
      const r = byKey.get(key)!;
      expect(r).toMatchObject({
        siteId: "siteA",
        position,
        url: "https://www.exemple.com/page",
        source: "dataforseo",
        languageCode: "fr",
        weekStart: WEEK,
      });
      expect(r.checkedAt).toEqual(new Date("2026-10-21T10:00:00Z"));
      expect(parseSerpFeatures(r.features)).toEqual(["ai_overview", "people_also_ask"]);
      expect(parseSerpFeatures(r.ownFeatures)).toEqual(["people_also_ask"]);
      expect(parseFeatureHolders(r.featureHolders)).toEqual({ ai_overview: ["source.example.org"], people_also_ask: ["exemple.com"] });
      const results = parseRankResults(r.results);
      expect(results).toHaveLength(100);
      expect(results.filter((x) => x[2] !== undefined)).toHaveLength(10);
      expect(results[position - 1]![1]).toBe("exemple.com");
      expect(fake.tasks.map((t) => t.id)).toContain(r.taskId);
    }
    expect(byKey.get("k1:desktop")!.locationCode).toBe(2384);
    expect(byKey.get("k2:desktop")!.locationCode).toBe(2250);
    expect(await markers()).toHaveLength(0);
  });

  it("(3b) mot-clé non classé : position et URL nulles", async () => {
    await seedMain();
    const fake = fakeServer({ rankFor: () => null });
    await pass(fake);
    await pass(fake);
    const rows = await checks();
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.position === null && r.url === null)).toBe(true);
    expect(rows.every((r) => parseRankResults(r.results).length === 100)).toBe(true);
  });

  it("(4) idempotence dans la semaine ; nouvelle semaine -> nouvelles tâches", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    expect(fake.tasks).toHaveLength(4);
    // Avant ingestion : les marqueurs empêchent de reposter.
    const again = await pass(fake);
    expect(again).toMatchObject({ planned: 0, posted: 0 });
    expect(fake.tasks).toHaveLength(4);
    fake.setReady(true);
    await pass(fake);
    expect(await checks()).toHaveLength(4);
    // Après ingestion : les relevés empêchent de reposter, aucune ligne en double.
    const third = await pass(fake);
    expect(third).toMatchObject({ planned: 0, posted: 0, ingested: 0 });
    expect(fake.calls.taskPost).toBe(1);
    expect(await checks()).toHaveLength(4);
    // Lundi suivant : nouvelle semaine.
    const nextMonday = new Date("2026-10-26T09:00:00Z");
    const w2 = await pass(fake, nextMonday);
    expect(w2).toMatchObject({ weekStart: "2026-10-26", planned: 4, posted: 4 });
    await pass(fake, nextMonday);
    const rows = await checks();
    expect(rows).toHaveLength(8);
    expect(rows.filter((r) => r.weekStart === "2026-10-26")).toHaveLength(4);
    expect(rows.filter((r) => r.weekStart === WEEK)).toHaveLength(4);
  });

  it("(5) reprise après redémarrage : tâches postées sans ingestion, process neuf -> rien reposté, tout ingéré", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.setReady(false);
    const first = await pass(fake);
    expect(first.posted).toBe(4);
    expect(await checks()).toHaveLength(0);
    // « Redémarrage » : nouveau client, nouvelle carte de refroidissement, mêmes données en base.
    fake.setReady(true);
    const second = await pass(fake);
    expect(second).toMatchObject({ posted: 0, planned: 0, ingested: 4, state: "ok" });
    expect(fake.calls.taskPost).toBe(1);
    expect(fake.tasks).toHaveLength(4);
    expect(await checks()).toHaveLength(4);
    expect(await markers()).toHaveLength(0);
  });

  it("(5b) une lecture qui échoue : comptée, la tâche est reprise au passage suivant", async () => {
    await seedMain();
    const fake = fakeServer();
    await pass(fake);
    fake.failNextGet(1);
    const r1 = await pass(fake);
    expect(r1).toMatchObject({ ingested: 3, ingestErrors: 1 });
    expect(await markers()).toHaveLength(1);
    const r2 = await pass(fake);
    expect(r2).toMatchObject({ ingested: 1, ingestErrors: 0, posted: 0 });
    expect(await checks()).toHaveLength(4);
    expect(await markers()).toHaveLength(0);
  });

  it("(6) panne réseau ambiguë à l'envoi : tâches créées côté serveur, retrouvées par leur étiquette sans re-pose", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.loseNextPostResponses(1);
    const first = await pass(fake);
    expect(first).toMatchObject({ posted: 0, uncertain: 4, state: "ok" });
    expect(first.error).toBeTruthy();
    expect(first.error).not.toMatch(/coupure|fake-task/);
    expect(fake.tasks).toHaveLength(4);
    expect(await markers()).toHaveLength(4);
    const second = await pass(fake);
    expect(second).toMatchObject({ ingested: 4, posted: 0, planned: 0 });
    expect(fake.calls.taskPost).toBe(1);
    expect(fake.tasks).toHaveLength(4);
    expect(await checks()).toHaveLength(4);
    expect(await markers()).toHaveLength(0);
  });

  it("(7) plafond : envoi partiel puis pause ; ingestion toujours possible ; plafond atteint d'emblée -> aucun task_post", async () => {
    await seedMain();
    await addSpend(49.985); // reste 0,015 $ : 2 tâches (0,006 $) tiennent, pas 4
    const fake = fakeServer();
    const first = await pass(fake);
    expect(first).toMatchObject({ state: "paused", capReached: true, posted: 2 });
    expect(fake.tasks).toHaveLength(2);
    expect(await markers()).toHaveLength(2); // les 2 postées seulement, les 2 non envoyées sont libérées
    // Plafond désormais dépassé : l'ingestion des tâches payées continue, sans nouvel envoi.
    await addSpend(1);
    const second = await pass(fake);
    expect(second).toMatchObject({ state: "paused", ingested: 2, posted: 0 });
    expect(fake.calls.taskPost).toBe(1);
    expect(await checks()).toHaveLength(2);
    expect(await markers()).toHaveLength(0);
  });

  it("(7b) plafond atteint d'emblée : zéro appel task_post", async () => {
    await seedMain();
    await addSpend(50);
    const fake = fakeServer();
    const report = await pass(fake);
    expect(report).toMatchObject({ state: "paused", capReached: true, posted: 0 });
    expect(fake.calls.taskPost).toBe(0);
    expect(await markers()).toHaveLength(0);
  });

  it("(7c) marge inférieure au prix d'une tâche : le client refuse, les marqueurs sont retirés", async () => {
    await seedMain();
    await addSpend(49.995);
    const fake = fakeServer();
    const report = await pass(fake);
    expect(report).toMatchObject({ state: "paused", capReached: true, posted: 0 });
    expect(fake.calls.taskPost).toBe(0);
    expect(await markers()).toHaveLength(0);
  });

  it("(8) refus individuel : pas de boucle (refroidissement 6 h), puis nouvelle tentative après le délai", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.rejectKeyword("audit seo");
    const cooldown = new Map<string, number>();
    const r1 = await pass(fake, TEST_NOW, { cooldown });
    expect(r1).toMatchObject({ posted: 2, failed: 2, planned: 4 });
    expect(await markers()).toHaveLength(2); // les refusées n'ont pas de marqueur
    const r2 = await pass(fake, new Date(TEST_NOW.getTime() + HOUR), { cooldown });
    expect(r2).toMatchObject({ planned: 0, posted: 0, failed: 0 });
    expect(fake.calls.taskPost).toBe(1);
    const r3 = await pass(fake, new Date(TEST_NOW.getTime() + 7 * HOUR), { cooldown });
    expect(r3).toMatchObject({ planned: 2, failed: 2 });
    expect(fake.calls.taskPost).toBe(2);
  });

  it("(9) marqueur de plus de 24 h : perdu, la combinaison est replanifiée", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    expect(await markers()).toHaveLength(4);
    const dayAfter = new Date(TEST_NOW.getTime() + 25 * HOUR); // jeudi, même semaine
    const report = await pass(fake, dayAfter);
    expect(report).toMatchObject({ weekStart: WEEK, planned: 4, posted: 4 });
    expect(fake.calls.taskPost).toBe(2);
    expect(await markers()).toHaveLength(4);
  });

  it("(9b) marqueur dont la combinaison a déjà un relevé : retiré", async () => {
    await seedMain();
    await db.prisma.seoRankCheck.create({
      data: { siteId: "siteA", keywordId: "k1", device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: WEEK, source: "dataforseo", taskId: "ancienne" },
    });
    await db.prisma.dataForSeoSpend.createMany({
      data: [
        { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: `acc:k1:d:2384:${WEEK}` },
        { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: "étiquette illisible" },
      ],
    });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report.planned).toBe(3); // k1 desktop déjà relevé
    expect((await markers()).map((m) => m.taskId)).not.toContain(`acc:k1:d:2384:${WEEK}`);
    expect((await markers()).map((m) => m.taskId)).not.toContain("étiquette illisible");
  });

  it("étiquettes étrangères ignorées ; mot-clé supprimé : rien n'est écrit et le marqueur part", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    await db.prisma.seoKeyword.delete({ where: { id: "k2" } });
    // Une tâche étrangère (autre outil) prête chez DataForSEO : jamais lue.
    fake.tasks.push({ id: "etrangere", tag: "autre:tag", keyword: "x", locationCode: 1, languageCode: "fr", device: "desktop", depth: 100, priority: 1, read: false });
    fake.setReady(true);
    const report = await pass(fake);
    expect(report.ingested).toBe(2);
    expect(fake.tasks.find((t) => t.id === "etrangere")!.read).toBe(false);
    expect(await checks()).toHaveLength(2);
    expect(await markers()).toHaveLength(0);
  });

  it("mot-clé orphelin (site disparu) : le relevé payé est écrit avec siteId NULL, domaine mémorisé sur le mot-clé", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    await db.prisma.site.delete({ where: { id: "siteA" } });
    fake.setReady(true);
    const report = await pass(fake);
    expect(report.ingested).toBeGreaterThan(0);
    const rows = await db.prisma.seoRankCheck.findMany();
    expect(rows.length).toBe(report.ingested);
    expect(rows.every((r) => r.siteId === null)).toBe(true);
    expect(await markers()).toHaveLength(0);
  });

  it("(11) portée SUBFOLDER : premier résultat dont l'URL est dans le dossier", async () => {
    await addSite("siteSub", { scope: "SUBFOLDER", scopeValue: "exemple.com/blog" });
    await addKeyword("k1", "siteSub", "conseils");
    const fake = fakeServer({
      serpFor: () => ({
        results: [
          { domain: "concurrent.org", url: "https://concurrent.org/" },
          { domain: "exemple.com", url: "https://www.exemple.com/produits/a" },
          { domain: "x.org", url: "https://x.org/" },
          { domain: "x2.org", url: "https://x2.org/" },
          { domain: "x3.org", url: "https://x3.org/" },
          { domain: "exemple.com", url: "https://www.exemple.com/blog/article" },
        ],
      }),
    });
    await pass(fake);
    await pass(fake);
    const rows = await checks();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.position === 6 && r.url === "https://www.exemple.com/blog/article")).toBe(true);
  });
});

describe("getCollectionStatus", () => {
  const status = (extra: Record<string, unknown> = {}) => rc.getCollectionStatus({ env: ENV_OK, now: TEST_NOW, ...extra });

  it("(10) not_configured : explique quoi faire, sans lancer quoi que ce soit", async () => {
    await seedMain();
    const s = await rc.getCollectionStatus({ env: {}, now: TEST_NOW });
    expect(s).toMatchObject({ configured: false, state: "not_configured", weekStart: WEEK, expected: 4 });
    expect(s.message).toContain("DATAFORSEO_LOGIN");
    expect(s.message).toContain("DATAFORSEO_PASSWORD");
    expect(s.message).toContain(".env");
  });

  it("(10) no_keywords", async () => {
    const s = await status();
    expect(s).toMatchObject({ configured: true, state: "no_keywords", expected: 0, lastCheckedAt: null });
    await seedExcluded();
    const s2 = await status();
    expect(s2).toMatchObject({ state: "no_keywords", expected: 0, skippedNoLocation: 1 });
    expect(s2.message).toMatch(/pays est inconnu/);
  });

  it("(10) collecting puis up_to_date ; filtre par site ; dernier relevé", async () => {
    await seedMain();
    await seedExcluded();
    const fake = fakeServer();
    expect(await status()).toMatchObject({ state: "collecting", expected: 4, collected: 0, pending: 0, missing: 4, skippedNoLocation: 1 });
    fake.setReady(false);
    await pass(fake);
    const pending = await status();
    expect(pending).toMatchObject({ state: "collecting", expected: 4, collected: 0, pending: 4, missing: 0 });
    expect(pending.message).toContain("Relevé en cours");
    fake.setReady(true);
    await pass(fake);
    const done = await status();
    expect(done).toMatchObject({ state: "up_to_date", expected: 4, collected: 4, pending: 0, missing: 0, lastCheckedAt: "2026-10-21T10:00:00.000Z" });
    expect(done.spend.spentUsd).toBeCloseTo(0.024, 6);
    expect(done.spend.paused).toBe(false);
    expect(await status({ siteId: "siteA" })).toMatchObject({ state: "up_to_date", expected: 4 });
    expect(await status({ siteId: "siteZz" })).toMatchObject({ state: "no_keywords", expected: 0, skippedNoLocation: 1, lastCheckedAt: null });
    expect(await status({ siteId: "siteArch" })).toMatchObject({ state: "no_keywords", expected: 0 });
  });

  it("(10) paused : plafond atteint avec des relevés manquants", async () => {
    await seedMain();
    await addSpend(50);
    const s = await status();
    expect(s).toMatchObject({ state: "paused", missing: 4, expected: 4 });
    expect(s.spend).toMatchObject({ paused: true, capUsd: 50 });
    expect(s.message).toContain("plafond");
    // Semaine complète malgré le plafond : à jour.
    const fake = fakeServer();
    await db.prisma.dataForSeoSpend.deleteMany();
    await pass(fake);
    await pass(fake);
    await addSpend(50);
    expect((await status()).state).toBe("up_to_date");
  });
});
