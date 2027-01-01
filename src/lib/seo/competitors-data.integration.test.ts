import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { RankResult } from "./rank-types";

/**
 * Écran Concurrents contre une VRAIE base SQLite temporaire (migrations réelles) : contexte, comparaison, découverte,
 * variations, et lecture semaine par semaine.
 */

let dir: string;
let data: typeof import("./competitors-data");
let db: typeof import("@/lib/db");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-competitors-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  data = await import("./competitors-data");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const LOC = 2384; // Côte d'Ivoire
const W1 = "2026-09-14";
const W2 = "2026-09-21";
const W3 = "2026-10-05";
const W4 = "2026-10-12";

type Spec = {
  week: string;
  device?: "mobile" | "desktop";
  position: number | null;
  url?: string | null;
  results: RankResult[] | string;
  features?: string[];
  own?: string[];
  /** Occupants des éléments (absent = relevé d'avant leur enregistrement : "{}"). */
  holders?: Record<string, string[]>;
  locationCode?: number;
  checkedAt?: string;
};

async function addSite(name: string, domain: string, competitors: { domain: string; createdAt: string }[] = []) {
  const site = await db.prisma.site.create({ data: { name, domain, scopeValue: domain, country: "ci", language: "fr" } });
  for (const c of competitors) {
    await db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: c.domain, createdAt: new Date(c.createdAt) } });
  }
  return site;
}

async function addKeyword(siteId: string, query: string, volume: number | null, checks: Spec[]) {
  const kw = await db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "x.com", query, status: "TRACKED" } });
  if (volume != null) {
    await db.prisma.seoKeywordMetric.upsert({
      where: { query_locationCode_languageCode: { query, locationCode: LOC, languageCode: "fr" } },
      create: { query, locationCode: LOC, languageCode: "fr", volume },
      update: { volume },
    });
  }
  for (const c of checks) {
    await db.prisma.seoRankCheck.create({
      data: {
        siteId,
        keywordId: kw.id,
        device: c.device ?? "mobile",
        locationCode: c.locationCode ?? LOC,
        languageCode: "fr",
        weekStart: c.week,
        checkedAt: new Date(c.checkedAt ?? `${c.week}T08:00:00Z`),
        position: c.position,
        url: c.url ?? null,
        features: JSON.stringify(c.features ?? []),
        ownFeatures: JSON.stringify(c.own ?? []),
        featureHolders: JSON.stringify(c.holders ?? {}),
        results: typeof c.results === "string" ? c.results : JSON.stringify(c.results),
      },
    });
  }
  return kw;
}

/**
 * Site principal. Semaines mobile : W1, W2, W3 réduites (top 20 + concurrents suivis), W4 complète (un résultat au rang 30).
 * Concurrents : rival.com (suivi dès W1 → profondeur 100 en variations), suivi.com (ajouté après W1 + 14 jours → 20).
 */
let main: { id: string };
let tracked: string[];

