import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendStatus } from "@/lib/seo/rank-types";
import type { IdeasEngineRequest, KeywordEngine, KeywordEnvelope, OverviewRequest, SerpRequest } from "@/lib/seo/keywords-research/engine-types";
import type { KeywordIdea, KeywordIdeasResult, KeywordOverview, KeywordSerpOverview } from "@/lib/seo/keywords-research/types";

/** Routes de la stratégie de contenu, contre une vraie base SQLite temporaire et un moteur simulé (aucun réseau, aucun appel payant réel). */

const holder = vi.hoisted(() => ({ engine: null as unknown }));

vi.mock("@/lib/seo/keywords-research/service-default", () => ({
  getKeywordEngine: () => holder.engine,
}));

let dir: string;
let db: typeof import("@/lib/db");
let list: typeof import("./route");
let state: typeof import("./[strategyId]/route");
let run: typeof import("@/lib/seo/keywords-research/strategy-run");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-strategie-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  list = await import("./route");
  state = await import("./[strategyId]/route");
  run = await import("@/lib/seo/keywords-research/strategy-run");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────
// Moteur simulé : cache en mémoire, compteur d'appels payants
// ─────────────────────────────────────────────────────────────

const PLACE = { locationCode: 2250, languageCode: "fr" };
const FIXED_NOW = "2026-10-22T10:00:00.000Z";
const PRICE = { ideas: 0.05, serp: 0.01, overview: 0.02 };

const idea = (keyword: string, volume: number | null): KeywordIdea => ({
  keyword,
  volume,
  difficulty: 30,
  difficultyLevel: null,
  intent: null,
  cpc: null,
  competition: null,
  wordCount: keyword.split(" ").length,
  serpFeatures: [],
});

class FakeEngine implements KeywordEngine {
  /** Clés des appels payants réellement exécutés (un doublon = double paiement). */
  readonly paidKeys: string[] = [];
  paidUsd = 0;
  /** Nombre d'appels payants permis avant « plafond atteint » ; null = illimité. */
  capAfter: number | null = null;
  configured = true;
  gate: Promise<void> | null = null;
  private cache = new Set<string>();

  constructor(private readonly ideasBySeed: Record<string, KeywordIdea[]>) {}

  get paidCalls(): number {
    return this.paidKeys.length;
  }

  private spend(): SpendStatus {
    return { month: "2026-10", spentUsd: this.paidUsd, capUsd: 50, remainingUsd: 50 - this.paidUsd, paused: false, configured: this.configured };
  }

  private envelope<T>(status: KeywordEnvelope<T>["status"], data: T | null, fromCache: boolean, estimateUsd: number, charged: number | null): KeywordEnvelope<T> {
    return {
      status,
      data,
      fromCache,
      fresh: data !== null,
      collectedAt: data ? FIXED_NOW : null,
      dataDate: data ? "2026-10-22" : null,
      expiresAt: null,
      estimateUsd,
      estimateParts: [],
      chargedUsd: charged,
      spend: this.spend(),
      message: null,
    };
  }

  private async serve<T>(key: string, execute: boolean, price: number, build: () => T): Promise<KeywordEnvelope<T>> {
    if (this.cache.has(key)) return this.envelope("ready", build(), true, price, null);
    if (!execute) return this.envelope<T>("needs_call", null, false, price, null);
    if (this.gate) await this.gate;
    if (!this.configured) return this.envelope<T>("not_configured", null, false, price, null);
    if (this.capAfter !== null && this.paidCalls >= this.capAfter) return this.envelope<T>("cap_reached", null, false, price, null);
    this.paidKeys.push(key);
    this.paidUsd += price;
    this.cache.add(key);
    return this.envelope("ready", build(), false, price, price);
  }

  async ideas(request: IdeasEngineRequest): Promise<KeywordEnvelope<KeywordIdeasResult>> {
    const list = this.ideasBySeed[request.query] ?? [];
    return this.serve(`ideas|${request.query}`, request.execute, PRICE.ideas, () => ({
      mode: request.mode,
      seed: request.query,
      ...PLACE,
      ideas: list,
      total: list.length,
      estimatedCostUsd: PRICE.ideas,
      actualCostUsd: 0,
      fromCache: false,
      collectedAt: FIXED_NOW,
    }));
  }

