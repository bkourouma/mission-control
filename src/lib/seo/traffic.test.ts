import { describe, expect, it } from "vitest";
import { buildTrendSeries, crossLandingPages, deriveGa4State, maskIncompletePrevious, rankLandingKeys, type Ga4PageAgg, type GscPageAgg } from "@/lib/seo/traffic";

const gsc = (page: string, clicks: number, impressions: number, avgPosition: number, extra: Partial<GscPageAgg> = {}): GscPageAgg => ({
  page,
  clicks,
  impressions,
  positionSum: avgPosition * impressions,
  queryCount: extra.topQueries?.length ?? 1,
  topQueries: [{ query: "requête", clicks }],
  ...extra,
});
const ga4 = (landingPage: string, sessions: number, conversions = 0): Ga4PageAgg => ({ landingPage, sessions, conversions });

describe("crossLandingPages : croisement Search Console + GA4", () => {
  it("croise l'URL complète de Search Console et le chemin de GA4 sur une même ligne", () => {
    const { rows } = crossLandingPages({
      gsc: [gsc("https://www.exemple.com/Tarifs/?x=1", 40, 400, 3)],
      ga4: [ga4("/tarifs", 30, 3)],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      key: "/tarifs",
      path: "/Tarifs",
      url: "https://www.exemple.com/Tarifs/?x=1",
      clicks: 40,
      impressions: 400,
      ctr: 0.1,
      position: 3,
      sessions: 30,
      conversions: 3,
      conversionRate: 0.1,
      inGsc: true,
      inGa4: true,
      previous: null,
    });
  });

  it("additionne plusieurs URL brutes d'une même page (http/https, www, barre finale, paramètres)", () => {
    const { rows } = crossLandingPages({
      gsc: [
        gsc("https://www.exemple.com/tarifs", 30, 300, 2),
        gsc("http://exemple.com/tarifs/", 10, 100, 6),
        gsc("https://www.exemple.com/Tarifs?utm=a", 5, 100, 4),
      ],
      ga4: [ga4("/tarifs", 20, 2), ga4("/Tarifs/", 10, 1)],
    });
    expect(rows).toHaveLength(1);
    const r = rows[0];
    expect(r.clicks).toBe(45);
    expect(r.impressions).toBe(500);
    // position pondérée par les impressions : (2×300 + 6×100 + 4×100) / 500 = 3,2
    expect(r.position).toBeCloseTo(3.2, 10);
    expect(r.ctr).toBeCloseTo(0.09, 10);
    expect(r.sessions).toBe(30);
    expect(r.conversions).toBe(3);
    // URL la plus cliquée et casse la plus fréquente (clics + sessions)
    expect(r.url).toBe("https://www.exemple.com/tarifs");
    expect(r.path).toBe("/tarifs");
  });

  it("requêtes de la même page vues sous des URL différentes : additionnées par requête avant de compter et de classer", () => {
    const a = gsc("https://exemple.com/p", 10, 100, 1, {
      queryCount: 3,
      topQueries: [{ query: "alpha", clicks: 5 }, { query: "beta", clicks: 3 }, { query: "gamma", clicks: 2 }],
      queries: [{ query: "alpha", clicks: 5 }, { query: "beta", clicks: 3 }, { query: "gamma", clicks: 2 }, { query: "delta", clicks: 0 }],
    });
    const b = gsc("https://www.exemple.com/p/", 9, 90, 1, {
      queryCount: 3,
      topQueries: [{ query: "beta", clicks: 4 }, { query: "alpha", clicks: 3 }, { query: "epsilon", clicks: 2 }],
      queries: [{ query: "beta", clicks: 4 }, { query: "alpha", clicks: 3 }, { query: "epsilon", clicks: 2 }],
    });
    const { rows } = crossLandingPages({ gsc: [a, b], ga4: null });
    // distinctes : alpha, beta, gamma, delta, epsilon = 5 (et non 4 + 3 = 7)
    expect(rows[0].queryCount).toBe(5);
    // alpha 5+3 = 8, beta 3+4 = 7, puis gamma 2 / epsilon 2 (départage alphabétique)
    expect(rows[0].topQueries).toEqual([
      { query: "alpha", clicks: 8 },
      { query: "beta", clicks: 7 },
      { query: "epsilon", clicks: 2 },
    ]);
  });

  it("sans listes complètes de requêtes : requêtes principales fusionnées, décompte au mieux", () => {
    const { rows } = crossLandingPages({
      gsc: [
        gsc("https://exemple.com/p", 5, 50, 1, { queryCount: 4, topQueries: [{ query: "a", clicks: 3 }, { query: "b", clicks: 2 }] }),
        gsc("https://www.exemple.com/p", 4, 40, 1, { queryCount: 2, topQueries: [{ query: "a", clicks: 4 }] }),
      ],
      ga4: null,
    });
    expect(rows[0].topQueries[0]).toEqual({ query: "a", clicks: 7 });
    expect(rows[0].queryCount).toBe(6);
  });

  it("page vue seulement par GA4 : pas d'URL, sessions renseignées, rien côté Search Console", () => {
    const { rows } = crossLandingPages({ gsc: [], ga4: [ga4("/Contact/", 12, 3)] });
    expect(rows).toEqual([
      expect.objectContaining({
        key: "/contact",
        path: "/Contact",
        url: null,
        clicks: 0,
        impressions: 0,
        ctr: 0,
        position: null,
        queryCount: 0,
        topQueries: [],
        sessions: 12,
        conversions: 3,
        conversionRate: 0.25,
        inGsc: false,
        inGa4: true,
      }),
    ]);
  });

  it("page vue seulement par Search Console avec GA4 disponible : sessions et conversions à 0, taux null", () => {
    const { rows } = crossLandingPages({ gsc: [gsc("https://exemple.com/blog", 3, 30, 8)], ga4: [ga4("/autre", 1)] });
    const blog = rows.find((r) => r.key === "/blog")!;
    expect(blog).toMatchObject({ sessions: 0, conversions: 0, conversionRate: null, inGsc: true, inGa4: false });
  });

  it("GA4 absent pour le site : sessions, conversions et taux sont null sur toutes les lignes", () => {
    const { rows, ga4NotSetSessions } = crossLandingPages({
      gsc: [gsc("https://exemple.com/a", 3, 30, 8), gsc("https://exemple.com/b", 1, 10, 5)],
      ga4: null,
      previousGsc: [gsc("https://exemple.com/a", 2, 20, 9)],
    });
    for (const r of rows) {
      expect(r.sessions).toBeNull();
      expect(r.conversions).toBeNull();
      expect(r.conversionRate).toBeNull();
      expect(r.previous?.sessions).toBeNull();
      expect(r.previous?.conversions).toBeNull();
    }
    expect(ga4NotSetSessions).toBe(0);
  });

  it("comparaison : valeurs de la période précédente, zéros pour une page nouvelle, page perdue conservée", () => {
    const { rows } = crossLandingPages({
      gsc: [gsc("https://exemple.com/a", 10, 100, 2), gsc("https://exemple.com/nouvelle", 4, 40, 7)],
      ga4: [ga4("/a", 20, 2), ga4("/nouvelle", 5, 0)],
      previousGsc: [gsc("https://exemple.com/a", 6, 80, 3), gsc("https://exemple.com/perdue", 9, 90, 4)],
      previousGa4: [ga4("/a", 15, 1), ga4("/perdue", 8, 2)],
    });
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by["/a"].previous).toEqual({ clicks: 6, impressions: 80, sessions: 15, conversions: 1 });
    expect(by["/nouvelle"].previous).toEqual({ clicks: 0, impressions: 0, sessions: 0, conversions: 0 });
    expect(by["/perdue"]).toMatchObject({ clicks: 0, sessions: 0, inGsc: false, inGa4: false, previous: { clicks: 9, impressions: 90, sessions: 8, conversions: 2 } });
    expect(by["/perdue"].url).toBe("https://exemple.com/perdue");
    // La page perdue vient en dernier (0 clic).
    expect(rows[rows.length - 1].key).toBe("/perdue");
  });

  it("comparaison avec GA4 mais sans données GA4 précédentes : zéros", () => {
    const { rows } = crossLandingPages({ gsc: [gsc("https://exemple.com/a", 1, 10, 1)], ga4: [ga4("/a", 2)], previousGsc: [] });
    expect(rows[0].previous).toEqual({ clicks: 0, impressions: 0, sessions: 0, conversions: 0 });
  });

  it("position moyenne pondérée : null sans impression, CTR à 0", () => {
    const { rows } = crossLandingPages({ gsc: [gsc("https://exemple.com/zero", 0, 0, 0)], ga4: null });
    expect(rows[0]).toMatchObject({ ctr: 0, position: null });
    const two = crossLandingPages({ gsc: [gsc("https://exemple.com/x", 0, 1000, 10), gsc("https://www.exemple.com/x", 0, 10, 1)], ga4: null });
    // (10×1000 + 1×10) / 1010 : la grosse URL pèse presque tout
    expect(two.rows[0].position).toBeCloseTo(10010 / 1010, 10);
  });

  it("« (not set) » de GA4 : pas de ligne, mais sessions comptées à part", () => {
    const { rows, ga4NotSetSessions, ga4NotSetConversions } = crossLandingPages({
      gsc: [],
      ga4: [ga4("(not set)", 7, 1), ga4("", 3, 0.5), ga4("/a", 10, 1)],
    });
    expect(rows.map((r) => r.key)).toEqual(["/a"]);
    expect(ga4NotSetSessions).toBe(10);
    expect(ga4NotSetConversions).toBeCloseTo(1.5, 10);
  });

  it("tri par défaut : clics décroissants, puis sessions décroissantes, puis chemin", () => {
    const { rows } = crossLandingPages({
      gsc: [gsc("https://exemple.com/b", 5, 50, 1), gsc("https://exemple.com/c", 9, 90, 1), gsc("https://exemple.com/a", 5, 50, 1)],
      ga4: [ga4("/a", 1), ga4("/b", 3), ga4("/d", 100), ga4("/e", 100)],
    });
    expect(rows.map((r) => r.key)).toEqual(["/c", "/b", "/a", "/d", "/e"]);
  });

  it("variante de casse : la plus fréquente en clics + sessions l'emporte", () => {
    const { rows } = crossLandingPages({
      gsc: [gsc("https://exemple.com/Offre", 2, 20, 1)],
      ga4: [ga4("/offre", 10), ga4("/OFFRE", 3)],
    });
    expect(rows[0].path).toBe("/offre");
  });

  it("GA4 sans aucune ligne mais disponible, et Search Console vide : aucune ligne", () => {
    expect(crossLandingPages({ gsc: [], ga4: [] }).rows).toEqual([]);
  });
});

