import { describe, expect, it, vi } from "vitest";
import { estimateMaxCostUsd } from "@/lib/seo/ai/pricing";
import { AI_COMPLETE_MAX_ATTEMPTS } from "@/lib/seo/ai/types";
import { SERP_LIVE_COST_PER_PAGE_USD, keywordCacheTarget } from "@/lib/seo/keywords-research/cost";
import type { AiPort } from "./ai-port";
import { BRIEF_MAX_OUTPUT_TOKENS, BRIEF_VARIABLE_USER_MAX_CHARS, buildBriefRequest } from "./brief";
import { BRIEF_MAX_AI_CALLS, briefCostChangedMessage, buildBriefQuote, getBriefQuote, type BriefQuoteInput } from "./brief-quote";
import { createMemorySerpTopCache } from "./serp-top10";

const MODEL = "deepseek/deepseek-v4.1-flash-1017";
const NOW = new Date("2026-12-05T10:00:00.000Z");

function input(overrides: Partial<BriefQuoteInput> = {}): BriefQuoteInput {
  return {
    keyword: "bulletin scolaire en ligne",
    site: { name: "EcoleDigitale", domain: "ecoledigitale.allianceconsultants.net", archived: false },
    profile: null,
    locationCode: 2384,
    serpCachedAt: null,
    serpConfigured: true,
    ai: { configured: true, model: MODEL },
    remainingAiUsd: 25,
    ...overrides,
  };
}

/** Le même calcul, refait à la main à partir des estimations existantes. */
function expectedAiPerCall(keyword: string): number {
  const req = buildBriefRequest({
    keyword,
    profile: null,
    site: { name: "EcoleDigitale", domain: "ecoledigitale.allianceconsultants.net" },
    headings: [],
    terms: [],
    pages: [],
    fragile: true,
  });
  const chars = req.system.reduce((n, b) => n + b.text.length, 0) + req.user.length + BRIEF_VARIABLE_USER_MAX_CHARS;
  return estimateMaxCostUsd(MODEL, { inputChars: chars, maxOutputTokens: BRIEF_MAX_OUTPUT_TOKENS });
}

describe("buildBriefQuote", () => {
  it("compte autant d'appels que le client IA en fait au pire", () => {
    expect(BRIEF_MAX_AI_CALLS).toBe(AI_COMPLETE_MAX_ATTEMPTS);
  });

  it("relevé à faire : page de résultats en direct + IA (2 appels au plus), total arrondi par excès au centime", () => {
    const quote = buildBriefQuote(input());
    const perCall = expectedAiPerCall("bulletin scolaire en ligne");
    expect(quote.ai.perCallUsd).toBe(perCall);
    expect(quote.ai.usd).toBeCloseTo(perCall * BRIEF_MAX_AI_CALLS, 10);
    expect(quote.serp).toEqual({ cached: false, collectedAt: null, usd: SERP_LIVE_COST_PER_PAGE_USD });
    const raw = perCall * 2 + SERP_LIVE_COST_PER_PAGE_USD;
    expect(quote.totalUsd).toBeGreaterThanOrEqual(raw);
    // Somme des deux parts arrondies chacune par excès au centime : au plus 2 centimes au-dessus du coût brut.
    expect(quote.totalUsd).toBeLessThan(raw + 0.02);
    const ceilCent = (v: number) => Math.ceil(Math.round(v * 1e6) / 1e4) / 100;
    expect(quote.totalUsd).toBeCloseTo(ceilCent(quote.ai.usd) + ceilCent(quote.serp.usd), 10);
    expect(Math.round(quote.totalUsd * 100)).toBeCloseTo(quote.totalUsd * 100, 8);
    expect(quote.block).toBeNull();
    // Un majorant : bien au-dessus du coût réel observé en production (≈ 0,0017 $ d'IA).
    expect(quote.ai.usd).toBeGreaterThan(0.0017);
  });

  it("relevé en cache : gratuit", () => {
    const quote = buildBriefQuote(input({ serpCachedAt: "2026-12-01T00:00:00.000Z" }));
    expect(quote.serp).toEqual({ cached: true, collectedAt: "2026-12-01T00:00:00.000Z", usd: 0 });
    expect(quote.totalUsd).toBeLessThanOrEqual(buildBriefQuote(input()).totalUsd);
  });

  it("modèle inconnu : tarif le plus élevé, donc devis plus haut", () => {
    expect(buildBriefQuote(input({ ai: { configured: true, model: "inconnu/x" } })).ai.usd).toBeGreaterThan(buildBriefQuote(input()).ai.usd);
  });

  it.each([
    [{ site: { name: "s", domain: "s.ci", archived: true } }, "site_archived"],
    [{ keyword: "  " }, "no_keyword"],
    [{ locationCode: null }, "no_location"],
    [{ ai: { configured: false, model: MODEL } }, "ai_not_configured"],
    [{ serpConfigured: false }, "serp_not_configured"],
    [{ remainingAiUsd: 0 }, "cap_reached"],
    [{ remainingAiUsd: 0.000001 }, "cap_reached"],
  ] as const)("obstacle %# : %s", (overrides, code) => {
    expect(buildBriefQuote(input(overrides as Partial<BriefQuoteInput>)).block?.code).toBe(code);
  });

  it("DataForSEO absent mais relevé en cache : pas d'obstacle ; plafond inconnu : pas d'obstacle", () => {
    expect(buildBriefQuote(input({ serpConfigured: false, serpCachedAt: "2026-12-01T00:00:00.000Z" })).block).toBeNull();
    expect(buildBriefQuote(input({ remainingAiUsd: null })).block).toBeNull();
  });
});

