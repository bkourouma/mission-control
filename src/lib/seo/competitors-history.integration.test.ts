import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";
import { backlinksTarget } from "@/lib/seo/backlinks/cost";
import { BACKLINKS_CACHE_KINDS, BACKLINKS_CACHE_LANGUAGE_CODE, BACKLINKS_CACHE_LOCATION_CODE, SURVEY_LIMITS } from "@/lib/seo/backlinks/types";
import type { BacklinksSummary } from "@/lib/dataforseo/backlinks-types";
import { COMPETITOR_REFRESH_MAX_USD_PER_RUN, createPrismaHistoryStore, loadCompetitorHistory, domainsToRefresh, recordCompetitorSnapshot, refreshCompetitorSnapshotsMonthly, type HistoryStore } from "./competitors-history";
import type { LabsDeps } from "./competitors-labs";
import type { DomainViewData, DomainViewEnvelope } from "./competitors-types";

/** Historique des concurrents sur une VRAIE base SQLite temporaire ; Labs et Backlinks sont simulés (aucun réseau). */

let dir: string;
let prisma: typeof import("@/lib/db").prisma;
let store: HistoryStore;
let siteId: string;
const log = vi.fn();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "comp-history-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  prisma = (await import("@/lib/db")).prisma;
  store = createPrismaHistoryStore(prisma);
}, 180_000);

afterAll(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  log.mockClear();
  await prisma.seoCompetitorSnapshot.deleteMany();
  await prisma.siteCompetitor.deleteMany();
  await prisma.site.deleteMany();
  const site = await prisma.site.create({ data: { name: "Site", domain: "site.com", scopeValue: "site.com", country: "ci", language: "fr" } });
  siteId = site.id;
  await prisma.siteCompetitor.createMany({ data: [{ siteId, domain: "rival.com", createdAt: new Date("2026-01-01T00:00:00Z") }, { siteId, domain: "autre.com", createdAt: new Date("2026-01-02T00:00:00Z") }] });
});

const view = (over: Partial<DomainViewData> = {}): DomainViewData => ({
  domain: "rival.com",
  organicKeywords: 120,
  estimatedTraffic: 3000,
  trafficValueUsd: null,
  buckets: [
    { id: "top3", label: "Top 3", count: 8 },
    { id: "4-10", label: "4 à 10", count: 22 },
    { id: "11-20", label: "11 à 20", count: 30 },
    { id: "21-50", label: "21 à 50", count: 40 },
    { id: "51-100", label: "51 à 100", count: 20 },
  ],
  intents: [],
  analyzedKeywords: 100,
  keywordTotal: 120,
  topPages: [],
  topKeywords: [],
  ...over,
});

const emptyCache = () => createMemoryKeywordCache();

