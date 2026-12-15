import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { organicItem, top10TaskFixture } from "@/lib/dataforseo/serp-top10.fixture";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import type { Transport } from "@/lib/dataforseo/transport";
import { createFakeDataForSeo, TEST_NOW, type FakeDataForSeo, type FakeTask } from "@/lib/seo/rank-collect-testkit";

/**
 * Enregistrement du top 10 pendant la collecte, contre une VRAIE base SQLite temporaire (migrations réelles), le VRAI client
 * DataForSEO et un faux serveur (aucun réseau, AUCUN appel réel). La réponse du faux serveur est remplacée par la fixture du top 10
 * (titres, extraits, blocs) dans laquelle le site occupe le rang choisi par le test.
 */

let dir: string;
let db: typeof import("@/lib/db");
let rc: typeof import("@/lib/seo/rank-collect");
let od: typeof import("@/lib/seo/rank-on-demand");
let daily: typeof import("@/lib/seo/rank-daily/collect");

const WEEK = "2026-10-19";
const HOUR = 3_600_000;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10-collecte-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  rc = await import("@/lib/seo/rank-collect");
  od = await import("@/lib/seo/rank-on-demand");
  daily = await import("@/lib/seo/rank-daily/collect");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.serpCheck.deleteMany();
  await p.seoSerpTop10Settings.deleteMany();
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
// Données et aides
// ─────────────────────────────────────────────────────────────

const PRIO = JSON.stringify(["prioritaire"]);

async function addSite(id: string, extra: Record<string, unknown> = {}) {
  return db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr", createdAt: new Date("2026-01-01T00:00:00Z"), ...extra } });
}

async function addKeyword(id: string, siteId: string, query: string, extra: Record<string, unknown> = {}) {
  return db.prisma.seoKeyword.create({
    data: { id, siteId, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, Number(id.replace(/\D/g, "")) || 0)), ...extra },
  });
}

async function seedMain() {
  await addSite("siteA");
  await addKeyword("k1", "siteA", "audit seo");
  await addKeyword("k2", "siteA", "agence web", { locationCode: 2250, languageCode: "fr" });
}

/** Faux serveur dont la réponse est la fixture du top 10 ; le site occupe le rang `rangPour(tâche)` (null = absent). */
function serveur(rangPour: (t: FakeTask) => number | null = () => 3, datetime: () => string = () => "2026-10-21 10:00:00 +00:00"): FakeDataForSeo {
  const fake = createFakeDataForSeo({ datetimeFor: () => datetime() });
  const transport: Transport = async (req) => {
    const reponse = await fake.transport(req);
    const m = /\/task_get\/advanced\/(.+)$/.exec(req.path);
    const tache = m ? fake.tasks.find((t) => t.id === decodeURIComponent(m[1]!)) : undefined;
    const resultat = (reponse.json as { tasks?: Array<{ result?: Array<{ items: unknown[] }> }> }).tasks?.[0]?.result?.[0];
    if (tache && resultat) {
      const rang = rangPour(tache) ?? -1;
      const items = (top10TaskFixture().result as Array<{ items: Array<Record<string, unknown>> }>)[0]!.items;
      resultat.items = items.map((it) => (it.type === "organic" && it.rank_group === rang ? organicItem(rang, it.rank_absolute as number, { domain: "www.exemple.com", url: "https://www.exemple.com/page" }) : it));
    }
    return reponse;
  };
  return { ...fake, transport };
}

function newClient(fake: FakeDataForSeo, now: Date = TEST_NOW) {
  return createDataForSeoClient({ transport: fake.transport, ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike), now: () => now });
}

/** Un passage hebdomadaire du worker (envoi, ou ingestion si les tâches sont prêtes). */
const passage = (fake: FakeDataForSeo, extra: Record<string, unknown> = {}, now: Date = TEST_NOW) => rc.collectRanks({ client: newClient(fake, now), now, cooldown: new Map(), ...extra });
/** Collecte hebdomadaire complète : envoi puis ingestion. */
async function hebdo(fake: FakeDataForSeo, extra: Record<string, unknown> = {}) {
  await passage(fake, extra);
  return passage(fake, extra);
}

