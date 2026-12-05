import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DataForSeoApiError } from "@/lib/dataforseo/errors";
import type { SpendStatus } from "@/lib/seo/rank-types";
import { estimateStrategyCost } from "./cost";
import type { IdeasEngineRequest, KeywordEngine, KeywordEnvelope, OverviewRequest, SerpRequest } from "./engine-types";
import { estimateStrategyRunCost } from "./strategy-cost";
import type { KeywordIdea, KeywordIdeasResult, KeywordOverview, KeywordSerpOverview } from "./types";

/** Stratégie de contenu : devis, exécution, état et reprise, contre une vraie base SQLite temporaire et un moteur simulé. */

let dir: string;
let db: typeof import("@/lib/db");
let run: typeof import("./strategy-run");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-strategie-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  run = await import("./strategy-run");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const PLACE = { locationCode: 2250, languageCode: "fr" };
const FIXED_NOW = new Date("2026-10-22T10:00:00.000Z");

// ─────────────────────────────────────────────────────────────
// Moteur simulé : cache en mémoire, compteur d'appels payants
// ─────────────────────────────────────────────────────────────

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

interface FakeOptions {
  ideas: Record<string, KeywordIdea[]>;
  serp: Record<string, string[]>;
  overviewVolume?: Record<string, number>;
}

class FakeEngine implements KeywordEngine {
  paidCalls = 0;
  paidUsd = 0;
  readonly executedCalls: string[] = [];
  readonly readOnlyCalls: string[] = [];
  /** Nombre d'appels payants permis avant « plafond atteint » ; null = illimité. */
  capAfter: number | null = null;
  configured = true;
  gate: Promise<void> | null = null;
  failKeywords = new Set<string>();
  crashOn: string | null = null;
  private cache = new Set<string>();

  constructor(private readonly data: FakeOptions) {}

  private spend(): SpendStatus {
    return { month: "2026-10", spentUsd: this.paidUsd, capUsd: 50, remainingUsd: 50 - this.paidUsd, paused: false, configured: this.configured };
  }

