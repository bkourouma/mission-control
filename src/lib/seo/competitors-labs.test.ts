import { describe, expect, it, vi } from "vitest";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { envelope, makeClient, mockTransport, NOW, okTask, type Handler } from "@/lib/dataforseo/test-helpers";
import { HttpError } from "@/lib/http";
import {
  createMemoryLabsCache,
  createPrismaLabsCache,
  getDomainView,
  getKeywordGap,
  type LabsCacheStore,
  type LabsDeps,
  type LabsPrismaLike,
  type LabsSite,
} from "./competitors-labs";
import { GAP_RANKED_CACHE_KIND, type GapRequest } from "./competitors-types";

const SITE: LabsSite = { domain: "site.com", locationCode: 2384, languageCode: "fr" };
const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);

const OVERVIEW = "/dataforseo_labs/google/domain_rank_overview/live";
const RANKED = "/dataforseo_labs/google/ranked_keywords/live";
const INTERSECTION = "/dataforseo_labs/google/domain_intersection/live";

const kd = (keyword: string, volume: number) => ({
  keyword,
  keyword_info: { search_volume: volume, cpc: 0.5 },
  keyword_properties: { keyword_difficulty: 40 },
  search_intent_info: { main_intent: "commercial" },
});

/** Rang d'un mot-clé classé (format `ranked_keywords`). */
const rk = (keyword: string, volume: number, rank: number) => ({ keyword_data: kd(keyword, volume), ranked_serp_element: { serp_item: { type: "organic", rank_group: rank, url: `https://x/${rank}` } } });

/** Mots-clés classés renvoyés pour l'écart (appel avec `item_types`), par domaine ; domaine absent = aucun mot-clé connu. */
const GAP_LISTS: Record<string, unknown[]> = {
  "site.com": [rk("seo abidjan", 1000, 5), rk("mon exclusivité", 50, 1)],
  "a.com": [rk("seo abidjan", 1000, 2), rk("audit seo", 300, 9)],
};

/** Réponses DataForSEO simulées par chemin, avec les coûts réels de la spec (0,0121 / 0,024 / 0,072). */
function respond(costs: { overview?: number; ranked?: number; intersection?: number; gap?: number } = {}): Handler {
  return (req) => {
    if (req.path === OVERVIEW) {
      return envelope([
        okTask([{ target: "exemple.com", items: [{ metrics: { organic: { count: 120, etv: 300, estimated_paid_traffic_cost: 80, pos_1: 2, pos_2_3: 3, pos_4_10: 10 } } }] }], {
          cost: costs.overview ?? 0.0121,
        }),
      ]);
    }
    if (req.path === RANKED && (req.body as Array<Record<string, unknown>>)[0]?.item_types) {
      const items = GAP_LISTS[String((req.body as Array<Record<string, unknown>>)[0]!.target)] ?? [];
      return envelope([okTask([{ total_count: items.length > 0 ? 2000 : 0, items_count: items.length, items }], { cost: costs.gap ?? 0.072 })]);
    }
    if (req.path === RANKED) {
      return envelope([
        okTask(
          [
            {
              total_count: 321,
              items: [
                { keyword_data: kd("agence web", 900), ranked_serp_element: { serp_item: { rank_group: 3, url: "https://exemple.com/a", etv: 12.5 } } },
                { keyword_data: kd("seo", 400), ranked_serp_element: { serp_item: { rank_group: 8, url: "https://exemple.com/b", etv: 4 } } },
              ],
            },
          ],
          { cost: costs.ranked ?? 0.024 },
        ),
      ]);
    }
    if (req.path === INTERSECTION) {
      return envelope([
        okTask(
          [
            {
              total_count: 2000,
              items: [
                { keyword_data: kd("seo abidjan", 1000), intersection_result: { "1": { rank_group: 5 }, "2": { rank_group: 2 } } },
                { keyword_data: kd("audit seo", 300), intersection_result: { "2": { rank_group: 9 } } },
                { keyword_data: kd("mon exclusivité", 50), intersection_result: { "1": { rank_group: 1 } } },
              ],
            },
          ],
          { cost: costs.intersection ?? 0.072 },
        ),
      ]);
    }
    return envelope([], 40400, 404);
  };
}

function setup(opts: { handler?: Handler; spent?: number; configured?: boolean; cache?: LabsCacheStore; capUsd?: number } = {}) {
  const t = mockTransport(opts.handler ?? respond());
  const ledger = createMemorySpendLedger(opts.spent ? [{ service: "avant", costUsd: opts.spent, at: NOW }] : []);
  const { client } = makeClient(t, { ledger });
  const cache = opts.cache ?? createMemoryLabsCache();
  const deps: LabsDeps = { client: opts.configured === false ? null : client, cache, ledger, now: () => NOW, capUsd: opts.capUsd };
  return { t, ledger, cache, deps };
}

const GAP: GapRequest = { concurrents: ["a.com"], limite: 500 };
const GAP_KIND = GAP_RANKED_CACHE_KIND;
/** Clé d'une ligne quelconque (tests génériques du magasin Prisma). */
const gapKey = "a.com|site.com";

