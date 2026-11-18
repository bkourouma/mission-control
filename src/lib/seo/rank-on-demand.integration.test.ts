import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { createFakeDataForSeo, TEST_NOW, type FakeDataForSeo, type FakeDataForSeoOptions } from "@/lib/seo/rank-collect-testkit";
import { loadRankEvents } from "@/lib/seo/rank-events";
import type { RankDevice } from "@/lib/seo/rank-types";

/**
 * Relevé à la demande contre une VRAIE base SQLite temporaire (migrations réelles), le VRAI client DataForSEO et le faux serveur
 * DataForSEO (aucun réseau, aucun appel réel). Chaque appel est un « passage » : aucun état mémoire entre deux appels, hormis le
 * verrou du processus (testé explicitement).
 */

let dir: string;
let db: typeof import("@/lib/db");
let od: typeof import("@/lib/seo/rank-on-demand");
let rc: typeof import("@/lib/seo/rank-collect");
let st: typeof import("@/lib/seo/rank-releve-state");

const HOUR = 3_600_000;
const WEEK = "2026-10-19";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankondemand-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  od = await import("@/lib/seo/rank-on-demand");
  rc = await import("@/lib/seo/rank-collect");
  st = await import("@/lib/seo/rank-releve-state");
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
// Données et aides
// ─────────────────────────────────────────────────────────────

async function addSite(id: string, extra: Record<string, unknown> = {}) {
  return db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr", ...extra } });
}

async function addKeyword(id: string, siteId: string, query: string, extra: Record<string, unknown> = {}) {
  return db.prisma.seoKeyword.create({
    data: { id, siteId, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, Number(id.replace(/\D/g, "")) || 0)), ...extra },
  });
}

/** Site A : trois mots-clés suivis (k1, k2, k3) en Côte d'Ivoire (lieu 2384). */
async function seedMain() {
  await addSite("siteA", { createdAt: new Date("2026-01-01T00:00:00Z") });
  await addKeyword("k1", "siteA", "audit seo");
  await addKeyword("k2", "siteA", "agence web");
  await addKeyword("k3", "siteA", "mot trois");
}

function newClient(fake: FakeDataForSeo, now: Date = TEST_NOW) {
  return createDataForSeoClient({
    transport: fake.transport,
    ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike),
    now: () => now,
  });
}

function ask(fake: FakeDataForSeo, keywordIds: string[], over: { now?: Date; device?: RankDevice; dryRun?: boolean; siteId?: string } = {}) {
  const now = over.now ?? TEST_NOW;
  return od.requestOnDemandRanks({ client: newClient(fake, now), siteId: over.siteId ?? "siteA", keywordIds, device: over.device ?? "desktop", dryRun: over.dryRun, now });
}

/** Passage d'ingestion du worker (gratuit). */
const ingest = (fake: FakeDataForSeo, now: Date = TEST_NOW) => rc.ingestPending({ client: newClient(fake, now), now });
const state = (now: Date = TEST_NOW) => st.loadRelevesState({ siteId: "siteA", now, env: { DATAFORSEO_LOGIN: "login-test", DATAFORSEO_PASSWORD: "mdp-test" } });

const markers = () => db.prisma.dataForSeoSpend.findMany({ where: { service: "serp_pending" }, orderBy: { id: "asc" } });
const checks = () => db.prisma.seoRankCheck.findMany({ orderBy: [{ keywordId: "asc" }, { device: "asc" }, { weekStart: "asc" }] });
const events = (types?: Array<"request" | "done" | "failure">) => loadRankEvents(db.prisma as never, { siteId: "siteA", types });
const addSpend = (costUsd: number) =>
  db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd, taskId: null } });
const fakeServer = (opts?: FakeDataForSeoOptions) => createFakeDataForSeo(opts);
const od1 = (k: string, device: "d" | "m" = "d") => `acc:${k}:${device}:2384:${WEEK}:od`;

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