  private envelope<T>(status: KeywordEnvelope<T>["status"], data: T | null, fromCache: boolean, estimateUsd: number, charged: number | null): KeywordEnvelope<T> {
    return {
      status,
      data,
      fromCache,
      fresh: data !== null,
      collectedAt: data ? FIXED_NOW.toISOString() : null,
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
    this.executedCalls.push(key);
    if (this.gate) await this.gate;
    if (!this.configured) return this.envelope<T>("not_configured", null, false, price, null);
    if (this.capAfter !== null && this.paidCalls >= this.capAfter) return this.envelope<T>("cap_reached", null, false, price, null);
    const [kind, keyword] = key.split("|");
    if (this.failKeywords.has(keyword) && kind === "serp") throw new DataForSeoApiError("unavailable", "DataForSEO est momentanément indisponible.");
    if (this.crashOn === keyword && kind === "serp") throw new TypeError("secret-interne-xyz");
    this.paidCalls += 1;
    this.paidUsd += price;
    this.cache.add(key);
    return this.envelope("ready", build(), false, price, price);
  }

  async ideas(request: IdeasEngineRequest): Promise<KeywordEnvelope<KeywordIdeasResult>> {
    const key = `ideas|${request.query}`;
    if (!request.execute) this.readOnlyCalls.push(key);
    const list = this.data.ideas[request.query] ?? [];
    return this.serve(key, request.execute, PRICE.ideas, () => ({
      mode: request.mode,
      seed: request.query,
      ...PLACE,
      ideas: list,
      total: list.length,
      estimatedCostUsd: PRICE.ideas,
      actualCostUsd: 0,
      fromCache: false,
      collectedAt: FIXED_NOW.toISOString(),
    }));
  }

  async serp(request: SerpRequest): Promise<KeywordEnvelope<KeywordSerpOverview>> {
    const key = `serp|${request.query}`;
    if (!request.execute) this.readOnlyCalls.push(key);
    const urls = this.data.serp[request.query] ?? [];
    return this.serve(key, request.execute, PRICE.serp, () => ({
      query: request.query,
      ...PLACE,
      rows: urls.map((url, i) => ({ position: i + 1, url, domain: null, title: null, estimatedTraffic: null, keywordsCount: null })),
      collectedAt: FIXED_NOW.toISOString(),
    }));
  }

  async overview(request: OverviewRequest): Promise<KeywordEnvelope<KeywordOverview>> {
    const key = `overview|${request.query}`;
    if (!request.execute) this.readOnlyCalls.push(key);
    return this.serve(key, request.execute, PRICE.overview, () => ({
      query: request.query,
      ...PLACE,
      volume: this.data.overviewVolume?.[request.query] ?? null,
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
      collectedAt: FIXED_NOW.toISOString(),
    }));
  }

  async card(): Promise<never> {
    throw new Error("non utilisé");
  }
}

const u = (site: string, ...pages: number[]) => pages.map((p) => `https://${site}.example.com/p${p}`);

/** Graine « assurance auto » + 12 idées : 6 sur le thème « s », 6 sur le thème « t » (13 relevés au total). */
function scenario(): FakeOptions {
  const ideas: KeywordIdea[] = [idea("assurance auto", 10000)];
  const serp: Record<string, string[]> = { "assurance auto": u("s", 1, 2, 3, 4, 5) };
  for (let i = 0; i < 6; i++) {
    ideas.push(idea(`assurance auto s${i}`, 5000 - i * 100));
    serp[`assurance auto s${i}`] = u("s", 1, 2, 3, 4);
  }
  for (let i = 0; i < 6; i++) {
    ideas.push(idea(`chaussures t${i}`, 4000 - i * 100));
    serp[`chaussures t${i}`] = u("t", 1, 2, 3, 4);
  }
  // 40 idées de plus, hors du top 15 par volume : jamais relevées.
  for (let i = 0; i < 40; i++) ideas.push(idea(`bruit ${i}`, 10 + i));
  return { ideas: { "assurance auto": ideas }, serp };
}

let counter = 0;
async function newSite(): Promise<string> {
  counter += 1;
  const site = await db.prisma.site.create({ data: { name: `Site ${counter}`, domain: `site${counter}.example.com`, scopeValue: `site${counter}.example.com`, country: "ci", language: "fr" } });
  return site.id;
}

const request = (seeds: string[] = ["assurance auto"]) => ({ seeds, ...PLACE });

function depsOf(engine: FakeEngine, extra: Partial<import("./strategy-run").StrategyDeps> = {}) {
  return { engine, now: () => FIXED_NOW, ...extra };
}

async function waitUntil(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(condition()).toBe(true);
}

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

describe("quoteStrategy", () => {
  it("ne facture rien, chiffre le cas le pire quand rien n'est en cache", async () => {
    const engine = new FakeEngine(scenario());
    const quote = await run.quoteStrategy(engine, request());
    expect(engine.paidCalls).toBe(0);
    expect(engine.executedCalls).toEqual([]);
    expect(quote.status).toBe("needs_call");
    expect(quote.estimateUsd).toBeCloseTo(estimateStrategyRunCost(1).usd, 6);
    expect(quote.worstCaseUsd).toBeCloseTo(estimateStrategyRunCost(1).usd, 6);
    expect(quote.plannedKeywords).toBe(16);
    expect(quote.estimateUsd).toBeGreaterThan(estimateStrategyCost(1).usd);
    expect(quote.spend).toMatchObject({ configured: true, capUsd: 50 });
  });

  it("tient compte du cache : idées en cache, relevés payés à 0, reste au tarif des relevés", async () => {
    const engine = new FakeEngine(scenario());
    await engine.ideas({ ...PLACE, query: "assurance auto", mode: "broad", execute: true, refresh: false });
    await engine.serp({ ...PLACE, query: "assurance auto", detail: "urls", execute: true, refresh: false });
    const quote = await run.quoteStrategy(engine, request());
    // 13 mots-clés planifiés (graine + 15 meilleures idées, ici 12 sont dans le top 15), 1 déjà relevé.
    expect(quote.plannedKeywords).toBe(16);
    expect(quote.estimateUsd).toBeLessThan(quote.worstCaseUsd);
    expect(quote.parts.some((p) => /Dix premiers résultats à relever \(15\)/.test(p.label))).toBe(true);
  });

  it("tout en cache : prêt, coût nul", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request());
    await run.waitForStrategy(dto.id);
    const quote = await run.quoteStrategy(engine, request());
    expect(quote).toMatchObject({ status: "ready", estimateUsd: 0 });
  });

