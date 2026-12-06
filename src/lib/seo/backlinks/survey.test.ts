import { describe, expect, it } from "vitest";
import type {
  BacklinksClient,
  BacklinksSummary,
  HistoryPoint,
} from "@/lib/dataforseo/backlinks-types";
import { avecCoutFacture, coutFactureDe } from "@/lib/dataforseo/cout-facture";
import { DataForSeoApiError } from "@/lib/dataforseo/errors";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";
import { backlinksTarget } from "./cost";
import { cachedSummary, cachedSurveyState, fetchSummary, runSurvey } from "./survey";
import {
  BACKLINKS_CACHE_KINDS,
  BACKLINKS_CACHE_LANGUAGE_CODE,
  BACKLINKS_CACHE_LOCATION_CODE,
  SURVEY_CALL_IDS,
} from "./types";

const NOW = new Date("2026-10-24T12:00:00Z");
const DAY = 86_400_000;

const SUMMARY: BacklinksSummary = {
  target: "exemple.com",
  rank: 420,
  backlinks: 100,
  referringDomains: 20,
  referringMainDomains: 18,
  referringPages: 80,
  referringIps: 15,
  nofollowBacklinks: 10,
  dofollowBacklinks: 90,
  brokenBacklinks: 1,
  spamScore: 3,
  firstSeen: null,
  countries: {},
  tlds: {},
  linkTypes: {},
};
const HISTORY: HistoryPoint[] = [
  { date: "2026-09-01", rank: 400, backlinks: 90, referringDomains: 18, newBacklinks: 1, lostBacklinks: 0, newReferringDomains: 1, lostReferringDomains: 0 },
];

function fakeClient(opts: { failOn?: string; error?: Error; delay?: boolean } = {}) {
  const calls: Array<{ name: string; params: unknown }> = [];
  const run = async <T>(name: string, params: unknown, data: T, costUsd: number) => {
    calls.push({ name, params });
    if (opts.delay) await Promise.resolve();
    if (opts.failOn === name) throw opts.error ?? new Error("panne");
    return { data, costUsd };
  };
  const client: BacklinksClient = {
    summary: (p) => run("summary", p, SUMMARY, 0.02),
    referringDomains: (p) => run("domains", p, { total: 900, items: [{ domain: "a.com", rank: 10, backlinks: 2, referringPages: 1, firstSeen: null, lostDate: null, country: null, spamScore: null }] }, 0.1),
    backlinks: (p) => run("links", p, { total: 5, items: [] }, 0.3),
    anchors: (p) => run("anchors", p, { total: 2, items: [{ anchor: "x", backlinks: 3, referringDomains: 1, firstSeen: null, rank: null, spamScore: null }] }, 0.05),
    history: (p) => run("history", p, HISTORY, 0.04),
  };
  return { client, calls };
}

const names = (calls: Array<{ name: string }>) => calls.map((c) => c.name);

describe("runSurvey : parcours complet", () => {
  it("lance les 5 appels dans l'ordre avec les bons paramètres et remplit le cache", async () => {
    const cache = createMemoryKeywordCache();
    const { client, calls } = fakeClient();
    const data = await runSurvey({ client, cache, now: () => NOW }, { domain: "https://WWW.Exemple.com/" });

    expect(names(calls)).toEqual(["summary", "domains", "links", "anchors", "history"]);
    expect(calls[0].params).toEqual({ target: "exemple.com" });
    expect(calls[1].params).toEqual({ target: "exemple.com", limit: 500, status: "live", orderBy: ["rank,desc"] });
    expect(calls[2].params).toEqual({ target: "exemple.com", limit: 1000, status: "live", orderBy: ["rank,desc"], mode: "as_is" });
    expect(calls[3].params).toMatchObject({ target: "exemple.com", limit: 200, orderBy: ["backlinks,desc"] });
    expect(calls[4].params).toEqual({ target: "exemple.com", dateFrom: "2025-10-24", dateTo: "2026-10-24" });

    expect(data.domain).toBe("exemple.com");
    expect(data.costUsd).toBe(0.51);
    expect(data.cachedCalls).toEqual([]);
    expect(data.collectedAt).toBe(NOW.toISOString());
    expect(data.history).toEqual(HISTORY);
    expect(cache.rows.size).toBe(5);
    const row = await cache.get(BACKLINKS_CACHE_KINDS.domains, "exemple.com|limit=500", BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE);
    expect(row?.itemCount).toBe(1);
    expect((row?.payload as { v: number }).v).toBe(1);
  });

  it("historyFromDate est transmis tel quel", async () => {
    const { client, calls } = fakeClient();
    await runSurvey({ client, cache: createMemoryKeywordCache(), now: () => NOW }, { domain: "exemple.com", historyFromDate: "2026-01-01" });
    expect(calls[4].params).toMatchObject({ dateFrom: "2026-01-01" });
  });

  it("domaine vide : erreur claire", async () => {
    const { client } = fakeClient();
    await expect(runSurvey({ client, cache: createMemoryKeywordCache() }, { domain: "  " })).rejects.toThrow(/domaine/i);
  });
});

