import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { createFakeDataForSeo, TEST_NOW, type FakeDataForSeo, type FakeDataForSeoOptions } from "@/lib/seo/rank-collect-testkit";
import type { PrismaClient } from "@/generated/prisma/client";
import { loadRankEvents } from "@/lib/seo/rank-events";
import { parseFeatureHolders, parseOwnUrls, parseRankResults, parseSerpFeatures } from "@/lib/seo/rank-types";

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
    expect(spent._sum.costUsd).toBeCloseTo(0.0264, 6);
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
    await addSpend(49.985); // reste 0,015 $ : 2 tâches (0,0066 $) tiennent, pas 4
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

  it("(15) une question en conflit n'empêche pas d'enregistrer les suivantes, et l'erreur est journalisée", async () => {
    await addSite("siteA");
    await addKeyword("k1", "siteA", "audit seo");
    await db.prisma.seoPaaQuestion.deleteMany();
    const fake = fakeServer({ serpFor: (task) => ({ paaQuestions: task.device === "desktop" ? ["Q1 ?", "Q2 ?", "Q3 ?"] : [] }) });
    await pass(fake);
    // Conflit simulé sur la deuxième question (comme une écriture concurrente qui heurte l'unicité).
    await db.prisma.$executeRawUnsafe(
      `CREATE TRIGGER paa_conflit BEFORE INSERT ON SeoPaaQuestion WHEN NEW.question = 'Q2 ?' BEGIN SELECT RAISE(ABORT, 'conflit simulé'); END`,
    );
    const erreur = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const report = await pass(fake);
      expect(report).toMatchObject({ ingested: 2, ingestErrors: 0 });
      expect(await db.prisma.seoRankCheck.count()).toBe(2);
      const questions = (await db.prisma.seoPaaQuestion.findMany({ orderBy: { question: "asc" } })).map((r) => r.question);
      expect(questions).toEqual(["Q1 ?", "Q3 ?"]);
      expect(erreur).toHaveBeenCalledTimes(1);
    } finally {
      erreur.mockRestore();
      await db.prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS paa_conflit");
      await db.prisma.seoPaaQuestion.deleteMany();
    }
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
    expect(done.spend.spentUsd).toBeCloseTo(0.0264, 6);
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

// ─────────────────────────────────────────────────────────────
// Relevé à la demande et journal des échecs
// ─────────────────────────────────────────────────────────────

const OD_NOW = new Date(TEST_NOW.getTime() + 2 * HOUR);
const events = (types?: Array<"request" | "done" | "failure">) => loadRankEvents(db.prisma as unknown as PrismaClient, { types });

/** Poste une tâche à la demande (comme le fera la route) et écrit son marqueur. */
async function postOnDemand(fake: FakeDataForSeo, keywordId: string, query: string, device: "desktop" | "mobile", locationCode: number, createdAt: Date = TEST_NOW) {
  const tag = `acc:${keywordId}:${device === "mobile" ? "m" : "d"}:${locationCode}:${WEEK}:od`;
  await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt, service: "serp_pending", costUsd: 0, taskId: tag } });
  await newClient(fake).serp.postTasks([{ keyword: query, locationCode, languageCode: "fr", device, depth: 100, tag }]);
  return tag;
}

