import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { avgDuration, bounceRate, bucketKey, formatCount, formatDuration, mergeSeries, percentChange, spanOf } from "@/lib/analytics";
import { createUmamiClient, getDetail, getOverview, resetUmamiCache, siteDetail, umamiConfig, type FetchLike } from "@/lib/umami";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("calculs de statistiques", () => {
  it("compare à la période précédente", () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(5, 0)).toBeNull(); // rien avant : « +∞ % » n'a pas de sens
  });

  it("taux de rebond et durée moyenne", () => {
    const t = { pageviews: 10, visitors: 4, visits: 4, bounces: 1, totaltime: 400 };
    expect(bounceRate(t)).toBe(25);
    expect(avgDuration(t)).toBe(100);
    expect(bounceRate({ ...t, visits: 0 })).toBeNull();
    expect(avgDuration({ ...t, totaltime: 0 })).toBeNull();
  });

  it("formate les nombres et les durées", () => {
    expect(formatDuration(42)).toBe("42 s");
    expect(formatDuration(95)).toBe("1 min 35 s");
    expect(formatDuration(120)).toBe("2 min");
    expect(formatCount(999)).toBe("999");
    expect(formatCount(12_940)).toBe("12,9 k");
    expect(formatCount(20_000)).toBe("20 k");
  });

  it("aligne la période sur des jours entiers (6 jours + aujourd'hui depuis minuit)", () => {
    const now = Date.UTC(2026, 9, 1, 21, 47);
    const s = spanOf("7d", now, "UTC");
    expect(s.startAt).toBe(Date.UTC(2026, 8, 25)); // 25 sept. 00:00 → 7 jours calendaires, aujourd'hui compris
    expect(s.endAt).toBe(now);
    expect(s.unit).toBe("day");
  });

  it("respecte le fuseau : minuit à Paris n'est pas minuit UTC", () => {
    const now = Date.UTC(2026, 9, 1, 23, 30); // 1 h 30 le 2 octobre à Paris (UTC+2)
    expect(spanOf("7d", now, "Europe/Paris").startAt).toBe(Date.UTC(2026, 8, 25, 22)); // 26 sept. 00:00 à Paris (2 oct. − 6 jours)
  });

  it("la période précédente a la même durée et finit là où la nôtre commence", () => {
    const now = Date.UTC(2026, 9, 1, 12);
    for (const range of ["24h", "7d", "30d", "90d"] as const) {
      const s = spanOf(range, now, "UTC");
      expect(s.prevEndAt, range).toBe(s.startAt);
      expect(s.prevEndAt - s.prevStartAt, range).toBe(s.endAt - s.startAt);
    }
  });

  it("24 heures : les 23 heures précédentes + l'heure en cours, en créneaux d'une heure", () => {
    const now = Date.UTC(2026, 9, 1, 12, 20);
    const s = spanOf("24h", now);
    expect(s.unit).toBe("hour");
    expect(s.startAt).toBe(Date.UTC(2026, 8, 30, 13));
  });

  it("lit la période dans l'adresse, avec repli sur 7 jours", async () => {
    const { parseRange } = await import("@/lib/analytics");
    expect(parseRange("30d")).toBe("30d");
    expect(parseRange(["90d", "7d"])).toBe("90d");
    expect(parseRange("1y")).toBe("7d");
    expect(parseRange(undefined)).toBe("7d");
  });
});

