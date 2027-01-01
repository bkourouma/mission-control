import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

/** Lecture des relevés contre une vraie base SQLite temporaire : conversion en paires semaine courante / précédente. */

let t: TestDb;
let data: typeof import("./rank-data");
const LOC = 2384; // pays « ci » (défaut du site)

beforeAll(async () => {
  t = await openTestDb("mc-alerts-rank-data-");
  data = await import("./rank-data");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  const p = t.db.prisma;
  await p.seoRankCheck.deleteMany();
  await p.siteCompetitor.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

let seq = 0;
async function keyword(siteId: string, query: string, over: Record<string, unknown> = {}) {
  seq++;
  return t.db.prisma.seoKeyword.create({ data: { siteId: `umami-${seq}`, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", ...over } });
}
/** Page de résultats lue, sans le site : un relevé sans position est alors une vraie absence du top 100. */
const READ = JSON.stringify([[1, "autre.com"]]);
async function check(siteId: string, keywordId: string, weekStart: string, position: number | null, over: Record<string, unknown> = {}) {
  return t.db.prisma.seoRankCheck.create({
    data: { siteId, keywordId, device: "mobile", locationCode: LOC, languageCode: "fr", weekStart, position, url: position === null ? null : "https://exemple.com/p", ...(position === null ? { results: READ } : {}), ...over },
  });
}
const OPTS = { priorityTag: "prioritaire", withCompetitors: false };

describe("loadRankData", () => {
  it("construit les paires sur trois semaines et deux appareils", async () => {
    const site = await seedSite(t);
    const k = await keyword(site.id, "chaussures");
    for (const [w, m, d] of [
      ["2026-10-05", 20, 8],
      ["2026-10-12", 8, 6],
      ["2026-10-19", 14, 7],
    ] as const) {
      await check(site.id, k.id, w, m);
      await check(site.id, k.id, w, d, { device: "desktop" });
    }
    const { pairs } = await data.loadRankData(site.id, OPTS);
    expect(pairs).toHaveLength(2);
    const mobile = pairs.find((p) => p.device === "mobile");
    const desktop = pairs.find((p) => p.device === "desktop");
    expect(mobile).toMatchObject({ weekStart: "2026-10-19", previousWeek: "2026-10-12", position: 14, previousPosition: 8, hasPrevious: true, query: "chaussures" });
    expect(desktop).toMatchObject({ position: 7, previousPosition: 6 });
  });

  it("relevés de recoupement : quatre relevés au plus par appareil, autre appareil au même lieu jusqu'à la semaine courante", async () => {
    const site = await seedSite(t);
    const k = await keyword(site.id, "recoupe");
    const weeks = ["2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19"];
    for (const [i, w] of weeks.entries()) await check(site.id, k.id, w, 10 + i);
    await check(site.id, k.id, "2026-10-12", 3, { device: "desktop" });
    await check(site.id, k.id, "2026-10-19", 4, { device: "desktop" });
    await check(site.id, k.id, "2026-10-19", 90, { device: "desktop", locationCode: LOC + 1 }); // autre lieu : ignoré
    const { pairs } = await data.loadRankData(site.id, OPTS);
    const mobile = pairs.find((p) => p.device === "mobile")!;
    expect(mobile.history).toEqual([
      { weekStart: "2026-10-19", position: 14, status: "OK" },
      { weekStart: "2026-10-12", position: 13, status: "OK" },
      { weekStart: "2026-10-05", position: 12, status: "OK" },
      { weekStart: "2026-09-28", position: 11, status: "OK" },
    ]);
    expect(mobile.otherDevice).toEqual([
      { weekStart: "2026-10-19", position: 4, status: "OK" },
      { weekStart: "2026-10-12", position: 3, status: "OK" },
    ]);
    const desktop = pairs.find((p) => p.device === "desktop")!;
    expect(desktop.history).toEqual([
      { weekStart: "2026-10-19", position: 4, status: "OK" },
      { weekStart: "2026-10-12", position: 3, status: "OK" },
    ]);
    expect(desktop.otherDevice?.map((r) => r.position)).toEqual([14, 13, 12, 11]);
  });

  it("relevé sans position et sans page de résultats lue : écarté, le couple attend un relevé exploitable", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "illisible");
    const b = await keyword(site.id, "absent-pour-de-vrai");
    const c = await keyword(site.id, "ancien-illisible");
    await check(site.id, a.id, "2026-10-12", 4);
    await check(site.id, a.id, "2026-10-19", null, { results: "[]" });
    await check(site.id, b.id, "2026-10-12", 4);
    await check(site.id, b.id, "2026-10-19", null);
    await check(site.id, c.id, "2026-10-05", 6);
    await check(site.id, c.id, "2026-10-12", null, { results: "" });
    await check(site.id, c.id, "2026-10-19", 7);
    const { pairs, pending } = await data.loadRankData(site.id, OPTS);
    expect(pairs.map((p) => p.query)).toEqual(["absent-pour-de-vrai", "ancien-illisible"]);
    expect([...pending]).toEqual([`${a.id}|mobile`]);
    expect(pairs[0]).toMatchObject({ position: null, previousPosition: 4 });
    // Le relevé illisible du 12 est sauté : la comparaison se fait avec celui du 5.
    expect(pairs[1]).toMatchObject({ position: 7, previousPosition: 6, previousWeek: "2026-10-05" });
  });

  it("statuts ERREUR et SUSPECT/PENDING mis en pending ; SUSPECT/UNCONFIRMED_CAP et OK/CONFIRMED exposent status et confirmStatus", async () => {
    const site = await seedSite(t);
    const kErr = await keyword(site.id, "en-erreur");
    const kPend = await keyword(site.id, "suspect-pending");
    const kCap = await keyword(site.id, "suspect-cap");
    const kConf = await keyword(site.id, "confirme");
    const kSkipErr = await keyword(site.id, "erreur-passee");

    await check(site.id, kErr.id, "2026-10-12", 4);
    await check(site.id, kErr.id, "2026-10-19", null, { status: "ERREUR", statusReason: "degraded_serp", confirmStatus: "PENDING" });

    await check(site.id, kPend.id, "2026-10-12", 3);
    await check(site.id, kPend.id, "2026-10-19", null, { status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING" });

    await check(site.id, kCap.id, "2026-10-12", 3);
    await check(site.id, kCap.id, "2026-10-19", null, { status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "UNCONFIRMED_CAP" });

    await check(site.id, kConf.id, "2026-10-12", 3);
    await check(site.id, kConf.id, "2026-10-19", null, { status: "OK", statusReason: "confirmed_null", confirmStatus: "CONFIRMED", confirmedAt: new Date("2026-10-19T12:00:00Z") });

    await check(site.id, kSkipErr.id, "2026-10-05", 6);
    await check(site.id, kSkipErr.id, "2026-10-12", null, { status: "ERREUR", statusReason: "empty_serp", confirmStatus: "EXPIRED" });
    await check(site.id, kSkipErr.id, "2026-10-19", 7, { status: "OK", confirmStatus: "NONE" });

    const { pairs, pending } = await data.loadRankData(site.id, OPTS);
    expect([...pending].sort()).toEqual([`${kErr.id}|mobile`, `${kPend.id}|mobile`].sort());
    expect(pairs.map((p) => p.query)).toEqual(["confirme", "erreur-passee", "suspect-cap"]);
    expect(pairs.find((p) => p.query === "confirme")).toMatchObject({ status: "OK", confirmStatus: "CONFIRMED", position: null, previousPosition: 3 });
    expect(pairs.find((p) => p.query === "suspect-cap")).toMatchObject({ status: "SUSPECT", confirmStatus: "UNCONFIRMED_CAP", position: null, previousPosition: 3 });
    expect(pairs.find((p) => p.query === "erreur-passee")).toMatchObject({ status: "OK", confirmStatus: "NONE", position: 7, previousPosition: 6, previousWeek: "2026-10-05" });
  });

  it("mot-clé nouveau : hasPrevious faux ; non classé : position nulle", async () => {
    const site = await seedSite(t);
    const a = await keyword(site.id, "ancien");
    const b = await keyword(site.id, "nouveau");
    await check(site.id, a.id, "2026-10-12", 4);
    await check(site.id, a.id, "2026-10-19", null);
    await check(site.id, b.id, "2026-10-19", 3);
    const { pairs } = await data.loadRankData(site.id, OPTS);
    expect(pairs.find((p) => p.query === "ancien")).toMatchObject({ position: null, previousPosition: 4, hasPrevious: true });
    expect(pairs.find((p) => p.query === "nouveau")).toMatchObject({ hasPrevious: false, previousWeek: null, previousPosition: null });
  });

  it("ne garde que les mots-clés suivis du site, et seulement ceux relevés à la dernière semaine", async () => {
    const site = await seedSite(t);
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const tracked = await keyword(site.id, "suivi");
    const proposed = await keyword(site.id, "propose", { status: "PROPOSED" });
    const stale = await keyword(site.id, "absent-cette-semaine");
    const foreign = await keyword(other.id, "autre-site");
    await check(site.id, tracked.id, "2026-10-19", 5);
    await check(site.id, proposed.id, "2026-10-19", 5);
    await check(site.id, stale.id, "2026-10-12", 5);
    await check(other.id, foreign.id, "2026-10-19", 5);
    const { pairs } = await data.loadRankData(site.id, OPTS);
    expect(pairs.map((p) => p.query)).toEqual(["suivi"]);
  });

  it("la semaine courante est propre à chaque appareil", async () => {
    const site = await seedSite(t);
    const k = await keyword(site.id, "kw");
    await check(site.id, k.id, "2026-10-12", 5);
    await check(site.id, k.id, "2026-10-19", 9);
    await check(site.id, k.id, "2026-10-05", 2, { device: "desktop" });
    await check(site.id, k.id, "2026-10-12", 3, { device: "desktop" });
    const { pairs } = await data.loadRankData(site.id, OPTS);
    expect(pairs.find((p) => p.device === "mobile")?.weekStart).toBe("2026-10-19");
    expect(pairs.find((p) => p.device === "desktop")).toMatchObject({ weekStart: "2026-10-12", previousPosition: 2, position: 3 });
  });

  it("lieu : compare strictement le même locationCode (aucun fallback silencieux multi-lieux ni mélange Serper 0 / CI 2384)", async () => {
    const site = await seedSite(t);
    const own = await keyword(site.id, "lieu-propre", { locationCode: 2250 });
    const serperToCi = await keyword(site.id, "serper-vers-ci"); // attendu = LOC (2384)
    const wrongPlaceOnly = await keyword(site.id, "autre-lieu-seul"); // attendu = LOC (2384)
    await check(site.id, own.id, "2026-10-12", 3, { locationCode: 2250 });
    await check(site.id, own.id, "2026-10-12", 50, { locationCode: LOC });
    await check(site.id, own.id, "2026-10-19", 4, { locationCode: 2250 });
    await check(site.id, own.id, "2026-10-19", 60, { locationCode: LOC });
    // Relevé Serper (0) la semaine d'avant, relevé CI (2384) cette semaine : ne doivent jamais être comparés.
    await check(site.id, serperToCi.id, "2026-10-12", 2, { locationCode: 0 });
    await check(site.id, serperToCi.id, "2026-10-19", 45, { locationCode: LOC });
    // Aucun relevé au lieu attendu (seulement 999) : aucun fallback silencieux vers 999.
    await check(site.id, wrongPlaceOnly.id, "2026-10-12", 6, { locationCode: 999 });
    await check(site.id, wrongPlaceOnly.id, "2026-10-19", 7, { locationCode: 999 });

    const { pairs } = await data.loadRankData(site.id, OPTS);
    expect(pairs.find((p) => p.query === "lieu-propre")).toMatchObject({ position: 4, previousPosition: 3, hasPrevious: true });
    expect(pairs.find((p) => p.query === "serper-vers-ci")).toMatchObject({ position: 45, previousPosition: null, previousWeek: null, hasPrevious: false });
    expect(pairs.find((p) => p.query === "autre-lieu-seul")).toBeUndefined();
  });

  it("MAX_WEEK_GAP_DAYS = 14 : accepte un écart de 14 jours, bloque toute comparaison > 14 jours (ex. 21 jours)", async () => {
    expect(data.MAX_WEEK_GAP_DAYS).toBe(14);
    const site = await seedSite(t);
    const ok14 = await keyword(site.id, "ecart-14j");
    const stale21 = await keyword(site.id, "ecart-21j");
    await check(site.id, ok14.id, "2026-10-05", 4);
    await check(site.id, ok14.id, "2026-10-19", 20);
    await check(site.id, stale21.id, "2026-09-28", 3);
    await check(site.id, stale21.id, "2026-10-19", 50);

    const { pairs } = await data.loadRankData(site.id, OPTS);
    expect(pairs.find((p) => p.query === "ecart-14j")).toMatchObject({ hasPrevious: true, previousWeek: "2026-10-05", previousPosition: 4, position: 20 });
    expect(pairs.find((p) => p.query === "ecart-21j")).toMatchObject({ hasPrevious: false, previousWeek: null, previousPosition: null, position: 50 });
  });

  it("étiquettes, page cible et indicateur d'étiquette prioritaire", async () => {
    const site = await seedSite(t);
    const k = await keyword(site.id, "kw", { tags: JSON.stringify(["Prioritaire", "blog"]), page: " /produits " });
    await keyword(site.id, "sans-releve");
    await check(site.id, k.id, "2026-10-19", 5);
    const out = await data.loadRankData(site.id, OPTS);
    expect(out.hasTaggedKeywords).toBe(true);
    expect(out.pairs[0]).toMatchObject({ tags: ["prioritaire", "blog"], page: "/produits", url: "https://exemple.com/p" });
    expect((await data.loadRankData(site.id, { ...OPTS, priorityTag: "autre" })).hasTaggedKeywords).toBe(false);
  });

  it("données vides : aucun mot-clé, aucun relevé, site inconnu", async () => {
    const site = await seedSite(t);
    expect((await data.loadRankData(site.id, OPTS)).pairs).toEqual([]);
    await keyword(site.id, "kw");
    expect((await data.loadRankData(site.id, OPTS)).pairs).toEqual([]);
    expect((await data.loadRankData("inconnu", OPTS)).pairs).toEqual([]);
  });

  it("pending : mots-clés suivis dont le relevé de la semaine courante manque encore (collecte en cours)", async () => {
    const site = await seedSite(t);
    const done = await keyword(site.id, "releve");
    const waiting = await keyword(site.id, "attente");
    const rejected = await keyword(site.id, "ecarte", { status: "REJECTED" });
    await check(site.id, done.id, "2026-10-12", 5);
    await check(site.id, done.id, "2026-10-19", 6);
    await check(site.id, waiting.id, "2026-10-12", 5);
    await check(site.id, rejected.id, "2026-10-12", 5);
    const out = await data.loadRankData(site.id, OPTS);
    expect(out.pairs.map((x) => x.query)).toEqual(["releve"]);
    expect([...out.pending]).toEqual([`${waiting.id}|mobile`]);
  });

  it("pending : aucun relevé du tout => tous les mots-clés suivis attendent, sur les deux appareils", async () => {
    const site = await seedSite(t);
    const k = await keyword(site.id, "kw");
    const out = await data.loadRankData(site.id, OPTS);
    expect([...out.pending].sort()).toEqual([`${k.id}|desktop`, `${k.id}|mobile`]);
  });

  it("concurrents : lit results pour les prioritaires seulement, et seulement si demandé", async () => {
    const site = await seedSite(t);
    await t.db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com" } });
    const prio = await keyword(site.id, "prio", { tags: JSON.stringify(["prioritaire"]) });
    const other = await keyword(site.id, "autre");
    const rows = (rival: number) => JSON.stringify([[1, "Autre.com"], [rival, "www.RIVAL.com", "https://rival.com/x"], [9, "exemple.com"]]);
    await check(site.id, prio.id, "2026-10-12", 9, { results: rows(8) });
    await check(site.id, prio.id, "2026-10-19", 9, { results: rows(3) });
    await check(site.id, other.id, "2026-10-12", 9, { results: rows(8) });
    await check(site.id, other.id, "2026-10-19", 9, { results: rows(3) });

    const off = await data.loadRankData(site.id, OPTS);
    expect(off.pairs.every((p) => p.competitors === undefined)).toBe(true);

    const on = await data.loadRankData(site.id, { ...OPTS, withCompetitors: true });
    expect(on.competitorDomains).toEqual(["rival.com"]);
    expect(on.pairs.find((p) => p.query === "prio")?.competitors).toEqual({ current: { "rival.com": 3 }, previous: { "rival.com": 8 } });
    expect(on.pairs.find((p) => p.query === "autre")?.competitors).toBeUndefined();
  });

  it("concurrents : relevé précédent sans résultats = précédent inconnu", async () => {
    const site = await seedSite(t);
    await t.db.prisma.siteCompetitor.create({ data: { siteId: site.id, domain: "rival.com" } });
    const k = await keyword(site.id, "prio", { tags: JSON.stringify(["prioritaire"]) });
    await check(site.id, k.id, "2026-10-12", 9);
    await check(site.id, k.id, "2026-10-19", 9, { results: JSON.stringify([[2, "rival.com"]]) });
    const on = await data.loadRankData(site.id, { ...OPTS, withCompetitors: true });
    expect(on.pairs[0].competitors).toEqual({ current: { "rival.com": 2 }, previous: null });
  });
});

describe("competitorRanksOf", () => {
  it("garde le meilleur rang d'un domaine présent plusieurs fois et ignore les autres domaines", () => {
    const text = JSON.stringify([[5, "rival.com"], [2, "www.rival.com"], [1, "autre.com"]]);
    expect(data.competitorRanksOf(text, ["rival.com", "absent.com"])).toEqual({ "rival.com": 2, "absent.com": null });
    expect(data.competitorRanksOf("[]", ["rival.com"])).toBeNull();
    expect(data.competitorRanksOf("pas du json", ["rival.com"])).toBeNull();
  });
});