/** Liste en cache d'un domaine pour l'écart : un mot-clé « mot » (volume 100) à la position donnée. */
const listPayload = (limit: number, position: number) => ({
  v: 1,
  limit,
  total: 999,
  items: [{ keyword: "mot", position, url: null, searchVolume: 100, cpc: null, difficulty: null, intent: null, etv: null }],
});

/** Écart en cache : une ligne par domaine (site.com en 3e, a.com en 7e par défaut). */
async function seedGap(
  cache: LabsCacheStore,
  opts: { collectedAt: Date; limit?: number; loc?: number; positions?: Record<string, number> },
): Promise<void> {
  for (const [domain, position] of Object.entries(opts.positions ?? { "site.com": 3, "a.com": 7 })) {
    await cache.put(GAP_KIND, domain, opts.loc ?? 2384, "fr", { payload: listPayload(opts.limit ?? 500, position), itemCount: 1, collectedAt: opts.collectedAt });
  }
}

const overviewPayload = (extra: Record<string, unknown> = {}) => ({
  v: 1,
  overview: { target: "exemple.com", organic: { count: 50, etv: 100, estimatedPaidTrafficCost: 20, buckets: { top3: 1, "4-10": 2, "11-20": 3, "21-50": 4, "51-100": 5 } }, paid: { count: 0, etv: 0 } },
  ...extra,
});
const rankedPayload = (limit = 100) => ({ v: 1, limit, total: 77, items: [{ keyword: "ancien", position: 4, url: null, searchVolume: 10, cpc: null, difficulty: null, intent: null, etv: 1 }] });
const gapPayload = (limit: number) => ({
  v: 1,
  limit,
  total: 999,
  items: [{ keyword: "mot", searchVolume: 100, difficulty: null, intent: null, cpc: null, positions: { "site.com": 3, "a.com": 7 } }],
});

describe("estimation avant appel", () => {
  it("vue d'un domaine sans cache : 0,0121 $ + 0,024 $ (estimation exacte), aucun appel", async () => {
    const { deps, t } = setup();
    const env = await getDomainView(deps, { site: SITE, domain: "Exemple.com", execute: false, refresh: false });
    expect(env.status).toBe("needs_call");
    expect(env.data).toBeNull();
    expect(env.fresh).toBe(false);
    expect(env.estimateParts.map((p) => p.usd)).toEqual([0.01212, 0.024]);
    expect(env.estimateUsd).toBe(0.03612);
    expect(env.chargedUsd).toBeNull();
    expect(env.message).toContain("0,036 $");
    expect(env.spend).toMatchObject({ month: "2026-10", spentUsd: 0, capUsd: 50, configured: true, paused: false });
    expect(t.calls).toHaveLength(0);
  });

  it.each([
    [200, 0.072],
    [500, 0.144],
    [1000, 0.264],
  ])("écart de %i mots-clés par domaine, site + 1 concurrent : %f $ (un appel par domaine)", async (limite, usd) => {
    const { deps, t } = setup();
    const env = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["a.com"], limite }, execute: false });
    expect(env.estimateUsd).toBe(usd);
    expect(env.estimateParts).toHaveLength(2);
    expect(env.estimateParts[0]!.label).toContain("site.com");
    expect(env.estimateParts[1]!.label).toContain("a.com");
    expect(t.calls).toHaveLength(0);
  });
});

describe("écart à 6 domaines", () => {
  const FIVE = ["a.com", "b.com", "c.com", "d.com", "e.com"];

  it("accepte 5 concurrents : un appel et une ligne de cache par domaine, devis = somme des 6 appels", async () => {
    const { deps, t, cache } = setup();
    const quote = await getKeywordGap(deps, { site: SITE, request: { concurrents: FIVE, limite: 500 }, execute: false });
    expect(quote.estimateUsd).toBe(0.432);
    expect(quote.estimateParts).toHaveLength(6);
    const env = await getKeywordGap(deps, { site: SITE, request: { concurrents: [...FIVE].reverse(), limite: 500 }, execute: true });
    expect(env.status).toBe("ready");
    expect(t.calls).toHaveLength(6);
    expect(t.calls.every((c) => c.path === RANKED)).toBe(true);
    expect([...(cache as ReturnType<typeof createMemoryLabsCache>).rows.keys()].map((k) => k.split("\u0000").slice(0, 2).join(" ")).sort()).toEqual(
      ["a.com", "b.com", "c.com", "d.com", "e.com", "site.com"].map((d) => `${GAP_KIND} ${d}`),
    );
    expect(env.data?.competitors).toEqual([...FIVE].reverse());
  });

  it("refuse 6 concurrents (7 domaines) avec un message dérivé de la constante", async () => {
    const { deps, t } = setup();
    await expect(getKeywordGap(deps, { site: SITE, request: { concurrents: [...FIVE, "f.com"], limite: 500 }, execute: false })).rejects.toMatchObject({
      status: 400,
      message: "L'écart compare le site à 1 à 5 concurrents.",
    });
    expect(t.calls).toHaveLength(0);
  });

  it("les doublons et le site lui-même sont retirés avant le décompte", async () => {
    const { deps } = setup();
    const env = await getKeywordGap(deps, { site: SITE, request: { concurrents: [...FIVE, "A.com", "www.site.com"], limite: 500 }, execute: false });
    expect(env.status).toBe("needs_call");
  });
});