  async serp(request: SerpRequest): Promise<KeywordEnvelope<KeywordSerpOverview>> {
    const urls = [1, 2, 3, 4].map((p) => `https://${request.query.startsWith("autre") ? "b" : "a"}.example.com/p${p}`);
    return this.serve(`serp|${request.query}`, request.execute, PRICE.serp, () => ({
      query: request.query,
      ...PLACE,
      rows: urls.map((url, i) => ({ position: i + 1, url, domain: null, title: null, estimatedTraffic: null, keywordsCount: null })),
      collectedAt: FIXED_NOW,
    }));
  }

  async overview(request: OverviewRequest): Promise<KeywordEnvelope<KeywordOverview>> {
    return this.serve(`overview|${request.query}`, request.execute, PRICE.overview, () => ({
      query: request.query,
      ...PLACE,
      volume: 1000,
      globalVolume: null,
      trend: [],
      difficulty: 40,
      difficultyLevel: null,
      intent: null,
      cpc: null,
      competition: null,
      serpFeatures: [],
      trafficPotential: null,
      parentTopic: null,
      collectedAt: FIXED_NOW,
    }));
  }

  async card(): Promise<never> {
    throw new Error("non utilisé");
  }
}

/** Graine « assurance auto » avec 8 idées : 9 relevés au total. */
function newEngine(): FakeEngine {
  const ideas: KeywordIdea[] = [idea("assurance auto", 10000)];
  for (let i = 0; i < 8; i++) ideas.push(idea(`assurance auto s${i}`, 5000 - i * 100));
  return new FakeEngine({ "assurance auto": ideas, "autre sujet": [idea("autre sujet", 800)] });
}

let engine: FakeEngine;
beforeEach(() => {
  engine = newEngine();
  holder.engine = engine;
});

// ─────────────────────────────────────────────────────────────
// Appels
// ─────────────────────────────────────────────────────────────

let counter = 0;
async function newSite(archived = false): Promise<string> {
  counter += 1;
  const site = await db.prisma.site.create({
    data: { name: `Site ${counter}`, domain: `site${counter}.example.com`, scopeValue: `site${counter}.example.com`, country: "ci", language: "fr", archivedAt: archived ? new Date() : null },
  });
  return site.id;
}

const BASE = "http://localhost/api/seo/x/mots-cles/strategie";
const post = (siteId: string, body: unknown, raw?: string) =>
  list.POST(new Request(BASE, { method: "POST", headers: { "Content-Type": "application/json" }, body: raw ?? JSON.stringify(body) }), { params: Promise.resolve({ siteId }) } as never);
const getList = (siteId: string, query = "") => list.GET(new Request(BASE + query), { params: Promise.resolve({ siteId }) } as never);
const getState = (siteId: string, strategyId: string) => state.GET(new Request(`${BASE}/${strategyId}`), { params: Promise.resolve({ siteId, strategyId }) } as never);

const START = { action: "start", seeds: ["assurance auto"], ...PLACE };

async function startAndWait(siteId: string, body: Record<string, unknown> = START): Promise<string> {
  const res = await post(siteId, body);
  expect(res.status).toBe(202);
  const { strategy } = await res.json();
  await run.waitForStrategy(strategy.id);
  return strategy.id;
}

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

describe("POST strategie : devis", () => {
  it("rend le devis sans aucun appel payant", async () => {
    const site = await newSite();
    const res = await post(site, { action: "quote", seeds: ["assurance auto"], ...PLACE });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const quote = await res.json();
    expect(quote).toMatchObject({ status: "needs_call", spend: { configured: true, capUsd: 50 } });
    expect(quote.estimateUsd).toBeGreaterThan(0);
    expect(quote.worstCaseUsd).toBeGreaterThanOrEqual(quote.estimateUsd);
    expect(engine.paidCalls).toBe(0);
    expect(await db.prisma.seoContentStrategy.count({ where: { siteId: site } })).toBe(0);
  });

  it("site archivé : le devis reste permis (lecture)", async () => {
    const site = await newSite(true);
    const res = await post(site, { action: "quote", seeds: ["assurance auto"], ...PLACE });
    expect(res.status).toBe(200);
    expect(engine.paidCalls).toBe(0);
  });

  it("site inconnu : 404", async () => {
    expect((await post("inconnu", { action: "quote", seeds: ["a"], ...PLACE })).status).toBe(404);
    expect((await getList("inconnu")).status).toBe(404);
  });
});