beforeAll(async () => {
  await db.prisma.site.deleteMany();
  main = await addSite("Principal", "www.site.com", [
    { domain: "rival.com", createdAt: "2026-09-01T00:00:00Z" },
    { domain: "suivi.com", createdAt: "2026-10-01T00:00:00Z" },
  ]);
  // k1 : volume 1000. Deux relevés la même semaine W4 (lieu inconnu, plus ancien, position 9) : le plus récent gagne.
  await addKeyword(main.id, "mot un", 1000, [
    { week: W1, position: 5, results: [[1, "rival.com"], [5, "autre.com"], [6, "site.com"], [40, "suivi.com"]] },
    { week: W2, position: 4, results: [[1, "rival.com"], [4, "site.com"]] },
    { week: W3, position: 3, results: [[1, "rival.com"], [3, "site.com"]] },
    {
      week: W4,
      position: 2,
      url: "https://site.com/a",
      features: ["ai_overview", "local_pack"],
      own: ["local_pack"],
      results: [[1, "rival.com"], [2, "site.com"], [3, "wikipedia.org"], [4, "autre.com"], [7, "suivi.com"], [30, "lointain.com"]],
    },
    { week: W4, position: 9, locationCode: 0, checkedAt: "2026-10-10T08:00:00Z", results: [[1, "vieux.com"]] },
    { week: W4, device: "desktop", position: 6, results: [[1, "rival.com"]] },
  ]);
  // k2 : volume 500, non classé pour le site.
  await addKeyword(main.id, "mot deux", 500, [
    { week: W1, position: null, results: [[1, "suivi.com"], [3, "rival.com"]] },
    { week: W2, position: null, results: [[1, "suivi.com"], [3, "rival.com"]] },
    { week: W3, position: 10, results: [[1, "suivi.com"], [5, "rival.com"], [10, "site.com"]] },
    { week: W4, position: null, features: ["local_pack"], results: [[1, "suivi.com"], [5, "rival.com", "https://rival.com/b"]] },
  ]);
  // k3 : sans volume, absent de W1 et W2 ; JSON invalide en W3 ; sous-domaine et faux ami en W4.
  await addKeyword(main.id, "mot trois", null, [
    { week: W3, position: 5, results: "{pas du json" },
    { week: W4, position: 4, results: [[4, "site.com"], [8, "blog.rival.com", "https://blog.rival.com/c"], [9, "autrerival.com"]] },
  ]);
  tracked = ["mot un", "mot deux", "mot trois"];
}, 60_000);

describe("loadCompetitorsContext", () => {
  it("site inconnu : null", async () => {
    expect(await data.loadCompetitorsContext("inexistant")).toBeNull();
  });

  it("domaine normalisé, lieu et langue du site, concurrents triés, dernière semaine de l'appareil", async () => {
    const ctx = await data.loadCompetitorsContext(main.id, { device: "mobile" });
    expect(ctx).toMatchObject({
      site: { domain: "site.com", country: "ci", languageCode: "fr", locationCode: LOC },
      device: "mobile",
      devicesWithData: ["desktop", "mobile"],
      latestWeek: W4,
      keywordCount: 3,
      trackedKeywords: 3,
      archived: false,
    });
    expect(ctx?.competitors.map((c) => c.domain)).toEqual(["rival.com", "suivi.com"]);
    const desktop = await data.loadCompetitorsContext(main.id, { device: "desktop" });
    expect(desktop).toMatchObject({ device: "desktop", latestWeek: W4, keywordCount: 1 });
    expect((await data.loadCompetitorsContext(main.id))?.device).toBe("mobile");
  });

  it("appareil sans relevé : bascule sur l'autre ; aucun relevé : mobile, pas de semaine", async () => {
    const solo = await addSite("Bureau", "bureau.com");
    await addKeyword(solo.id, "bureau mot", null, [{ week: W4, device: "desktop", position: 3, results: [] }]);
    expect(await data.loadCompetitorsContext(solo.id, { device: "mobile" })).toMatchObject({ device: "desktop", devicesWithData: ["desktop"], latestWeek: W4, keywordCount: 1 });
    const vide = await addSite("Vide", "vide.com");
    expect(await data.loadCompetitorsContext(vide.id, { device: "desktop" })).toMatchObject({ device: "mobile", devicesWithData: [], latestWeek: null, keywordCount: 0, trackedKeywords: 0, archived: false });
  });

  it("mots-clés suivis sans aucun relevé : compte les TRACKED seulement, signale l'archivage", async () => {
    const attente = await addSite("Attente", "attente.com");
    await addKeyword(attente.id, "premier mot", null, []);
    await addKeyword(attente.id, "second mot", null, []);
    await db.prisma.seoKeyword.create({ data: { siteId: attente.id, seoSiteId: attente.id, siteDomain: "x.com", query: "refuse", status: "REJECTED" } });
    expect(await data.loadCompetitorsContext(attente.id)).toMatchObject({ devicesWithData: [], latestWeek: null, keywordCount: 0, trackedKeywords: 2, archived: false });
    await db.prisma.site.update({ where: { id: attente.id }, data: { archivedAt: new Date("2026-01-01") } });
    expect(await data.loadCompetitorsContext(attente.id)).toMatchObject({ trackedKeywords: 2, archived: true });
  });
});