describe("cache", () => {
  it("cache frais : aucun appel, état prêt, estimation = coût d'un rappel complet", async () => {
    const { deps, cache, t } = setup();
    await cache.put("domain_overview", "exemple.com", 2384, "fr", { payload: overviewPayload(), itemCount: 1, collectedAt: daysAgo(3) });
    await cache.put("ranked_keywords", "exemple.com", 2384, "fr", { payload: rankedPayload(), itemCount: 1, collectedAt: daysAgo(1) });
    const get = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: false, refresh: false });
    expect(get.status).toBe("ready");
    expect(get.fresh).toBe(true);
    expect(get.message).toBeNull();
    expect(get.estimateUsd).toBe(0.03612);
    expect(get.collectedAt).toBe(daysAgo(3).toISOString());
    expect(get.expiresAt).toBe(new Date(daysAgo(3).getTime() + 30 * DAY).toISOString());
    expect(get.data?.organicKeywords).toBe(50);
    expect(get.data?.keywordTotal).toBe(77);
    const post = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false });
    expect(post.status).toBe("ready");
    expect(post.chargedUsd).toBeNull();
    expect(t.calls).toHaveLength(0);
  });

  it("périmé (31 jours) : needs_call avec l'ancien cache affiché, puis l'appel est fait", async () => {
    const { deps, cache, t } = setup();
    await seedGap(cache, { collectedAt: daysAgo(31) });
    const get = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(get.status).toBe("needs_call");
    expect(get.fresh).toBe(false);
    expect(get.data?.rows).toHaveLength(1);
    expect(get.message).toContain("plus de 30 jours");
    expect(t.calls).toHaveLength(0);
    const post = await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(t.calls).toHaveLength(2);
    expect(post.status).toBe("ready");
    expect(post.fresh).toBe(true);
    expect(post.data?.rows).toHaveLength(3);
  });

  it("30 jours moins une minute : encore valide", async () => {
    const { deps, cache, t } = setup();
    await seedGap(cache, { collectedAt: new Date(NOW.getTime() - 30 * DAY + 60_000) });
    const env = await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(env.status).toBe("ready");
    expect(t.calls).toHaveLength(0);
  });

  it("cache frais mais obtenu avec une limite inférieure : needs_call, données affichées", async () => {
    const { deps, cache, t } = setup();
    await seedGap(cache, { collectedAt: daysAgo(2), limit: 200 });
    const get = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(get.status).toBe("needs_call");
    expect(get.fresh).toBe(true);
    expect(get.data?.limit).toBe(200);
    expect(get.estimateUsd).toBe(0.144);
    await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(t.calls).toHaveLength(2);
    for (const call of t.calls) expect((call.body as Array<{ limit: number }>)[0]!.limit).toBe(500);
  });

  it("cache obtenu avec une limite supérieure : valide, et jamais remplacé par un plus petit", async () => {
    const { deps, cache, t } = setup();
    await seedGap(cache, { collectedAt: daysAgo(2), limit: 1000 });
    const env = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["a.com"], limite: 200 }, execute: true });
    expect(env.status).toBe("ready");
    expect(env.data?.limit).toBe(200);
    expect(t.calls).toHaveLength(0);
  });

  it("cache partiel de la vue d'un domaine : un seul appel, estimation de l'appel manquant", async () => {
    const { deps, cache, t } = setup();
    await cache.put("domain_overview", "exemple.com", 2384, "fr", { payload: overviewPayload(), itemCount: 1, collectedAt: daysAgo(1) });
    const get = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: false, refresh: false });
    expect(get.status).toBe("needs_call");
    expect(get.estimateParts).toHaveLength(1);
    expect(get.estimateUsd).toBe(0.024);
    expect(get.data?.organicKeywords).toBe(50);
    expect(get.fresh).toBe(false);
    const post = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false });
    expect(t.calls.map((c) => c.path)).toEqual([RANKED]);
    expect(post.status).toBe("ready");
    expect(post.chargedUsd).toBe(0.024);
  });

  it("cache par domaine : l'ordre des cibles est indifférent, les catégories sont recalculées à la lecture", async () => {
    const { deps, cache, t } = setup();
    await getKeywordGap(deps, { site: SITE, request: { concurrents: ["b.com", "a.com"], limite: 500 }, execute: true });
    expect([...(cache as ReturnType<typeof createMemoryLabsCache>).rows.keys()].map((k) => k.split("\u0000")[1]).sort()).toEqual(["a.com", "b.com", "site.com"]);
    const inverse = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["a.com", "b.com"], limite: 500 }, execute: false });
    expect(inverse.status).toBe("ready");
    expect(t.calls).toHaveLength(3);
    // Le site désigné varie : a.com devient le site, les mêmes lignes servent.
    const autre = await getKeywordGap(deps, { site: { ...SITE, domain: "a.com" }, request: { concurrents: ["site.com", "b.com"], limite: 500 }, execute: false });
    expect(autre.status).toBe("ready");
    expect(autre.data?.site).toBe("a.com");
    expect(autre.data?.rows[0]!.positions).toEqual({ "a.com": 2, "site.com": 5, "b.com": null });
    expect(t.calls).toHaveLength(3);
  });

  it("ajouter un concurrent ne refacture que lui : devis et appel limités au domaine manquant", async () => {
    const { deps, t } = setup();
    await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(t.calls).toHaveLength(2);
    const quote = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["a.com", "b.com"], limite: 500 }, execute: false });
    expect(quote.status).toBe("needs_call");
    expect(quote.estimateUsd).toBe(0.072);
    expect(quote.estimateParts.map((p) => p.label)).toEqual([expect.stringContaining("b.com")]);
    // Écart partiel jamais affiché : b.com manquant passerait pour « non classé » partout.
    expect(quote.data).toBeNull();
    const env = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["a.com", "b.com"], limite: 500 }, execute: true });
    expect(t.calls).toHaveLength(3);
    expect((t.calls[2]!.body as Array<{ target: string }>)[0]!.target).toBe("b.com");
    expect(env.chargedUsd).toBe(0.072);
    expect(env.data?.coverage?.find((c) => c.domain === "b.com")).toEqual({ domain: "b.com", returned: 0, total: 0, truncated: false });
  });

  it("charge utile illisible ou de version inconnue = absente", async () => {
    const { deps, cache } = setup();
    await seedGap(cache, { collectedAt: daysAgo(1) });
    await cache.put(GAP_KIND, "site.com", 2384, "fr", { payload: { v: 2, limit: 500, total: 1, items: [] }, itemCount: 0, collectedAt: daysAgo(1) });
    const a = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(a.status).toBe("needs_call");
    expect(a.data).toBeNull();
    await cache.put("domain_overview", "exemple.com", 2384, "fr", { payload: "n'importe quoi", itemCount: 0, collectedAt: daysAgo(1) });
    const b = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: false, refresh: false });
    expect(b.data).toBeNull();
  });

  it("le cache est indexé sur le lieu et la langue", async () => {
    const { deps, cache } = setup();
    await seedGap(cache, { collectedAt: daysAgo(1), loc: 2250 });
    const env = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(env.status).toBe("needs_call");
  });
});