  it("devis supérieur au plafond restant : cap_reached ; identifiants absents : not_configured", async () => {
    const engine = new FakeEngine(scenario());
    const cap = await run.quoteStrategy(engine, request(), { getCapStatus: async () => ({ month: "2026-10", spentUsd: 49.99, capUsd: 50, remainingUsd: 0.01, paused: false, configured: true }) });
    expect(cap.status).toBe("cap_reached");
    expect(cap.message).toMatch(/plafond mensuel/);
    engine.configured = false;
    expect((await run.quoteStrategy(engine, request())).status).toBe("not_configured");
  });
});

describe("startStrategy et exécution", () => {
  it("parcours complet jusqu'à DONE : sujets, pilier, sous-pages, coût cumulé", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request(["  Assurance  AUTO "]));
    expect(dto).toMatchObject({ siteId: site, seeds: ["assurance auto"], status: "RUNNING", result: null, error: null, completedAt: null });
    await run.waitForStrategy(dto.id);

    const state = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(state.strategy.status).toBe("DONE");
    expect(state.resumable).toBe(false);
    expect(state.progress?.phase).toBe("done");
    const result = state.strategy.result;
    expect(result?.generatedAt).toBe(FIXED_NOW.toISOString());
    expect(result?.seeds).toEqual(["assurance auto"]);
    expect(result?.version).toBe(2);
    expect(result?.pillarMinKeywords).toBe(3);
    expect(result?.topics.map((t) => t.label)).toEqual(["assurance auto"]);
    expect(result?.topics[0].subpages).toHaveLength(6);
    expect(result?.topics[0].pillar.sharedUrls).toEqual(u("s", 1, 2, 3, 4));
    // Le top 15 par volume contient 6 idées « assurance auto », 6 « chaussures » et 3 « bruit » : les 9 dernières sont hors
    // sujet (aucun mot commun avec « assurance auto ») et écartées avec la raison, hors du plan.
    expect(result?.discarded?.map((k) => k.keyword)).toEqual([...[0, 1, 2, 3, 4, 5].map((i) => `chaussures t${i}`), "bruit 39", "bruit 38", "bruit 37"]);
    expect(result?.discarded?.[0].reason).toBe("Aucun mot en commun avec « assurance auto » ni avec la fiche du site."); // fiche : le nom « Site N »
    expect(result?.unassigned).toEqual([]);
    // 1 recherche d'idées + 16 relevés (la graine et 15 idées).
    expect(engine.paidCalls).toBe(1 + 16);
    expect(state.strategy.costUsd).toBeCloseTo(PRICE.ideas + 16 * PRICE.serp, 6);
    expect(state.strategy.completedAt).toBe(FIXED_NOW.toISOString());
  });

  it("complète le volume d'une graine absente des idées avec sa fiche chiffrée", async () => {
    const data: FakeOptions = {
      ideas: { "devis rapide": [idea("devis rapide pas cher", 300)] },
      serp: { "devis rapide": u("d", 1, 2, 3), "devis rapide pas cher": u("d", 1, 2, 3) },
      overviewVolume: { "devis rapide": 1000 },
    };
    const engine = new FakeEngine(data);
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request(["devis rapide"]));
    await run.waitForStrategy(dto.id);
    const state = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(state.strategy.result?.topics[0].pillar).toMatchObject({ keyword: "devis rapide", volume: 1000, difficulty: 40 });
    expect(engine.executedCalls).toContain("overview|devis rapide");
  });

  it("une erreur de relevé d'un mot-clé ne tue pas la stratégie : il est regroupé d'après ses mots", async () => {
    const engine = new FakeEngine(scenario());
    engine.failKeywords.add("assurance auto s2");
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request());
    await run.waitForStrategy(dto.id);
    const { strategy } = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(strategy.status).toBe("DONE");
    expect(strategy.result?.topics[0].subpages.map((k) => k.keyword)).toContain("assurance auto s2");
  });

  it("pertinence jugée aussi d'après la fiche du site (profil de rédaction lu en base)", async () => {
    const data: FakeOptions = {
      ideas: {
        "logiciel gestion scolaire": [
          idea("logiciel de gestion d'école", 50),
          idea("application gestion scolaire", 40),
          idea("deco bulletin scolaire", 30),
          idea("ecole de commerce et de gestion ecg", 20),
        ],
      },
      serp: {},
    };
    const site = await newSite();
    await db.prisma.seoWritingProfile.create({ data: { siteId: site, activity: "Éditeur d'un logiciel de gestion d'école", audience: "Directeurs d'écoles privées" } });
    expect(await run.loadStrategySiteContext(site)).toContain("logiciel de gestion d'école");
    const engine = new FakeEngine(data);
    const dto = await run.startStrategy(depsOf(engine), site, request(["logiciel gestion scolaire"]));
    await run.waitForStrategy(dto.id);
    const { strategy } = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(strategy.status).toBe("DONE");
    expect(strategy.result?.topics).toHaveLength(1);
    expect(strategy.result?.topics[0].keywords.map((k) => k.keyword)).toEqual(["logiciel gestion scolaire", "logiciel de gestion d'école", "application gestion scolaire"]);
    expect(strategy.result?.discarded?.map((k) => k.keyword)).toEqual(["deco bulletin scolaire", "ecole de commerce et de gestion ecg"]);
  });

  it("fiche du site illisible : la stratégie aboutit quand même, jugée sur les seuls mots-clés de départ", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine, { siteContext: async () => Promise.reject(new Error("base indisponible")) }), site, request());
    await run.waitForStrategy(dto.id);
    const { strategy } = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(strategy.status).toBe("DONE");
    expect(strategy.result?.topics[0].label).toBe("assurance auto");
  });

  it("erreur imprévue : FAILED avec un message générique, sans le détail", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const engine = new FakeEngine(scenario());
    engine.crashOn = "assurance auto s1";
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request());
    await run.waitForStrategy(dto.id);
    const { strategy, resumable } = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(strategy.status).toBe("FAILED");
    expect(strategy.error).toBe(run.STRATEGY_GENERIC_ERROR_MESSAGE);
    expect(JSON.stringify(strategy)).not.toContain("secret-interne");
    expect(resumable).toBe(true);
  });

  it("lance en tâche de fond : la réponse arrive avant la fin, l'état est lisible en cours, une seconde stratégie du même site est refusée (409)", async () => {
    const engine = new FakeEngine(scenario());
    let release: () => void = () => undefined;
    engine.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const site = await newSite();
    const otherSite = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request());
    expect(dto.status).toBe("RUNNING");
    await waitUntil(() => engine.executedCalls.length > 0);

    const state = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(state.strategy.status).toBe("RUNNING");
    expect(state.progress).toMatchObject({ phase: "ideas", stepsDone: 0, stepsTotal: 1, label: "Recherche d'idées : 0 sur 1" });
    expect(state.resumable).toBe(false);

    await expect(run.startStrategy(depsOf(engine), site, request(["autre sujet"]))).rejects.toMatchObject({ status: 409, code: "strategy_running" });
    await expect(run.resumeStrategy(depsOf(engine), site, dto.id)).rejects.toMatchObject({ status: 409, code: "strategy_running" });
    // Un autre site n'est pas bloqué.
    const other = await run.startStrategy(depsOf(new FakeEngine(scenario())), otherSite, request());
    expect(other.siteId).toBe(otherSite);
    await run.waitForStrategy(other.id);

    release();
    await run.waitForStrategy(dto.id);
    expect((await run.getStrategyState(depsOf(engine), site, dto.id)).strategy.status).toBe("DONE");
  });

  it("lancements simultanés sur le même site : un seul est accepté", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    const results = await Promise.allSettled([run.startStrategy(depsOf(engine), site, request()), run.startStrategy(depsOf(engine), site, request())]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected && rejected.status === "rejected" ? rejected.reason : null).toMatchObject({ status: 409, code: "strategy_running" });
    const ok = results.find((r) => r.status === "fulfilled");
    if (ok && ok.status === "fulfilled") await run.waitForStrategy(ok.value.id);
  });

  it("refuse plus de 5 mots-clés de départ, un doublon, aucune ligne créée", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    await expect(run.startStrategy(depsOf(engine), site, request(["a", "b", "c", "d", "e", "f"]))).rejects.toThrow(/1 à 5/);
    await expect(run.startStrategy(depsOf(engine), site, request(["a", "A "]))).rejects.toThrow();
    expect(await run.listStrategies(site)).toEqual([]);
  });

  it("402 cap_reached quand le devis dépasse le plafond ; aucune ligne, rien de payé", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    const getCapStatus = async (): Promise<SpendStatus> => ({ month: "2026-10", spentUsd: 49.95, capUsd: 50, remainingUsd: 0.05, paused: false, configured: true });
    await expect(run.startStrategy(depsOf(engine, { getCapStatus }), site, request())).rejects.toMatchObject({ status: 402, code: "cap_reached" });
    expect(engine.paidCalls).toBe(0);
    expect(await run.listStrategies(site)).toEqual([]);
  });

  it("503 not_configured sans identifiants ; 409 cost_changed au-delà de maxCostUsd", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    await expect(run.startStrategy(depsOf(engine), site, request(), { maxCostUsd: 0.01 })).rejects.toMatchObject({ status: 409, code: "cost_changed" });
    engine.configured = false;
    await expect(run.startStrategy(depsOf(engine), site, request())).rejects.toMatchObject({ status: 503, code: "not_configured" });
    expect(await run.listStrategies(site)).toEqual([]);
  });

  it("site inconnu : 404", async () => {
    await expect(run.startStrategy(depsOf(new FakeEngine(scenario())), "inconnu", request())).rejects.toMatchObject({ status: 404 });
  });
});

