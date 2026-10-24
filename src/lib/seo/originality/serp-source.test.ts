import { describe, expect, it } from "vitest";
import { DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { NOW, envelope, mockTransport } from "@/lib/dataforseo/test-helpers";
import { keywordCacheTarget } from "@/lib/seo/keywords-research/cost";
import { createMemorySerpTopCache, getSerpTop10 } from "@/lib/seo/writing/serp-top10";
import { createOriginalityLedger, fetchSerpRows, isSerpConfigured, peekSerpTop10, serpCacheTarget } from "./serp-source";

const organic = (rank: number) => ({
  type: "organic",
  rank_group: rank,
  rank_absolute: rank,
  url: `https://www.site${rank}.fr/page`,
  domain: `www.site${rank}.fr`,
  title: `Titre ${rank}`,
  description: `Description ${rank}`,
});
const RESULT = { items: [organic(1), organic(2), organic(3)] };
const task = { id: "t-1", status_code: 20000, cost: 0.0021, result: [RESULT] };
const P = { keyword: "  Logiciel   Immo ", locationCode: 2250, languageCode: "fr" };
const DAY = 86_400_000;

const boom = (): never => {
  throw new Error("accès interdit");
};

function setup() {
  const transport = mockTransport(() => envelope([task]));
  const ledger = createMemorySpendLedger();
  const cache = createMemorySerpTopCache();
  return { transport, ledger, cache, deps: { transport, ledger, cache, now: () => NOW } };
}

describe("serpCacheTarget", () => {
  it("même cible que getSerpTop10", async () => {
    const { deps, cache } = setup();
    await getSerpTop10(P, deps);
    expect([...cache.rows.keys()]).toEqual([`${serpCacheTarget("logiciel immo")}|2250|fr`]);
    expect(serpCacheTarget("logiciel immo")).toBe(keywordCacheTarget("logiciel immo", { format: "brief-top10" }));
  });
});

describe("peekSerpTop10", () => {
  it("retrouve le relevé écrit par getSerpTop10, mêmes lignes", async () => {
    const { deps, cache } = setup();
    const written = await getSerpTop10(P, deps);
    const seen = await peekSerpTop10(P, { cache, now: () => NOW });
    expect(seen).toMatchObject({ keyword: "logiciel immo", fromCache: true, costUsd: 0 });
    expect(seen?.rows).toEqual(written.rows);
    expect(seen?.collectedAt).toBe(written.collectedAt);
  });
  it("ne touche ni transport ni compteur", async () => {
    const { deps, cache } = setup();
    await getSerpTop10(P, deps);
    const calls = deps.transport.calls.length;
    await peekSerpTop10(P, { cache, now: () => NOW });
    expect(deps.transport.calls).toHaveLength(calls);
    expect(deps.ledger.entries).toHaveLength(1);
  });
  it("absent, périmé (31 jours), illisible ou mot-clé vide : null", async () => {
    const { deps, cache } = setup();
    expect(await peekSerpTop10(P, { cache, now: () => NOW })).toBeNull();
    await getSerpTop10(P, deps);
    expect(await peekSerpTop10(P, { cache, now: () => new Date(NOW.getTime() + 29 * DAY) })).not.toBeNull();
    expect(await peekSerpTop10(P, { cache, now: () => new Date(NOW.getTime() + 31 * DAY) })).toBeNull();
    await cache.put(serpCacheTarget("autre"), 2250, "fr", { payload: { v: 2, rows: "?" }, itemCount: 0, collectedAt: NOW });
    expect(await peekSerpTop10({ ...P, keyword: "autre" }, { cache, now: () => NOW })).toBeNull();
    expect(await peekSerpTop10({ ...P, keyword: "   " }, { cache: { get: boom, put: boom } })).toBeNull();
  });
});

describe("createOriginalityLedger", () => {
  it("réécrit le service et délègue la lecture", async () => {
    const base = createMemorySpendLedger();
    const ledger = createOriginalityLedger(base);
    await ledger.record({ service: "serp_live_top10", costUsd: 0.01, taskId: "x", at: NOW });
    expect(base.entries).toEqual([expect.objectContaining({ service: "originality_serp", costUsd: 0.01, taskId: "x" })]);
    expect(await ledger.monthSpentUsd("2026-10")).toBeCloseTo(0.01);
  });
});

describe("isSerpConfigured", () => {
  it("transport ou identifiants", () => {
    expect(isSerpConfigured({ transport: mockTransport(() => envelope([])) })).toBe(true);
    expect(isSerpConfigured({ env: {} })).toBe(false);
    expect(isSerpConfigured({ env: { DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" } })).toBe(true);
  });
});

describe("fetchSerpRows", () => {
  it("sert le cache frais sans identifiants ni transport", async () => {
    const { deps, cache } = setup();
    await getSerpTop10(P, deps);
    const res = await fetchSerpRows(P, { cache, now: () => NOW, env: {}, ledger: { monthSpentUsd: boom, record: boom } });
    expect(res).toMatchObject({ fromCache: true, costUsd: 0 });
    expect(res.rows).toHaveLength(3);
  });
  it("sans cache ni identifiants : DataForSeoNotConfiguredError", async () => {
    const cache = createMemorySerpTopCache();
    await expect(fetchSerpRows(P, { cache, env: {}, ledger: createMemorySpendLedger() })).rejects.toBeInstanceOf(DataForSeoNotConfiguredError);
  });
  it("deux appels simultanés : une seule requête, dépense étiquetée originality_serp au coût réel", async () => {
    const { deps, transport, ledger } = setup();
    const [a, b] = await Promise.all([fetchSerpRows(P, deps), fetchSerpRows(P, deps)]);
    expect(transport.calls).toHaveLength(1);
    expect(a.fromCache).toBe(false);
    expect(b.rows).toEqual(a.rows);
    expect(ledger.entries).toEqual([expect.objectContaining({ service: "originality_serp", costUsd: 0.0021 })]);
    // Un seul des deux appelants porte le coût (l'autre a profité du même relevé).
    expect(a.costUsd + b.costUsd).toBe(0.0021);
    expect([a.fromCache, b.fromCache].filter(Boolean)).toHaveLength(1);
  });
  it("plafond atteint : DataForSeoCapReachedError sans envoi", async () => {
    const { transport, cache } = setup();
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 29.999, at: NOW }]);
    await expect(fetchSerpRows(P, { transport, ledger, cache, now: () => NOW, monthlyCapUsd: 30 })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    expect(transport.calls).toHaveLength(0);
  });
});