describe("exécution", () => {
  it("POST de la vue : 2 appels, ranked trié par trafic, cache écrit, chargedUsd = dépense réelle", async () => {
    const { deps, t, ledger, cache } = setup({ spent: 1 });
    const env = await getDomainView(deps, { site: SITE, domain: "https://www.Exemple.com/", execute: true, refresh: false });
    expect(t.calls.map((c) => c.path)).toEqual([OVERVIEW, RANKED]);
    expect(t.calls[1]!.body).toEqual([
      { target: "exemple.com", location_code: 2384, language_code: "fr", limit: 100, offset: 0, order_by: ["ranked_serp_element.serp_item.etv,desc"] },
    ]);
    expect(env.status).toBe("ready");
    expect(env.chargedUsd).toBe(0.0361);
    expect(env.spend.spentUsd).toBe(1.0361);
    expect(ledger.entries).toHaveLength(3);
    expect(env.data).toMatchObject({ domain: "exemple.com", organicKeywords: 120, estimatedTraffic: 300, analyzedKeywords: 2, keywordTotal: 321 });
    expect(env.data?.topKeywords[0]).toMatchObject({ keyword: "agence web", traffic: 12.5 });
    expect((cache as ReturnType<typeof createMemoryLabsCache>).rows.size).toBe(2);
  });

  it("POST de l'écart : un ranked_keywords par domaine (naturels, tri par volume, limite demandée), positions fusionnées", async () => {
    const { deps, t } = setup();
    const env = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["https://A.com/", "a.com"], limite: 500 }, execute: true });
    expect(t.calls.map((c) => c.path)).toEqual([RANKED, RANKED]);
    expect(t.calls.map((c) => c.body)).toEqual(
      ["site.com", "a.com"].map((target) => [
        {
          target,
          location_code: 2384,
          language_code: "fr",
          limit: 500,
          offset: 0,
          order_by: ["keyword_data.keyword_info.search_volume,desc"],
          item_types: ["organic"],
        },
      ]),
    );
    expect(env.chargedUsd).toBe(0.144);
    expect(env.data?.rows.map((r) => r.keyword)).toEqual(["seo abidjan", "audit seo", "mon exclusivité"]);
    expect(env.data?.rows[0]!.positions).toEqual({ "site.com": 5, "a.com": 2 });
    expect(env.data?.counts).toEqual({ shared: 1, missing: 1, weak: 1, strong: 0, untapped: 1, unique: 1 });
    expect(env.data).toMatchObject({ site: "site.com", competitors: ["a.com"], limit: 500, returned: 3, total: null, source: "labs" });
    expect(env.data?.coverage).toEqual([
      { domain: "site.com", returned: 2, total: 2000, truncated: true },
      { domain: "a.com", returned: 2, total: 2000, truncated: true },
    ]);
  });

  it("refresh : relance même avec un cache frais (au-delà de 5 minutes) ; le rappel est facturé", async () => {
    const { deps, t } = setup();
    let clock = NOW;
    deps.now = () => clock;
    await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    const sans = await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(sans.chargedUsd).toBeNull();
    expect(t.calls).toHaveLength(2);
    clock = new Date(NOW.getTime() + 10 * 60_000);
    const avec = await getKeywordGap(deps, { site: SITE, request: { ...GAP, actualiser: true }, execute: true });
    expect(t.calls).toHaveLength(4);
    expect(avec.status).toBe("ready");
    expect(avec.chargedUsd).toBe(0.144);
    const vue = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false });
    expect(vue.chargedUsd).toBe(0.0361);
    clock = new Date(NOW.getTime() + 20 * 60_000);
    const vueRefresh = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: true });
    expect(t.calls).toHaveLength(4 + 2 + 2);
    expect(vueRefresh.chargedUsd).toBe(0.0361);
  });

  it("GET ne facture jamais, même sans cache ni cache périmé", async () => {
    const { deps, t, ledger } = setup();
    await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: false, refresh: false });
    await getKeywordGap(deps, { site: SITE, request: { ...GAP, actualiser: true }, execute: false });
    expect(t.calls).toHaveLength(0);
    expect(ledger.entries).toHaveLength(0);
  });

  it("double POST simultané : un seul appel Labs par clé de cache", async () => {
    const lent: Handler = async (req, i) => {
      await new Promise((r) => setTimeout(r, 25));
      return respond()(req, i);
    };
    const gap = setup({ handler: lent });
    const [a, b] = await Promise.all([
      getKeywordGap(gap.deps, { site: SITE, request: GAP, execute: true }),
      getKeywordGap(gap.deps, { site: SITE, request: GAP, execute: true }),
    ]);
    expect(gap.t.calls).toHaveLength(2);
    expect(a.status).toBe("ready");
    expect(b.status).toBe("ready");
    expect([a.chargedUsd, b.chargedUsd].filter((x) => x !== null)).toEqual([0.144]);
    expect(gap.ledger.entries).toHaveLength(2);

    const view = setup({ handler: lent });
    await Promise.all([
      getDomainView(view.deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false }),
      getDomainView(view.deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false }),
      getDomainView(view.deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false }),
    ]);
    expect(view.t.calls.map((c) => c.path).sort()).toEqual([OVERVIEW, RANKED].sort());
  });
});