describe("plafond atteint puis reprise sans double paiement", () => {
  it("interrompue au 8e appel payant (idées + 7 relevés), puis reprise : seul le reste est payé", async () => {
    const engine = new FakeEngine(scenario());
    engine.capAfter = 8;
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request());
    await run.waitForStrategy(dto.id);

    const failed = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(failed.strategy.status).toBe("FAILED");
    expect(failed.strategy.error).toBe(run.STRATEGY_CAP_MESSAGE);
    expect(failed.strategy.error).not.toMatch(/DATAFORSEO_PASSWORD/);
    expect(failed.strategy.costUsd).toBeCloseTo(PRICE.ideas + 7 * PRICE.serp, 6);
    expect(failed.resumable).toBe(true);
    expect(failed.progress).toMatchObject({ phase: "failed", stepsDone: 7, stepsTotal: 16 });
    expect(failed.progress?.label).toContain("Relevé des dix premiers résultats : 7 sur 16");
    expect(engine.paidCalls).toBe(8);

    // Pas de reprise automatique : rien ne bouge sans appel explicite.
    await new Promise((r) => setTimeout(r, 30));
    expect(engine.paidCalls).toBe(8);

    // Plafond relevé : on reprend, on ne paie que les 9 relevés manquants.
    engine.capAfter = null;
    const resumed = await run.resumeStrategy(depsOf(engine), site, dto.id);
    expect(resumed).toMatchObject({ status: "RUNNING", error: null, completedAt: null });
    await run.waitForStrategy(dto.id);
    const done = await run.getStrategyState(depsOf(engine), site, dto.id);
    expect(done.strategy.status).toBe("DONE");
    expect(engine.paidCalls).toBe(1 + 16);
    expect(done.strategy.costUsd).toBeCloseTo(PRICE.ideas + 16 * PRICE.serp, 6);
    expect(done.strategy.result?.topics).toHaveLength(1);
    // Aucun appel payant n'a été refait deux fois.
    expect(engine.executedCalls.length).toBe(new Set(engine.executedCalls).size + 1); // seule répétition : l'appel refusé par le plafond, réessayé à la reprise
  });

  it("reprise refusée si le plafond est toujours atteint (402) ; stratégie terminée : 409 strategy_done", async () => {
    const engine = new FakeEngine(scenario());
    engine.capAfter = 3;
    const site = await newSite();
    const dto = await run.startStrategy(depsOf(engine), site, request());
    await run.waitForStrategy(dto.id);
    const capped = async (): Promise<SpendStatus> => ({ month: "2026-10", spentUsd: 49.99, capUsd: 50, remainingUsd: 0.01, paused: false, configured: true });
    await expect(run.resumeStrategy(depsOf(engine, { getCapStatus: capped }), site, dto.id)).rejects.toMatchObject({ status: 402, code: "cap_reached" });

    engine.capAfter = null;
    await run.resumeStrategy(depsOf(engine), site, dto.id);
    await run.waitForStrategy(dto.id);
    await expect(run.resumeStrategy(depsOf(engine), site, dto.id)).rejects.toMatchObject({ status: 409, code: "strategy_done" });
  });

  it("stratégie orpheline (RUNNING en base, aucune exécution dans le processus) : reprise possible", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    const row = await db.prisma.seoContentStrategy.create({
      data: { siteId: site, seeds: JSON.stringify(["assurance auto"]), ...PLACE, status: "RUNNING", costUsd: 0.2 },
    });
    const before = await run.getStrategyState(depsOf(engine), site, row.id);
    expect(before.resumable).toBe(true);
    expect(before.strategy.status).toBe("RUNNING");

    // Le coût déjà enregistré est conservé et cumulé avec ce qui est payé à la reprise.
    await run.resumeStrategy(depsOf(engine), site, row.id);
    await run.waitForStrategy(row.id);
    const after = await run.getStrategyState(depsOf(engine), site, row.id);
    expect(after.strategy.status).toBe("DONE");
    expect(after.strategy.costUsd).toBeCloseTo(0.2 + PRICE.ideas + 16 * PRICE.serp, 6);
    expect(after.resumable).toBe(false);
  });
});