describe("briefCostChangedMessage", () => {
  it("montant confirmé suffisant : null ; dépassé ou illisible : message", () => {
    expect(briefCostChangedMessage({ totalUsd: 0.03 }, 0.03)).toBeNull();
    expect(briefCostChangedMessage({ totalUsd: 0.03 }, 0.05)).toBeNull();
    expect(briefCostChangedMessage({ totalUsd: 0.04 }, 0.03)).toBe("Le coût estimé a changé (0,04 $ au lieu de 0,03 $). Relisez le devis puis confirmez à nouveau.");
    expect(briefCostChangedMessage({ totalUsd: 0.04 }, Number.NaN)).toMatch(/un montant inconnu/);
  });
});

describe("getBriefQuote", () => {
  const ai = (configured = true) => ({ getAiState: () => ({ configured, model: MODEL, message: null }), aiComplete: vi.fn(), aiStream: vi.fn() }) as unknown as AiPort;
  const site = { name: "EcoleDigitale", domain: "ecoledigitale.allianceconsultants.net", archivedAt: null };
  const env = { DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" };

  it("lit le cache du relevé, l'état de l'IA et le reste du plafond, sans rien appeler", async () => {
    const cache = createMemorySerpTopCache();
    const port = ai();
    const remaining = vi.fn(async () => 12.5);
    const p = { site, keyword: "Bulletin scolaire en ligne", locationCode: 2384, languageCode: "fr", profile: null };
    const fresh = await getBriefQuote(p, { ai: port, serpCache: cache, env, now: () => NOW, remainingAiUsd: remaining });
    expect(fresh.serp.cached).toBe(false);
    expect(fresh.remainingAiUsd).toBe(12.5);
    expect(fresh.block).toBeNull();

    const rows = [{ position: 1, url: "https://a.ci/", domain: "a.ci", title: "A", description: null }];
    await cache.put(keywordCacheTarget("bulletin scolaire en ligne", { format: "brief-top10" }), 2384, "fr", { payload: { v: 1, rows }, itemCount: 1, collectedAt: NOW });
    const cached = await getBriefQuote(p, { ai: port, serpCache: cache, env: {}, now: () => NOW, remainingAiUsd: remaining });
    expect(cached.serp).toEqual({ cached: true, collectedAt: NOW.toISOString(), usd: 0 });
    expect(cached.block).toBeNull(); // DataForSEO absent, mais rien à relever
    expect((port.aiComplete as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it("refresh : le cache n'est pas consulté, le relevé en direct est compté (et DataForSEO doit être configuré)", async () => {
    const cache = createMemorySerpTopCache();
    const rows = [{ position: 1, url: "https://a.ci/", domain: "a.ci", title: "A", description: null }];
    await cache.put(keywordCacheTarget("bulletin scolaire en ligne", { format: "brief-top10" }), 2384, "fr", { payload: { v: 1, rows }, itemCount: 1, collectedAt: NOW });
    const get = vi.spyOn(cache, "get");
    const p = { site, keyword: "bulletin scolaire en ligne", locationCode: 2384, languageCode: "fr", profile: null };
    const deps = { ai: ai(), serpCache: cache, env, now: () => NOW, remainingAiUsd: async () => 10 };
    const cached = await getBriefQuote(p, deps);
    expect(cached.serp.usd).toBe(0);
    get.mockClear();
    const fresh = await getBriefQuote({ ...p, refresh: true }, deps);
    expect(get).not.toHaveBeenCalled();
    expect(fresh.serp).toEqual({ cached: false, collectedAt: null, usd: SERP_LIVE_COST_PER_PAGE_USD });
    expect(fresh.totalUsd).toBeGreaterThanOrEqual(cached.totalUsd);
    expect(fresh.totalUsd).toBe(buildBriefQuote(input({ remainingAiUsd: 10 })).totalUsd);
    expect((await getBriefQuote({ ...p, refresh: true }, { ...deps, env: {} })).block?.code).toBe("serp_not_configured");
  });

  it("site archivé et IA absente : rapportés dans `block`, pas en erreur", async () => {
    const p = { site: { ...site, archivedAt: new Date() }, keyword: "x", locationCode: 2384, languageCode: "fr", profile: null };
    const quote = await getBriefQuote(p, { ai: ai(false), serpCache: createMemorySerpTopCache(), env, now: () => NOW, remainingAiUsd: async () => null });
    expect(quote.block?.code).toBe("site_archived");
  });
});
