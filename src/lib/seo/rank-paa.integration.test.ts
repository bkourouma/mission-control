import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { createFakeDataForSeo, TEST_NOW, type FakeDataForSeo, type FakeTask } from "@/lib/seo/rank-collect-testkit";
import type { PaaQuestionsDto } from "@/lib/seo/rank-paa-types";

/**
 * Questions « Autres questions posées » : enregistrement à l'ingestion d'un relevé (VRAIE base SQLite temporaire, VRAI client,
 * faux serveur DataForSEO, aucun réseau) et route GET /api/seo/[siteId]/mots-cles/questions.
 */

let dir: string;
let db: typeof import("@/lib/db");
let rc: typeof import("@/lib/seo/rank-collect");
let route: typeof import("@/app/api/seo/[siteId]/mots-cles/questions/route");

const WEEK_MS = 7 * 24 * 3_600_000;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankpaa-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  rc = await import("@/lib/seo/rank-collect");
  route = await import("@/app/api/seo/[siteId]/mots-cles/questions/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoPaaQuestion.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.siteCompetitor.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
});

const addSite = (id: string) => db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr", createdAt: new Date("2026-01-01T00:00:00Z") } });
const addKeyword = (id: string, siteId: string, query: string) =>
  db.prisma.seoKeyword.create({ data: { id, siteId, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", createdAt: new Date("2026-01-01T00:00:01Z") } });

function newClient(fake: FakeDataForSeo, now: Date) {
  return createDataForSeoClient({ transport: fake.transport, ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike), now: () => now });
}
/** Un passage = envoi des tâches ; le suivant les lit (ingestion). */
async function pass(fake: FakeDataForSeo, now: Date) {
  return rc.collectRanks({ client: newClient(fake, now), now, cooldown: new Map() });
}
async function weeklyRound(fake: FakeDataForSeo, now: Date) {
  await pass(fake, now);
  return pass(fake, now);
}
/** Questions sur ordinateur seulement : un relevé par semaine et par mot-clé. */
const desktopOnly = (questions: string[]) => (task: FakeTask) => ({ paaQuestions: task.device === "desktop" ? questions : [] });

const req = (path: string) => new NextRequest(`http://localhost/api/seo${path}`);
const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) }) as unknown as Parameters<typeof route.GET>[1];
const get = (siteId: string, qs = "") => route.GET(req(`/${siteId}/mots-cles/questions${qs}`), ctx(siteId));

describe("ingestion des questions", () => {
  it("un relevé avec questions crée les lignes ; le relevé suivant incrémente seenCount et avance lastSeenAt", async () => {
    await addSite("siteA");
    await addKeyword("k1", "siteA", "logiciel clinique");
    const fake = createFakeDataForSeo({ serpFor: desktopOnly(["Quel prix ?", "Comment choisir ?", "quel prix ?"]) });

    const first = await weeklyRound(fake, TEST_NOW);
    expect(first.ingested).toBe(2);
    let rows = await db.prisma.seoPaaQuestion.findMany({ orderBy: { question: "asc" } });
    expect(rows.map((r) => r.question)).toEqual(["Comment choisir ?", "Quel prix ?"]);
    expect(rows[0]).toMatchObject({ siteId: "siteA", keywordId: "k1", keyword: "logiciel clinique", locationCode: 2384, languageCode: "fr", seenCount: 1 });
    expect(rows[0]!.lastSeenAt).toEqual(TEST_NOW);

    const later = new Date(TEST_NOW.getTime() + WEEK_MS);
    await weeklyRound(fake, later);
    rows = await db.prisma.seoPaaQuestion.findMany({ orderBy: { question: "asc" } });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.seenCount)).toEqual([2, 2]);
    expect(rows[0]!.firstSeenAt).toEqual(TEST_NOW);
    expect(rows[0]!.lastSeenAt).toEqual(later);
  });

  it("sans question dans la réponse : aucune ligne, le relevé de positions est écrit", async () => {
    await addSite("siteA");
    await addKeyword("k1", "siteA", "audit seo");
    const fake = createFakeDataForSeo();
    const report = await weeklyRound(fake, TEST_NOW);
    expect(report.ingested).toBe(2);
    expect(await db.prisma.seoRankCheck.count()).toBe(2);
    expect(await db.prisma.seoPaaQuestion.count()).toBe(0);
  });

  it("une écriture de questions qui échoue ne fait pas échouer l'ingestion", async () => {
    await addSite("siteA");
    await addKeyword("k1", "siteA", "audit seo");
    const fake = createFakeDataForSeo({ serpFor: desktopOnly(["Une question ?"]) });
    await pass(fake, TEST_NOW);
    // Panne simulée : la table disparaît le temps de l'ingestion.
    await db.prisma.$executeRawUnsafe("ALTER TABLE SeoPaaQuestion RENAME TO SeoPaaQuestion_off");
    try {
      const report = await pass(fake, TEST_NOW);
      expect(report).toMatchObject({ ingested: 2, ingestErrors: 0 });
      expect(await db.prisma.seoRankCheck.count()).toBe(2);
    } finally {
      await db.prisma.$executeRawUnsafe("ALTER TABLE SeoPaaQuestion_off RENAME TO SeoPaaQuestion");
    }
  });
});