describe("rankLandingKeys : classement léger des clés", () => {
  const input = {
    gsc: [gsc("https://www.exemple.com/Tarifs/?x=1", 10, 100, 2), gsc("https://exemple.com/tarifs/", 3, 30, 3), gsc("https://www.exemple.com/blog", 13, 200, 8), gsc("https://www.exemple.com/solo", 0, 40, 12), gsc("(not set)", 5, 5, 1)],
    ga4: [ga4("/tarifs", 20), ga4("/contact", 7), ga4("/zzz", 7), ga4("/solo", 4), ga4("(not set)", 3)],
    previousGsc: [gsc("https://www.exemple.com/perdue", 4, 40, 4), gsc("https://www.exemple.com/blog", 1, 1, 1)],
    previousGa4: [ga4("/ancienne", 2)],
  };

  it("donne les mêmes clés, dans le même ordre, que le croisement complet", () => {
    const full = crossLandingPages(input);
    const light = rankLandingKeys(input);
    expect(light.keys).toEqual(full.rows.map((r) => r.key));
    expect(light.ga4NotSetSessions).toBe(full.ga4NotSetSessions);
  });

  it("sans GA4 : les clés de la période précédente GA4 sont ignorées, comme dans le croisement", () => {
    const sansGa4 = { ...input, ga4: null };
    expect(rankLandingKeys(sansGa4).keys).toEqual(crossLandingPages(sansGa4).rows.map((r) => r.key));
    expect(rankLandingKeys(sansGa4).ga4NotSetSessions).toBe(0);
  });
});

