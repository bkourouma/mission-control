import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { createFakeDataForSeo, TEST_NOW, type FakeDataForSeo, type FakeDataForSeoOptions } from "@/lib/seo/rank-collect-testkit";
import { loadRankEvents } from "@/lib/seo/rank-events";

/**
 * Relevé quotidien optionnel contre une VRAIE base SQLite temporaire (migrations réelles), le VRAI client DataForSEO et le faux
 * serveur DataForSEO (aucun réseau, AUCUN appel réel). Chaque appel à `pass` est un « passage » du worker.
 * Mercredi 21 octobre 2026, 10 h UTC ; semaine du lundi 19.
 */

let dir: string;
let db: typeof import("@/lib/db");
let daily: typeof import("./collect");
let rc: typeof import("@/lib/seo/rank-collect");

const WEEK = "2026-10-19";
const HOUR = 3_600_000;
/** Dernier relevé hebdomadaire : hier 08 h UTC (26 h avant TEST_NOW). */
const OLD = new Date("2026-10-20T08:00:00Z");
const UNIT = 0.0066;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankdaily-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  daily = await import("./collect");
  rc = await import("@/lib/seo/rank-collect");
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

async function addWeekly(keywordId: string, siteId: string, device: "desktop" | "mobile", checkedAt: Date, weekStart = WEEK) {
  return db.prisma.seoRankCheck.create({ data: { siteId, keywordId, device, locationCode: 2384, languageCode: "fr", weekStart, checkedAt, position: 4, source: "dataforseo" } });
}

const PRIO = JSON.stringify(["prioritaire"]);

/** Site A : 2 mots-clés prioritaires (p1, p2), 1 sans étiquette, 1 avec une autre étiquette ; chacun a sa ligne de la semaine. */
async function seedMain(checkedAt: Date = OLD) {
  await addSite("siteA", { createdAt: new Date("2026-01-01T00:00:00Z") });
  await addKeyword("p1", "siteA", "audit seo", { tags: PRIO });
  await addKeyword("p2", "siteA", "agence web", { tags: PRIO });
  await addKeyword("n3", "siteA", "mot libre");
  await addKeyword("n4", "siteA", "mot autre", { tags: JSON.stringify(["autre"]) });
  for (const k of ["p1", "p2", "n3", "n4"]) for (const d of ["desktop", "mobile"] as const) await addWeekly(k, "siteA", d, checkedAt);
}

async function enable(siteId: string, over: Record<string, unknown> = {}) {
  return db.prisma.seoRankDailySettings.create({ data: { siteId, enabled: true, monthlyCapUsd: 2, acceptedQuoteUsd: 10, acceptedAt: new Date("2026-10-01T00:00:00Z"), ...over } });
}

function newClient(fake: FakeDataForSeo, now: Date = TEST_NOW, monthlyCapUsd?: number) {
  return createDataForSeoClient({ transport: fake.transport, ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike), now: () => now, monthlyCapUsd });
}

function pass(fake: FakeDataForSeo, now: Date = TEST_NOW, extra: Record<string, unknown> = {}) {
  return daily.collectDailyRanks({ client: newClient(fake, now), now, cooldown: new Map(), ...extra });
}

const fakeServer = (opts?: FakeDataForSeoOptions) => createFakeDataForSeo(opts);
const rows = () => db.prisma.seoRankDailyTask.findMany({ orderBy: [{ keywordId: "asc" }, { device: "asc" }] });
const markers = () => db.prisma.dataForSeoSpend.findMany({ where: { service: "serp_pending" }, orderBy: { id: "asc" } });
const od = (k: string, device: "d" | "m" = "d", week = WEEK) => `acc:${k}:${device}:2384:${week}:od`;
const limitEvents = async () =>
  (await loadRankEvents(db.prisma as never, { siteId: "siteA", types: ["failure"] })).filter((e) => e.type === "failure" && e.message.startsWith("Relevé quotidien limité"));

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