describe("relevé à la demande (:od)", () => {
  it("un marqueur :od empêche le relevé hebdomadaire de repayer la même combinaison", async () => {
    await seedMain();
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: `acc:k1:d:2384:${WEEK}:od` } });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report).toMatchObject({ planned: 3, posted: 3 });
    expect(fake.tasks.map((t) => t.tag)).not.toContain(`acc:k1:d:2384:${WEEK}`);
    expect(fake.tasks).toHaveLength(3);
    // Le statut l'affiche comme en attente.
    const s = await rc.getCollectionStatus({ env: ENV_OK, now: TEST_NOW });
    expect(s).toMatchObject({ expected: 4, pending: 4, missing: 0 });
  });

  it("un marqueur :od n'est pas retiré parce qu'une ligne de la semaine existe", async () => {
    await seedMain();
    const fake = fakeServer();
    await pass(fake);
    await pass(fake); // 4 lignes
    fake.setReady(false);
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: `acc:k1:d:2384:${WEEK}:od` } });
    await pass(fake);
    expect((await markers()).map((m) => m.taskId)).toEqual([`acc:k1:d:2384:${WEEK}:od`]);
    expect(await rc.countOnDemandPending(undefined, TEST_NOW)).toBe(1);
  });

  it("ingestion : met à jour la ligne de la semaine (même ligne, nouveau relevé), retire le marqueur, écrit « done »", async () => {
    await seedMain();
    const fake = fakeServer({
      datetimeFor: (t) => (t.tag?.endsWith(":od") ? "2026-10-21 12:00:00 +00:00" : "2026-10-21 10:00:00 +00:00"),
      rankFor: (t) => (t.tag?.endsWith(":od") ? 1 : 3),
    });
    await pass(fake);
    await pass(fake);
    const before = (await checks()).find((r) => r.keywordId === "k1" && r.device === "desktop")!;
    expect(before.position).toBe(3);

    const tag = await postOnDemand(fake, "k1", "audit seo", "desktop", 2384);
    expect(await rc.countOnDemandPending(undefined, TEST_NOW)).toBe(1);
    const taskPostsBefore = fake.calls.taskPost;
    const res = await rc.ingestPending({ client: newClient(fake, OD_NOW), now: OD_NOW });
    expect(res).toEqual({ ingested: 1, ingestErrors: 0 });

    const rows = await checks();
    expect(rows).toHaveLength(4);
    const after = rows.find((r) => r.keywordId === "k1" && r.device === "desktop")!;
    expect(after.id).toBe(before.id);
    expect(after.position).toBe(1);
    expect(after.checkedAt).toEqual(new Date("2026-10-21T12:00:00Z"));
    expect(after.taskId).not.toBe(before.taskId);
    expect(await markers()).toHaveLength(0);
    expect(await rc.countOnDemandPending(undefined, TEST_NOW)).toBe(0);
    expect(fake.calls.taskPost).toBe(taskPostsBefore);

    const done = await events(["done"]);
    expect(done).toHaveLength(1);
    expect(done[0]).toMatchObject({ type: "done", siteId: "siteA", tag, checkedAt: "2026-10-21T12:00:00.000Z", at: OD_NOW.toISOString() });
    expect(await events(["failure"])).toHaveLength(0);
  });

  it("lecture en échec : événement « ingest », marqueur conservé, état « avec un échec », puis la reprise efface l'échec", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    fake.setReady(true);
    fake.failNextGet(1);
    const r1 = await pass(fake);
    expect(r1).toMatchObject({ ingested: 3, ingestErrors: 1 });
    expect(await markers()).toHaveLength(1);
    const failures = await events(["failure"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ type: "failure", source: "ingest", siteId: "siteA", onDemand: false });
    expect(failures[0]!.type === "failure" && failures[0]!.tag).toMatch(/^acc:k\d:[dm]:\d+:2026-10-19$/);
    const s = await rc.getCollectionStatus({ env: ENV_OK, now: TEST_NOW, siteId: "siteA" });
    expect(s.state).toBe("collecting");
    expect(s.lastFailure).toMatchObject({ at: TEST_NOW.toISOString() });
    expect(s.message).toMatch(/^Relevé en cours avec un échec : 3 position\(s\) collectée\(s\) sur 4\. Dernier échec : DataForSEO est injoignable/);
    expect(s.message).toMatch(/Nouvelle tentative automatique\.$/);
    expect(s.message).not.toMatch(/fake-task|coupure réseau/);
    // Reprise : le relevé est refait, l'échec n'est plus ouvert.
    await pass(fake);
    const s2 = await rc.getCollectionStatus({ env: ENV_OK, now: TEST_NOW, siteId: "siteA" });
    expect(s2).toMatchObject({ state: "up_to_date", lastFailure: null });
  });

  it("lecture de la liste en échec : échec global visible dans l'état de chaque site, message lisible, plus ouvert après 2 h", async () => {
    await seedMain();
    const fake = fakeServer();
    const broken: FakeDataForSeo = {
      ...fake,
      transport: async (req) => {
        if (req.path === "/serp/google/organic/tasks_ready") throw new Error("coupure réseau");
        return fake.transport(req);
      },
    };
    const r = await rc.ingestPending({ client: newClient(broken), now: TEST_NOW });
    expect(r.ingestErrors).toBe(1);
    const failures = await events(["failure"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ siteId: null, tag: null, source: "list" });
    const row = await db.prisma.dataForSeoSpend.findFirstOrThrow({ where: { service: "serp_event" } });
    expect(row.taskId!.startsWith("failure|-|")).toBe(true);

    for (const siteId of ["siteA", undefined]) {
      const s = await rc.getCollectionStatus({ env: ENV_OK, now: TEST_NOW, siteId });
      expect(s.lastFailure).toMatchObject({ at: TEST_NOW.toISOString() });
      expect(s.state).toBe("collecting");
      expect(s.message).not.toMatch(/coupure réseau|undefined|null/);
    }
    const later = new Date(TEST_NOW.getTime() + 3 * HOUR);
    expect((await rc.getCollectionStatus({ env: ENV_OK, now: later, siteId: "siteA" })).lastFailure).toBeNull();
  });

  it("lecture en échec d'un relevé à la demande : événement onDemand, marqueur conservé, dédoublonné au passage suivant", async () => {
    await seedMain();
    const fake = fakeServer();
    await pass(fake);
    await pass(fake);
    const tag = await postOnDemand(fake, "k2", "agence web", "mobile", 2250);
    fake.failNextGet(2);
    const r1 = await rc.ingestPending({ client: newClient(fake, OD_NOW), now: OD_NOW });
    expect(r1).toMatchObject({ ingested: 0, ingestErrors: 1 });
    const later = new Date(OD_NOW.getTime() + 5 * 60_000);
    const r2 = await rc.ingestPending({ client: newClient(fake, later), now: later });
    expect(r2).toMatchObject({ ingested: 0, ingestErrors: 1 });
    expect((await markers()).map((m) => m.taskId)).toEqual([tag]);
    const failures = await events(["failure"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ source: "ingest", onDemand: true, siteId: "siteA", tag });
    // Un échec à la demande ne pollue pas l'état hebdomadaire.
    expect((await rc.getCollectionStatus({ env: ENV_OK, now: OD_NOW })).lastFailure).toBeNull();
  });

  it("marqueur périmé : événement « expired » (hebdomadaire et à la demande), puis marqueur retiré", async () => {
    await seedMain();
    const old = new Date(TEST_NOW.getTime() - 25 * HOUR);
    await db.prisma.dataForSeoSpend.createMany({
      data: [
        { month: "2026-10", createdAt: old, service: "serp_pending", costUsd: 0, taskId: `acc:k1:d:2384:${WEEK}` },
        { month: "2026-10", createdAt: old, service: "serp_pending", costUsd: 0, taskId: `acc:k2:m:2250:${WEEK}:od` },
        { month: "2026-10", createdAt: old, service: "serp_pending", costUsd: 0, taskId: "etiquette illisible" },
      ],
    });
    const fake = fakeServer();
    fake.setReady(false);
    await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    expect(await markers()).toHaveLength(0);
    const failures = await events(["failure"]);
    expect(failures).toHaveLength(2);
    const od = failures.find((f) => f.type === "failure" && f.onDemand);
    const weekly = failures.find((f) => f.type === "failure" && !f.onDemand);
    expect(od).toMatchObject({ source: "expired", siteId: "siteA", tag: `acc:k2:m:2250:${WEEK}:od`, message: "Le relevé à la demande n'est pas revenu de DataForSEO au bout de 24 h." });
    expect(weekly).toMatchObject({ source: "expired", siteId: "siteA", message: "Le relevé n'est pas revenu de DataForSEO au bout de 24 h ; il sera redemandé." });
  });

  it("ingestPending ne poste rien et ne dépense rien ; sans client : message, aucun appel", async () => {
    await seedMain();
    await addSpend(50); // plafond atteint : la collecte complète serait en pause, l'ingestion reste possible
    const fake = fakeServer();
    const res = await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    expect(res).toMatchObject({ ingested: 0, ingestErrors: 0 });
    expect(fake.calls.taskPost).toBe(0);
    expect(fake.tasks).toHaveLength(0);
    const none = await rc.ingestPending({ client: null });
    expect(none.error).toContain("DATAFORSEO_LOGIN");
    expect(fake.calls).toEqual({ taskPost: 0, tasksReady: 1, taskGet: 0 });
  });

  it("countOnDemandPending : seuls les marqueurs :od non périmés", async () => {
    expect(await rc.countOnDemandPending(undefined, TEST_NOW)).toBe(0);
    const now = TEST_NOW;
    await db.prisma.dataForSeoSpend.createMany({
      data: [
        { month: "2026-10", createdAt: now, service: "serp_pending", costUsd: 0, taskId: `acc:k1:d:2384:${WEEK}:od` },
        { month: "2026-10", createdAt: now, service: "serp_pending", costUsd: 0, taskId: `acc:k1:m:2384:${WEEK}` },
        { month: "2026-10", createdAt: new Date(now.getTime() - 25 * HOUR), service: "serp_pending", costUsd: 0, taskId: `acc:k2:d:2250:${WEEK}:od` },
        { month: "2026-10", createdAt: now, service: "serp_event", costUsd: 0, taskId: "done|-|x:od" },
      ],
    });
    expect(await rc.countOnDemandPending(undefined, TEST_NOW)).toBe(1);
  });

  it("refus individuel à l'envoi : événement « post » par tâche refusée, dédoublonné, sans identifiant", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.rejectKeyword("audit seo");
    await pass(fake);
    await pass(fake, new Date(TEST_NOW.getTime() + HOUR));
    const failures = await events(["failure"]);
    expect(failures.every((f) => f.type === "failure" && f.source === "post" && f.siteId === "siteA" && !f.onDemand)).toBe(true);
    expect(failures.map((f) => (f.type === "failure" ? f.tag : null)).sort()).toEqual([`acc:k1:d:2384:${WEEK}`, `acc:k1:m:2384:${WEEK}`]);
  });
});