describe("deriveGa4State : statut de la collecte", () => {
  const base = { propertyId: "123", hasCredentials: true, lastRun: null, lastSuccessAt: null };
  it.each([
    ["sans propriété", { ...base, propertyId: null }, "NOT_CONFIGURED"],
    ["sans propriété, même sans clé serveur", { ...base, propertyId: null, hasCredentials: false }, "NOT_CONFIGURED"],
    ["sans clé serveur", { ...base, hasCredentials: false }, "NO_CREDENTIALS"],
    ["aucune collecte", base, "PENDING"],
    ["reprise de l'historique en cours", { ...base, lastRun: { kind: "BACKFILL", status: "RUNNING" } }, "BACKFILLING"],
    ["quotidienne réussie", { ...base, lastRun: { kind: "DAILY", status: "SUCCESS" }, lastSuccessAt: "2026-10-19T10:00:00.000Z" }, "OK"],
    ["historique repris avec succès", { ...base, lastRun: { kind: "BACKFILL", status: "SUCCESS" }, lastSuccessAt: "2026-10-19T10:00:00.000Z" }, "OK"],
    ["nouvelle tentative prévue", { ...base, lastRun: { kind: "DAILY", status: "RETRYING" } }, "RETRYING"],
    ["échec définitif", { ...base, lastRun: { kind: "DAILY", status: "FAILED" } }, "FAILED"],
    ["quotidienne en cours après un succès", { ...base, lastRun: { kind: "DAILY", status: "RUNNING" }, lastSuccessAt: "2026-10-18T10:00:00.000Z" }, "OK"],
    ["quotidienne en cours sans succès antérieur", { ...base, lastRun: { kind: "DAILY", status: "RUNNING" } }, "PENDING"],
  ] as const)("%s", (_nom, input, attendu) => {
    expect(deriveGa4State({ ...input, lastRun: input.lastRun as never })).toBe(attendu);
  });
});