describe("loadComparison", () => {
  it("indicateurs du site et des concurrents, dernière semaine et précédente", async () => {
    const r = await data.loadComparison(main.id, { device: "mobile", weeks: 12 });
    expect(r).toMatchObject({ latestWeek: W4, previousWeek: W3, keywordCount: 3, volumeWeighted: true, keywordsWithVolume: 2 });
    expect(r.weeks).toEqual([W1, W2, W3, W4]);
    expect(r.rows.map((x) => [x.domain, x.isSite])).toEqual([["site.com", true], ["rival.com", false], ["suivi.com", false]]);

    const [site, rival, suivi] = r.rows;
    // Même calcul que l'écran Positions (computeIndicators) : volume inconnu = médiane des volumes connus (750), pas 0. Site : positions 2 / non classé / 4.
    expect(site.current?.visibilityPct).toBe(9);
    // Position moyenne des seuls mots-clés classés (même définition que Positions) : le non classé n'est pas compté pour 100.
    expect(site.current?.averagePosition).toBeCloseTo((2 + 4) / 2, 2);
    expect(site.current?.estimatedTraffic).toBe(150);
    expect(site.current).toMatchObject({ top3: 1, top10: 2, ranked: 2, keywords: 3 });
    expect(site.previous?.visibilityPct).toBe(6.5);
    // Rival : rangs 1 / 5 / 8 (sous-domaine blog.rival.com ; autrerival.com ignoré).
    expect(rival.current?.visibilityPct).toBe(15.3);
    expect(rival.current).toMatchObject({ top3: 1, top10: 3, ranked: 3, keywords: 3 });
    expect(suivi.current).toMatchObject({ top3: 1, ranked: 2 }); // rang 1 (k2) et rang 7 (k1)
    expect(suivi.current?.visibilityPct).toBe(8);
  });

  it("éléments de la page de résultats : relevés anciens (sans occupants) -> n/d pour les concurrents, site via ownFeatures", async () => {
    const r = await data.loadComparison(main.id, { device: "mobile", weeks: 12 });
    expect(r.rows[0].occupiedFeatures).toBe(1);
    expect(r.rows[1].occupiedFeatures).toBeNull();
    expect(r.rows[2].occupiedFeatures).toBeNull();
    expect(r.serpFeatures).toEqual([
      { feature: "ai_overview", present: 1, owned: 0, competitors: null },
      { feature: "local_pack", present: 2, owned: 1, competitors: null },
    ]);
  });

  it("éléments de la page de résultats : occupants enregistrés -> compte par concurrent et par élément", async () => {
    const site = await addSite("Occupants", "occ.com", [
      { domain: "rival-a.com", createdAt: "2026-09-01T00:00:00Z" },
      { domain: "rival-b.com", createdAt: "2026-09-01T00:00:00Z" },
      { domain: "rival-c.com", createdAt: "2026-09-01T00:00:00Z" },
    ]);
    // k1 : deux éléments occupés par rival-a (dont un via un sous-domaine), un par le site.
    await addKeyword(site.id, "occ un", null, [
      {
        week: W4,
        position: 3,
        features: ["images", "video", "local_pack"],
        own: ["local_pack"],
        holders: { images: ["rival-a.com", "autre.org"], video: ["www.youtube.com", "blog.rival-a.com"], local_pack: ["occ.com", "rival-b.com"] },
        results: [[1, "rival-a.com"], [3, "occ.com"]],
      },
    ]);
    // k2 : un élément présent dont l'occupant n'est pas identifié (entrée absente) ; rival-b occupe images.
    await addKeyword(site.id, "occ deux", null, [
      { week: W4, position: null, features: ["images", "knowledge_graph"], holders: { images: ["rival-b.com"] }, results: [[1, "rival-b.com"]] },
    ]);
    const r = await data.loadComparison(site.id, { device: "mobile", weeks: 4 });
    const byDomain = Object.fromEntries(r.rows.map((x) => [x.domain, x.occupiedFeatures]));
    expect(byDomain).toEqual({ "occ.com": 1, "rival-a.com": 2, "rival-b.com": 2, "rival-c.com": 0 });
    const stat = (f: string) => r.serpFeatures.find((s) => s.feature === f);
    expect(stat("images")).toMatchObject({ present: 2, competitors: 2 }); // rival-a et rival-b
    expect(stat("video")).toMatchObject({ present: 1, competitors: 1 });
    expect(stat("local_pack")).toMatchObject({ present: 1, owned: 1, competitors: 1 });
    expect(stat("knowledge_graph")).toMatchObject({ present: 1, competitors: 0 }); // occupant non identifié
  });

  it("courbes : une valeur par semaine disponible, ordre croissant, limitées à `weeks`", async () => {
    const r = await data.loadComparison(main.id, { device: "mobile", weeks: 12 });
    expect(r.series.map((s) => s.domain)).toEqual(["site.com", "rival.com", "suivi.com"]);
    expect(r.series[0].points.map((p) => p.week)).toEqual([W1, W2, W3, W4]);
    expect(r.series[0].points[3].value).toBe(9);
    const court = await data.loadComparison(main.id, { device: "mobile", weeks: 2 });
    expect(court.weeks).toEqual([W3, W4]);
    expect(court.series[1].points).toHaveLength(2);
    expect(court.rows[0].previous).not.toBeNull();
  });

  it("une seule semaine : pas de précédent ; aucun relevé : rapport vide sans erreur", async () => {
    const un = await addSite("Unique", "unique.com", [{ domain: "absent.com", createdAt: "2026-09-01T00:00:00Z" }]);
    await addKeyword(un.id, "unique mot", null, [{ week: W4, position: 1, results: [[1, "unique.com"]] }]);
    const r = await data.loadComparison(un.id, { device: "mobile", weeks: 12 });
    expect(r).toMatchObject({ latestWeek: W4, previousWeek: null, volumeWeighted: false, weeks: [W4] });
    expect(r.rows[0].previous).toBeNull();
    // Sans volume : tous pèsent 1 ; position 1 partout = 30 %. Concurrent absent : zéro, position moyenne null, pas d'erreur.
    expect(r.rows[0].current?.visibilityPct).toBeCloseTo(30, 2);
    expect(r.rows[1].current).toMatchObject({ visibilityPct: 0, averagePosition: null, estimatedTraffic: null, ranked: 0, keywords: 1 });
    expect(r.series[1].points).toEqual([{ week: W4, value: 0 }]);

    const vide = await addSite("Rien", "rien.com", [{ domain: "x.com", createdAt: "2026-09-01T00:00:00Z" }]);
    const none = await data.loadComparison(vide.id, { device: "mobile", weeks: 12 });
    expect(none).toMatchObject({ latestWeek: null, previousWeek: null, keywordCount: 0, weeks: [], serpFeatures: [] });
    expect(none.rows.map((x) => x.current)).toEqual([null, null]);
    expect(none.series[0].points).toEqual([]);
    expect((await data.loadComparison("inexistant", { device: "mobile", weeks: 12 })).rows).toEqual([]);
  });

  it("une requête de relevés par semaine, jamais plusieurs semaines à la fois", async () => {
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    await data.loadComparison(main.id, { device: "mobile", weeks: 12 });
    const wheres = spy.mock.calls.map((c) => (c[0] as { where: Record<string, unknown> }).where);
    expect(wheres).toHaveLength(4);
    expect(wheres.map((w) => w.weekStart).sort()).toEqual([W1, W2, W3, W4]);
    for (const w of wheres) expect(typeof w.weekStart).toBe("string");
  });
});