const serp = () => db.prisma.serpCheck.findMany({ orderBy: [{ keywordId: "asc" }, { appareil: "asc" }, { checkedAt: "asc" }] });
const releves = async () => (await db.prisma.seoRankCheck.findMany({ orderBy: [{ keywordId: "asc" }, { device: "asc" }, { weekStart: "asc" }] })).map((r) => ({ ...r, id: 0 }));
const marqueurs = () => db.prisma.dataForSeoSpend.findMany({ where: { service: "serp_pending" } });
const setMode = (siteId: string, mode: string) => db.prisma.seoSerpTop10Settings.create({ data: { siteId, mode } });

/** Site avec 5 mots-clés et un relevé précédent (position 3, semaine d'avant) pour chaque appareil. */
async function seedChutes() {
  await addSite("siteA");
  await addKeyword("a1", "siteA", "q-a", { tags: PRIO });
  for (const [id, q] of [["b2", "q-b"], ["c3", "q-c"], ["d4", "q-d"], ["e5", "q-e"]] as const) await addKeyword(id, "siteA", q);
  for (const k of ["a1", "b2", "c3", "d4", "e5"])
    for (const device of ["desktop", "mobile"] as const)
      await db.prisma.seoRankCheck.create({ data: { siteId: "siteA", keywordId: k, device, locationCode: 2384, languageCode: "fr", weekStart: "2026-10-12", checkedAt: new Date("2026-10-14T08:00:00Z"), position: 3 } });
}
const rangsChutes: Record<string, number | null> = { "q-a": 3, "q-b": 3, "q-c": 9, "q-d": 8, "q-e": null };

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

describe("relevé hebdomadaire", () => {
  it("une ligne SerpCheck par mot-clé x appareil x lieu, avec titres, extraits et blocs", async () => {
    await seedMain();
    const fake = serveur();
    const rapport = await hebdo(fake);
    expect(rapport.ingested).toBe(4);
    const lignes = await serp();
    expect(lignes.map((l) => [l.keywordId, l.appareil, l.codeLieu])).toEqual([
      ["k1", "desktop", 2384],
      ["k1", "mobile", 2384],
      ["k2", "desktop", 2250],
      ["k2", "mobile", 2250],
    ]);
    for (const l of lignes) {
      expect(l).toMatchObject({ siteId: "siteA", country: "ci", ownPosition: 3, ownUrl: "https://www.exemple.com/page", checkedAt: TEST_NOW });
      const resultats = JSON.parse(l.results) as Array<{ position: number; domain: string; title: string; snippet?: string }>;
      expect(resultats).toHaveLength(10);
      expect(resultats[0]).toMatchObject({ position: 1, domain: "site1.com", title: "Titre 1", snippet: "Extrait du résultat 1." });
      expect(resultats[2]).toMatchObject({ position: 3, domain: "exemple.com" });
      const types = (JSON.parse(l.blocs) as Array<{ type: string }>).map((b) => b.type);
      expect(types).toEqual(expect.arrayContaining(["ai_overview", "featured_snippet", "people_also_ask", "local_pack", "images"]));
    }
    expect(await marqueurs()).toHaveLength(0);
  });

  it("SeoRankCheck est écrit exactement comme avec l'enregistrement désactivé", async () => {
    await seedMain();
    await setMode("siteA", "desactive");
    await hebdo(serveur());
    const sans = await releves();
    expect(sans).toHaveLength(4);
    expect(await serp()).toHaveLength(0);
    await db.prisma.seoRankCheck.deleteMany();
    await db.prisma.seoSerpTop10Settings.deleteMany();
    await db.prisma.dataForSeoSpend.deleteMany();
    await hebdo(serveur());
    expect(await releves()).toEqual(sans);
    expect(await serp()).toHaveLength(4);
  });

  it("relevé orphelin (site disparu) : le relevé est écrit, aucune ligne du top 10", async () => {
    await seedMain();
    const fake = serveur();
    await passage(fake);
    await db.prisma.seoKeyword.updateMany({ data: { seoSiteId: null } });
    const rapport = await passage(fake);
    expect(rapport.ingested).toBe(4);
    expect(await db.prisma.seoRankCheck.count()).toBe(4);
    expect(await serp()).toHaveLength(0);
  });
});