describe("buildTrendSeries : courbe sans trou", () => {
  it("une valeur par jour, jours manquants à 0, période précédente alignée", () => {
    const s = buildTrendSeries(
      "sessions",
      "Sessions",
      { from: "2026-10-04", to: "2026-10-06" },
      { from: "2026-10-01", to: "2026-10-03" },
      new Map([["2026-10-01", 5], ["2026-10-04", 7], ["2026-10-06", 2], ["2026-09-01", 99]]),
    );
    expect(s.points).toEqual([
      { date: "2026-10-04", value: 7 },
      { date: "2026-10-05", value: 0 },
      { date: "2026-10-06", value: 2 },
    ]);
    expect(s.previous).toEqual([
      { date: "2026-10-01", value: 5 },
      { date: "2026-10-02", value: 0 },
      { date: "2026-10-03", value: 0 },
    ]);
  });

  it("sans comparaison : pas de période précédente", () => {
    const s = buildTrendSeries("clicks", "Clics", { from: "2026-10-01", to: "2026-10-01" }, null, new Map());
    expect(s.points).toEqual([{ date: "2026-10-01", value: 0 }]);
    expect(s.previous).toBeUndefined();
  });
});

describe("buildTrendSeries : dernier jour importé", () => {
  const cur = { from: "2026-10-04", to: "2026-10-08" };
  const prev = { from: "2026-09-29", to: "2026-10-03" };
  const data = new Map([["2026-09-30", 4], ["2026-10-04", 7], ["2026-10-07", 2]]);

  it("aucun point après le dernier jour importé", () => {
    const s = buildTrendSeries("clicks", "Clics", cur, prev, data, "2026-10-06");
    expect(s.points.map((p) => p.date)).toEqual(["2026-10-04", "2026-10-05", "2026-10-06"]);
    expect(s.points.map((p) => p.value)).toEqual([7, 0, 0]);
    expect(s.previous).toHaveLength(5); // la période précédente est complète
  });

  it("un jour vide au milieu reste un vrai 0 ; sans dernier jour connu, rien n'est coupé", () => {
    const full = buildTrendSeries("clicks", "Clics", cur, null, data, "2026-10-08");
    expect(full.points.map((p) => p.value)).toEqual([7, 0, 0, 2, 0]);
    expect(buildTrendSeries("clicks", "Clics", cur, null, data).points).toHaveLength(5);
  });

  it("dernier jour avant le début de la période : courbe vide", () => {
    expect(buildTrendSeries("clicks", "Clics", cur, null, data, "2026-10-01").points).toEqual([]);
  });
});


describe("maskIncompletePrevious : variation par ligne d'une source incomplète", () => {
  const rows = crossLandingPages({
    gsc: [{ page: "https://exemple.com/a", clicks: 5, impressions: 50, positionSum: 100, queryCount: 1, topQueries: [] }],
    ga4: [{ landingPage: "/a", sessions: 7, conversions: 1 }],
    previousGsc: [{ page: "https://exemple.com/a", clicks: 9, impressions: 90, positionSum: 100, queryCount: 0, topQueries: [] }],
    previousGa4: [{ landingPage: "/a", sessions: 12, conversions: 2 }],
  }).rows;

  it("GA4 incomplet : sessions et conversions précédentes à null, le reste intact", () => {
    const masked = maskIncompletePrevious(rows, { gsc: false, ga4: true });
    expect(masked[0].previous).toEqual({ clicks: 9, impressions: 90, sessions: null, conversions: null });
    expect(masked[0].sessions).toBe(7);
  });
  it("Search Console incomplète : clics et impressions précédents à null", () => {
    expect(maskIncompletePrevious(rows, { gsc: true, ga4: false })[0].previous).toEqual({ clicks: null, impressions: null, sessions: 12, conversions: 2 });
  });
  it("rien d'incomplet : mêmes lignes ; sans comparaison : inchangé", () => {
    expect(maskIncompletePrevious(rows, { gsc: false, ga4: false })).toBe(rows);
    const noCompare = crossLandingPages({ gsc: [], ga4: null }).rows;
    expect(maskIncompletePrevious(noCompare, { gsc: true, ga4: true })).toEqual(noCompare);
  });
});