describe("séries temporelles", () => {
  it("écrit les clés de créneau comme Umami (heure locale suivie de Z)", () => {
    const t = Date.UTC(2026, 9, 1, 21, 47);
    expect(bucketKey(t, "day", "UTC")).toBe("2026-10-01T00:00:00Z");
    expect(bucketKey(t, "hour", "UTC")).toBe("2026-10-01T21:00:00Z");
    // 21 h UTC = 22 h à Paris (été) → toujours le 1er ; 23 h UTC = 1 h le lendemain à Paris.
    expect(bucketKey(Date.UTC(2026, 9, 1, 23), "hour", "Europe/Paris")).toBe("2026-10-02T01:00:00Z");
    expect(bucketKey(Date.UTC(2026, 9, 1, 23), "day", "Europe/Paris")).toBe("2026-10-02T00:00:00Z");
  });

  it("complète les jours sans visite avec des zéros, dans l'ordre", () => {
    const end = Date.UTC(2026, 9, 7, 12);
    const span = { startAt: end - 6 * 86_400_000, endAt: end, unit: "day" as const };
    const out = mergeSeries([{ x: "2026-10-03T00:00:00Z", y: 5 }], [{ x: "2026-10-03T00:00:00Z", y: 2 }, { x: "2026-10-07T00:00:00Z", y: 1 }], span, "UTC");
    expect(out.map((p) => p.x.slice(0, 10))).toEqual(["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07"]);
    expect(out[2]).toEqual({ x: "2026-10-03T00:00:00Z", pageviews: 5, visitors: 2 });
    expect(out[0]).toEqual({ x: "2026-10-01T00:00:00Z", pageviews: 0, visitors: 0 });
    expect(out[6]).toEqual({ x: "2026-10-07T00:00:00Z", pageviews: 0, visitors: 1 });
  });

  it("garde un créneau inattendu plutôt que de perdre des données", () => {
    const end = Date.UTC(2026, 9, 2, 12);
    const out = mergeSeries([{ x: "2026-09-20T00:00:00Z", y: 9 }], [], { startAt: end - 86_400_000, endAt: end, unit: "day" }, "UTC");
    expect(out[0]).toEqual({ x: "2026-09-20T00:00:00Z", pageviews: 9, visitors: 0 });
  });

  it("24 h : un créneau par heure", () => {
    const end = Date.UTC(2026, 9, 1, 12);
    const out = mergeSeries([], [], { startAt: end - 86_400_000, endAt: end, unit: "hour" }, "UTC");
    expect(out).toHaveLength(25);
  });
});

describe("configuration", () => {
  const base = { DATABASE_URL: "x", APP_URL: "x", SYNC_INTERVAL_SECONDS: 60, INITIAL_SYNC_DAYS: 14, INITIAL_SYNC_MAX_MESSAGES: 200 };
  it("n'est active que si l'adresse, l'identifiant et le mot de passe sont là", () => {
    expect(umamiConfig({ ...base })).toBeNull();
    expect(umamiConfig({ ...base, UMAMI_URL: "http://umami:3000", UMAMI_USERNAME: "admin" })).toBeNull();
    expect(umamiConfig({ ...base, UMAMI_URL: "http://umami:3000/", UMAMI_USERNAME: "admin", UMAMI_PASSWORD: "p" })).toEqual({ url: "http://umami:3000", username: "admin", password: "p" });
  });
});

/** Faux serveur Umami : enregistre les appels et répond selon le chemin. */
function fakeUmami(opts: { loginStatus?: number; expireFirstToken?: boolean } = {}) {
  const calls: { path: string; auth: string | null }[] = [];
  let logins = 0;
  const impl: FetchLike = async (input, init) => {
    const url = new URL(input);
    const path = url.pathname;
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ path: path + url.search, auth });
    if (path === "/api/auth/login") {
      logins++;
      return opts.loginStatus ? json({ error: { message: "Unauthorized" } }, opts.loginStatus) : json({ token: `tok${logins}` });
    }
    if (opts.expireFirstToken && auth === "Bearer tok1") return json({ error: "expired" }, 401);
    if (path === "/api/websites") return json({ data: [{ id: "b", name: "Beta", domain: "beta.test" }, { id: "a", name: "alpha", domain: null }] });
    const stats = path.match(/^\/api\/websites\/([^/]+)\/stats$/);
    if (stats) {
      const prev = Number(url.searchParams.get("endAt")) < Date.now() - 1000;
      return json(prev ? { pageviews: 10, visitors: 5, visits: 5, bounces: 1, totaltime: 0 } : { pageviews: 30, visitors: 9, visits: 10, bounces: 4, totaltime: 600 });
    }
    if (path.endsWith("/active")) return json({ visitors: 3 });
    if (path.endsWith("/pageviews")) return json({ pageviews: [{ x: "2026-10-01T00:00:00Z", y: 30 }], sessions: [{ x: "2026-10-01T00:00:00Z", y: 9 }] });
    if (path.endsWith("/metrics")) {
      const type = url.searchParams.get("type");
      if (type === "referrer") return json([{ x: "google.com", y: 4 }, { x: null, y: 1 }]);
      if (type === "path") return json([{ x: "/", y: 6 }, { x: "/pricing", y: 3 }]);
      return json([{ x: "FR", y: 7 }]);
    }
    return json({}, 404);
  };
  return { impl, calls, logins: () => logins };
}