describe("états", () => {
  it("pays sans code de lieu : unsupported_location, aucun appel ni estimation", async () => {
    const { deps, t } = setup();
    const site = { ...SITE, locationCode: null };
    const v = await getDomainView(deps, { site, domain: "exemple.com", execute: true, refresh: true });
    const g = await getKeywordGap(deps, { site, request: GAP, execute: true });
    for (const env of [v, g]) {
      expect(env.status).toBe("unsupported_location");
      expect(env.data).toBeNull();
      expect(env.estimateUsd).toBe(0);
      expect(env.message).toContain("pays");
    }
    expect(t.calls).toHaveLength(0);
  });

  it("identifiants absents : not_configured avec le cache éventuel, jamais d'appel", async () => {
    const { deps, cache, t } = setup({ configured: false });
    const vide = await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(vide.status).toBe("not_configured");
    expect(vide.data).toBeNull();
    expect(vide.message).toContain("DATAFORSEO_LOGIN");
    expect(vide.message).toContain(".env");
    expect(vide.spend.configured).toBe(false);
    await seedGap(cache, { collectedAt: daysAgo(40) });
    const perime = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(perime.status).toBe("not_configured");
    expect(perime.data?.rows).toHaveLength(1);
    await seedGap(cache, { collectedAt: daysAgo(1) });
    const frais = await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(frais.status).toBe("ready");
    expect(t.calls).toHaveLength(0);
  });

  it("not_configuré passe avant le plafond", async () => {
    const { deps } = setup({ configured: false, spent: 50 });
    const env = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(env.status).toBe("not_configured");
  });

  it("reste insuffisant : cap_reached avant tout envoi, avec l'action « moins de mots-clés »", async () => {
    const { deps, t } = setup({ spent: 49.9 });
    const env = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["a.com"], limite: 1000 }, execute: true });
    expect(env.status).toBe("cap_reached");
    expect(env.message).toContain("moins de mots-clés");
    expect(env.message).toContain("mois suivant");
    expect(env.estimateUsd).toBe(0.264);
    expect(env.chargedUsd).toBeNull();
    expect(t.calls).toHaveLength(0);
    // 200 mots-clés par domaine (2 × 0,036 $) tiennent dans le reste de 0,10 $.
    const petit = await getKeywordGap(deps, { site: SITE, request: { concurrents: ["a.com"], limite: 200 }, execute: false });
    expect(petit.status).toBe("needs_call");
  });

  it("dépense déjà au plafond : cap_reached, même en GET, même pour la vue d'un domaine", async () => {
    const { deps, t } = setup({ spent: 50 });
    const g = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    const v = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false });
    for (const env of [g, v]) {
      expect(env.status).toBe("cap_reached");
      expect(env.spend.paused).toBe(true);
      expect(env.message).toContain("atteint");
      expect(env.message).toContain("mois suivant");
    }
    expect(v.message).not.toContain("moins de mots-clés");
    expect(t.calls).toHaveLength(0);
  });

  it("cache frais et plafond atteint : l'état reste prêt", async () => {
    const { deps, cache } = setup({ spent: 50 });
    await seedGap(cache, { collectedAt: daysAgo(1) });
    const env = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(env.status).toBe("ready");
  });

  it("plafond atteint au 2e appel : le 1er reste en cache, enveloppe cap_reached (pas d'exception)", async () => {
    // Reste 0,04 $ : l'estimation (0,03612 $) tient ; le 1er appel coûte en réalité 0,03 $, le 2e (0,024 $) ne tient plus.
    const { deps, t, cache } = setup({ spent: 49.96, handler: respond({ overview: 0.03 }) });
    const env = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false });
    expect(t.calls.map((c) => c.path)).toEqual([OVERVIEW]);
    expect(env.status).toBe("cap_reached");
    expect(env.chargedUsd).toBe(0.03);
    expect(env.data?.organicKeywords).toBe(120);
    expect(env.message).toContain("plafond");
    expect((cache as ReturnType<typeof createMemoryLabsCache>).rows.size).toBe(1);
  });
});

