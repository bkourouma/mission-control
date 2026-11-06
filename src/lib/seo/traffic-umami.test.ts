import { beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import type { ResolvedPeriod } from "@/lib/seo/types";
import { createUmamiClient, resetUmamiCache, type FetchLike, type UmamiClient } from "@/lib/umami";
import { dayRangeToBounds, loadUmamiSection, resetTrafficUmamiCache, startOfLocalDay } from "./traffic-umami";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  resetUmamiCache();
  resetTrafficUmamiCache();
});

const period = (over: Partial<ResolvedPeriod> = {}): ResolvedPeriod => ({
  key: "7d",
  current: { from: "2026-10-05", to: "2026-10-11" },
  previous: { from: "2026-09-28", to: "2026-10-04" },
  days: 7,
  compare: true,
  ...over,
});

const NOW = Date.UTC(2026, 9, 20, 12);

/** Client simulé : enregistre les appels et répond selon le chemin. */
function fakeClient(opts: { failMetric?: string; failAll?: Error; sites?: { id: string; name: string; domain: string | null }[] } = {}) {
  const calls: { path: string; params: Record<string, string | number> }[] = [];
  const client: UmamiClient = {
    async get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
      calls.push({ path, params });
      if (opts.failAll) throw opts.failAll;
      if (path === "/api/websites") return { data: opts.sites ?? [{ id: "w1", name: "Alpha", domain: "alpha.test" }] } as T;
      if (path.endsWith("/stats")) {
        const prev = Number(params.startAt) < Date.UTC(2026, 9, 5);
        return (prev ? { pageviews: 100, visitors: 40, visits: 50 } : { pageviews: 150, visitors: 60, visits: 75 }) as T;
      }
      if (path.endsWith("/pageviews")) {
        const prev = Number(params.startAt) < Date.UTC(2026, 9, 5);
        return { pageviews: [], sessions: prev ? [{ x: "2026-09-29T00:00:00Z", y: 4 }] : [{ x: "2026-10-06T00:00:00Z", y: 8 }, { x: "2026-10-09 00:00:00", y: 3 }] } as T;
      }
      if (path.endsWith("/metrics")) {
        if (params.type === opts.failMetric) throw new HttpError(502, "panne");
        if (params.type === "referrer") return [{ x: "google.com", y: 30 }, { x: "", y: 5 }] as T;
        if (params.type === "country") return [{ x: "FR", y: 40 }, { x: "CI", y: 20 }] as T;
        return [{ x: "mobile", y: 35 }, { x: "desktop", y: 25 }] as T;
      }
      throw new HttpError(404, "inconnu");
    },
  };
  return { client, calls };
}

describe("bornes de dates", () => {
  it("UTC : minuit au début, dernière milliseconde en fin de dernier jour", () => {
    const b = dayRangeToBounds({ from: "2026-10-05", to: "2026-10-11" }, "UTC", NOW);
    expect(b.startAt).toBe(Date.UTC(2026, 9, 5));
    expect(b.endAt).toBe(Date.UTC(2026, 9, 12) - 1);
  });

  it("borne la fin à maintenant pour le jour en cours", () => {
    const b = dayRangeToBounds({ from: "2026-10-14", to: "2026-10-20" }, "UTC", NOW);
    expect(b.endAt).toBe(NOW);
  });

  it("fuseau à décalage (Paris, UTC+2 en octobre ; Calcutta, UTC+5:30)", () => {
    expect(startOfLocalDay("2026-10-05", "Europe/Paris")).toBe(Date.UTC(2026, 9, 4, 22));
    expect(startOfLocalDay("2026-10-05", "Asia/Kolkata")).toBe(Date.UTC(2026, 9, 4, 18, 30));
    expect(startOfLocalDay("2026-10-05", "America/New_York")).toBe(Date.UTC(2026, 9, 5, 4));
  });

  it("changement d'heure : le jour du passage à l'heure d'hiver dure 25 h", () => {
    // Paris : le 25 octobre 2026, 03:00 → 02:00 (UTC+2 puis UTC+1).
    expect(startOfLocalDay("2026-10-25", "Europe/Paris")).toBe(Date.UTC(2026, 9, 24, 22));
    expect(startOfLocalDay("2026-10-26", "Europe/Paris")).toBe(Date.UTC(2026, 9, 25, 23));
    const b = dayRangeToBounds({ from: "2026-10-25", to: "2026-10-25" }, "Europe/Paris", Date.UTC(2026, 10, 30));
    expect(b.endAt - b.startAt + 1).toBe(25 * 3_600_000);
  });

  it("changement d'heure de printemps : le jour dure 23 h", () => {
    const b = dayRangeToBounds({ from: "2026-03-29", to: "2026-03-29" }, "Europe/Paris", Date.UTC(2026, 5, 1));
    expect(b.endAt - b.startAt + 1).toBe(23 * 3_600_000);
  });
});