describe("client Umami", () => {
  beforeEach(() => resetUmamiCache());
  const config = { url: "http://umami.test", username: "admin", password: "secret" };

  it("se connecte une seule fois puis réutilise le jeton", async () => {
    const f = fakeUmami();
    const client = createUmamiClient(config, f.impl);
    await client.get("/api/websites");
    await client.get("/api/websites");
    expect(f.logins()).toBe(1);
    expect(f.calls.filter((c) => c.path.startsWith("/api/websites")).every((c) => c.auth === "Bearer tok1")).toBe(true);
  });

  it("se reconnecte quand le jeton a expiré", async () => {
    const f = fakeUmami({ expireFirstToken: true });
    const client = createUmamiClient(config, f.impl);
    await expect(client.get("/api/websites")).resolves.toHaveProperty("data");
    expect(f.logins()).toBe(2);
  });

  it("explique un mauvais mot de passe sans le divulguer", async () => {
    const client = createUmamiClient(config, fakeUmami({ loginStatus: 401 }).impl);
    const err = await client.get("/api/websites").catch((e: Error) => e);
    expect((err as Error).message).toMatch(/UMAMI_USERNAME \/ UMAMI_PASSWORD/);
    expect((err as Error).message).not.toContain("secret");
  });

  it("explique qu'Umami est injoignable", async () => {
    const client = createUmamiClient(config, async () => {
      throw new TypeError("fetch failed");
    });
    await expect(client.get("/api/websites")).rejects.toMatchObject({ status: 502, message: expect.stringContaining("injoignable") });
  });
});

describe("lecture des statistiques", () => {
  beforeEach(() => resetUmamiCache());
  const config = { url: "http://umami.test", username: "admin", password: "secret" };

  it("vue d'ensemble : un résumé par site, triés par nom, avec la période précédente", async () => {
    const f = fakeUmami();
    const out = await getOverview(createUmamiClient(config, f.impl), "7d");
    expect(out.sites.map((s) => s.name)).toEqual(["alpha", "Beta"]);
    expect(out.sites[0].domain).toBe("");
    expect(out.sites[1].totals.visitors).toBe(9);
    expect(out.sites[1].previous.visitors).toBe(5);
    expect(out.sites[1].active).toBe(3);
  });

  it("met en cache : un deuxième appel ne rappelle pas Umami", async () => {
    const f = fakeUmami();
    const client = createUmamiClient(config, f.impl);
    await getOverview(client, "7d");
    const n = f.calls.length;
    await getOverview(client, "7d");
    expect(f.calls.length).toBe(n);
  });

  it("détail : séries, pages, pays, et « Direct » = visiteurs sans site référent", async () => {
    // Horloge fixe : la fausse série d'Umami contient le 1er octobre, qui doit rester dans la fenêtre de 30 jours.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-20T12:00:00Z"));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const client = createUmamiClient(config, fakeUmami().impl);
    const d = await siteDetail(client, { id: "b", name: "Beta", domain: "beta.test" }, "30d", Date.now(), "UTC");
    expect(d.pages).toEqual([{ label: "/", value: 6 }, { label: "/pricing", value: 3 }]);
    expect(d.countries).toEqual([{ label: "FR", value: 7 }]);
    // 9 visiteurs, 4 venus de google.com → 5 sans origine connue (le « null » d'Umami est écarté, pas compté deux fois).
    expect(d.referrers).toEqual([{ label: "", value: 5 }, { label: "google.com", value: 4 }]);
    expect(d.series).toHaveLength(30); // 29 jours + aujourd'hui, jours creux inclus
    expect(d.series.filter((p) => p.pageviews > 0)).toEqual([{ x: "2026-10-01T00:00:00Z", pageviews: 30, visitors: 9 }]);
  });

  it("refuse un site qui n'existe pas dans Umami", async () => {
    const client = createUmamiClient(config, fakeUmami().impl);
    await expect(getDetail(client, "zzz", "7d")).resolves.toBeNull();
  });

  it("pour un site inconnu, ne demande que la liste des sites (jamais de statistiques)", async () => {
    const f = fakeUmami();
    await getDetail(createUmamiClient(config, f.impl), "zzz", "7d");
    expect(f.calls.some((c) => c.path.includes("/stats"))).toBe(false);
  });
});