describe("relevé à la demande", () => {
  it("écrit une ligne SerpCheck ; un second relevé la même semaine : 2 lignes SerpCheck, 1 ligne SeoRankCheck", async () => {
    await seedMain();
    let horloge = "2026-10-21 10:00:00 +00:00";
    const fake = serveur(() => 3, () => horloge);
    await od.requestOnDemandRanks({ client: newClient(fake), siteId: "siteA", keywordIds: ["k1"], device: "desktop", now: TEST_NOW });
    await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    expect(await serp()).toHaveLength(1);
    expect(await db.prisma.seoRankCheck.count()).toBe(1);

    horloge = "2026-10-21 12:00:00 +00:00";
    const plus = new Date(TEST_NOW.getTime() + 2 * HOUR);
    await od.requestOnDemandRanks({ client: newClient(fake, plus), siteId: "siteA", keywordIds: ["k1"], device: "desktop", now: plus });
    const ing = await rc.ingestPending({ client: newClient(fake, plus), now: plus });
    expect(ing.ingested).toBe(1);
    expect(await db.prisma.seoRankCheck.count()).toBe(1);
    const lignes = await serp();
    expect(lignes.map((l) => l.checkedAt.toISOString())).toEqual(["2026-10-21T10:00:00.000Z", "2026-10-21T12:00:00.000Z"]);
  });
});

describe("relevé quotidien", () => {
  it("les tâches `:od` du relevé quotidien passent par la même ingestion et écrivent le top 10", async () => {
    await addSite("siteA");
    await addKeyword("p1", "siteA", "audit seo", { tags: PRIO });
    await addKeyword("n2", "siteA", "mot libre");
    for (const k of ["p1", "n2"])
      for (const device of ["desktop", "mobile"] as const)
        await db.prisma.seoRankCheck.create({ data: { siteId: "siteA", keywordId: k, device, locationCode: 2384, languageCode: "fr", weekStart: WEEK, checkedAt: new Date("2026-10-20T08:00:00Z"), position: 4 } });
    await db.prisma.seoRankDailySettings.create({ data: { siteId: "siteA", enabled: true, monthlyCapUsd: 2, acceptedQuoteUsd: 10, acceptedAt: new Date("2026-10-01T00:00:00Z") } });
    const fake = serveur();
    const rapport = await daily.collectDailyRanks({ client: newClient(fake), now: TEST_NOW, cooldown: new Map() });
    expect(rapport.posted).toBe(2);
    // Preuve : la tâche du quotidien porte l'étiquette `:od`, celle que l'ingestion commune reconnaît.
    expect(fake.tasks.map((t) => t.tag)).toEqual([`acc:p1:d:2384:${WEEK}:od`, `acc:p1:m:2384:${WEEK}:od`]);
    const ing = await rc.ingestPending({ client: newClient(fake), now: TEST_NOW });
    expect(ing.ingested).toBe(2);
    const lignes = await serp();
    expect(lignes.map((l) => [l.keywordId, l.appareil, l.codeLieu, l.ownPosition])).toEqual([
      ["p1", "desktop", 2384, 3],
      ["p1", "mobile", 2384, 3],
    ]);
    expect(JSON.parse(lignes[0]!.results)[0]).toMatchObject({ title: "Titre 1" });
    const releve = await db.prisma.seoRankCheck.findUnique({ where: { keywordId_device_locationCode_weekStart: { keywordId: "p1", device: "desktop", locationCode: 2384, weekStart: WEEK } } });
    expect(releve).toMatchObject({ position: 3, checkedAt: TEST_NOW });
  });
});

describe("modes du réglage", () => {
  it("par défaut (aucune ligne) : « tous » ; « désactivé » : rien", async () => {
    await seedMain();
    await hebdo(serveur());
    expect(await serp()).toHaveLength(4);
    expect(await db.prisma.seoSerpTop10Settings.count()).toBe(0);
    await db.prisma.serpCheck.deleteMany();
    await db.prisma.seoRankCheck.deleteMany();
    await db.prisma.dataForSeoSpend.deleteMany();
    await setMode("siteA", "desactive");
    await hebdo(serveur());
    expect(await db.prisma.seoRankCheck.count()).toBe(4);
    expect(await serp()).toHaveLength(0);
  });

  it("« prioritaires_et_chutes » : écrit le prioritaire et les chutes de plus de 5 places (ou la sortie du top 100), rien d'autre", async () => {
    await seedChutes();
    await setMode("siteA", "prioritaires_et_chutes");
    const rapport = await hebdo(serveur((t) => rangsChutes[t.keyword] ?? null));
    expect(rapport.ingested).toBe(10);
    const lignes = await serp();
    expect(lignes.map((l) => `${l.keywordId}/${l.appareil}`)).toEqual(["a1/desktop", "a1/mobile", "c3/desktop", "c3/mobile", "e5/desktop", "e5/mobile"]);
    expect(lignes.find((l) => l.keywordId === "c3")?.ownPosition).toBe(9);
    expect(lignes.find((l) => l.keywordId === "e5")?.ownPosition).toBeNull();
  });

  it("« prioritaires_et_chutes » : sans relevé précédent, un mot-clé non prioritaire n'est pas une chute", async () => {
    await seedMain();
    await setMode("siteA", "prioritaires_et_chutes");
    await hebdo(serveur(() => null));
    expect(await db.prisma.seoRankCheck.count()).toBe(4);
    expect(await serp()).toHaveLength(0);
  });
});