describe("requestOnDemandRanks : erreurs métier", () => {
  it("site inconnu : 404 ; site archivé : 409 ; sans client : 503 (simulation comprise) ; trop de mots-clés : 400", async () => {
    await seedMain();
    await addSite("siteArch", { archivedAt: new Date("2026-09-01T00:00:00Z") });
    const fake = fakeServer();
    await expect(ask(fake, ["k1"], { siteId: "inconnu" })).rejects.toMatchObject({ status: 404, message: "Site introuvable." });
    await expect(ask(fake, ["k1"], { siteId: "siteArch" })).rejects.toMatchObject({ status: 409 });
    await expect(od.requestOnDemandRanks({ client: null, siteId: "siteA", keywordIds: ["k1"], device: "desktop", now: TEST_NOW })).rejects.toMatchObject({ status: 503, message: expect.stringContaining("DATAFORSEO_LOGIN") });
    await expect(od.requestOnDemandRanks({ client: null, siteId: "siteA", keywordIds: ["k1"], device: "desktop", dryRun: true, now: TEST_NOW })).rejects.toMatchObject({ status: 503 });
    const many = Array.from({ length: 11 }, (_, i) => `x${i}`);
    await expect(ask(fake, many)).rejects.toMatchObject({ status: 400 });
    await expect(ask(fake, [])).rejects.toMatchObject({ status: 400 });
    expect(fake.calls.taskPost).toBe(0);
    expect(await markers()).toHaveLength(0);
  });
});

describe("requestOnDemandRanks : cas nominal", () => {
  it("coût estimé exact (n × 0,006 $), file standard (priority 1, jamais 2), top 100, journal et marqueurs", async () => {
    await seedMain();
    const fake = fakeServer();
    const res = await ask(fake, ["k1", "k2", "k3"]);
    expect(res).toMatchObject({ dryRun: false, launched: true, unitCostUsd: 0.006, estimatedUsd: 0.018, refused: [] });
    expect(res.runId).toMatch(/^\d+$/);
    expect(res.accepted).toEqual([
      { keywordId: "k1", query: "audit seo" },
      { keywordId: "k2", query: "agence web" },
      { keywordId: "k3", query: "mot trois" },
    ]);
    expect(res.message).toBe("3 relevé(s) lancé(s) (≈ 0,018 $). Résultat dans quelques minutes.");
    expect(res.budget).toMatchObject({ month: "2026-10", capUsd: 50, paused: false });

    expect(fake.calls.taskPost).toBe(1);
    const body = fake.postBodies[0]!;
    expect(body.map((b) => b.tag)).toEqual([od1("k1"), od1("k2"), od1("k3")]);
    expect(body.every((b) => b.priority === 1 && b.depth === 100 && b.device === "desktop")).toBe(true);
    expect(body.some((b) => b.priority === 2)).toBe(false);

    expect((await markers()).map((m) => m.taskId)).toEqual([od1("k1"), od1("k2"), od1("k3")]);
    const [request] = await events(["request"]);
    expect(request).toMatchObject({ type: "request", siteId: "siteA", device: "desktop", estimatedUsd: 0.018, tags: [od1("k1"), od1("k2"), od1("k3")] });
    expect(String(request!.id)).toBe(res.runId);
  });

  it("demande -> ingestion -> relevé « success » avec checkedAt, ligne de la semaine écrite", async () => {
    await seedMain();
    const fake = fakeServer();
    const res = await ask(fake, ["k1", "k2"], { device: "mobile" });
    // Juste après la demande : en cours.
    const before = await state();
    expect(before.runs).toHaveLength(1);
    expect(before.runs[0]).toMatchObject({ id: res.runId, status: "running", device: "mobile", finishedAt: null, message: "en cours : 0 sur 2 terminé" });

    const later = new Date(TEST_NOW.getTime() + 5 * 60_000);
    expect(await ingest(fake, later)).toMatchObject({ ingested: 2, ingestErrors: 0 });
    expect(await markers()).toHaveLength(0);
    expect(await checks()).toHaveLength(2);

    const after = await state(later);
    const run = after.runs[0]!;
    expect(run).toMatchObject({ status: "success", message: "2 relevés sur 2 terminés", finishedAt: later.toISOString() });
    expect(run.items.map((i) => [i.query, i.state, i.checkedAt])).toEqual([
      ["audit seo", "done", "2026-10-21T10:00:00.000Z"],
      ["agence web", "done", "2026-10-21T10:00:00.000Z"],
    ]);
    expect(after.keywords.find((k) => k.id === "k1")).toMatchObject({ hasPlace: true, lastCheckedAt: { desktop: null, mobile: "2026-10-21T10:00:00.000Z" } });
    expect(after.keywords.find((k) => k.id === "k3")!.lastCheckedAt).toEqual({ desktop: null, mobile: null });
    expect(after).toMatchObject({ configured: true, unitCostUsd: 0.006 });
    expect(after.weekly).toMatchObject({ weekStart: WEEK, expected: 6, collected: 2 });
  });
});