// ─────────────────────────────────────────────────────────────
// Suivi par ville
// ─────────────────────────────────────────────────────────────

describe("suivi par ville", () => {
  it("un mot-clé avec le lieu d'une ville : la tâche postée et le relevé portent ce lieu, les autres gardent le pays du site", async () => {
    const CITY_CODE = 1010646; // lieu d'une ville du pays du site (valeur de test)
    await addSite("siteVille");
    await addKeyword("k1", "siteVille", "agence web", { locationCode: CITY_CODE, locationLabel: "Abidjan, Côte d'Ivoire" });
    await addKeyword("k2", "siteVille", "audit seo");
    const fake = fakeServer();
    await pass(fake);

    const body = fake.postBodies[0]!;
    expect(body.map((b) => [b.keyword, b.device, b.location_code, b.se_domain, b.tag])).toEqual([
      ["agence web", "desktop", CITY_CODE, "google.ci", `acc:k1:d:${CITY_CODE}:${WEEK}`],
      ["agence web", "mobile", CITY_CODE, "google.ci", `acc:k1:m:${CITY_CODE}:${WEEK}`],
      ["audit seo", "desktop", 2384, "google.ci", `acc:k2:d:2384:${WEEK}`],
      ["audit seo", "mobile", 2384, "google.ci", `acc:k2:m:2384:${WEEK}`],
    ]);
    expect(body.every((b) => b.resolve_goto_urls === true && b.resolve_poisoned_results === true)).toBe(true);
    expect(fake.tasks.filter((t) => t.keyword === "agence web").every((t) => t.locationCode === CITY_CODE)).toBe(true);

    expect(await pass(fake)).toMatchObject({ ingested: 4, ingestErrors: 0 });
    const rows = await checks();
    expect(rows.filter((r) => r.keywordId === "k1").map((r) => [r.device, r.locationCode, r.siteId])).toEqual([
      ["desktop", CITY_CODE, "siteVille"],
      ["mobile", CITY_CODE, "siteVille"],
    ]);
    expect(rows.filter((r) => r.keywordId === "k2").map((r) => r.locationCode)).toEqual([2384, 2384]);
  });
});