describe("erreurs d'API", () => {
  it("la 2e requête de la vue échoue : 502 en français, la 1re reste en cache et n'est pas refacturée", async () => {
    let fail = true;
    const handler: Handler = (req, i) => (req.path === RANKED && fail ? envelope([], 50000, 500) : respond()(req, i));
    const { deps, t, ledger } = setup({ handler });
    const err = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 502 });
    expect((err as Error).message).toContain("DataForSEO");
    expect(ledger.entries).toHaveLength(1);
    fail = false;
    const env = await getDomainView(deps, { site: SITE, domain: "exemple.com", execute: true, refresh: false });
    expect(t.calls.map((c) => c.path)).toEqual([OVERVIEW, RANKED, RANKED]);
    expect(env.status).toBe("ready");
    expect(env.chargedUsd).toBe(0.024);
  });

  it("identifiants refusés : 502 sans identifiant ; paramètre invalide : 400", async () => {
    const auth = setup({ handler: () => envelope([], 40100, 401) });
    const e1 = await getKeywordGap(auth.deps, { site: SITE, request: GAP, execute: true }).catch((e: unknown) => e);
    expect(e1).toMatchObject({ status: 502 });
    expect((e1 as Error).message).toContain("DATAFORSEO_LOGIN");
    const bad = setup({ handler: () => envelope([{ id: "x", status_code: 40501, cost: 0, result: null }]) });
    const e2 = await getKeywordGap(bad.deps, { site: SITE, request: GAP, execute: true }).catch((e: unknown) => e);
    expect(e2).toMatchObject({ status: 400 });
  });

  it("réseau coupé : 502, rien dans le cache", async () => {
    const { deps, cache } = setup({
      handler: () => {
        throw new Error("ECONNRESET");
      },
    });
    const err = await getKeywordGap(deps, { site: SITE, request: GAP, execute: true }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502 });
    expect((cache as ReturnType<typeof createMemoryLabsCache>).rows.size).toBe(0);
  });
});