describe("loadDiscovery", () => {
  it("fenêtre 30 jours : référence W1, profondeur commune 20, site et rang 30 exclus", async () => {
    const r = await data.loadDiscovery(main.id, { device: "mobile", windowDays: 30, showGeneric: false });
    expect(r).toMatchObject({ latestWeek: W4, referenceWeek: W1, depth: 20, keywordCount: 3, trackedCount: 2, maxTracked: 10, hiddenGeneric: 1 });
    expect(r.mostPresent.map((x) => x.domain)).toEqual(["rival.com", "suivi.com", "autre.com", "autrerival.com"]); // autrerival.com : autre domaine que rival.com
    const rival = r.mostPresent[0];
    expect(rival).toMatchObject({ tracked: true, generic: false, top3: 1, top10: 3, top20: 3, top100: 3 });
    expect(rival.visibilityPct).toBeCloseTo(21.67, 2);
    expect(rival.previousVisibilityPct).toBeCloseTo(23.33, 2);
    expect(rival.deltaPct).toBeCloseTo(-1.67, 2);
    expect(r.mostPresent.some((x) => x.domain === "lointain.com" || x.domain === "site.com")).toBe(false);
  });

  it("nouveaux venus, progressions ; les génériques sont masqués puis affichés", async () => {
    const masque = await data.loadDiscovery(main.id, { device: "mobile", windowDays: 30, showGeneric: false });
    expect(masque.newcomers.map((x) => x.domain)).toEqual(["autrerival.com"]); // wikipedia.org (nouveau) est masqué : générique
    expect(masque.risers.map((x) => [x.domain, x.deltaPct])).toEqual([["suivi.com", 2], ["autre.com", 1.33]]);
    const montre = await data.loadDiscovery(main.id, { device: "mobile", windowDays: 30, showGeneric: true });
    expect(montre.hiddenGeneric).toBe(0);
    expect(montre.newcomers.map((x) => x.domain)).toEqual(["wikipedia.org", "autrerival.com"]);
    expect(montre.mostPresent.map((x) => x.domain)).toEqual(["rival.com", "suivi.com", "wikipedia.org", "autre.com", "autrerival.com"]);
  });

  it("fenêtre 7 jours : référence W3", async () => {
    const r = await data.loadDiscovery(main.id, { device: "mobile", windowDays: 7, showGeneric: true });
    expect(r.referenceWeek).toBe(W3);
    expect(r.depth).toBe(20);
  });

  it("une seule semaine : pas de référence ni de nouveaux venus, top100 connu (profondeur 100)", async () => {
    const un = await addSite("Seul", "seul.com");
    await addKeyword(un.id, "seul mot", null, [{ week: W4, position: 2, results: [[1, "grand.com"], [2, "seul.com"], [50, "loin.com"]] }]);
    const r = await data.loadDiscovery(un.id, { device: "mobile", windowDays: 30, showGeneric: false });
    expect(r).toMatchObject({ latestWeek: W4, referenceWeek: null, depth: 100, newcomers: [], risers: [] });
    expect(r.mostPresent.map((x) => x.domain)).toEqual(["grand.com", "loin.com"]);
    expect(r.mostPresent[1]).toMatchObject({ top100: 1, previousVisibilityPct: null, deltaPct: null });
  });

  it("aucun relevé : rapport vide", async () => {
    const vide = await addSite("Néant", "neant.com");
    expect(await data.loadDiscovery(vide.id, { device: "mobile", windowDays: 30, showGeneric: false })).toMatchObject({
      latestWeek: null,
      referenceWeek: null,
      mostPresent: [],
      newcomers: [],
      risers: [],
    });
  });

  it("deux lectures de relevés seulement (dernière semaine + référence)", async () => {
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    await data.loadDiscovery(main.id, { device: "mobile", windowDays: 30, showGeneric: false });
    const weeks = spy.mock.calls.map((c) => (c[0] as { where: { weekStart: unknown } }).where.weekStart);
    expect(weeks.sort()).toEqual([W1, W4]);
  });
});