describe("états sans lecture", () => {
  it("site non lié", async () => {
    expect(await loadUmamiSection({ umamiWebsiteId: null, period: period() })).toEqual({ state: "NOT_LINKED" });
    expect(await loadUmamiSection({ umamiWebsiteId: "  ", period: period() })).toEqual({ state: "NOT_LINKED" });
  });

  it("Umami non configuré", async () => {
    expect(await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client: null })).toEqual({ state: "NOT_CONFIGURED" });
  });
});

describe("erreurs : jamais d'exception", () => {
  it("Umami injoignable", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("ECONNREFUSED");
    };
    const client = createUmamiClient({ url: "http://umami.test", username: "u", password: "secret-pass" }, fetchImpl);
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("UNAVAILABLE");
    if (out.state === "UNAVAILABLE") {
      expect(out.message).toContain("injoignable");
      expect(out.message).not.toContain("secret-pass");
    }
  });

  it("identifiants refusés (401)", async () => {
    const fetchImpl: FetchLike = async () => json({ error: "no" }, 401);
    const client = createUmamiClient({ url: "http://umami.test", username: "u", password: "secret-pass" }, fetchImpl);
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out).toMatchObject({ state: "UNAVAILABLE" });
    if (out.state === "UNAVAILABLE") {
      expect(out.message).toContain("refusé");
      expect(out.message).not.toContain("secret-pass");
    }
  });

  it("site inconnu d'Umami : aucun appel avec l'identifiant", async () => {
    const { client, calls } = fakeClient({ sites: [{ id: "autre", name: "Autre", domain: null }] });
    const out = await loadUmamiSection({ umamiWebsiteId: "../../admin", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("UNAVAILABLE");
    expect(calls.every((c) => c.path === "/api/websites")).toBe(true);
  });

  it("erreur inattendue : message générique", async () => {
    const { client } = fakeClient({ failAll: new Error("détail technique") });
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out).toMatchObject({ state: "UNAVAILABLE" });
    if (out.state === "UNAVAILABLE") expect(out.message).not.toContain("détail technique");
  });
});