describe("garde-fous de la demande", () => {
  it("refuse 0 concurrent, 6 concurrents ou une limite hors liste", async () => {
    const { deps, t } = setup();
    for (const request of [
      { concurrents: [], limite: 500 },
      { concurrents: ["site.com"], limite: 500 },
      { concurrents: ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"], limite: 500 },
      { concurrents: ["a.com"], limite: 300 },
    ]) {
      await expect(getKeywordGap(deps, { site: SITE, request, execute: true })).rejects.toMatchObject({ status: 400 });
    }
    expect(t.calls).toHaveLength(0);
  });
});

describe("createPrismaLabsCache", () => {
  function fakePrisma() {
    const rows = new Map<string, { payload: string; itemCount: number; collectedAt: Date }>();
    const k = (w: { kind_target_locationCode_languageCode: { kind: string; target: string; locationCode: number; languageCode: string } }) =>
      JSON.stringify(w.kind_target_locationCode_languageCode);
    const prisma: LabsPrismaLike = {
      seoLabsCache: {
        async findUnique({ where }) {
          return rows.get(k(where)) ?? null;
        },
        async upsert({ where, create, update }) {
          const cur = rows.get(k(where));
          rows.set(k(where), cur ? { ...cur, ...update } : { payload: create.payload, itemCount: create.itemCount, collectedAt: create.collectedAt });
        },
      },
    };
    return { prisma, rows, k };
  }

  it("écrit puis relit la charge utile JSON ; un second put met à jour la même ligne", async () => {
    const { prisma, rows } = fakePrisma();
    const store = createPrismaLabsCache(prisma);
    expect(await store.get("domain_intersection", gapKey, 2384, "fr")).toBeNull();
    await store.put("domain_intersection", gapKey, 2384, "fr", { payload: gapPayload(500), itemCount: 1, collectedAt: daysAgo(1) });
    await store.put("domain_intersection", gapKey, 2384, "fr", { payload: gapPayload(200), itemCount: 5, collectedAt: daysAgo(0) });
    expect(rows.size).toBe(1);
    const got = await store.get("domain_intersection", gapKey, 2384, "fr");
    expect(got).toMatchObject({ itemCount: 5, collectedAt: daysAgo(0), payload: { v: 1, limit: 200 } });
  });

  it("charge utile illisible = absente", async () => {
    const { prisma, rows, k } = fakePrisma();
    rows.set(k({ kind_target_locationCode_languageCode: { kind: "ranked_keywords", target: "x.com", locationCode: 1, languageCode: "fr" } }), {
      payload: "{pas du json",
      itemCount: 0,
      collectedAt: daysAgo(1),
    });
    expect(await createPrismaLabsCache(prisma).get("ranked_keywords", "x.com", 1, "fr")).toBeNull();
  });
});

describe("constat de production du 2026-12-05 (EcoleDigitale, Côte d'Ivoire)", () => {
  const ECOLE: LabsSite = { domain: "ecoledigitale.allianceconsultants.net", locationCode: 2384, languageCode: "fr" };
  const RIVAUX = ["app.gestion-ecole.app", "schoolyi.com", "smartschool.ma"];
  /** Paramètres documentés de `dataforseo_labs/google/ranked_keywords/live` (documentation v3). */
  const DOCUMENTED = ["target", "location_code", "location_name", "language_code", "language_name", "ignore_synonyms", "item_types", "include_clickstream_data", "limit", "offset", "load_rank_absolute", "historical_serp_mode", "filters", "order_by", "tag"];

  it("sous-domaine, ci, fr, 3 concurrents, 500 : devis des 4 appels, puis corps conformes à la documentation", async () => {
    const { deps, t } = setup();
    const request: GapRequest = { concurrents: RIVAUX, limite: 500 };
    const quote = await getKeywordGap(deps, { site: ECOLE, request, execute: false });
    expect(quote.status).toBe("needs_call");
    expect(quote.estimateParts).toHaveLength(4);
    expect(quote.estimateUsd).toBe(0.288);
    expect(t.calls).toHaveLength(0);

    const env = await getKeywordGap(deps, { site: ECOLE, request, execute: true });
    expect(env.status).toBe("ready");
    // Plus aucun appel à domain_intersection (deux domaines seulement, ni « targets » ni « intersection_mode » dans la doc).
    expect(t.calls.map((c) => c.path)).toEqual([RANKED, RANKED, RANKED, RANKED]);
    const bodies = t.calls.map((c) => (c.body as Array<Record<string, unknown>>)[0]!);
    expect(bodies.map((b) => b.target)).toEqual([ECOLE.domain, ...RIVAUX]);
    for (const body of bodies) {
      expect(Object.keys(body).every((k) => DOCUMENTED.includes(k))).toBe(true);
      expect(body).toMatchObject({ location_code: 2384, language_code: "fr", limit: 500, offset: 0, item_types: ["organic"] });
      expect(body.limit as number).toBeLessThanOrEqual(1000);
      // Sous-domaine : ni protocole ni « www. » (documentation : « subdomain without https:// »).
      expect(String(body.target)).not.toMatch(/^https?:|^www\./);
    }
    // Dans ce double, Labs ne connaît aucun mot-clé de ces domaines : résultat vide, mais annoncé (couverture par domaine).
    expect(env.data?.rows).toEqual([]);
    expect(env.data?.coverage?.map((c) => c.returned)).toEqual([0, 0, 0, 0]);
  });

  it("langue non couverte par Labs pour le pays (Tunisie en français) : refus local nommant language_code, aucun appel", async () => {
    const { deps, t } = setup();
    const env = await getKeywordGap(deps, { site: { ...SITE, locationCode: 2788, languageCode: "fr" }, request: GAP, execute: true });
    expect(env.status).toBe("unsupported_location");
    expect(env.message).toContain("language_code");
    expect(env.message).toContain("« fr »");
    expect(env.message).toContain("« ar »");
    expect(env.estimateUsd).toBe(0);
    expect(t.calls).toHaveLength(0);
    // La Côte d'Ivoire en français est couverte : l'appel reste possible.
    const ci = await getKeywordGap(deps, { site: SITE, request: GAP, execute: false });
    expect(ci.status).toBe("needs_call");
  });

  it("refus DataForSEO : paramètre nommé à l'écran (400), code et texte d'état nettoyés dans le journal", async () => {
    const log = vi.fn();
    const refus: Handler = () =>
      envelope([{ id: "11111111-2222-3333-4444-555555555555", status_code: 40501, status_message: "Invalid Field: 'location_code'.", cost: 0, result: null }]);
    const { deps, ledger } = setup({ handler: refus });
    const err = await getKeywordGap({ ...deps, log }, { site: SITE, request: GAP, execute: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 400 });
    expect((err as Error).message).toBe("DataForSEO a refusé le paramètre « location_code » (lieu) de la requête.");
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![1]).toEqual({
      code: "invalid_param",
      httpStatus: null,
      apiCode: 40501,
      apiStatusMessage: "Invalid Field: 'location_code'.",
      invalidField: "location_code",
    });
    expect(JSON.stringify(log.mock.calls[0])).not.toContain("11111111-2222");
    // Garde-fou inchangé : un refus sans coût n'est pas compté.
    expect(ledger.entries).toHaveLength(0);
  });
});