describe("runSurvey : coût facturé en cas d'échec", () => {
  it("l'erreur porte les appels payés avant l'échec + l'appel payé mais illisible", async () => {
    const error = avecCoutFacture(new DataForSeoApiError("unexpected", "illisible"), 0.3);
    const { client } = fakeClient({ failOn: "links", error });
    const err = await runSurvey({ client, cache: createMemoryKeywordCache(), now: () => NOW }, { domain: "exemple.com" }).catch((e: unknown) => e);
    expect(coutFactureDe(err)).toBe(0.42); // résumé 0,02 + domaines 0,10 + liens 0,30
  });

  it("échec sans facturation sur l'appel fautif : seulement les appels déjà payés", async () => {
    const { client } = fakeClient({ failOn: "domains" });
    const err = await runSurvey({ client, cache: createMemoryKeywordCache(), now: () => NOW }, { domain: "exemple.com" }).catch((e: unknown) => e);
    expect(coutFactureDe(err)).toBe(0.02);
  });
});

describe("runSurvey : cache", () => {
  it("second relevé : 100 % cache, aucun appel, coût 0", async () => {
    const cache = createMemoryKeywordCache();
    const first = fakeClient();
    await runSurvey({ client: first.client, cache, now: () => NOW }, { domain: "exemple.com" });
    const second = fakeClient();
    const data = await runSurvey({ client: second.client, cache, now: () => new Date(NOW.getTime() + DAY) }, { domain: "exemple.com" });
    expect(second.calls).toHaveLength(0);
    expect(data.costUsd).toBe(0);
    expect(data.cachedCalls).toEqual([...SURVEY_CALL_IDS]);
    expect(data.collectedAt).toBe(NOW.toISOString());
  });

  it("refresh : rappelle tout malgré le cache", async () => {
    const cache = createMemoryKeywordCache();
    await runSurvey({ client: fakeClient().client, cache, now: () => NOW }, { domain: "exemple.com" });
    const again = fakeClient();
    const data = await runSurvey({ client: again.client, cache, now: () => NOW }, { domain: "exemple.com", refresh: true });
    expect(again.calls).toHaveLength(5);
    expect(data.cachedCalls).toEqual([]);
  });

  it("cache de 31 jours : nouvel appel", async () => {
    const cache = createMemoryKeywordCache();
    await runSurvey({ client: fakeClient().client, cache, now: () => NOW }, { domain: "exemple.com" });
    const later = fakeClient();
    const data = await runSurvey({ client: later.client, cache, now: () => new Date(NOW.getTime() + 31 * DAY) }, { domain: "exemple.com" });
    expect(later.calls).toHaveLength(5);
    expect(data.costUsd).toBe(0.51);
  });

  it("charge utile corrompue ou de mauvaise version : traitée comme absente", async () => {
    const cache = createMemoryKeywordCache();
    const put = (id: (typeof SURVEY_CALL_IDS)[number], payload: unknown) =>
      cache.put(BACKLINKS_CACHE_KINDS[id], backlinksTarget(id, "exemple.com"), BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE, {
        payload,
        itemCount: 1,
        collectedAt: NOW,
      });
    await put("summary", { v: 2, data: SUMMARY });
    await put("domains", "n'importe quoi");
    await put("links", { v: 1, data: { items: "non" } });
    expect(Object.values(await cachedSurveyState(cache, "exemple.com", NOW))).toEqual([null, null, null, null, null]);
    expect(await cachedSummary(cache, "exemple.com", NOW)).toBeNull();

    const { client, calls } = fakeClient();
    const data = await runSurvey({ client, cache, now: () => NOW }, { domain: "exemple.com" });
    expect(calls).toHaveLength(5);
    expect(data.cachedCalls).toEqual([]);
  });

  it("cachedSurveyState et cachedSummary lisent les dates valides", async () => {
    const cache = createMemoryKeywordCache();
    await runSurvey({ client: fakeClient().client, cache, now: () => NOW }, { domain: "exemple.com" });
    const state = await cachedSurveyState(cache, "www.exemple.com", new Date(NOW.getTime() + 5 * DAY));
    expect(state.summary).toEqual(NOW);
    expect(state.history).toEqual(NOW);
    const old = await cachedSurveyState(cache, "exemple.com", new Date(NOW.getTime() + 31 * DAY));
    expect(old.summary).toBeNull();
    expect(await cachedSummary(cache, "exemple.com", NOW)).toEqual({ summary: SUMMARY, collectedAt: NOW.toISOString() });
  });
});