describe("GET /api/seo/[siteId]/mots-cles/questions", () => {
  it("site inconnu : 404", async () => {
    const res = await get("inconnu");
    expect(res.status).toBe(404);
  });

  it("table vide : liste vide", async () => {
    await addSite("siteA");
    const res = await get("siteA");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ questions: [], truncated: false });
  });

  it("liste du site triée par dernier relevé puis fréquence, filtre par mot-clé, limite, isolation entre sites", async () => {
    await addSite("siteA");
    await addSite("siteB");
    await addKeyword("k1", "siteA", "logiciel clinique");
    const d = (day: number) => new Date(Date.UTC(2026, 11, day));
    const mk = (siteId: string, keyword: string, question: string, lastSeenAt: Date, seenCount: number, keywordId: string | null = null) =>
      db.prisma.seoPaaQuestion.create({ data: { siteId, keyword, question, keywordId, locationCode: 2384, languageCode: "fr", firstSeenAt: d(1), lastSeenAt, seenCount } });
    await mk("siteA", "logiciel clinique", "Ancienne ?", d(2), 9, "k1");
    await mk("siteA", "logiciel clinique", "Récente peu vue ?", d(4), 1, "k1");
    await mk("siteA", "autre mot", "Récente très vue ?", d(4), 5);
    await mk("siteB", "logiciel clinique", "Autre site ?", d(5), 1);

    const all = (await (await get("siteA")).json()) as PaaQuestionsDto;
    expect(all.questions.map((q) => q.question)).toEqual(["Récente très vue ?", "Récente peu vue ?", "Ancienne ?"]);
    expect(all.truncated).toBe(false);
    expect(all.questions[1]).toMatchObject({ keyword: "logiciel clinique", keywordId: "k1", seenCount: 1, locationCode: 2384, languageCode: "fr" });

    const filtered = (await (await get("siteA", `?mot=${encodeURIComponent("  Logiciel   Clinique ")}`)).json()) as PaaQuestionsDto;
    expect(filtered.questions.map((q) => q.question)).toEqual(["Récente peu vue ?", "Ancienne ?"]);

    const limited = (await (await get("siteA", "?limite=2")).json()) as PaaQuestionsDto;
    expect(limited.questions).toHaveLength(2);
    expect(limited.truncated).toBe(true);

    expect((await get("siteA", "?limite=0")).status).toBe(400);
    expect((await get("siteA", "?limite=abc")).status).toBe(400);
    expect((await get("siteA", "?limite=100000")).status).toBe(400);
  });
});