describe("collectDailyRanks : cas de base", () => {
  it("sans client : rien n'est appelé ni écrit", async () => {
    await seedMain();
    await enable("siteA");
    const report = await daily.collectDailyRanks({ client: null, now: TEST_NOW });
    expect(report.state).toBe("not_configured");
    expect(await rows()).toHaveLength(0);
    expect(await markers()).toHaveLength(0);
  });

  it("option désactivée, non confirmée ou site archivé : aucun envoi", async () => {
    await seedMain();
    await enable("siteA", { enabled: false });
    await addSite("siteB", { createdAt: new Date("2026-01-02T00:00:00Z") });
    await addKeyword("b1", "siteB", "mot b", { tags: PRIO });
    await addWeekly("b1", "siteB", "desktop", OLD);
    await enable("siteB", { acceptedAt: null, acceptedQuoteUsd: null });
    await addSite("siteC", { createdAt: new Date("2026-01-03T00:00:00Z"), archivedAt: new Date("2026-09-01T00:00:00Z") });
    await addKeyword("c1", "siteC", "mot c", { tags: PRIO });
    await addWeekly("c1", "siteC", "desktop", OLD);
    await enable("siteC");
    const fake = fakeServer();
    const report = await pass(fake);
    expect(report).toMatchObject({ state: "no_sites", sites: 0, posted: 0, reserved: 0 });
    expect(fake.calls.taskPost).toBe(0);
    expect(await rows()).toHaveLength(0);
  });

  it("relève seulement les mots-clés prioritaires : file standard, top 100, étiquette `:od`, ligne et marqueur écrits", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report).toMatchObject({ state: "ok", sites: 1, planned: 4, reserved: 4, posted: 4, uncertain: 0, failed: 0, limitedBy: null });
    const body = fake.postBodies[0]!;
    expect(body.map((b) => b.tag)).toEqual([od("p1"), od("p1", "m"), od("p2"), od("p2", "m")]);
    expect(body.every((b) => b.depth === 100 && b.priority === 1 && b.se_domain === "google.ci" && b.resolve_goto_urls === true && b.resolve_poisoned_results === true)).toBe(true);
    expect(body.map((b) => b.keyword)).not.toContain("mot libre");
    const reserved = await rows();
    expect(reserved).toHaveLength(4);
    expect(reserved.every((r) => r.day === "2026-10-21" && r.month === "2026-10" && r.locationCode === 2384 && r.costUsd === UNIT && r.siteId === "siteA")).toBe(true);
    expect((await markers()).map((m) => m.taskId)).toEqual(body.map((b) => b.tag));
  });

  it("étiquette personnalisée du site (priorityTag) : c'est elle qui compte", async () => {
    await seedMain();
    await enable("siteA");
    await db.prisma.seoSiteAlertSettings.create({ data: { siteId: "siteA", priorityTag: "vip" } });
    await db.prisma.seoKeyword.update({ where: { id: "n3" }, data: { tags: JSON.stringify(["vip"]) } });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report.posted).toBe(2);
    expect(fake.postBodies[0]!.map((b) => b.tag)).toEqual([od("n3"), od("n3", "m")]);
  });
});

describe("jamais plus d'un relevé par clé et par jour", () => {
  it("deux passages successifs le même jour : le second n'envoie rien", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    const second = await pass(fake, new Date(TEST_NOW.getTime() + 3 * HOUR));
    expect(second).toMatchObject({ planned: 0, reserved: 0, posted: 0 });
    expect(fake.calls.taskPost).toBe(1);
    expect(await rows()).toHaveLength(4);
  });

  it("même après ingestion du résultat : un seul relevé par jour", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    await pass(fake);
    const ing = await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    expect(ing.ingested).toBe(4);
    const second = await pass(fake, new Date(TEST_NOW.getTime() + 5 * HOUR));
    expect(second.posted).toBe(0);
    expect(fake.calls.taskPost).toBe(1);
  });

  it("deux passages simultanés : chaque combinaison est réservée et envoyée une seule fois", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    const [a, b] = await Promise.all([pass(fake), pass(fake)]);
    expect(a.posted + b.posted).toBe(4);
    expect(await rows()).toHaveLength(4);
    const tags = fake.tasks.map((t) => t.tag);
    expect(new Set(tags).size).toBe(tags.length);
    expect(tags).toHaveLength(4);
  });

  it("le lendemain, la combinaison peut être relevée à nouveau", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    await pass(fake);
    await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    const next = new Date("2026-10-22T10:00:00Z");
    const report = await pass(fake, next);
    expect(report.posted).toBe(4);
    expect((await rows()).filter((r) => r.day === "2026-10-22")).toHaveLength(4);
  });
});