// ─────────────────────────────────────────────────────────────
// Changement de page classée
// ─────────────────────────────────────────────────────────────

describe("changement de page classée", () => {
  it("deux semaines d'ingestion avec des URL différentes : le changement est daté de la 2e semaine ; même URL : rien", async () => {
    await addSite("siteP");
    await addKeyword("k1", "siteP", "audit seo");
    let semaine = 1;
    const fake = fakeServer({
      rankFor: () => 1,
      serpFor: (t) => {
        const url = semaine === 1 ? (t.device === "desktop" ? "https://www.exemple.com/a" : "https://www.exemple.com/m") : t.device === "desktop" ? "https://exemple.com/b/" : "https://exemple.com/m/";
        return { results: [{ domain: "www.exemple.com", url }] };
      },
    });
    await pass(fake);
    await pass(fake);
    expect(await db.prisma.rankedPageChange.count()).toBe(0);

    semaine = 2;
    const lundi2 = new Date("2026-10-26T09:00:00Z");
    await pass(fake, lundi2);
    await pass(fake, lundi2);
    const rows = await db.prisma.rankedPageChange.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ siteId: "siteP", motCleId: "k1", appareil: "desktop", codeLieu: 2384, date: "2026-10-26", pageAvant: "https://www.exemple.com/a", pageApres: "https://exemple.com/b/" });
  });
});

// ─────────────────────────────────────────────────────────────
// Code DataForSEO 40102 (« No Search Results »)
// ─────────────────────────────────────────────────────────────