describe("recordCompetitorSnapshot (vraie base)", () => {
  it("écrit un instantané pour un concurrent suivi, au mois de collecte", async () => {
    const ok = await recordCompetitorSnapshot({ siteId, domain: "Rival.com", data: view(), collectedAt: "2026-09-30T23:00:00Z", deps: { cache: emptyCache(), log } });
    expect(ok).toBe(true);
    const row = await prisma.seoCompetitorSnapshot.findUniqueOrThrow({ where: { siteId_domain_month: { siteId, domain: "rival.com", month: "2026-09" } } });
    expect(row).toMatchObject({ organicTraffic: 3000, keywordsCount: 120, top3: 8, top10: 30, authority: null, referringDomains: null });
  });

  it("accepte le site lui-même, refuse un domaine non suivi", async () => {
    const deps = { cache: emptyCache(), log };
    expect(await recordCompetitorSnapshot({ siteId, domain: "site.com", data: view(), collectedAt: "2026-10-02T00:00:00Z", deps })).toBe(true);
    expect(await recordCompetitorSnapshot({ siteId, domain: "inconnu.com", data: view(), collectedAt: "2026-10-02T00:00:00Z", deps })).toBe(false);
    expect(await prisma.seoCompetitorSnapshot.count()).toBe(1);
  });

  it("upsert mensuel : un second relevé du même mois met à jour sans doublon, et null n'écrase pas une valeur connue", async () => {
    const cache = emptyCache();
    const base = { siteId, domain: "rival.com", collectedAt: "2026-10-05T10:00:00Z" };
    await recordCompetitorSnapshot({ ...base, data: view(), backlinks: { rank: 400, referringDomains: 55 }, deps: { cache, log } });
    // Deuxième lecture du même mois : trafic mis à jour, mais sans résumé Backlinks (null).
    await recordCompetitorSnapshot({ ...base, data: view({ estimatedTraffic: 3500 }), backlinks: null, deps: { cache, log } });
    const rows = await prisma.seoCompetitorSnapshot.findMany({ where: { siteId, domain: "rival.com" } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ month: "2026-10", organicTraffic: 3500, authority: 40, referringDomains: 55 });
    // Un mois différent crée une seconde ligne.
    await recordCompetitorSnapshot({ ...base, collectedAt: "2026-11-02T10:00:00Z", data: view({ estimatedTraffic: 4000 }), backlinks: null, deps: { cache, log } });
    expect(await prisma.seoCompetitorSnapshot.count({ where: { siteId, domain: "rival.com" } })).toBe(2);
  });

  it("une lecture identique n'écrit rien de plus", async () => {
    const p = { siteId, domain: "rival.com", data: view(), collectedAt: "2026-10-05T10:00:00Z", backlinks: null, deps: { cache: emptyCache(), log } };
    expect(await recordCompetitorSnapshot(p)).toBe(true);
    expect(await recordCompetitorSnapshot(p)).toBe(false);
  });

  it("lit autorité et domaines référents dans le résumé Backlinks en cache (sans appel)", async () => {
    const cache = emptyCache();
    const summary = { target: "rival.com", rank: 612, referringDomains: 90 } as BacklinksSummary;
    await cache.put(BACKLINKS_CACHE_KINDS.summary, backlinksTarget("summary", "rival.com", SURVEY_LIMITS), BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE, {
      payload: { v: 1, data: summary },
      itemCount: 1,
      collectedAt: new Date("2026-10-01T00:00:00Z"),
    });
    const ok = await recordCompetitorSnapshot({ siteId, domain: "rival.com", data: view(), collectedAt: "2026-10-05T10:00:00Z", deps: { cache, log, now: () => new Date("2026-10-06T00:00:00Z") } });
    expect(ok).toBe(true);
    const row = await prisma.seoCompetitorSnapshot.findFirstOrThrow({ where: { siteId } });
    expect(row).toMatchObject({ authority: 61, referringDomains: 90 });
  });

  it("ne lève jamais : une base en panne est journalisée", async () => {
    const broken: HistoryStore = { ...store, isTracked: async () => { throw new Error("base indisponible"); } };
    await expect(recordCompetitorSnapshot({ siteId, domain: "rival.com", data: view(), collectedAt: "2026-10-05T10:00:00Z", deps: { store: broken, cache: emptyCache(), log } })).resolves.toBe(false);
    expect(log).toHaveBeenCalled();
  });
});

describe("loadCompetitorHistory (vraie base)", () => {
  it("renvoie le site d'abord, les concurrents ensuite, points triés ; null pour un site inconnu", async () => {
    const deps = { cache: emptyCache(), log };
    await recordCompetitorSnapshot({ siteId, domain: "rival.com", data: view(), collectedAt: "2026-10-05T00:00:00Z", deps });
    await recordCompetitorSnapshot({ siteId, domain: "rival.com", data: view({ estimatedTraffic: 10 }), collectedAt: "2026-09-05T00:00:00Z", deps });
    await recordCompetitorSnapshot({ siteId, domain: "site.com", data: view(), collectedAt: "2026-10-05T00:00:00Z", deps });
    const h = await loadCompetitorHistory(siteId);
    expect(h?.domains.map((d) => d.domain)).toEqual(["site.com", "rival.com", "autre.com"]);
    expect(h?.domains[1].points.map((p) => p.month)).toEqual(["2026-09", "2026-10"]);
    expect(h?.domains.map((d) => d.hasTrend)).toEqual([false, true, false]);
    expect(h?.hasAny).toBe(true);
    expect(await loadCompetitorHistory("inconnu")).toBeNull();
  });
});