describe("règles de saut", () => {
  it("ligne de la semaine absente : le relevé hebdomadaire s'en charge", async () => {
    await seedMain();
    await db.prisma.seoRankCheck.deleteMany({ where: { keywordId: "p1" } });
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report.posted).toBe(2);
    expect(fake.postBodies[0]!.map((b) => b.tag)).toEqual([od("p2"), od("p2", "m")]);
  });

  it("déjà relevé aujourd'hui ou il y a moins de 12 h : sauté ; il y a 12 h pile : relevé", async () => {
    await seedMain();
    await db.prisma.seoRankCheck.updateMany({ where: { keywordId: "p1", device: "desktop" }, data: { checkedAt: new Date("2026-10-21T00:00:00Z") } }); // aujourd'hui
    await db.prisma.seoRankCheck.updateMany({ where: { keywordId: "p1", device: "mobile" }, data: { checkedAt: new Date("2026-10-20T23:00:00Z") } }); // 11 h
    await db.prisma.seoRankCheck.updateMany({ where: { keywordId: "p2", device: "desktop" }, data: { checkedAt: new Date(TEST_NOW.getTime() - 12 * HOUR) } }); // 12 h pile
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report.skippedBySpacing).toBe(2);
    expect(fake.postBodies[0]!.map((b) => b.tag)).toEqual([od("p2"), od("p2", "m")]);
  });

  it("marqueur en cours (hebdomadaire ou `:od`) : sauté ; marqueur périmé : ignoré", async () => {
    await seedMain();
    await enable("siteA");
    const mk = (taskId: string, createdAt: Date) => db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt, service: "serp_pending", costUsd: 0, taskId } });
    await mk(`acc:p1:d:2384:${WEEK}`, TEST_NOW);
    await mk(od("p1", "m"), new Date(TEST_NOW.getTime() - HOUR));
    await mk(od("p2"), new Date(TEST_NOW.getTime() - 30 * HOUR)); // périmé (> 24 h)
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    expect(fake.postBodies[0]!.map((b) => b.tag)).toEqual([od("p2"), od("p2", "m")]);
  });
});