describe("loadVariations", () => {
  it("site : colonne position, mots-clés présents aux deux semaines seulement", async () => {
    const r = await data.loadVariations(main.id, { device: "mobile", windowDays: 30, domain: "site.com" });
    expect(r).toMatchObject({ isSite: true, latestWeek: W4, referenceWeek: W1, depth: 100, comparedKeywords: 2 });
    expect(r.counts).toEqual({ gained: 0, lost: 0, up: 1, down: 0, same: 0 }); // k3 absent de W1 : jamais « gagné »
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ query: "mot un", volume: 1000, before: 5, after: 2, change: 3, kind: "up", url: "https://site.com/a" });
  });

  it("fenêtre 7 jours : hausses et perdu entre W3 et W4", async () => {
    const r = await data.loadVariations(main.id, { device: "mobile", windowDays: 7, domain: "www.site.com" });
    expect(r.referenceWeek).toBe(W3);
    expect(r.counts).toEqual({ gained: 0, lost: 1, up: 2, down: 0, same: 0 });
    expect(r.rows.map((x) => [x.query, x.kind, x.change])).toEqual([
      ["mot trois", "up", 1],
      ["mot un", "up", 1],
      ["mot deux", "lost", null],
    ]);
  });

  it("concurrent suivi avant la référence : profondeur 100, sous-domaine compté, URL du mieux classé", async () => {
    const r = await data.loadVariations(main.id, { device: "mobile", windowDays: 7, domain: "rival.com" });
    expect(r).toMatchObject({ isSite: false, depth: 100, comparedKeywords: 3 });
    const k3 = r.rows.find((x) => x.query === "mot trois");
    expect(k3).toMatchObject({ before: null, after: 8, kind: "gained", url: "https://blog.rival.com/c" });
    expect(r.rows.find((x) => x.query === "mot deux")).toMatchObject({ before: 5, after: 5, kind: "same", url: "https://rival.com/b" });
  });

  it("concurrent ajouté après la référence : profondeur 20, un rang 40 compte « non classé »", async () => {
    const r = await data.loadVariations(main.id, { device: "mobile", windowDays: 30, domain: "suivi.com" });
    expect(r.depth).toBe(20);
    expect(r.rows.find((x) => x.query === "mot un")).toMatchObject({ before: null, after: 7, kind: "gained" });
  });

  it("une seule semaine, aucun relevé, domaine sans apparition", async () => {
    const un = await addSite("Un seul", "unseul.com");
    await addKeyword(un.id, "un mot", null, [{ week: W4, position: 1, results: [] }]);
    expect(await data.loadVariations(un.id, { device: "mobile", windowDays: 30, domain: "unseul.com" })).toMatchObject({
      latestWeek: W4,
      referenceWeek: null,
      counts: { gained: 0, lost: 0, up: 0, down: 0, same: 0 },
      rows: [],
    });
    const vide = await addSite("Aucun", "aucun.com");
    expect(await data.loadVariations(vide.id, { device: "mobile", windowDays: 30, domain: "aucun.com" })).toMatchObject({ latestWeek: null, referenceWeek: null, rows: [] });
    const rien = await data.loadVariations(main.id, { device: "mobile", windowDays: 30, domain: "rien-du-tout.com" });
    expect(rien).toMatchObject({ isSite: false, rows: [], comparedKeywords: 2 });
  });
});

describe("loadTrackedQueries", () => {
  it("requêtes du site en minuscules, sans celles des autres sites", async () => {
    const q = await data.loadTrackedQueries(main.id);
    expect([...q].sort()).toEqual([...tracked].sort());
    expect(await data.loadTrackedQueries("inexistant")).toEqual([]);
  });
});