describe("requestOnDemandRanks : refus", () => {
  it("plafond presque épuisé : seuls les premiers mots-clés passent, les autres sont refusés « cap »", async () => {
    await seedMain();
    await addSpend(49.99); // reste 0,01 $ : une seule tâche à 0,006 $
    const fake = fakeServer();
    const res = await ask(fake, ["k1", "k2", "k3"]);
    expect(res.launched).toBe(true);
    expect(res.accepted.map((a) => a.keywordId)).toEqual(["k1"]);
    expect(res.refused).toEqual([
      { keywordId: "k2", query: "agence web", reason: "cap", message: "Plafond mensuel DataForSEO : budget restant insuffisant." },
      { keywordId: "k3", query: "mot trois", reason: "cap", message: "Plafond mensuel DataForSEO : budget restant insuffisant." },
    ]);
    expect(res.estimatedUsd).toBe(0.006);
    expect(res.budget).toMatchObject({ spentUsd: 49.99, capUsd: 50, remainingUsd: 0.01, paused: false });
    expect(fake.postBodies[0]!.map((b) => b.keyword)).toEqual(["audit seo"]);
  });

  it("budget épuisé : aucun envoi, aucun marqueur, tout refusé « cap »", async () => {
    await seedMain();
    await addSpend(50);
    const fake = fakeServer();
    const res = await ask(fake, ["k1", "k2"]);
    expect(res).toMatchObject({ launched: false, runId: null, estimatedUsd: 0, accepted: [] });
    expect(res.refused.map((r) => r.reason)).toEqual(["cap", "cap"]);
    expect(res.message).toMatch(/^Aucun relevé lancé/);
    expect(fake.calls).toEqual({ taskPost: 0, tasksReady: 0, taskGet: 0 });
    expect(await markers()).toHaveLength(0);
    expect(await events()).toHaveLength(0);
  });

  it("plafond configurable (monthlyCapUsd) : 2 tâches sur 3", async () => {
    await seedMain();
    const fake = fakeServer();
    const now = TEST_NOW;
    const client = createDataForSeoClient({ transport: fake.transport, ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike), now: () => now, monthlyCapUsd: 0.013 });
    const res = await od.requestOnDemandRanks({ client, siteId: "siteA", keywordIds: ["k1", "k2", "k3"], device: "desktop", now, monthlyCapUsd: 0.013 });
    expect(res.accepted.map((a) => a.keywordId)).toEqual(["k1", "k2"]);
    expect(res.refused.map((r) => [r.keywordId, r.reason])).toEqual([["k3", "cap"]]);
  });

  it("mot-clé sans lieu : « no_location » ; autre site, inconnu ou non suivi : « not_found » (ordre des identifiants conservé)", async () => {
    await seedMain();
    await addSite("siteZz", { country: "zz", createdAt: new Date("2026-01-04T00:00:00Z") });
    await addKeyword("k6", "siteZz", "mot sans pays");
    await addKeyword("k7", "siteA", "mot sans pays a", { locationCode: null });
    await addKeyword("k8", "siteA", "mot proposé", { status: "PROPOSED" });
    const fake = fakeServer();
    // Pays inconnu sur le site zz
    const zz = await ask(fake, ["k6"], { siteId: "siteZz" });
    expect(zz.refused).toEqual([{ keywordId: "k6", query: "mot sans pays", reason: "no_location", message: expect.stringContaining("Pays inconnu") }]);
    expect(zz.launched).toBe(false);
    // Autre site, inconnu, non suivi
    const res = await ask(fake, ["k6", "k8", "inconnu", "k1"]);
    expect(res.accepted.map((a) => a.keywordId)).toEqual(["k1"]);
    expect(res.refused).toEqual([
      { keywordId: "k6", query: null, reason: "not_found", message: expect.any(String) },
      { keywordId: "k8", query: null, reason: "not_found", message: expect.any(String) },
      { keywordId: "inconnu", query: null, reason: "not_found", message: expect.any(String) },
    ]);
    expect(fake.calls.taskPost).toBe(1);
  });

  it("mot-clé déjà en attente dans le relevé hebdomadaire : « already_pending » sans envoi", async () => {
    await seedMain();
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: `acc:k1:d:2384:${WEEK}` } });
    const fake = fakeServer();
    const res = await ask(fake, ["k1"]);
    expect(res).toMatchObject({ launched: false, runId: null, accepted: [] });
    expect(res.refused).toEqual([{ keywordId: "k1", query: "audit seo", reason: "already_pending", message: expect.any(String) }]);
    expect(fake.calls.taskPost).toBe(0);
    // L'autre appareil n'est pas concerné.
    expect((await ask(fake, ["k1"], { device: "mobile" })).launched).toBe(true);
  });

  it("simulation : estimation et refus, rien n'est écrit ni envoyé", async () => {
    await seedMain();
    await addKeyword("k9", "siteA", "autre mot");
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: `acc:k2:d:2384:${WEEK}` } });
    const fake = fakeServer();
    const markersBefore = await markers();
    const eventsBefore = await db.prisma.dataForSeoSpend.count();
    const res = await ask(fake, ["k1", "k2", "inconnu", "k3"], { dryRun: true });
    expect(res).toMatchObject({ dryRun: true, launched: false, runId: null, estimatedUsd: 0.012, unitCostUsd: 0.006 });
    expect(res.accepted.map((a) => a.keywordId)).toEqual(["k1", "k3"]);
    expect(res.refused.map((r) => [r.keywordId, r.reason])).toEqual([
      ["k2", "already_pending"],
      ["inconnu", "not_found"],
    ]);
    expect(fake.calls).toEqual({ taskPost: 0, tasksReady: 0, taskGet: 0 });
    expect(await markers()).toEqual(markersBefore);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(eventsBefore);
    expect(await events()).toHaveLength(0);
  });
});