describe("plafonds : jamais de dépassement silencieux", () => {
  it("plafond de l'option : arrêt exact, le N+1e relevé n'est pas envoyé, l'événement est journalisé une seule fois", async () => {
    await seedMain();
    await enable("siteA", { monthlyCapUsd: 0.0198 }); // 3 relevés
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report).toMatchObject({ planned: 4, reserved: 3, posted: 3, limitedBy: "option", limited: [{ siteId: "siteA", limitedBy: "option", notLaunched: 1 }] });
    expect(fake.tasks).toHaveLength(3);
    expect(await rows()).toHaveLength(3);
    const ev = await limitEvents();
    expect(ev).toHaveLength(1);
    expect(ev[0]!.type === "failure" && ev[0]!.message).toBe("Relevé quotidien limité : plafond de l'option (0,02 $) atteint, 1 relevé(s) non lancé(s) aujourd'hui.");
    // Passage suivant : plus rien ne part, pas de nouvel événement (dédoublonné).
    const again = await pass(fake, new Date(TEST_NOW.getTime() + HOUR));
    expect(again.posted).toBe(0);
    expect(fake.tasks).toHaveLength(3);
    expect(await limitEvents()).toHaveLength(1);
  });

  it("dépense déjà faite ce mois-ci par l'option : seul le reste est utilisé ; mois précédent ignoré", async () => {
    await seedMain();
    await enable("siteA", { monthlyCapUsd: 0.033 });
    const old = { siteId: "siteA", keywordId: "n3", device: "desktop", locationCode: 2384 };
    await db.prisma.seoRankDailyTask.create({ data: { ...old, day: "2026-10-20", month: "2026-10", costUsd: 0.0264 } }); // reste 0,0066
    await db.prisma.seoRankDailyTask.create({ data: { ...old, day: "2026-09-30", month: "2026-09", costUsd: 5 } });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report).toMatchObject({ posted: 1, limitedBy: "option" });
    expect(report.limited[0]!.notLaunched).toBe(3);
  });

  it("devis confirmé atteint : arrêt au devis, même si le plafond de l'option est plus haut", async () => {
    await seedMain();
    await enable("siteA", { monthlyCapUsd: 2, acceptedQuoteUsd: 0.0132 });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    expect(report).toMatchObject({ posted: 2, limitedBy: "accepted_quote" });
    const ev = await limitEvents();
    expect(ev[0]!.type === "failure" && ev[0]!.message).toContain("devis confirmé (0,01 $) atteint, 2 relevé(s)");
  });

  it("plafond mensuel DataForSEO global : le reste global borne les relevés", async () => {
    await seedMain();
    await enable("siteA");
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd: 0.99, taskId: null } });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake, TEST_NOW, { monthlyCapUsd: 1.0032 }); // reste 0,0132 = 2 relevés
    expect(report).toMatchObject({ posted: 2, limitedBy: "global", state: "ok" });
    const ev = await limitEvents();
    expect(ev[0]!.type === "failure" && ev[0]!.message).toContain("plafond mensuel DataForSEO");
  });

  it("plafond global déjà atteint : aucun envoi, état en pause", async () => {
    await seedMain();
    await enable("siteA");
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd: 5, taskId: null } });
    const fake = fakeServer();
    const report = await pass(fake, TEST_NOW, { monthlyCapUsd: 5 });
    expect(report).toMatchObject({ state: "paused", posted: 0, reserved: 0, limitedBy: "global" });
    expect(fake.calls.taskPost).toBe(0);
  });

  it("le reste global est partagé entre les sites d'un même passage", async () => {
    await seedMain();
    await enable("siteA");
    await addSite("siteB", { createdAt: new Date("2026-01-02T00:00:00Z") });
    await addKeyword("b1", "siteB", "mot b", { tags: PRIO });
    for (const d of ["desktop", "mobile"] as const) await addWeekly("b1", "siteB", d, OLD);
    await enable("siteB");
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd: 0.99, taskId: null } });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake, TEST_NOW, { monthlyCapUsd: 1.0032 }); // 2 relevés pour les deux sites
    expect(report.posted).toBe(2);
    expect((await rows()).map((r) => r.siteId)).toEqual(["siteA", "siteA"]);
  });

  it("isolation par site : deux sites, deux plafonds", async () => {
    await seedMain();
    await enable("siteA", { monthlyCapUsd: 0.0132 });
    await addSite("siteB", { createdAt: new Date("2026-01-02T00:00:00Z") });
    await addKeyword("b1", "siteB", "mot b", { tags: PRIO });
    await addKeyword("b2", "siteB", "mot b2", { tags: PRIO });
    for (const k of ["b1", "b2"]) for (const d of ["desktop", "mobile"] as const) await addWeekly(k, "siteB", d, OLD);
    await enable("siteB", { monthlyCapUsd: 0.033 });
    const fake = fakeServer();
    fake.setReady(false);
    const report = await pass(fake);
    const all = await rows();
    expect(all.filter((r) => r.siteId === "siteA")).toHaveLength(2);
    expect(all.filter((r) => r.siteId === "siteB")).toHaveLength(4);
    expect(report.limited).toEqual([{ siteId: "siteA", limitedBy: "option", notLaunched: 2 }]);
  });

  it("réinitialisation au mois suivant : la dépense d'octobre ne compte plus en novembre", async () => {
    await seedMain();
    await enable("siteA", { monthlyCapUsd: 0.0132 });
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    const nov = new Date("2026-11-03T10:00:00Z");
    for (const k of ["p1", "p2"]) for (const d of ["desktop", "mobile"] as const) await addWeekly(k, "siteA", d, new Date("2026-11-02T08:00:00Z"), "2026-11-02");
    // 22 octobre : plafond de l'option atteint pour le mois
    const oct22 = await pass(fake, new Date("2026-10-22T10:00:00Z"));
    expect(oct22.posted).toBe(0);
    const report = await pass(fake, nov);
    expect(report.posted).toBe(2);
    expect((await rows()).filter((r) => r.month === "2026-11")).toHaveLength(2);
  });
});