describe("cas nominal", () => {
  it("remplit les indicateurs, la courbe, les listes et la comparaison", async () => {
    const { client, calls } = fakeClient();
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("OK");
    if (out.state !== "OK") return;
    expect(out.visitors).toEqual({ current: 60, previous: 40, change: 0.5 });
    expect(out.visits).toEqual({ current: 75, previous: 50, change: 0.5 });
    expect(out.pageviews).toEqual({ current: 150, previous: 100, change: 0.5 });
    // Jours comblés : une valeur par jour, formats de clé « T…Z » et « espace » reconnus.
    expect(out.visitsSeries.points).toHaveLength(7);
    expect(out.visitsSeries.points[0]).toEqual({ date: "2026-10-05", value: 0 });
    expect(out.visitsSeries.points[1]).toEqual({ date: "2026-10-06", value: 8 });
    expect(out.visitsSeries.points[4]).toEqual({ date: "2026-10-09", value: 3 });
    expect(out.visitsSeries.previous).toHaveLength(7);
    expect(out.visitsSeries.previous?.[1]).toEqual({ date: "2026-09-29", value: 4 });
    // « Direct » = 60 visiteurs − 30 de google.com ; le libellé vide d'Umami est remplacé, pas doublé.
    // Bucket direct réel renvoyé par Umami (5), pas d'attribution fictive (60 - 30 = 30)
    expect(out.sources).toEqual([{ label: "google.com", value: 30 }, { label: "", value: 5 }].sort((a, b) => b.value - a.value));
    expect(out.countries).toEqual([{ label: "FR", value: 40 }, { label: "CI", value: 20 }]);
    expect(out.devices[0]).toEqual({ label: "mobile", value: 35 });
    const stats = calls.filter((c) => c.path === "/api/websites/w1/stats");
    expect(stats).toHaveLength(2);
    expect(stats[0].params).toMatchObject({ startAt: Date.UTC(2026, 9, 5), endAt: Date.UTC(2026, 9, 12) - 1 });
    const pv = calls.find((c) => c.path.endsWith("/pageviews"));
    expect(pv?.params).toMatchObject({ unit: "day", timezone: "UTC" });
    expect(calls.filter((c) => c.path.endsWith("/metrics")).every((c) => c.params.limit === 10)).toBe(true);
  });

  it("sans comparaison : previous nul, pas d'appel sur la période précédente", async () => {
    const { client, calls } = fakeClient();
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period({ compare: false }) }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("OK");
    if (out.state !== "OK") return;
    expect(out.visitors).toEqual({ current: 60, previous: null, change: null });
    expect(out.visitsSeries.previous).toBeUndefined();
    expect(calls.filter((c) => c.path.endsWith("/stats"))).toHaveLength(1);
  });

  it("période précédente absente (tout l'historique)", async () => {
    const { client } = fakeClient();
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period({ key: "all", previous: null }) }, { client, timeZone: "UTC", now: NOW });
    expect(out.state === "OK" && out.pageviews.previous).toBe(null);
  });

  it("une métrique en échec donne une liste vide sans annuler la section", async () => {
    const { client } = fakeClient({ failMetric: "country" });
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("OK");
    if (out.state !== "OK") return;
    expect(out.countries).toEqual([]);
    expect(out.devices.length).toBeGreaterThan(0);
  });

  it("un échec des référents ne fabrique pas une fausse attribution 100 % directe", async () => {
    const { client } = fakeClient({ failMetric: "referrer" });
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("OK");
    if (out.state !== "OK") return;
    expect(out.sources).toEqual([]);
    expect(out.sourcesAvailable).toBe(false); // Distingue les données indisponibles d'un vrai 0
  });

  it("onze référents : la limite de l'API n'impute pas le reliquat au trafic direct", async () => {
    const elevenReferrers = [
      { x: "ref1.com", y: 10 },
      { x: "ref2.com", y: 9 },
      { x: "ref3.com", y: 8 },
      { x: "ref4.com", y: 7 },
      { x: "ref5.com", y: 6 },
      { x: "ref6.com", y: 5 },
      { x: "ref7.com", y: 4 },
      { x: "ref8.com", y: 3 },
      { x: "ref9.com", y: 2 },
      { x: "ref10.com", y: 1 },
      { x: "", y: 2 },
    ];
    const client: UmamiClient = {
      async get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
        if (path === "/api/websites") return { data: [{ id: "w1", name: "A", domain: "a.test" }] } as T;
        if (path.endsWith("/stats")) return { pageviews: 200, visitors: 100, visits: 120 } as T;
        if (path.endsWith("/pageviews")) return { pageviews: [], sessions: [] } as T;
        if (path.endsWith("/metrics")) {
          if (params.type === "referrer") return elevenReferrers as T;
          return [] as T;
        }
        throw new Error("404");
      },
    };
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("OK");
    if (out.state !== "OK") return;
    // Le direct doit valoir exactement 2 (le bucket API), sans gonfler avec 100 - sum(refs)
    const direct = out.sources.find((s) => s.label === "");
    expect(direct).toEqual({ label: "", value: 2 });
    expect(out.sources.find((s) => s.label === "ref1.com")).toEqual({ label: "ref1.com", value: 10 });
    expect(out.sourcesAvailable).toBe(true);
  });

  it("trafic sans aucun référent externe : l'ensemble des visiteurs est compté en direct", async () => {
    const client: UmamiClient = {
      async get<T>(path: string): Promise<T> {
        if (path === "/api/websites") return { data: [{ id: "w1", name: "A", domain: "a.test" }] } as T;
        if (path.endsWith("/stats")) return { pageviews: 50, visitors: 25, visits: 30 } as T;
        if (path.endsWith("/pageviews")) return { pageviews: [], sessions: [] } as T;
        if (path.endsWith("/metrics")) return [] as T;
        throw new Error("404");
      },
    };
    const out = await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, { client, timeZone: "UTC", now: NOW });
    expect(out.state).toBe("OK");
    if (out.state !== "OK") return;
    expect(out.sources).toEqual([{ label: "", value: 25 }]);
  });

  it("cache de 60 s par site et période", async () => {
    const { client, calls } = fakeClient();
    const deps = { client, timeZone: "UTC", now: NOW };
    await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, deps);
    const n = calls.length;
    await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, deps);
    expect(calls.length).toBe(n);
    await loadUmamiSection({ umamiWebsiteId: "w1", period: period({ compare: false }) }, deps);
    expect(calls.length).toBeGreaterThan(n);
  });

  it("une erreur n'est pas gardée en cache", async () => {
    let fail = true;
    const { client: ok } = fakeClient();
    const client: UmamiClient = {
      get: (path, params) => (fail ? Promise.reject(new HttpError(502, "Umami est injoignable.")) : ok.get(path, params)),
    };
    const deps = { client, timeZone: "UTC", now: NOW };
    expect((await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, deps)).state).toBe("UNAVAILABLE");
    fail = false;
    expect((await loadUmamiSection({ umamiWebsiteId: "w1", period: period() }, deps)).state).toBe("OK");
  });
});