describe("runSurvey : échecs", () => {
  it("reprise après échec du 3e appel : les 2 premiers ne sont pas rappelés", async () => {
    const cache = createMemoryKeywordCache();
    const failing = fakeClient({ failOn: "links" });
    await expect(runSurvey({ client: failing.client, cache, now: () => NOW }, { domain: "exemple.com" })).rejects.toThrow("panne");
    expect(names(failing.calls)).toEqual(["summary", "domains", "links"]);

    const retry = fakeClient();
    const data = await runSurvey({ client: retry.client, cache, now: () => NOW }, { domain: "exemple.com" });
    expect(names(retry.calls)).toEqual(["links", "anchors", "history"]);
    expect(data.cachedCalls).toEqual(["summary", "domains"]);
    expect(data.costUsd).toBe(0.39);
  });

  it("l'échec de l'historique est toléré", async () => {
    const { client } = fakeClient({ failOn: "history" });
    const data = await runSurvey({ client, cache: createMemoryKeywordCache(), now: () => NOW }, { domain: "exemple.com" });
    expect(data.history).toBeNull();
    expect(data.costUsd).toBe(0.47);
  });

  it("erreur « subscription » relancée telle quelle", async () => {
    const error = new DataForSeoApiError("subscription", "Pas de souscription.");
    const { client } = fakeClient({ failOn: "summary", error });
    await expect(runSurvey({ client, cache: createMemoryKeywordCache() }, { domain: "exemple.com" })).rejects.toBe(error);
  });
});

describe("runSurvey : appels simultanés", () => {
  it("deux relevés en parallèle : un seul jeu d'appels", async () => {
    const cache = createMemoryKeywordCache();
    const { client, calls } = fakeClient({ delay: true });
    const deps = { client, cache, now: () => NOW };
    const [a, b] = await Promise.all([
      runSurvey(deps, { domain: "exemple.com" }),
      runSurvey(deps, { domain: "exemple.com" }),
    ]);
    expect(calls).toHaveLength(5);
    expect(roundTwo(a.costUsd + b.costUsd)).toBe(0.51);
    expect(a.summary).toEqual(b.summary);
  });
});

describe("fetchSummary", () => {
  it("cache d'abord, sinon un appel summary écrit dans le cache", async () => {
    const cache = createMemoryKeywordCache();
    const { client, calls } = fakeClient();
    const deps = { client, cache, now: () => NOW };
    const first = await fetchSummary(deps, "Concurrent.com");
    expect(first).toMatchObject({ costUsd: 0.02, fromCache: false, collectedAt: NOW.toISOString() });
    expect(calls[0].params).toEqual({ target: "concurrent.com" });
    const second = await fetchSummary(deps, "concurrent.com");
    expect(second).toMatchObject({ costUsd: 0, fromCache: true });
    expect(calls).toHaveLength(1);
    await fetchSummary(deps, "concurrent.com", { refresh: true });
    expect(calls).toHaveLength(2);
  });
});

function roundTwo(n: number) {
  return Math.round(n * 100) / 100;
}