describe("refus, échecs et créations incertaines", () => {
  it("refus individuel : ligne et marqueur retirés, rien de dépensé, refroidissement, pas de nouvel envoi", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    fake.rejectKeyword("audit seo");
    const cooldown = new Map<string, number>();
    const report = await daily.collectDailyRanks({ client: newClient(fake), now: TEST_NOW, cooldown });
    expect(report).toMatchObject({ reserved: 4, posted: 2, failed: 2 });
    expect((await rows()).map((r) => r.keywordId)).toEqual(["p2", "p2"]);
    expect((await markers()).map((m) => m.taskId)).toEqual([od("p2"), od("p2", "m")]);
    expect([...cooldown.keys()].sort()).toEqual([`acc:p1:d:2384:${WEEK}`, `acc:p1:m:2384:${WEEK}`]);
    const spent = await db.prisma.seoRankDailyTask.aggregate({ _sum: { costUsd: true } });
    expect(spent._sum.costUsd).toBeCloseTo(0.0132, 9);
    const again = await daily.collectDailyRanks({ client: newClient(fake), now: new Date(TEST_NOW.getTime() + HOUR), cooldown });
    expect(again.posted).toBe(0);
    expect(fake.calls.taskPost).toBe(1);
  });

  it("plafond mensuel atteint chez DataForSEO en cours d'envoi : les tâches non envoyées sont retirées", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    const report = await daily.collectDailyRanks({ client: newClient(fake, TEST_NOW, 0.0132), now: TEST_NOW, cooldown: new Map() });
    expect(report).toMatchObject({ state: "paused", posted: 2, limitedBy: "global" });
    expect(await rows()).toHaveLength(2);
    expect(await markers()).toHaveLength(2);
  });

  it("création incertaine (réponse perdue) : lignes et marqueurs GARDÉS, comptés comme dépensés", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer();
    fake.setReady(false);
    fake.loseNextPostResponses(1);
    const report = await pass(fake);
    expect(report.uncertain).toBe(4);
    expect(report.posted).toBe(0);
    expect(await rows()).toHaveLength(4);
    expect(await markers()).toHaveLength(4);
    // Retrouvée et ingérée ensuite par le circuit des relevés à la demande.
    fake.setReady(true);
    const ing = await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    expect(ing.ingested).toBe(4);
    expect(await markers()).toHaveLength(0);
    const second = await pass(fake, new Date(TEST_NOW.getTime() + HOUR));
    expect(second.posted).toBe(0);
  });
});

describe("ingestion et relevé hebdomadaire", () => {
  it("le résultat d'une tâche `:od` met à jour la ligne de la semaine (nouveau checkedAt) sans en ajouter", async () => {
    await seedMain();
    await enable("siteA");
    const fake = fakeServer({ rankFor: (t) => (t.device === "desktop" ? 2 : 7) });
    await pass(fake);
    const ing = await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    expect(ing.ingested).toBe(4);
    const p1 = await db.prisma.seoRankCheck.findMany({ where: { keywordId: "p1" }, orderBy: { device: "asc" } });
    expect(p1).toHaveLength(2);
    expect(p1.map((r) => [r.device, r.position, r.checkedAt.toISOString()])).toEqual([
      ["desktop", 2, "2026-10-21T10:00:00.000Z"],
      ["mobile", 7, "2026-10-21T10:00:00.000Z"],
    ]);
    // Les mots-clés non prioritaires n'ont pas été relevés.
    const n3 = await db.prisma.seoRankCheck.findMany({ where: { keywordId: "n3" } });
    expect(n3.every((r) => r.checkedAt.getTime() === OLD.getTime())).toBe(true);
    expect(await markers()).toHaveLength(0);
  });

  it("option désactivée : le relevé hebdomadaire est inchangé (étiquettes sans `:od`) et rien n'est réservé", async () => {
    await addSite("siteA", { createdAt: new Date("2026-01-01T00:00:00Z") });
    await addKeyword("p1", "siteA", "audit seo", { tags: PRIO });
    await addKeyword("n3", "siteA", "mot libre");
    await enable("siteA", { enabled: false });
    const fake = fakeServer();
    fake.setReady(false);
    const weekly = await rc.collectRanks({ client: newClient(fake), now: TEST_NOW, cooldown: new Map() });
    expect(weekly).toMatchObject({ planned: 4, posted: 4 });
    expect(fake.postBodies[0]!.map((b) => String(b.tag))).toEqual([`acc:p1:d:2384:${WEEK}`, `acc:p1:m:2384:${WEEK}`, `acc:n3:d:2384:${WEEK}`, `acc:n3:m:2384:${WEEK}`]);
    const d = await pass(fake);
    expect(d.state).toBe("no_sites");
    expect(fake.calls.taskPost).toBe(1);
    expect(await rows()).toHaveLength(0);
  });
});

describe("nettoyage", () => {
  it("les relevés réservés de plus de 120 jours sont supprimés", async () => {
    await seedMain();
    await enable("siteA");
    const old = { siteId: "siteA", keywordId: "n3", device: "desktop", locationCode: 2384, costUsd: UNIT };
    await db.prisma.seoRankDailyTask.create({ data: { ...old, day: "2026-06-01", month: "2026-06" } });
    await db.prisma.seoRankDailyTask.create({ data: { ...old, day: "2026-09-01", month: "2026-09" } });
    const fake = fakeServer();
    fake.setReady(false);
    await pass(fake);
    expect((await rows()).map((r) => r.day).filter((d) => d !== "2026-10-21")).toEqual(["2026-09-01"]);
  });
});