describe("POST strategie : lancement", () => {
  it("202 tout de suite, puis l'état suit jusqu'à DONE", async () => {
    const site = await newSite();
    const res = await post(site, START);
    expect(res.status).toBe(202);
    const { strategy } = await res.json();
    expect(strategy).toMatchObject({ siteId: site, seeds: ["assurance auto"], status: "RUNNING", result: null });

    await run.waitForStrategy(strategy.id);
    const res2 = await getState(site, strategy.id);
    expect(res2.status).toBe(200);
    const body = await res2.json();
    expect(body.strategy.status).toBe("DONE");
    expect(body.strategy.result.topics.length).toBeGreaterThan(0);
    expect(body.strategy.costUsd).toBeGreaterThan(0);
    expect(body.progress).toMatchObject({ phase: "done" });
    expect(body.resumable).toBe(false);

    const listed = await (await getList(site)).json();
    expect(listed.strategies.map((s: { id: string }) => s.id)).toEqual([strategy.id]);
  });

  it("la lecture de l'état ne facture jamais et ne relance rien", async () => {
    const site = await newSite();
    const id = await startAndWait(site);
    const paid = engine.paidCalls;
    await getState(site, id);
    await getState(site, id);
    await getList(site);
    expect(engine.paidCalls).toBe(paid);
  });

  it("6 graines : 400 ; 0 graine : 400 ; doublons : 400 ; rien n'est créé", async () => {
    const site = await newSite();
    for (const seeds of [["a", "b", "c", "d", "e", "f"], [], ["a", "A "]]) {
      const res = await post(site, { action: "start", seeds, ...PLACE });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/mot/);
    }
    expect(await db.prisma.seoContentStrategy.count({ where: { siteId: site } })).toBe(0);
    expect(engine.paidCalls).toBe(0);
  });

  it("plafond mensuel atteint : 402 cap_reached, rien n'est lancé", async () => {
    const site = await newSite();
    engine.paidUsd = 49.99;
    const res = await post(site, START);
    expect(res.status).toBe(402);
    expect((await res.json()).code).toBe("cap_reached");
    expect(await db.prisma.seoContentStrategy.count({ where: { siteId: site } })).toBe(0);
  });

  it("identifiants absents : 503 not_configured", async () => {
    const site = await newSite();
    engine.configured = false;
    const res = await post(site, START);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("not_configured");
  });

  it("devis supérieur à maxCostUsd : 409 cost_changed", async () => {
    const site = await newSite();
    const res = await post(site, { ...START, maxCostUsd: 0.0001 });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("cost_changed");
  });

  it("second lancement simultané : 409 strategy_running, puis possible après la fin", async () => {
    const site = await newSite();
    let release: () => void = () => undefined;
    engine.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = await post(site, START);
    expect(first.status).toBe(202);
    const { strategy } = await first.json();

    const second = await post(site, START);
    expect(second.status).toBe(409);
    expect((await second.json()).code).toBe("strategy_running");

    const running = await (await getState(site, strategy.id)).json();
    expect(running.strategy.status).toBe("RUNNING");
    expect(running.resumable).toBe(false);

    release();
    await run.waitForStrategy(strategy.id);
    expect((await (await getState(site, strategy.id)).json()).strategy.status).toBe("DONE");
  });

  it("site archivé : lancement refusé (409 site_archived)", async () => {
    const site = await newSite(true);
    const res = await post(site, START);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("site_archived");
    expect(engine.paidCalls).toBe(0);
  });
});