describe("isolation par site", () => {
  it("la stratégie d'un autre site est introuvable (état, reprise) et absente des listes", async () => {
    const engine = new FakeEngine(scenario());
    const siteA = await newSite();
    const siteB = await newSite();
    const dto = await run.startStrategy(depsOf(engine), siteA, request());
    await run.waitForStrategy(dto.id);
    await expect(run.getStrategyState(depsOf(engine), siteB, dto.id)).rejects.toMatchObject({ status: 404 });
    await expect(run.resumeStrategy(depsOf(engine), siteB, dto.id)).rejects.toMatchObject({ status: 404 });
    expect(await run.listStrategies(siteB)).toEqual([]);
    expect((await run.listStrategies(siteA)).map((s) => s.id)).toEqual([dto.id]);
  });
});

describe("listStrategies et mapStrategyRow", () => {
  it("récentes d'abord, limite 20 par défaut et 50 au plus", async () => {
    const site = await newSite();
    for (let i = 0; i < 55; i++) {
      await db.prisma.seoContentStrategy.create({ data: { siteId: site, seeds: JSON.stringify([`mot ${i}`]), ...PLACE, status: "DONE", createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)) } });
    }
    const def = await run.listStrategies(site);
    expect(def).toHaveLength(20);
    expect(def[0].seeds).toEqual(["mot 54"]);
    expect(await run.listStrategies(site, { limit: 500 })).toHaveLength(50);
    expect(await run.listStrategies(site, { limit: 3 })).toHaveLength(3);
  });

  it("résultat illisible : result nul, sans planter", async () => {
    const engine = new FakeEngine(scenario());
    const site = await newSite();
    const bad = await db.prisma.seoContentStrategy.create({ data: { siteId: site, seeds: "pas du json", ...PLACE, status: "DONE", result: "{ceci n'est pas du JSON" } });
    const wrongShape = await db.prisma.seoContentStrategy.create({ data: { siteId: site, seeds: JSON.stringify(["a"]), ...PLACE, status: "DONE", result: JSON.stringify({ topics: "non" }) } });
    const state = await run.getStrategyState(depsOf(engine), site, bad.id);
    expect(state.strategy.result).toBeNull();
    expect(state.strategy.seeds).toEqual([]);
    expect(run.mapStrategyRow(wrongShape).result).toBeNull();
  });

  it("stratégie enregistrée dans l'ancien format (format 1) : toujours lisible, telle quelle", async () => {
    const site = await newSite();
    const legacy = {
      seeds: ["logiciel gestion scolaire"],
      topics: [
        { id: "a", label: "deco bulletin scolaire", keywords: [{ keyword: "deco bulletin scolaire", volume: 30, difficulty: null }], pillar: { keyword: "deco bulletin scolaire", volume: 30, difficulty: null, sharedUrls: [] }, subpages: [] },
        { id: "b", label: "logiciel gestion scolaire", keywords: [{ keyword: "logiciel gestion scolaire", volume: 90, difficulty: 12 }], pillar: { keyword: "logiciel gestion scolaire", volume: 90, difficulty: 12, sharedUrls: [] }, subpages: [] },
      ],
      unassigned: [],
      similarity: 3,
      generatedAt: "2026-12-05T09:00:00.000Z",
    };
    const row = await db.prisma.seoContentStrategy.create({ data: { siteId: site, seeds: JSON.stringify(legacy.seeds), ...PLACE, status: "DONE", result: JSON.stringify(legacy) } });
    const state = await run.getStrategyState(depsOf(new FakeEngine(scenario())), site, row.id);
    expect(state.strategy.result).toEqual(legacy);
    expect(state.strategy.result?.version).toBeUndefined();
    expect(state.progress).toMatchObject({ phase: "done", label: "Stratégie terminée : 2 sujets" });
  });
});