describe("écart : échecs partiels, plafond et actualisation (un appel par domaine)", () => {
  const TWO: GapRequest = { concurrents: ["a.com", "b.com"], limite: 500 };

  it("le 3e domaine échoue : 502, les 2 premiers restent en cache ; la relance ne facture que lui", async () => {
    let fail = true;
    const handler: Handler = (req, i) =>
      fail && (req.body as Array<{ target?: string }>)[0]?.target === "b.com" ? envelope([], 50000, 500) : respond()(req, i);
    const { deps, t, ledger } = setup({ handler });
    const err = await getKeywordGap(deps, { site: SITE, request: TWO, execute: true }).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 502 });
    expect(t.calls.map((c) => (c.body as Array<{ target: string }>)[0]!.target)).toEqual(["site.com", "a.com", "b.com"]);
    expect(ledger.entries).toHaveLength(2);

    const get = await getKeywordGap(deps, { site: SITE, request: TWO, execute: false });
    expect(get.status).toBe("needs_call");
    expect(get.data).toBeNull(); // un domaine manque : jamais d'écart partiel
    expect(get.estimateUsd).toBe(0.072);
    expect(get.estimateParts.map((p) => p.label)).toEqual([expect.stringContaining("b.com")]);

    fail = false;
    const env = await getKeywordGap(deps, { site: SITE, request: TWO, execute: true });
    expect(t.calls).toHaveLength(4);
    expect((t.calls[3]!.body as Array<{ target: string }>)[0]!.target).toBe("b.com");
    expect(ledger.entries).toHaveLength(3);
    expect(env.status).toBe("ready");
    expect(env.chargedUsd).toBe(0.072);
    expect(env.data?.competitors).toEqual(["a.com", "b.com"]);
  });

  it("plafond atteint au 2e domaine : cap_reached, data nul, le 1er domaine reste en cache", async () => {
    // Reste 0,15 $ : le devis (2 × 0,072 $) tient ; le 1er appel coûte en réalité 0,10 $, le 2e (0,072 $) ne tient plus.
    const { deps, t, cache, ledger } = setup({ spent: 49.85, handler: respond({ gap: 0.1 }) });
    const env = await getKeywordGap(deps, { site: SITE, request: GAP, execute: true });
    expect(t.calls).toHaveLength(1);
    expect(env.status).toBe("cap_reached");
    expect(env.data).toBeNull();
    expect(env.chargedUsd).toBe(0.1);
    expect(env.message).toContain("plafond");
    expect([...(cache as ReturnType<typeof createMemoryLabsCache>).rows.keys()].map((k) => k.split("\u0000")[1])).toEqual(["site.com"]);
    expect(ledger.entries.filter((e) => e.service !== "avant")).toHaveLength(1);
  });

  it("« actualiser » alors qu'un seul domaine manque : devis et plafond portent sur les 3 appels réellement lancés", async () => {
    // site.com et a.com en cache depuis 2 jours, b.com absent.
    const serre = setup({ spent: 49.9 });
    await seedGap(serre.cache, { collectedAt: daysAgo(2) });
    // Reste 0,10 $ : suffisant pour b.com seul (0,072 $), pas pour les 3 domaines (0,216 $) : rien n'est lancé.
    const bloque = await getKeywordGap(serre.deps, { site: SITE, request: { ...TWO, actualiser: true }, execute: true });
    expect(bloque.status).toBe("cap_reached");
    expect(serre.t.calls).toHaveLength(0);

    const libre = setup();
    await seedGap(libre.cache, { collectedAt: daysAgo(2) });
    const env = await getKeywordGap(libre.deps, { site: SITE, request: { ...TWO, actualiser: true }, execute: true });
    expect(libre.t.calls.map((c) => (c.body as Array<{ target: string }>)[0]!.target)).toEqual(["site.com", "a.com", "b.com"]);
    expect(env.chargedUsd).toBe(0.216);
    expect(env.status).toBe("ready");
  });

  it("double actualisation décalée : le second lancement ne refacture pas ce qui vient d'être mis en cache", async () => {
    const { deps, t, ledger } = setup();
    let clock = NOW;
    deps.now = () => clock;
    await seedGap(deps.cache, { collectedAt: daysAgo(2) });
    const premier = await getKeywordGap(deps, { site: SITE, request: { ...GAP, actualiser: true }, execute: true });
    expect(premier.chargedUsd).toBe(0.144);
    expect(t.calls).toHaveLength(2);
    // Une minute plus tard : rien n'est relancé, ni facturé.
    clock = new Date(NOW.getTime() + 60_000);
    const second = await getKeywordGap(deps, { site: SITE, request: { ...GAP, actualiser: true }, execute: true });
    expect(second.status).toBe("ready");
    expect(second.chargedUsd).toBeNull();
    expect(t.calls).toHaveLength(2);
    expect(ledger.entries).toHaveLength(2);
    // Au-delà de 5 minutes, l'actualisation relance de nouveau les deux domaines.
    clock = new Date(NOW.getTime() + 6 * 60_000);
    const troisieme = await getKeywordGap(deps, { site: SITE, request: { ...GAP, actualiser: true }, execute: true });
    expect(troisieme.chargedUsd).toBe(0.144);
    expect(t.calls).toHaveLength(4);
  });
});