describe("POST strategie : reprise", () => {
  it("reprise d'une stratégie interrompue : sans double paiement, jusqu'à DONE", async () => {
    const site = await newSite();
    engine.capAfter = 3;
    const id = await startAndWait(site);
    const failed = await (await getState(site, id)).json();
    expect(failed.strategy.status).toBe("FAILED");
    expect(failed.strategy.error).toMatch(/plafond/);
    expect(failed.resumable).toBe(true);
    expect(failed.progress.phase).toBe("failed");
    expect(engine.paidCalls).toBe(3);

    engine.capAfter = null;
    const res = await post(site, { action: "resume", strategyId: id });
    expect(res.status).toBe(202);
    expect((await res.json()).strategy).toMatchObject({ id, status: "RUNNING", error: null });
    await run.waitForStrategy(id);

    const done = await (await getState(site, id)).json();
    expect(done.strategy.status).toBe("DONE");
    // Aucune clé payée deux fois : ce qui l'était déjà a été relu dans le cache.
    expect(new Set(engine.paidKeys).size).toBe(engine.paidKeys.length);
    expect(engine.paidCalls).toBe(10);
  });

  it("reprise d'une stratégie terminée : 409 strategy_done, rien de payé", async () => {
    const site = await newSite();
    const id = await startAndWait(site);
    const paid = engine.paidCalls;
    const res = await post(site, { action: "resume", strategyId: id });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("strategy_done");
    expect(engine.paidCalls).toBe(paid);
  });

  it("stratégie inconnue : 404", async () => {
    const site = await newSite();
    expect((await post(site, { action: "resume", strategyId: "inconnue" })).status).toBe(404);
    expect((await getState(site, "inconnue")).status).toBe(404);
  });
});

describe("isolation entre sites", () => {
  it("la stratégie du site A est introuvable depuis le site B (lecture, reprise, liste)", async () => {
    const a = await newSite();
    const b = await newSite();
    engine.capAfter = 2;
    const id = await startAndWait(a);
    engine.capAfter = null;
    const paid = engine.paidCalls;

    expect((await getState(b, id)).status).toBe(404);
    expect((await post(b, { action: "resume", strategyId: id })).status).toBe(404);
    expect((await (await getList(b)).json()).strategies).toEqual([]);
    expect((await (await getList(a)).json()).strategies).toHaveLength(1);
    expect(engine.paidCalls).toBe(paid);
    // La stratégie de A n'a pas bougé.
    expect((await (await getState(a, id)).json()).strategy.status).toBe("FAILED");
  });
});

describe("GET strategie : liste et limite", () => {
  it("récentes d'abord, limite respectée, limite invalide : 400 en français", async () => {
    const site = await newSite();
    for (let i = 0; i < 3; i++) {
      await db.prisma.seoContentStrategy.create({
        data: { siteId: site, seeds: JSON.stringify([`s${i}`]), ...PLACE, status: "DONE", createdAt: new Date(Date.UTC(2026, 9, 20 + i)) },
      });
    }
    const all = await (await getList(site)).json();
    expect(all.strategies.map((s: { seeds: string[] }) => s.seeds[0])).toEqual(["s2", "s1", "s0"]);
    expect((await (await getList(site, "?limite=2")).json()).strategies).toHaveLength(2);
    for (const bad of ["0", "51", "abc"]) {
      const res = await getList(site, `?limite=${bad}`);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/limite/);
    }
  });
});

describe("corps invalide", () => {
  it("corps trop gros : 400", async () => {
    const site = await newSite();
    const res = await post(site, null, JSON.stringify({ action: "quote", seeds: ["x".repeat(2_000_000)], ...PLACE }));
    expect(res.status).toBe(400);
    expect(engine.paidCalls).toBe(0);
  });

  it("action inconnue, absente ou JSON illisible : 400 en français", async () => {
    const site = await newSite();
    for (const body of [{ action: "supprimer", seeds: ["a"], ...PLACE }, { seeds: ["a"], ...PLACE }]) {
      const res = await post(site, body);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/Action inconnue/);
    }
    expect((await post(site, null, "{pas du json")).status).toBe(400);
    expect(engine.paidCalls).toBe(0);
  });
});