describe("idempotence", () => {
  it("ré-ingestion du même relevé : pas de doublon SerpCheck", async () => {
    await seedMain();
    const fake = serveur();
    await hebdo(fake);
    expect(await serp()).toHaveLength(4);
    // Le relevé de position est perdu (ex. restauration partielle) et le serveur rend les tâches de nouveau prêtes.
    await db.prisma.seoRankCheck.deleteMany();
    for (const t of fake.tasks) t.read = false;
    const rapport = await passage(fake);
    expect(rapport.ingested).toBe(4);
    expect(await db.prisma.seoRankCheck.count()).toBe(4);
    expect(await serp()).toHaveLength(4);
  });
});

describe("pannes du top 10 : le relevé de position n'est jamais touché", () => {
  it("échec d'écriture : SeoRankCheck écrit, marqueurs retirés, report.ingested complet", async () => {
    await seedMain();
    const erreur = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const casse = new Proxy(db.prisma, {
      get(cible, prop, recepteur) {
        if (prop === "serpCheck") return new Proxy(cible.serpCheck, { get: (t, p, r) => (p === "create" ? () => Promise.reject(new Error("disque plein")) : Reflect.get(t, p, r)) });
        return Reflect.get(cible, prop, recepteur);
      },
    });
    const fake = serveur();
    await passage(fake, { prisma: casse });
    expect((await marqueurs()).length).toBe(4);
    const rapport = await passage(fake, { prisma: casse });
    expect(rapport).toMatchObject({ ingested: 4, ingestErrors: 0 });
    expect(await db.prisma.seoRankCheck.count()).toBe(4);
    expect(await marqueurs()).toHaveLength(0);
    expect(await serp()).toHaveLength(0);
    expect(erreur).toHaveBeenCalled();
    expect(String(erreur.mock.calls[0]!.join(" "))).toContain("disque plein");
    erreur.mockRestore();
  });

  it("lecture du réglage en panne : repli prudent, le top 10 est écrit comme en mode « tous »", async () => {
    await seedMain();
    const erreur = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const casse = new Proxy(db.prisma, {
      get(cible, prop, recepteur) {
        if (prop === "seoSerpTop10Settings") return { findUnique: () => Promise.reject(new Error("table illisible")) };
        return Reflect.get(cible, prop, recepteur);
      },
    });
    const fake = serveur();
    await passage(fake, { prisma: casse });
    const rapport = await passage(fake, { prisma: casse });
    expect(rapport.ingested).toBe(4);
    expect(await serp()).toHaveLength(4);
    erreur.mockRestore();
  });

  it("réponse mal formée côté top 10 : le relevé de position est écrit normalement", async () => {
    await seedMain();
    const fake = serveur();
    const transport = fake.transport;
    const mauvais: Transport = async (req) => {
      const reponse = await transport(req);
      const resultat = (reponse.json as { tasks?: Array<{ result?: Array<{ items: unknown[] }> }> }).tasks?.[0]?.result?.[0];
      if (/\/task_get\//.test(req.path) && resultat) {
        resultat.items = [null, "texte", 12, { type: "organic", rank_group: 3, domain: "www.exemple.com", url: "https://www.exemple.com/p", title: { a: 1 }, description: 42 }, { type: "people_also_ask", items: "x" }, { type: "images", rank_absolute: "?", items: [null] }];
      }
      return reponse;
    };
    const rapport = await hebdo({ ...fake, transport: mauvais });
    expect(rapport.ingested).toBe(4);
    const releve = await db.prisma.seoRankCheck.findFirst({ where: { keywordId: "k1", device: "desktop" } });
    expect(releve).toMatchObject({ position: 3, url: "https://www.exemple.com/p" });
    expect(await marqueurs()).toHaveLength(0);
  });
});