describe("refreshCompetitorSnapshotsMonthly", () => {
  const NOW = new Date("2026-10-15T08:00:00Z");
  const labs = {} as LabsDeps;

  function envelope(over: Partial<DomainViewEnvelope>): DomainViewEnvelope {
    return {
      status: "ready",
      data: view(),
      fresh: true,
      collectedAt: "2026-10-15T07:00:00Z",
      expiresAt: null,
      estimateUsd: 0.04,
      estimateParts: [],
      chargedUsd: null,
      spend: {} as never,
      message: null,
      ...over,
    };
  }

  /** Service Labs simulé : « needs_call » tant que `execute` est faux, puis « ready » facturé `cost`. */
  function fakeLabs(opts: { cost?: number; peek?: Partial<DomainViewEnvelope>; byDomain?: Record<string, Partial<DomainViewEnvelope>> } = {}) {
    const calls: Array<{ domain: string; execute: boolean }> = [];
    const read = vi.fn(async (_deps: LabsDeps, p: { domain: string; execute: boolean }) => {
      calls.push({ domain: p.domain, execute: p.execute });
      const special = opts.byDomain?.[p.domain];
      if (special) return envelope(special);
      if (!p.execute) return envelope({ status: "needs_call", data: null, collectedAt: null, estimateUsd: opts.cost ?? 0.04, ...opts.peek });
      return envelope({ chargedUsd: opts.cost ?? 0.04, estimateUsd: opts.cost ?? 0.04 });
    });
    return { read, calls };
  }

  const run = (read: ReturnType<typeof fakeLabs>["read"], extra: { maxUsd?: number } = {}) =>
    refreshCompetitorSnapshotsMonthly({ now: NOW, ...extra, deps: { store, cache: emptyCache(), log, labs: () => labs, getDomainView: read as never } });

  it("relève le site puis chaque concurrent sans instantané du mois, avec le bilan", async () => {
    const { read, calls } = fakeLabs({ cost: 0.04 });
    const report = await run(read);
    expect(report).toEqual({ sites: 1, domains: 3, recorded: 3, skipped: 0, spentUsd: 0.12, stoppedByBudget: false });
    expect(calls.filter((c) => c.execute).map((c) => c.domain)).toEqual(["site.com", "rival.com", "autre.com"]);
    expect(await prisma.seoCompetitorSnapshot.count({ where: { siteId, month: "2026-10" } })).toBe(3);
    expect(await prisma.seoCompetitorSnapshot.count({ where: { siteId, domain: "site.com", month: "2026-10" } })).toBe(1);
  });

  it("le site déjà relevé ce mois-ci n'est pas relu", async () => {
    await prisma.seoCompetitorSnapshot.create({ data: { siteId, domain: "site.com", month: "2026-10", organicTraffic: 1, keywordsCount: 1, top3: 0, top10: 0 } });
    const { read, calls } = fakeLabs({ cost: 0.04 });
    const report = await run(read);
    expect(report).toMatchObject({ domains: 2, recorded: 2 });
    expect(calls.some((c) => c.domain === "site.com")).toBe(false);
  });

  it("le site compte dans le budget : suffisant pour 2 concurrents seuls, pas pour site + 2", async () => {
    const { read, calls } = fakeLabs({ cost: 0.5 });
    const report = await run(read, { maxUsd: 1 });
    // site (0,5) + premier concurrent (0,5) = 1 ; le second concurrent dépasserait.
    expect(report).toMatchObject({ domains: 3, recorded: 2, spentUsd: 1, stoppedByBudget: true });
    expect(calls.filter((c) => c.execute).map((c) => c.domain)).toEqual(["site.com", "rival.com"]);
  });

  it("domainsToRefresh : site en premier, normalisé, sans doublon ; rien sans concurrent", () => {
    expect(domainsToRefresh({ domain: "https://WWW.Site.com/", competitors: ["rival.com", "site.com", "rival.com"] })).toEqual(["site.com", "rival.com"]);
    expect(domainsToRefresh({ domain: "site.com", competitors: [] })).toEqual([]);
  });

  it("idempotent : tout est à jour = aucun appel du tout", async () => {
    await run(fakeLabs().read);
    const second = fakeLabs();
    const report = await run(second.read);
    expect(second.read).not.toHaveBeenCalled();
    expect(report).toMatchObject({ domains: 0, recorded: 0, spentUsd: 0, stoppedByBudget: false });
  });

  it("un cache valide ne coûte rien : lecture seule, instantané enregistré", async () => {
    const { read, calls } = fakeLabs({ byDomain: { "site.com": {}, "rival.com": {}, "autre.com": {} } });
    const report = await run(read);
    expect(report).toMatchObject({ recorded: 3, spentUsd: 0 });
    expect(calls.every((c) => !c.execute)).toBe(true);
  });

  it("s'arrête AVANT de dépasser le budget", async () => {
    const { read, calls } = fakeLabs({ cost: 0.6 });
    const report = await run(read, { maxUsd: 1 });
    // 0,6 dépensé pour le site ; le suivant (0,6 de plus = 1,2) dépasserait 1.
    expect(report).toMatchObject({ recorded: 1, spentUsd: 0.6, stoppedByBudget: true });
    expect(calls.filter((c) => c.execute)).toHaveLength(1);
  });

  it("le budget par défaut est documenté", () => {
    expect(COMPETITOR_REFRESH_MAX_USD_PER_RUN).toBe(1);
  });

  it("DataForSEO non configuré ou plafond atteint : rien n'est appelé en facturé, on s'arrête", async () => {
    for (const status of ["not_configured", "cap_reached"] as const) {
      const { read, calls } = fakeLabs({ peek: { status } });
      const report = await run(read);
      expect(report).toMatchObject({ recorded: 0, spentUsd: 0, stoppedByBudget: false });
      expect(calls.filter((c) => c.execute)).toHaveLength(0);
    }
  });

  it("ignore un site sans code de lieu, un site archivé, un site sans concurrent", async () => {
    await prisma.site.update({ where: { id: siteId }, data: { country: "ZZ" } });
    const other = await prisma.site.create({ data: { name: "Archivé", domain: "arch.com", scopeValue: "arch.com", country: "ci", language: "fr", archivedAt: new Date() } });
    await prisma.siteCompetitor.create({ data: { siteId: other.id, domain: "x.com" } });
    await prisma.site.create({ data: { name: "Seul", domain: "seul.com", scopeValue: "seul.com", country: "ci", language: "fr" } });
    const { read } = fakeLabs();
    const report = await run(read);
    expect(read).not.toHaveBeenCalled();
    expect(report).toMatchObject({ sites: 0, recorded: 0 });
  });

  it("site sans code de lieu avec 2 concurrents : 3 domaines ignorés (site compris), aucun appel", async () => {
    await prisma.site.update({ where: { id: siteId }, data: { country: "ZZ" } });
    const { read } = fakeLabs();
    const report = await run(read);
    expect(read).not.toHaveBeenCalled();
    expect(report).toMatchObject({ sites: 0, recorded: 0, skipped: 3 });
  });

  it("une erreur sur un concurrent n'arrête pas les suivants", async () => {
    const { read } = fakeLabs({ cost: 0.01 });
    const failing = vi.fn(async (d: LabsDeps, p: { domain: string; execute: boolean }) => {
      if (p.domain === "rival.com") throw new Error("réseau coupé");
      return read(d, p);
    });
    const report = await run(failing as never);
    expect(report).toMatchObject({ recorded: 2, skipped: 1 });
    expect(log).toHaveBeenCalled();
  });
});