describe("requestOnDemandRanks : idempotence et concurrence", () => {
  it("deuxième demande identique tout de suite : tout « already_pending », un seul task_post ; après ingestion : « recent » ; après 1 h : acceptée et la ligne de la semaine est mise à jour", async () => {
    await seedMain();
    const fake = fakeServer({ datetimeFor: (t) => (t.id === "fake-task-1" || t.id === "fake-task-2" ? "2026-10-21 10:00:00 +00:00" : "2026-10-21 12:00:00 +00:00") });
    const first = await ask(fake, ["k1", "k2"]);
    expect(first.launched).toBe(true);

    const second = await ask(fake, ["k1", "k2"]);
    expect(second).toMatchObject({ launched: false, runId: null, accepted: [] });
    expect(second.refused.map((r) => r.reason)).toEqual(["already_pending", "already_pending"]);
    expect(fake.calls.taskPost).toBe(1);
    expect(await markers()).toHaveLength(2);

    expect(await ingest(fake, new Date(TEST_NOW.getTime() + 60_000))).toMatchObject({ ingested: 2 });
    const rows1 = await checks();
    expect(rows1).toHaveLength(2);
    expect(rows1[0]!.checkedAt.toISOString()).toBe("2026-10-21T10:00:00.000Z");

    const third = await ask(fake, ["k1", "k2"], { now: new Date(TEST_NOW.getTime() + 5 * 60_000) });
    expect(third.launched).toBe(false);
    expect(third.refused.map((r) => r.reason)).toEqual(["recent", "recent"]);
    expect(fake.calls.taskPost).toBe(1);

    const later = new Date(TEST_NOW.getTime() + 2 * HOUR);
    const fourth = await ask(fake, ["k1"], { now: later });
    expect(fourth).toMatchObject({ launched: true, estimatedUsd: 0.006 });
    expect(fake.calls.taskPost).toBe(2);
    expect(await ingest(fake, new Date(later.getTime() + 60_000))).toMatchObject({ ingested: 1 });
    const rows2 = await checks();
    expect(rows2).toHaveLength(2); // pas de ligne en plus : la ligne de la semaine est mise à jour
    const k1 = rows2.find((r) => r.keywordId === "k1")!;
    expect(k1.weekStart).toBe(WEEK);
    expect(k1.checkedAt.toISOString()).toBe("2026-10-21T12:00:00.000Z");
    expect(k1.taskId).toBe("fake-task-3");
    expect(rows2.find((r) => r.keywordId === "k2")!.checkedAt.toISOString()).toBe("2026-10-21T10:00:00.000Z");
  });

  it("deux appels simultanés (Promise.all) : un seul envoi", async () => {
    await seedMain();
    const fake = fakeServer();
    const [a, b] = await Promise.all([ask(fake, ["k1", "k2"]), ask(fake, ["k1", "k2"])]);
    expect(fake.calls.taskPost).toBe(1);
    expect([a.launched, b.launched].sort()).toEqual([false, true]);
    const loser = a.launched ? b : a;
    expect(loser.refused.map((r) => r.reason)).toEqual(["already_pending", "already_pending"]);
    expect(await markers()).toHaveLength(2);
  });

  it("réservation entre processus : le marqueur le plus ancien gagne, l'autre se retire", async () => {
    await seedMain();
    // Un autre processus a déjà réservé k1 (marqueur `:od` écrit juste avant) mais sa lecture initiale ne le voyait pas :
    // on simule en insérant le marqueur concurrent entre la lecture et la réservation via un client dont postTasks n'est jamais atteint.
    const fake = fakeServer();
    const realCreate = db.prisma.dataForSeoSpend.create.bind(db.prisma.dataForSeoSpend);
    let injected = false;
    const proxied = new Proxy(db.prisma, {
      get(target, prop, receiver) {
        if (prop === "dataForSeoSpend") {
          return new Proxy(target.dataForSeoSpend, {
            get(t, p, r) {
              if (p === "create") {
                return async (args: Parameters<typeof realCreate>[0]) => {
                  if (!injected && (args.data as { service?: string }).service === "serp_pending") {
                    injected = true;
                    await realCreate({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_pending", costUsd: 0, taskId: od1("k1") } });
                  }
                  return realCreate(args);
                };
              }
              return Reflect.get(t, p, r);
            },
          });
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const res = await od.requestOnDemandRanks({ client: newClient(fake), prisma: proxied as never, siteId: "siteA", keywordIds: ["k1", "k2"], device: "desktop", now: TEST_NOW });
    expect(res.accepted.map((a) => a.keywordId)).toEqual(["k2"]);
    expect(res.refused.map((r) => [r.keywordId, r.reason])).toEqual([["k1", "already_pending"]]);
    expect(fake.postBodies[0]!.map((b) => b.keyword)).toEqual(["agence web"]);
    // Le marqueur de l'autre processus reste, le nôtre pour k1 a été retiré.
    expect((await markers()).map((m) => m.taskId)).toEqual([od1("k1"), od1("k2")]);
  });
});

describe("requestOnDemandRanks : pannes", () => {
  it("(a) lecture du résultat en échec : le relevé reste « en cours » avec le message, puis « failed » quand le marqueur expire", async () => {
    await seedMain();
    const fake = fakeServer();
    const res = await ask(fake, ["k1"]);
    expect(res.launched).toBe(true);
    fake.failNextGet(10);
    const t1 = new Date(TEST_NOW.getTime() + 2 * 60_000);
    expect(await ingest(fake, t1)).toMatchObject({ ingested: 0, ingestErrors: 1 });
    const running = (await state(t1)).runs[0]!;
    expect(running).toMatchObject({ status: "running", finishedAt: null });
    expect(running.items[0]!.state).toBe("running");
    expect(running.items[0]!.message).toMatch(/^Dernière tentative en échec : .+ Nouvelle tentative automatique\.$/);
    expect(await markers()).toHaveLength(1);

    // Le marqueur périme (24 h) : l'échec devient visible.
    const t2 = new Date(TEST_NOW.getTime() + 25 * HOUR);
    await ingest(fake, t2);
    expect(await markers()).toHaveLength(0);
    const failed = (await state(t2)).runs[0]!;
    expect(failed).toMatchObject({ status: "failed" });
    expect(failed.items[0]).toMatchObject({ state: "failed", message: expect.stringContaining("24 h") });
    expect(failed.message).toMatch(/^échec : /);
  });

  it("(a bis) lecture en échec puis réussie : « success » au passage suivant", async () => {
    await seedMain();
    const fake = fakeServer();
    await ask(fake, ["k1"]);
    fake.failNextGet(1);
    await ingest(fake, new Date(TEST_NOW.getTime() + 60_000));
    expect((await state(new Date(TEST_NOW.getTime() + 60_000))).runs[0]!.status).toBe("running");
    const t = new Date(TEST_NOW.getTime() + 2 * 60_000);
    expect(await ingest(fake, t)).toMatchObject({ ingested: 1 });
    expect((await state(t)).runs[0]).toMatchObject({ status: "success", message: "1 relevé sur 1 terminé" });
  });

  it("(b) envoi dont la réponse est perdue : « création incertaine », marqueurs conservés, état « en cours », retrouvé ensuite", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.loseNextPostResponses(1);
    const res = await ask(fake, ["k1", "k2"]);
    expect(res.launched).toBe(true);
    expect(res.accepted.map((a) => a.keywordId)).toEqual(["k1", "k2"]);
    expect(res.refused).toEqual([]);
    expect(res.message).toContain("Création incertaine pour 2 relevé(s)");
    expect(await markers()).toHaveLength(2);
    const run = (await state()).runs[0]!;
    expect(run.status).toBe("running");
    expect(run.items.map((i) => i.state)).toEqual(["running", "running"]);
    expect(run.items[0]!.message).toMatch(/incertaine/i);

    // Les tâches existent chez DataForSEO : le passage suivant les retrouve grâce aux étiquettes.
    const t = new Date(TEST_NOW.getTime() + 60_000);
    expect(await ingest(fake, t)).toMatchObject({ ingested: 2 });
    expect((await state(t)).runs[0]).toMatchObject({ status: "success" });
  });

  it("(c) refus individuel : « rejected », marqueur supprimé, relevé « failed » avec le message", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.rejectKeyword("audit seo");
    const res = await ask(fake, ["k1", "k2"]);
    expect(res.launched).toBe(true);
    expect(res.accepted.map((a) => a.keywordId)).toEqual(["k2"]);
    expect(res.refused).toEqual([{ keywordId: "k1", query: "audit seo", reason: "rejected", message: expect.any(String) }]);
    expect(res.refused[0]!.message.length).toBeGreaterThan(5);
    expect((await markers()).map((m) => m.taskId)).toEqual([od1("k2")]);

    const t = new Date(TEST_NOW.getTime() + 60_000);
    await ingest(fake, t);
    const run = (await state(t)).runs[0]!;
    expect(run).toMatchObject({ status: "partial" });
    expect(run.items.map((i) => [i.query, i.state])).toEqual([
      ["audit seo", "failed"],
      ["agence web", "done"],
    ]);
    expect(run.items[0]!.message).toBe(res.refused[0]!.message);
  });

  it("(c bis) tous refusés : rien de lancé, relevé « failed »", async () => {
    await seedMain();
    const fake = fakeServer();
    fake.rejectKeyword("audit seo");
    const res = await ask(fake, ["k1"]);
    expect(res).toMatchObject({ launched: false, runId: null, accepted: [] });
    expect(res.refused[0]!.reason).toBe("rejected");
    expect(await markers()).toHaveLength(0);
    const run = (await state()).runs[0]!;
    expect(run).toMatchObject({ status: "failed" });
    expect(run.message).toMatch(/^échec : /);
  });

  it("transport qui jette sur task_post : création incertaine (marqueurs gardés)", async () => {
    await seedMain();
    const client = createDataForSeoClient({
      transport: async () => {
        throw new Error("réseau coupé");
      },
      ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike),
      now: () => TEST_NOW,
    });
    const res = await od.requestOnDemandRanks({ client, siteId: "siteA", keywordIds: ["k1"], device: "desktop", now: TEST_NOW });
    expect(res.launched).toBe(true);
    expect(res.message).toContain("Création incertaine");
    expect(await markers()).toHaveLength(1);
    expect((await state()).runs[0]!.status).toBe("running");
  });
});

describe("loadRelevesState", () => {
  it("site inconnu : 404 ; mot-clé sans lieu : hasPlace faux ; sans identifiants : configured faux", async () => {
    await expect(st.loadRelevesState({ siteId: "inconnu", env: {} })).rejects.toMatchObject({ status: 404 });
    await addSite("siteZz", { country: "zz" });
    await addKeyword("k6", "siteZz", "mot sans pays");
    await addKeyword("k7", "siteZz", "mot avec lieu", { locationCode: 2384 });
    const s = await st.loadRelevesState({ siteId: "siteZz", now: TEST_NOW, env: {} });
    expect(s.configured).toBe(false);
    expect(s.keywords.map((k) => [k.id, k.hasPlace])).toEqual([
      ["k6", false],
      ["k7", true],
    ]);
    expect(s.runs).toEqual([]);
    expect(s.weekly.status).toBe("idle");
    expect(s.budget).toMatchObject({ capUsd: 50, remainingUsd: 50, paused: false });
  });

  it("au plus 5 demandes, la plus récente d'abord", async () => {
    await seedMain();
    const fake = fakeServer();
    for (let i = 0; i < 7; i++) {
      const now = new Date(TEST_NOW.getTime() + i * 2 * HOUR);
      await ask(fake, ["k1"], { now, device: i % 2 === 0 ? "desktop" : "mobile" });
      await ingest(fake, new Date(now.getTime() + 60_000));
    }
    const s = await state(new Date(TEST_NOW.getTime() + 20 * HOUR));
    expect(s.runs).toHaveLength(5);
    const times = s.runs.map((r) => new Date(r.requestedAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    const mobileOnly = await st.loadRelevesState({ siteId: "siteA", device: "mobile", now: new Date(TEST_NOW.getTime() + 20 * HOUR), env: {} });
    expect(mobileOnly.runs.every((r) => r.device === "mobile")).toBe(true);
    expect(mobileOnly.runs).toHaveLength(3);
  });
});