describe("code DataForSEO 40102 (No Search Results)", () => {
  it("ingéré comme SERP vide sans items organiques, marqueur retiré sans boucler 24 h", async () => {
    await addSite("site40102");
    await addKeyword("k1", "site40102", "requete introuvable xyz");
    const fake = fakeServer();
    await pass(fake);
    expect(await markers()).toHaveLength(2);

    const transport40102: typeof fake.transport = async (req) => {
      const m = /^\/serp\/google\/organic\/task_get\/advanced\/(.+)$/.exec(req.path);
      if (req.method === "GET" && m) {
        const task = fake.tasks.find((t) => t.id === decodeURIComponent(m[1]!));
        if (task) task.read = true;
        return {
          status: 200,
          json: {
            version: "0.1",
            status_code: 20000,
            status_message: "Ok.",
            tasks: [
              {
                id: task?.id ?? m[1],
                status_code: 40102,
                status_message: "No Search Results.",
                cost: 0,
                data: { keyword: task?.keyword ?? "", location_code: task?.locationCode ?? 2384, language_code: task?.languageCode ?? "fr", device: task?.device ?? "desktop" },
                result: null,
              },
            ],
          },
        };
      }
      return fake.transport(req);
    };
    const client40102 = createDataForSeoClient({
      transport: transport40102,
      ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike),
      now: () => TEST_NOW,
    });

    const r1 = await rc.collectRanks({ client: client40102, now: TEST_NOW, cooldown: new Map() });
    expect(r1).toMatchObject({ ingested: 2, ingestErrors: 0, posted: 0 });
    expect(await markers()).toHaveLength(0);
    const saved = await checks();
    expect(saved).toHaveLength(2);
    expect(saved.every((r) => r.position === null && r.url === null && r.results === "[]")).toBe(true);

    // Passage suivant : aucune replanification ni boucle.
    const r2 = await rc.collectRanks({ client: client40102, now: new Date(TEST_NOW.getTime() + HOUR), cooldown: new Map() });
    expect(r2).toMatchObject({ ingested: 0, ingestErrors: 0, planned: 0, posted: 0 });
  });

  it("url google.com/goto sur un item organique : jamais stockée dans SeoRankCheck.url", async () => {
    await addSite("siteGoto");
    await addKeyword("k1", "siteGoto", "audit seo");
    const fake = fakeServer({
      rankFor: () => 1,
      serpFor: () => ({
        results: [{ domain: "www.exemple.com", url: "https://www.google.com/goto?url=https://www.exemple.com/page" }],
      }),
    });
    await pass(fake);
    expect(await pass(fake)).toMatchObject({ ingested: 2, ingestErrors: 0 });
    const rows = await checks();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.position === 1 && r.url === null)).toBe(true);
    expect(rows.every((r) => !r.results.includes("google.com/goto"))).toBe(true);
    const serps = await db.prisma.serpCheck.findMany();
    expect(serps.every((s) => !s.results.includes("google.com/goto"))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────
// PR-2 : statuts OK/ERREUR/SUSPECT, non-écrasement, ownUrls & confirmation :cf bornée
// ─────────────────────────────────────────────────────────────

describe("PR-2 : statuts explicites, non-écrasement et confirmation :cf automatique bornée", () => {
  const MIN = 60_000;
  const PREV_WEEK = "2026-10-12";
  const PREV_CHECKED_AT = new Date("2026-10-14T10:00:00Z");

  async function seedPrevOk(siteId: string, keywordId: string, device: "desktop" | "mobile", position: number, locationCode = 2384) {
    await db.prisma.seoRankCheck.create({
      data: {
        siteId,
        keywordId,
        device,
        locationCode,
        languageCode: "fr",
        weekStart: PREV_WEEK,
        checkedAt: PREV_CHECKED_AT,
        position,
        url: "https://www.exemple.com/page",
        results: JSON.stringify([[position, "exemple.com", "https://www.exemple.com/page"]]),
        status: "OK",
        confirmStatus: "NONE",
      },
    });
  }

  it("(1) ingestPending persiste atomiquement confirmStatus = PENDING (zéro perte entre onDemandTick et collectRanks) et countOnDemandPending compte aussi :cf", async () => {
    await addSite("siteAtom");
    await addKeyword("k1", "siteAtom", "logiciel syndic");
    await seedPrevOk("siteAtom", "k1", "desktop", 3);
    await seedPrevOk("siteAtom", "k1", "mobile", 5);

    const fake = fakeServer({ rankFor: () => null });
    await pass(fake, TEST_NOW); // poste les 2 tâches hebdo
    expect(await markers()).toHaveLength(2);

    // Ingestion via ingestPending (comme onDemandTick toutes les 60 s) : ne poste rien mais persiste SUSPECT + PENDING atomiquement !
    const res = await rc.ingestPending({ client: newClient(fake, TEST_NOW), now: TEST_NOW });
    expect(res).toEqual({ ingested: 2, ingestErrors: 0 });
    expect(await markers()).toHaveLength(0);

    const rows = await checks();
    const cur = rows.filter((r) => r.weekStart === WEEK);
    expect(cur).toHaveLength(2);
    expect(cur.every((r) => r.status === "SUSPECT" && r.statusReason === "sudden_drop" && r.confirmStatus === "PENDING")).toBe(true);

    // 25 min plus tard : un seul des deux appareils est confirmé (l'autre attend son résultat), et countOnDemandPending le compte !
    const t25 = new Date(TEST_NOW.getTime() + 25 * MIN);
    fake.setReady(false);
    const r2 = await pass(fake, t25);
    expect(r2.confirmationsPosted).toBe(1);
    expect(r2.confirmationsCapped).toBe(0);
    expect(await rc.countOnDemandPending(undefined, t25)).toBe(1);
  });

  it("(2) non-écrasement : une page illisible n'écrase jamais une ligne OK de la semaine ; une chute relevée à la demande la remplace et attend sa confirmation", async () => {
    await addSite("siteProt");
    await addKeyword("k1", "siteProt", "audit seo");
    await seedPrevOk("siteProt", "k1", "desktop", 3);

    // Relevé OK déjà présent cette semaine
    await db.prisma.seoRankCheck.create({
      data: {
        siteId: "siteProt",
        keywordId: "k1",
        device: "desktop",
        locationCode: 2384,
        languageCode: "fr",
        weekStart: WEEK,
        checkedAt: TEST_NOW,
        position: 2,
        url: "https://www.exemple.com/ok",
        results: JSON.stringify([[2, "exemple.com", "https://www.exemple.com/ok"]]),
        status: "OK",
        confirmStatus: "NONE",
      },
    });

    // Cas A : une ingestion dégradée (SERP vide -> ERREUR) arrive pour la même semaine -> ligne OK intacte !
    const fakeErr = fakeServer({ serpFor: () => ({ exactResults: true, results: [] }) });
    await postOnDemand(fakeErr, "k1", "audit seo", "desktop", 2384, TEST_NOW);
    await rc.ingestPending({ client: newClient(fakeErr, OD_NOW), now: OD_NOW });
    const afterErr = await db.prisma.seoRankCheck.findUniqueOrThrow({
      where: { keywordId_device_locationCode_weekStart: { keywordId: "k1", device: "desktop", locationCode: 2384, weekStart: WEEK } },
    });
    expect(afterErr).toMatchObject({ status: "OK", position: 2, url: "https://www.exemple.com/ok" });
    expect(await markers()).toHaveLength(0);

    // Cas B : une ingestion SUSPECT (chute Top 2 -> null) arrive pour la même semaine -> le relevé demandé exprès compte, en attente de confirmation
    const fakeSuspect = fakeServer({ rankFor: () => null });
    await postOnDemand(fakeSuspect, "k1", "audit seo", "desktop", 2384, OD_NOW);
    await rc.ingestPending({ client: newClient(fakeSuspect, OD_NOW), now: OD_NOW });
    const afterSuspect = await db.prisma.seoRankCheck.findUniqueOrThrow({
      where: { keywordId_device_locationCode_weekStart: { keywordId: "k1", device: "desktop", locationCode: 2384, weekStart: WEEK } },
    });
    expect(afterSuspect).toMatchObject({ status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING", position: null });
    expect(await markers()).toHaveLength(0);
  });

  it("(3) délai minimal 20 min : aucun :cf avant 20 min, envoi exactement dès 20 min", async () => {
    await addSite("siteDelay");
    await addKeyword("k1", "siteDelay", "audit seo");
    await seedPrevOk("siteDelay", "k1", "desktop", 4);

    // Crée directement la ligne SUSPECT / PENDING à TEST_NOW (et un relevé OK mobile pour éviter le plan hebdo)
    await db.prisma.seoRankCheck.createMany({
      data: [
        { siteId: "siteDelay", keywordId: "k1", device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: null, status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING", results: '[[1,"a.com"]]' },
        { siteId: "siteDelay", keywordId: "k1", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: 4, status: "OK", confirmStatus: "NONE", results: '[[4,"exemple.com"]]' },
      ],
    });

    const fake = fakeServer();
    fake.setReady(false);
    // À +19 min : trop tôt -> 0 envoi, reste PENDING
    const rEarly = await pass(fake, new Date(TEST_NOW.getTime() + 19 * MIN));
    expect(rEarly.confirmationsPosted).toBe(0);
    expect(fake.calls.taskPost).toBe(0);

    // À +20 min : envoyé avec tag `:cf` !
    const rDue = await pass(fake, new Date(TEST_NOW.getTime() + 20 * MIN));
    expect(rDue.confirmationsPosted).toBe(1);
    expect(fake.calls.taskPost).toBe(1);
    expect(fake.tasks[0]!.tag).toBe(`acc:k1:d:2384:${WEEK}:cf`);
  });

  it("(4) plafond hebdo par site et réserve budgétaire 5 USD sur le cap 50 USD : UNCONFIRMED_CAP, zéro dépense", async () => {
    // 4a. Plafond hebdo par site : 10 mots-clés suivis -> maxConfirmPerSiteWeek(10) = 2
    await addSite("siteCap");
    for (let i = 1; i <= 10; i++) {
      await addKeyword(`kc${i}`, "siteCap", `requete ${i}`);
      await db.prisma.seoRankCheck.createMany({
        data: [
          { siteId: "siteCap", keywordId: `kc${i}`, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: i <= 4 ? null : 5, status: i <= 4 ? "SUSPECT" : "OK", statusReason: i <= 4 ? "sudden_drop" : null, confirmStatus: i <= 4 ? "PENDING" : "NONE", results: '[[1,"a.com"]]' },
          { siteId: "siteCap", keywordId: `kc${i}`, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: 5, status: "OK", confirmStatus: "NONE", results: '[[5,"exemple.com"]]' },
        ],
      });
    }
    const fakeSiteCap = fakeServer();
    fakeSiteCap.setReady(false);
    const t25 = new Date(TEST_NOW.getTime() + 25 * MIN);
    const rSite = await pass(fakeSiteCap, t25);
    expect(rSite.confirmationsPosted).toBe(2);
    expect(rSite.confirmationsCapped).toBe(2);
    expect(fakeSiteCap.tasks).toHaveLength(2);
    const cappedRows = await db.prisma.seoRankCheck.findMany({ where: { siteId: "siteCap", confirmStatus: "UNCONFIRMED_CAP" } });
    expect(cappedRows).toHaveLength(2);

    // 4b. Réserve budgétaire 5 USD sur cap 50 USD : dépense 45.00 $ (reste exactement 5.00 $) -> 5.00 - 0.0066 < 5 -> 0 dépense !
    await db.prisma.seoRankCheck.deleteMany();
    await db.prisma.dataForSeoSpend.deleteMany();
    await addSpend(45.0);
    await db.prisma.seoRankCheck.createMany({
      data: [
        { siteId: "siteCap", keywordId: "kc1", device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: null, status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING", results: '[[1,"a.com"]]' },
        { siteId: "siteCap", keywordId: "kc1", device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: 5, status: "OK", confirmStatus: "NONE", results: '[[5,"exemple.com"]]' },
      ],
    });
    for (let i = 2; i <= 10; i++) {
      await db.prisma.seoRankCheck.createMany({
        data: [
          { siteId: "siteCap", keywordId: `kc${i}`, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: 5, status: "OK", confirmStatus: "NONE", results: '[[5,"exemple.com"]]' },
          { siteId: "siteCap", keywordId: `kc${i}`, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: 5, status: "OK", confirmStatus: "NONE", results: '[[5,"exemple.com"]]' },
        ],
      });
    }
    const fakeReserve = fakeServer();
    const rReserve = await pass(fakeReserve, t25);
    expect(rReserve.confirmationsPosted).toBe(0);
    expect(rReserve.confirmationsCapped).toBe(1);
    expect(fakeReserve.calls.taskPost).toBe(0);
    const kc1 = await db.prisma.seoRankCheck.findUniqueOrThrow({
      where: { keywordId_device_locationCode_weekStart: { keywordId: "kc1", device: "desktop", locationCode: 2384, weekStart: WEEK } },
    });
    expect(kc1).toMatchObject({ status: "SUSPECT", confirmStatus: "UNCONFIRMED_CAP" });
    const totalSpent = await db.prisma.dataForSeoSpend.aggregate({ _sum: { costUsd: true } });
    expect(totalSpent._sum.costUsd).toBeCloseTo(45.0, 6);
  });

  it("(5) convergence :cf : rang retrouvé -> OK/CONFIRMED, null sain -> OK(confirmed_null)/CONFIRMED, encore dégradé -> ligne SUSPECT gardée, EXPIRED, sans boucle", async () => {
    await addSite("siteConv");
    for (let i = 1; i <= 15; i++) {
      await addKeyword(`kv${i}`, "siteConv", `mot ${i}`);
      await db.prisma.seoRankCheck.createMany({
        data: [
          {
            siteId: "siteConv",
            keywordId: `kv${i}`,
            device: "desktop",
            locationCode: 2384,
            languageCode: "fr",
            weekStart: WEEK,
            checkedAt: TEST_NOW,
            position: i <= 3 ? null : 5,
            status: i <= 3 ? "SUSPECT" : "OK",
            statusReason: i <= 3 ? "sudden_drop" : null,
            confirmStatus: i <= 3 ? "PENDING" : "NONE",
            results: '[[1,"a.com"]]',
          },
          { siteId: "siteConv", keywordId: `kv${i}`, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: TEST_NOW, position: 5, status: "OK", confirmStatus: "NONE", results: '[[5,"exemple.com"]]' },
        ],
      });
    }

    const fake = fakeServer({
      datetimeFor: () => "2026-10-21 10:30:00 +00:00",
      serpFor: (t) => {
        if (t.keyword === "mot 1") {
          // Rang retrouvé avec multi-URLs propres
          return {
            results: [
              { domain: "rival.org", url: "https://rival.org/" },
              { domain: "www.exemple.com", url: "https://www.exemple.com/principal" },
              { domain: "blog.exemple.com", url: "https://blog.exemple.com/guide" },
            ],
          };
        }
        if (t.keyword === "mot 2") {
          // Vrai null sain (100 organiques sans le site)
          return { results: [] };
        }
        // mot 3 : encore dégradé (2 items seulement -> ERREUR)
        return { exactResults: true, results: [{ domain: "a.org", url: "https://a.org/" }, { domain: "b.org", url: "https://b.org/" }] };
      },
    });

    const t25 = new Date(TEST_NOW.getTime() + 25 * MIN);
    const rPost = await pass(fake, t25);
    expect(rPost.confirmationsPosted).toBe(3);

    const t30 = new Date(TEST_NOW.getTime() + 30 * MIN);
    const rIngest = await pass(fake, t30);
    expect(rIngest.ingested).toBe(3);
    expect(rIngest.confirmationsPosted).toBe(0);

    const kv1 = await db.prisma.seoRankCheck.findUniqueOrThrow({ where: { keywordId_device_locationCode_weekStart: { keywordId: "kv1", device: "desktop", locationCode: 2384, weekStart: WEEK } } });
    const kv2 = await db.prisma.seoRankCheck.findUniqueOrThrow({ where: { keywordId_device_locationCode_weekStart: { keywordId: "kv2", device: "desktop", locationCode: 2384, weekStart: WEEK } } });
    const kv3 = await db.prisma.seoRankCheck.findUniqueOrThrow({ where: { keywordId_device_locationCode_weekStart: { keywordId: "kv3", device: "desktop", locationCode: 2384, weekStart: WEEK } } });

    expect(kv1).toMatchObject({ status: "OK", statusReason: null, confirmStatus: "CONFIRMED", position: 2, url: "https://www.exemple.com/principal", organicCount: 100 });
    expect(kv1.confirmedAt).toEqual(t30);
    expect(parseOwnUrls(kv1.ownUrls)).toEqual([
      [2, "https://www.exemple.com/principal"],
      [3, "https://blog.exemple.com/guide"],
    ]);

    expect(kv2).toMatchObject({ status: "OK", statusReason: "confirmed_null", confirmStatus: "CONFIRMED", position: null, url: null, organicCount: 100 });
    expect(kv2.confirmedAt).toEqual(t30);

    expect(kv3).toMatchObject({ status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "EXPIRED", confirmedAt: null });

    // Passage 1 h plus tard : ZÉRO 2e relance, aucune boucle !
    const taskPostsBefore = fake.calls.taskPost;
    const rLater = await pass(fake, new Date(TEST_NOW.getTime() + 90 * MIN));
    expect(rLater.confirmationsPosted).toBe(0);
    expect(fake.calls.taskPost).toBe(taskPostsBefore);
  });

  it("(6) expiration 24 h d'un marqueur :cf : passe confirmStatus de PENDING à EXPIRED (jamais CONFIRMED)", async () => {
    await addSite("siteExp");
    await addKeyword("k1", "siteExp", "audit seo");
    await db.prisma.seoRankCheck.create({
      data: {
        siteId: "siteExp",
        keywordId: "k1",
        device: "desktop",
        locationCode: 2384,
        languageCode: "fr",
        weekStart: WEEK,
        checkedAt: TEST_NOW,
        position: null,
        status: "SUSPECT",
        statusReason: "sudden_drop",
        confirmStatus: "PENDING",
        results: '[[1,"a.com"]]',
      },
    });
    const oldMarkerAt = new Date(TEST_NOW.getTime() - 25 * HOUR);
    await db.prisma.dataForSeoSpend.create({
      data: { month: "2026-10", createdAt: oldMarkerAt, service: "serp_pending", costUsd: 0, taskId: `acc:k1:d:2384:${WEEK}:cf` },
    });

    const fake = fakeServer();
    fake.setReady(false);
    await rc.ingestPending({ client: newClient(fake, TEST_NOW), now: TEST_NOW });
    expect(await markers()).toHaveLength(0);

    const row = await db.prisma.seoRankCheck.findUniqueOrThrow({
      where: { keywordId_device_locationCode_weekStart: { keywordId: "k1", device: "desktop", locationCode: 2384, weekStart: WEEK } },
    });
    expect(row).toMatchObject({ status: "SUSPECT", confirmStatus: "EXPIRED", confirmedAt: null });
  });

  it("(7) effet salve en base : 3 mots-clés passant simultanément à null promeuvent aussi les premiers du lot en SUSPECT (burst_drop, PENDING)", async () => {
    await addSite("siteBurst");
    for (let i = 1; i <= 5; i++) {
      await addKeyword(`kb${i}`, "siteBurst", `mot salve ${i}`);
      // Semaine précédente : positions 30..34 (hors top 20 donc pas sudden_drop individuel !)
      await seedPrevOk("siteBurst", `kb${i}`, "desktop", 29 + i);
      await seedPrevOk("siteBurst", `kb${i}`, "mobile", 29 + i);
    }

    const fake = fakeServer({
      rankFor: (t) => (t.device === "desktop" && ["mot salve 1", "mot salve 2", "mot salve 3"].includes(t.keyword) ? null : 30),
    });
    await pass(fake, TEST_NOW);
    await pass(fake, TEST_NOW);

    const curDesktop = await db.prisma.seoRankCheck.findMany({
      where: { siteId: "siteBurst", device: "desktop", weekStart: WEEK },
      orderBy: { keywordId: "asc" },
    });
    expect(curDesktop.slice(0, 3).every((r) => r.status === "SUSPECT" && r.statusReason === "burst_drop" && r.confirmStatus === "PENDING")).toBe(true);
    expect(curDesktop.slice(3).every((r) => r.status === "OK" && r.confirmStatus === "NONE")).toBe(true);
  });
});
