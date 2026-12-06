import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { createGscClient, type GscTransport } from "@/lib/gsc";
import type { SeoDossier } from "@/lib/seo";
import { weekStartOf, type RankResult } from "@/lib/seo/rank-types";

/**
 * Mots-clés suivis contre une VRAIE base SQLite temporaire (migrations réelles), à l'ère DataForSEO : les relevés sont
 * insérés directement dans SeoRankCheck (aucun appel réseau, aucun relevé à la demande). Ajout et limite de 500, statut,
 * statistiques / concurrents / visibilité, orphelins lus via SerpCheck, dossier d'analyse (top 60, serpError),
 * propositions de l'Agent SEO (seoSiteId, source « agent »), site archivé, cohérence siteId / seoSiteId.
 */

let dir: string;
let kw: typeof import("@/lib/seo-keywords");
let audits: typeof import("@/lib/seo-audits");
let runs: typeof import("@/lib/claude-runs");
let db: typeof import("@/lib/db");

const DAY = 86_400_000;
const T0 = Date.now();
const LOCATION_CI = 2384;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-kw-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  // Ces tests ne portent pas sur l'authentification : l'abonnement est déclaré prêt pour qu'ils restent valables après la date de bascule.
  process.env.MC_CLAUDE_SUBSCRIPTION_READY = "1";
  delete process.env.DATAFORSEO_LOGIN;
  delete process.env.DATAFORSEO_PASSWORD;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  kw = await import("@/lib/seo-keywords");
  runs = await import("@/lib/claude-runs");
  audits = await import("@/lib/seo-audits");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function makeSite(name: string, umami: string | null, extra: { archived?: boolean; domain?: string } = {}) {
  const domain = extra.domain ?? `${name.toLowerCase()}.com`;
  return db.prisma.site.create({ data: { name, domain, scopeValue: domain, umamiWebsiteId: umami, archivedAt: extra.archived ? new Date(T0) : null } });
}

const checkedAt = (weeksAgo: number) => new Date(T0 - weeksAgo * 7 * DAY);

async function rank(
  site: { id: string },
  keywordId: string,
  opts: { weeksAgo: number; position: number | null; results: RankResult[]; device?: "desktop" | "mobile"; locationCode?: number; url?: string | null },
) {
  const at = checkedAt(opts.weeksAgo);
  return db.prisma.seoRankCheck.create({
    data: {
      siteId: site.id,
      keywordId,
      device: opts.device ?? "desktop",
      locationCode: opts.locationCode ?? LOCATION_CI,
      languageCode: "fr",
      weekStart: weekStartOf(at),
      checkedAt: at,
      position: opts.position,
      url: opts.url ?? null,
      results: JSON.stringify(opts.results),
    },
  });
}

/** Mot-clé rattaché au Site, créé dans un ordre stable (createdAt croissant). */
let seq = 0;
const keywordRow = (siteId: string, umami: string | null, query: string, extra: Partial<Prisma.SeoKeywordUncheckedCreateInput> = {}) =>
  db.prisma.seoKeyword.create({ data: { siteId: umami ?? siteId, seoSiteId: siteId, siteDomain: "x.com", query, status: "TRACKED", createdAt: new Date(T0 - 1_000_000 + seq++), ...extra } });

describe("ajout, limite de 500 et statut (avec Site)", () => {
  const UMAMI = "umami-ajout";
  let site: { id: string };

  it("ajout à la main : normalisé, source « manual », rattaché au Site, siteId = identifiant Umami, aucun doublon", async () => {
    site = await makeSite("Ajout", UMAMI);
    const first = await kw.addKeyword(UMAMI, "ajout.com", "  Audit   SEO Abidjan ");
    expect(first).toMatchObject({ query: "audit seo abidjan", status: "TRACKED", source: "manual", siteId: UMAMI, seoSiteId: site.id, siteDomain: "ajout.com" });
    await expect(kw.addKeyword(UMAMI, "ajout.com", "audit seo ABIDJAN")).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/déjà suivi/) });
    await expect(kw.addKeyword(UMAMI, "ajout.com", " a ")).rejects.toMatchObject({ status: 400 });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(1);
  });

  it("aucun relevé immédiat : l'ajout n'écrit aucun SeoRankCheck ni SerpCheck", async () => {
    expect(await db.prisma.seoRankCheck.count({ where: { siteId: site.id } })).toBe(0);
    expect(await db.prisma.serpCheck.count()).toBe(0);
  });

  it("statut : écarter, remettre en proposition, suivre ; un autre site ne voit pas le mot-clé (404)", async () => {
    const k = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id } });
    expect((await kw.setKeywordStatus(UMAMI, k.id, "REJECTED")).status).toBe("REJECTED");
    expect((await kw.setKeywordStatus(UMAMI, k.id, "PROPOSED")).status).toBe("PROPOSED");
    expect((await kw.setKeywordStatus(UMAMI, k.id, "TRACKED")).status).toBe("TRACKED");
    await expect(kw.setKeywordStatus("autre-site", k.id, "REJECTED")).rejects.toMatchObject({ status: 404 });
    // Un mot-clé écarté peut être ajouté de nouveau : il redevient suivi.
    await kw.setKeywordStatus(UMAMI, k.id, "REJECTED");
    const again = await kw.addKeyword(UMAMI, "ajout.com", "audit seo abidjan");
    expect(again).toMatchObject({ id: k.id, status: "TRACKED" });
  });

  it("limite de 500 mots-clés suivis : le 501e est refusé (409), un mot-clé écarté libère une place", async () => {
    const full = await makeSite("Plein", "umami-plein");
    await db.prisma.seoKeyword.createMany({
      data: Array.from({ length: 500 }, (_, i) => ({ siteId: "umami-plein", seoSiteId: full.id, siteDomain: "plein.com", query: `mot ${i}`, status: "TRACKED" })),
    });
    await expect(kw.addKeyword("umami-plein", "plein.com", "cinq cent un")).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/500/) });
    const proposed = await db.prisma.seoKeyword.create({ data: { siteId: "umami-plein", seoSiteId: full.id, siteDomain: "plein.com", query: "en attente", status: "PROPOSED" } });
    await expect(kw.setKeywordStatus("umami-plein", proposed.id, "TRACKED")).rejects.toMatchObject({ status: 409 });
    const m0 = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: full.id, query: "mot 0" } });
    await kw.setKeywordStatus("umami-plein", m0.id, "REJECTED");
    await expect(kw.addKeyword("umami-plein", "plein.com", "cinq cent un")).resolves.toMatchObject({ status: "TRACKED" });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: full.id, status: "TRACKED" } })).toBe(500);
    // Les mots-clés suivis d'un autre site ne comptent pas dans la limite.
    await expect(kw.addKeyword(UMAMI, "ajout.com", "mot 0")).resolves.toMatchObject({ status: "TRACKED" });
  });
});

describe("sans Site (repli Umami seul) : ancien comportement", () => {
  const UMAMI = "umami-sans-site";

  it("le mot-clé est écrit en orphelin (siteId = Umami, seoSiteId nul, source « manual »), limite 500, statut direct", async () => {
    const k = await kw.addKeyword(UMAMI, "sans.com", "Mot  Orphelin");
    expect(k).toMatchObject({ query: "mot orphelin", siteId: UMAMI, seoSiteId: null, source: "manual", status: "TRACKED", siteDomain: "sans.com" });
    await expect(kw.addKeyword(UMAMI, "sans.com", "mot orphelin")).rejects.toMatchObject({ status: 409 });
    await db.prisma.seoKeyword.createMany({ data: Array.from({ length: 499 }, (_, i) => ({ siteId: UMAMI, siteDomain: "sans.com", query: `mot ${i}`, status: "TRACKED" })) });
    await expect(kw.addKeyword(UMAMI, "sans.com", "de trop")).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Déjà 500/) });
    expect((await kw.setKeywordStatus(UMAMI, k.id, "REJECTED")).status).toBe("REJECTED");
    await expect(kw.setKeywordStatus(UMAMI, k.id, "TRACKED")).resolves.toMatchObject({ status: "TRACKED" });
    await kw.setKeywordStatus(UMAMI, k.id, "REJECTED");
    await expect(kw.addKeyword(UMAMI, "sans.com", "de trop")).resolves.toMatchObject({ status: "TRACKED" });
  });

  it("getKeywords lit ces mots-clés (sans relevé) et les compte comme orphelins", async () => {
    const dto = await kw.getKeywords(UMAMI, "sans.com", false);
    expect(dto.tracked).toHaveLength(500);
    expect(dto.orphans).toBe(501);
    expect(dto.tracked[0].latest).toBeNull();
    expect(dto.maxTracked).toBe(500);
  });
});

describe("statistiques depuis SeoRankCheck", () => {
  const UMAMI = "umami-stats";
  const other = (n: number): RankResult => [n, `d${n}.com`, `https://d${n}.com/`];
  let site: { id: string };
  let audit: { id: string };
  let agence: { id: string };

  beforeAll(async () => {
    site = await makeSite("Stats", UMAMI, { domain: "exemple.com" });
    audit = await keywordRow(site.id, UMAMI, "audit seo abidjan", { siteDomain: "exemple.com" });
    agence = await keywordRow(site.id, UMAMI, "agence web", { siteDomain: "exemple.com" });
    await keywordRow(site.id, UMAMI, "sans releve", { siteDomain: "exemple.com" });
    await keywordRow(site.id, UMAMI, "ecarte", { status: "REJECTED", siteDomain: "exemple.com" });
    // Historique repris de Serper (lieu inconnu), puis deux relevés DataForSEO.
    await rank(site, audit.id, { weeksAgo: 2, position: 6, locationCode: 0, url: "https://exemple.com/ancien", results: [[1, "concurrent.com", "https://concurrent.com/a"], [6, "exemple.com", "https://exemple.com/ancien"]] });
    await rank(site, audit.id, {
      weeksAgo: 1,
      position: 4,
      url: "https://www.exemple.com/page",
      results: [[1, "concurrent.com", "https://concurrent.com/a"], [2, "monte.com", "https://monte.com/"], [4, "exemple.com", "https://www.exemple.com/page"], [5, "concurrent.com", "https://concurrent.com/b"]],
    });
    await rank(site, audit.id, {
      weeksAgo: 0,
      position: 2,
      url: "https://www.exemple.com/page",
      results: [[1, "concurrent.com", "https://concurrent.com/a"], [2, "exemple.com", "https://www.exemple.com/page"], [3, "monte.com", "https://monte.com/"], [5, "concurrent.com", "https://concurrent.com/b"]],
    });
    // À ignorer : mobile, autre lieu.
    await rank(site, audit.id, { weeksAgo: 0, position: 9, device: "mobile", url: "https://exemple.com/m", results: [[9, "exemple.com", "https://exemple.com/m"]] });
    await rank(site, audit.id, { weeksAgo: 0, position: 1, locationCode: 2250, url: "https://exemple.com/fr", results: [[1, "exemple.com", "https://exemple.com/fr"]] });
    // Hors du top 10 : 12 résultats relevés, le site 11e.
    const twelve: RankResult[] = Array.from({ length: 12 }, (_, i): RankResult => (i === 10 ? [11, "exemple.com"] : other(i + 1)));
    await rank(site, agence.id, { weeksAgo: 0, position: 11, url: "https://exemple.com/agence", results: twelve });
  });

  it("positions, tendance, historique (lieu inconnu repris), 1re page seulement : ownPosition nul au-delà de 10", async () => {
    const dto = await kw.getKeywords(UMAMI, "exemple.com", false);
    expect(dto).toMatchObject({ country: "ci", maxTracked: 500, checkEveryDays: 7, domain: "exemple.com", configured: false, orphans: 0 });
    expect(dto.tracked.map((t) => t.query)).toEqual(["audit seo abidjan", "agence web", "sans releve"]);
    expect(dto.rejected.map((r) => r.query)).toEqual(["ecarte"]);

    const a = dto.tracked[0];
    expect(a.latest).toMatchObject({ ownPosition: 2, ownUrl: "https://www.exemple.com/page" });
    expect(a.latest?.results.map((r) => [r.position, r.domain, r.title])).toEqual([[1, "concurrent.com", ""], [2, "exemple.com", ""], [3, "monte.com", ""], [5, "concurrent.com", ""]]);
    expect(a.previous?.ownPosition).toBe(4);
    expect(a.history.map((h) => h.ownPosition)).toEqual([6, 4, 2]);

    const b = dto.tracked[1];
    expect(b.latest?.ownPosition).toBeNull(); // 11e : pas en 1re page
    expect(b.latest?.results).toHaveLength(10);
    expect(dto.tracked[2].latest).toBeNull();
  });

  it("concurrents, tendance et courbe de visibilité semaine par semaine", async () => {
    const dto = await kw.getKeywords(UMAMI, "exemple.com", false);
    const mine = dto.competitors.find((c) => c.self)!;
    expect(mine).toMatchObject({ domain: "exemple.com", keywords: 1, top3: 1, avgPosition: 2 });
    expect(mine.change).toBeGreaterThan(0);
    expect(dto.competitors.find((c) => c.domain === "monte.com")!.change).toBeLessThan(0);
    expect(dto.competitors[0].domain).toBe("concurrent.com");
    expect(dto.seriesDomains[0]).toBe("exemple.com");
    expect(dto.series).toHaveLength(3);
    expect(dto.lastCheckAt).toBe(checkedAt(0).toISOString());
  });

  it("configured vient des identifiants DataForSEO, pas du paramètre", async () => {
    process.env.DATAFORSEO_LOGIN = "login";
    process.env.DATAFORSEO_PASSWORD = "secret";
    try {
      expect((await kw.getKeywords(UMAMI, "exemple.com", false)).configured).toBe(true);
    } finally {
      delete process.env.DATAFORSEO_LOGIN;
      delete process.env.DATAFORSEO_PASSWORD;
    }
    expect((await kw.getKeywords(UMAMI, "exemple.com", true)).configured).toBe(false);
  });

  it("un autre domaine ne réécrit rien en lecture ; syncKeywordDomain est l'écriture explicite", async () => {
    const spies = (["updateMany", "update", "create", "createMany", "upsert", "delete", "deleteMany"] as const).map((m) => vi.spyOn(db.prisma.seoKeyword, m));
    const dto = await kw.getKeywords(UMAMI, "nouveau.com", false);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(dto.tracked.map((t) => t.query)).toEqual(["audit seo abidjan", "agence web", "sans releve"]);
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, siteDomain: "nouveau.com" } })).toBe(0);
    expect(await kw.syncKeywordDomain(UMAMI, "nouveau.com")).toBe(4);
    expect(await kw.syncKeywordDomain(UMAMI, "nouveau.com")).toBe(0);
    expect(await kw.syncKeywordDomain(UMAMI, "")).toBe(0);
    await kw.syncKeywordDomain(UMAMI, "exemple.com");
  });

  it("une seule requête groupée sur les relevés, quel que soit le nombre de mots-clés", async () => {
    const spy = vi.spyOn(db.prisma.seoRankCheck, "findMany");
    await kw.getKeywords(UMAMI, "exemple.com", false);
    expect(spy).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});

describe("mots-clés orphelins (hérités sans seoSiteId)", () => {
  const UMAMI = "umami-orphan";

  it("restent lus : historique SerpCheck, compteur « orphans »", async () => {
    const site = await makeSite("Orphelins", UMAMI, { domain: "exemple.com" });
    const orphan = await db.prisma.seoKeyword.create({ data: { siteId: UMAMI, siteDomain: "exemple.com", query: "ancien mot", status: "TRACKED", createdAt: new Date(T0 - 2_000_000) } });
    const serp = (position: number) =>
      JSON.stringify([
        { position: 1, domain: "concurrent.com", url: "https://concurrent.com/", title: "C" },
        { position, domain: "exemple.com", url: "https://exemple.com/x", title: "X" },
      ]);
    await db.prisma.serpCheck.create({ data: { keywordId: orphan.id, country: "ci", ownPosition: 3, ownUrl: "https://exemple.com/x", results: serp(3), checkedAt: new Date(T0 - 7 * DAY) } });
    await db.prisma.serpCheck.create({ data: { keywordId: orphan.id, country: "ci", ownPosition: 2, ownUrl: "https://exemple.com/x", results: serp(2), checkedAt: new Date(T0) } });
    await keywordRow(site.id, UMAMI, "mot rattache");

    const dto = await kw.getKeywords(UMAMI, "exemple.com", false);
    expect(dto.orphans).toBe(1);
    const o = dto.tracked.find((t) => t.query === "ancien mot")!;
    expect(o.latest).toMatchObject({ ownPosition: 2 });
    expect(o.previous?.ownPosition).toBe(3);
    expect(o.history.map((h) => h.ownPosition)).toEqual([3, 2]);
    expect(dto.tracked.find((t) => t.query === "mot rattache")!.latest).toBeNull();
    expect(dto.competitors.find((c) => c.self)?.keywords).toBe(1);
  });

  it("un orphelin peut être écarté puis suivi via l'ancien chemin (statut seul)", async () => {
    const orphan = await db.prisma.seoKeyword.findFirstOrThrow({ where: { siteId: UMAMI, seoSiteId: null } });
    expect((await kw.setKeywordStatus(UMAMI, orphan.id, "REJECTED")).status).toBe("REJECTED");
    expect((await kw.setKeywordStatus(UMAMI, orphan.id, "TRACKED")).status).toBe("TRACKED");
  });
});

describe("dossier d'une analyse : prepareTargets", () => {
  it("détaille les 60 mots-clés les plus importants (volume décroissant, puis les plus anciens) et renseigne le total", async () => {
    const UMAMI = "umami-cible";
    const site = await makeSite("Cible", UMAMI, { domain: "exemple.com" });
    await db.prisma.seoKeyword.createMany({
      data: Array.from({ length: 65 }, (_, i) => ({
        siteId: UMAMI,
        seoSiteId: site.id,
        siteDomain: "exemple.com",
        query: `kw ${String(i).padStart(2, "0")}`,
        status: "TRACKED",
        createdAt: new Date(T0 - (100 - i) * 1000),
      })),
    });
    await db.prisma.seoKeyword.create({ data: { siteId: UMAMI, seoSiteId: site.id, siteDomain: "exemple.com", query: "ecarte", status: "REJECTED" } });
    await db.prisma.seoKeyword.create({ data: { siteId: UMAMI, seoSiteId: site.id, siteDomain: "exemple.com", query: "propose", status: "PROPOSED" } });
    const metric = (query: string, volume: number) => db.prisma.seoKeywordMetric.create({ data: { query, locationCode: LOCATION_CI, languageCode: "fr", volume } });
    await metric("kw 64", 5000);
    await metric("kw 63", 3000);
    await metric("kw 10", 100);
    await db.prisma.seoKeywordMetric.create({ data: { query: "kw 62", locationCode: 2250, languageCode: "fr", volume: 999_999 } }); // autre lieu : ignoré

    const k64 = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "kw 64" } });
    const k63 = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "kw 63" } });
    await rank(site, k64.id, { weeksAgo: 1, position: 12, results: [[1, "a.com", "https://a.com/"], [12, "exemple.com"]] });
    await rank(site, k64.id, { weeksAgo: 0, position: 7, url: "https://exemple.com/p", results: [[1, "a.com", "https://a.com/"], [7, "exemple.com", "https://exemple.com/p"], [30, "z.com"]] });
    await rank(site, k64.id, { weeksAgo: 0, position: 1, device: "mobile", results: [[1, "exemple.com", "https://exemple.com/m"]] });
    await rank(site, k63.id, { weeksAgo: 0, position: 30, device: "mobile", results: [[1, "b.com", "https://b.com/"], [30, "exemple.com"]] }); // mobile seulement : repli

    const t = await kw.prepareTargets(UMAMI, "exemple.com", T0);
    expect(t).toMatchObject({ country: "ci", maxTracked: 500, trackedTotal: 65, serpError: null });
    expect(t.tracked).toHaveLength(60);
    expect(t.tracked.slice(0, 3).map((x) => x.query)).toEqual(["kw 64", "kw 63", "kw 10"]);
    const queries = t.tracked.map((x) => x.query);
    expect(queries).toContain("kw 57");
    expect(queries).not.toContain("kw 58");
    expect(queries).not.toContain("kw 62"); // volume dans un autre lieu : ignoré
    expect(t.rejected).toEqual(["ecarte"]);
    expect(t.proposed).toEqual(["propose"]);

    // Positions réelles (1-100) et historique de l'ordinateur ; repli sur le mobile quand il n'y a que lui.
    expect(t.tracked[0]).toMatchObject({ googlePosition: 7, searchConsole: null });
    expect(t.tracked[0].history.map((h) => h.position)).toEqual([12, 7]);
    expect(t.tracked[1]).toMatchObject({ googlePosition: 30 });
    expect(t.tracked[2]).toMatchObject({ googlePosition: null, history: [] });

    // 1re page : dernier relevé (ordinateur, à défaut mobile), top 10, titres vides.
    expect(t.serp.map((s) => [s.query, s.ownPosition, s.tracked])).toEqual([["kw 64", 7, true], ["kw 63", null, true]]);
    expect(t.serp[0].results).toEqual([{ position: 1, domain: "a.com", url: "https://a.com/", title: "" }, { position: 7, domain: "exemple.com", url: "https://exemple.com/p", title: "" }]);
    expect(t.serp[1].results.map((r) => r.domain)).toEqual(["b.com"]);
    expect(t.competitors.find((c) => c.self)).toMatchObject({ keywords: 1, avgPosition: 7 });
  });

  it("une requête suivie dans deux lieux : deux entrées distinctes, le lieu propre est dit, les concurrents comptent deux mots-clés", async () => {
    const UMAMI = "umami-deux-lieux";
    const site = await makeSite("DeuxLieux", UMAMI, { domain: "exemple.com" });
    const pays = await keywordRow(site.id, UMAMI, "agence web", { siteDomain: "exemple.com" });
    const ville = await keywordRow(site.id, UMAMI, "agence web", { siteDomain: "exemple.com", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 });
    await rank(site, pays.id, { weeksAgo: 0, position: 3, results: [[1, "a.com", "https://a.com/"], [3, "exemple.com", "https://exemple.com/"]] });
    await rank(site, ville.id, { weeksAgo: 0, position: 9, locationCode: 1001, results: [[2, "a.com", "https://a.com/"], [9, "exemple.com", "https://exemple.com/"]] });

    const t = await kw.prepareTargets(UMAMI, "exemple.com", T0);
    expect(t.trackedTotal).toBe(2);
    expect(t.tracked.map((x) => [x.query, x.place ?? null, x.googlePosition])).toEqual([["agence web", null, 3], ["agence web", "Abidjan, Côte d'Ivoire", 9]]);
    expect(t.serp.map((s) => [s.query, s.place ?? null, s.ownPosition])).toEqual([["agence web", null, 3], ["agence web", "Abidjan, Côte d'Ivoire", 9]]);
    // Deux instantanés distincts : sans clé de lieu, le second relevé écraserait le premier dans le classement.
    expect(t.competitors.find((c) => c.self)).toMatchObject({ keywords: 2, avgPosition: 6 });
    expect(t.competitors.find((c) => c.domain === "a.com")).toMatchObject({ keywords: 2 });
  });

  it("serpError : message français sans identifiants DataForSEO, puis sans relevé", async () => {
    const site = await makeSite("Vide", "umami-vide", { domain: "exemple.com" });
    await keywordRow(site.id, "umami-vide", "mot");
    const t = await kw.prepareTargets("umami-vide", "exemple.com", T0);
    expect(t).toMatchObject({ trackedTotal: 1, serp: [], serpError: "Pas d'identifiants DataForSEO (DATAFORSEO_LOGIN, DATAFORSEO_PASSWORD) : aucune 1re page Google relevée, la recherche web les remplace." });
    expect(t.tracked[0]).toMatchObject({ googlePosition: null, history: [] });

    process.env.DATAFORSEO_LOGIN = "login";
    process.env.DATAFORSEO_PASSWORD = "secret";
    try {
      const configured = await kw.prepareTargets("umami-vide", "exemple.com", T0);
      expect(configured.serp).toEqual([]);
      expect(configured.serpError).toMatch(/^Aucun relevé de positions pour l'instant : la collecte est hebdomadaire/);
    } finally {
      delete process.env.DATAFORSEO_LOGIN;
      delete process.env.DATAFORSEO_PASSWORD;
    }
  });

  it("site sans Site (Umami seul) : dossier vide mais valide", async () => {
    const t = await kw.prepareTargets("umami-inconnu", "exemple.com", T0);
    expect(t).toMatchObject({ country: "ci", trackedTotal: 0, tracked: [], serp: [], competitors: [] });
    expect(t.serpError).toBeTruthy();
  });
});

describe("propositions de l'Agent SEO : saveProposals", () => {
  const UMAMI = "umami-agent";
  const run = { id: "run-1", siteId: UMAMI, siteDomain: "agent.com" };
  const save = (targets: { query: string; reason: string; page?: string | null }[], r = run) => db.prisma.$transaction((tx) => kw.saveProposals(tx, r, targets));
  let site: { id: string };

  it("propositions rattachées au Site (seoSiteId), source « agent », statut PROPOSED, 10 au plus ; suivi et écarté jamais touchés", async () => {
    site = await makeSite("Agent", UMAMI);
    await keywordRow(site.id, UMAMI, "deja suivi", { siteDomain: "agent.com" });
    await keywordRow(site.id, UMAMI, "ecarte", { status: "REJECTED", siteDomain: "agent.com" });
    const stale = await keywordRow(site.id, UMAMI, "vieille proposition", { status: "PROPOSED", siteDomain: "agent.com" });
    const orphanStale = await db.prisma.seoKeyword.create({ data: { siteId: UMAMI, siteDomain: "agent.com", query: "orpheline perimee", status: "PROPOSED" } });

    const targets = [
      { query: "Logiciel   Gestion Cabinet", reason: "Intention d'achat forte.", page: null },
      { query: "deja suivi", reason: "déjà suivi" },
      { query: "ecarte", reason: "écarté" },
      { query: "logiciel gestion cabinet", reason: "doublon" },
      { query: "a", reason: "trop court" },
      ...Array.from({ length: 12 }, (_, i) => ({ query: `idee ${i}`, reason: `raison ${i}`, page: i === 0 ? "https://agent.com/p" : null })),
    ];
    // Dix requêtes retenues (cabinet, « deja suivi », « ecarte », idee 0 à 6) ; les deux déjà connues ne sont pas écrites.
    expect(await save(targets)).toBe(8);

    const proposed = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, status: "PROPOSED" }, orderBy: { query: "asc" } });
    expect(proposed.map((p) => p.query)).toEqual(["idee 0", "idee 1", "idee 2", "idee 3", "idee 4", "idee 5", "idee 6", "logiciel gestion cabinet"]);
    for (const p of proposed) expect(p).toMatchObject({ siteId: UMAMI, seoSiteId: site.id, source: "agent", status: "PROPOSED", auditId: "run-1", siteDomain: "agent.com" });
    expect(proposed.find((p) => p.query === "logiciel gestion cabinet")).toMatchObject({ reason: "Intention d'achat forte.", page: null });
    expect(proposed.find((p) => p.query === "idee 0")).toMatchObject({ page: "https://agent.com/p" });
    expect(await db.prisma.seoKeyword.findUnique({ where: { id: stale.id } })).toBeNull();
    expect(await db.prisma.seoKeyword.findUnique({ where: { id: orphanStale.id } })).toBeNull();
    expect(await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "deja suivi" } })).toMatchObject({ status: "TRACKED", source: "manual" });
    expect(await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "ecarte" } })).toMatchObject({ status: "REJECTED" });
  });

  it("au plus 10 propositions retenues par analyse, et une nouvelle analyse remplace les propositions restées sans réponse", async () => {
    await db.prisma.seoKeyword.deleteMany({ where: { seoSiteId: site.id, status: "PROPOSED" } });
    const twelve = Array.from({ length: 12 }, (_, i) => ({ query: `nouvelle ${i}`, reason: "r" }));
    expect(await save(twelve)).toBe(10);
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, status: "PROPOSED" } })).toBe(10);

    expect(await save([{ query: "nouvelle 0", reason: "mise à jour", page: "https://agent.com/n" }, { query: "autre", reason: "o" }], { ...run, id: "run-2" })).toBe(2);
    const after = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, status: "PROPOSED" }, orderBy: { query: "asc" } });
    expect(after.map((p) => p.query)).toEqual(["autre", "nouvelle 0"]);
    expect(after[1]).toMatchObject({ reason: "mise à jour", page: "https://agent.com/n", auditId: "run-2" });
  });

  it("une proposition orpheline déjà connue est rattachée au Site ; sans Site : seoSiteId nul", async () => {
    const orphan = await db.prisma.seoKeyword.create({ data: { siteId: UMAMI, siteDomain: "agent.com", query: "idee orpheline", status: "PROPOSED" } });
    await save([{ query: "idee orpheline", reason: "reprise" }]);
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: orphan.id } })).toMatchObject({ seoSiteId: site.id, reason: "reprise" });

    await save([{ query: "sans site", reason: "r" }], { id: "run-3", siteId: "umami-sans-site-agent", siteDomain: "x.com" });
    expect(await db.prisma.seoKeyword.findFirstOrThrow({ where: { siteId: "umami-sans-site-agent" } })).toMatchObject({ seoSiteId: null, source: "agent", status: "PROPOSED" });
  });

  it("les propositions sont visibles dans getKeywords", async () => {
    const dto = await kw.getKeywords(UMAMI, "agent.com", false);
    expect(dto.proposed.map((p) => p.query)).toEqual(["idee orpheline"]);
  });

  it("une requête suivie dans un autre lieu (ville) n'est pas reproposée au lieu du site", async () => {
    await keywordRow(site.id, UMAMI, "agence ville", { siteDomain: "agent.com", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 });
    expect(await save([{ query: "agence ville", reason: "r" }, { query: "idee orpheline", reason: "r" }], { ...run, id: "run-4" })).toBe(1);
    const rows = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, query: "agence ville" } });
    expect(rows.map((r) => [r.status, r.placeKey])).toEqual([["TRACKED", 1001]]);
  });

  it("une requête écartée dans un autre lieu (ville) n'est pas reproposée au lieu du site", async () => {
    await keywordRow(site.id, UMAMI, "ecartee ville", { status: "REJECTED", siteDomain: "agent.com", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 });
    expect(await save([{ query: "ecartee ville", reason: "r" }], { ...run, id: "run-5" })).toBe(0);
    const rows = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, query: "ecartee ville" } });
    expect(rows.map((r) => [r.status, r.placeKey])).toEqual([["REJECTED", 1001]]);
  });
});

describe("ajout sans lieu d'une requête déjà suivie en ville", () => {
  it("crée la ligne du lieu du site et la renvoie, la ligne de la ville reste intacte ; un second ajout est refusé (409)", async () => {
    const UMAMI = "umami-ajout-ville";
    const site = await makeSite("AjoutVille", UMAMI);
    const ville = await keywordRow(site.id, UMAMI, "plombier", { siteDomain: "ajoutville.com", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 });
    const added = await kw.addKeyword(UMAMI, "ajoutville.com", "Plombier");
    expect(added).toMatchObject({ query: "plombier", status: "TRACKED", placeKey: 0, locationCode: null, seoSiteId: site.id });
    expect(added.id).not.toBe(ville.id);
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: ville.id } })).toMatchObject({ status: "TRACKED", placeKey: 1001 });
    await expect(kw.addKeyword(UMAMI, "ajoutville.com", "plombier")).rejects.toMatchObject({ status: 409 });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, query: "plombier" } })).toBe(2);
  });
});

describe("site archivé : écritures refusées", () => {
  const UMAMI = "umami-archive";

  it("ajout et décision refusés en 400 ; lecture permise", async () => {
    const site = await makeSite("Archive", UMAMI, { archived: true });
    const k = await keywordRow(site.id, UMAMI, "deja la");
    await expect(kw.addKeyword(UMAMI, "archive.com", "nouveau")).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/archivé/) });
    await expect(kw.setKeywordStatus(UMAMI, k.id, "REJECTED")).rejects.toMatchObject({ status: 400 });
    await expect(kw.assertSiteWritable(UMAMI)).rejects.toMatchObject({ status: 400 });
    expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: k.id } })).status).toBe("TRACKED");
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(1);
    expect((await kw.getKeywords(UMAMI, "archive.com", false)).tracked).toHaveLength(1);
  });
});

describe("cohérence siteId / seoSiteId", () => {
  it("avec Umami : siteId = identifiant Umami, seoSiteId = Site.id ; sans Site : siteId = Umami, seoSiteId nul", async () => {
    const site = await makeSite("Coherent", "umami-coherent");
    const added = await kw.addKeyword("umami-coherent", "coherent.com", "mot a");
    expect(added).toMatchObject({ siteId: "umami-coherent", seoSiteId: site.id });
    await db.prisma.$transaction((tx) => kw.saveProposals(tx, { id: "r", siteId: "umami-coherent", siteDomain: "coherent.com" }, [{ query: "mot b", reason: "r" }]));
    const rows = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id } });
    expect(rows.map((r) => [r.siteId, r.seoSiteId])).toEqual([["umami-coherent", site.id], ["umami-coherent", site.id]]);

    const legacy = await kw.addKeyword("umami-seul", "seul.com", "mot c");
    expect(legacy).toMatchObject({ siteId: "umami-seul", seoSiteId: null });
  });
});

describe("sites des anciennes routes : domaine du module SEO d'abord, écritures refusées si archivé", () => {
  const UMAMI_ID = "umami-legacy";
  const umami = { fake: true } as never;

  it("sans Site : repli sur Umami, et message clair si Umami n'est pas relié", async () => {
    await expect(kw.resolveLegacySite("inconnu", { umami: null })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Umami n'est pas relié/) });
  });

  it("le Site du module SEO donne le domaine sans appeler Umami", async () => {
    await makeSite("Legacy", UMAMI_ID, { domain: "legacy.com" });
    expect(await kw.resolveLegacySite(UMAMI_ID, { umami })).toEqual({ id: UMAMI_ID, name: "Legacy", domain: "legacy.com" });
    expect(await kw.resolveLegacySite(UMAMI_ID, { umami: null, write: true })).toMatchObject({ domain: "legacy.com" });
  });

  it("site archivé : lecture permise, écriture refusée en 400 (vouvoiement), réactivé : de nouveau permise", async () => {
    await db.prisma.site.update({ where: { umamiWebsiteId: UMAMI_ID }, data: { archivedAt: new Date(T0) } });
    await expect(kw.resolveLegacySite(UMAMI_ID, { umami: null })).resolves.toMatchObject({ domain: "legacy.com" });
    await expect(kw.resolveLegacySite(UMAMI_ID, { write: true, umami: null })).rejects.toMatchObject({ status: 400, message: "Ce site est archivé : réactivez-le pour modifier ses mots-clés." });
    await expect(kw.resolveLegacySite(UMAMI_ID, { write: true, what: "lancer une analyse", umami: null })).rejects.toMatchObject({ status: 400, message: "Ce site est archivé : réactivez-le pour lancer une analyse." });
    await expect(kw.assertSiteWritable(UMAMI_ID)).rejects.toMatchObject({ status: 400 });
    await db.prisma.site.update({ where: { umamiWebsiteId: UMAMI_ID }, data: { archivedAt: null } });
    await expect(kw.assertSiteWritable(UMAMI_ID)).resolves.toBeUndefined();
    await expect(kw.assertSiteWritable("sans-site")).resolves.toBeUndefined();
  });
});

/** Faux Search Console : deux mots-clés. */
function fakeGoogle() {
  const transport: GscTransport = async (_method, url, body) => {
    if (url.endsWith("/sites")) return { siteEntry: [{ siteUrl: "sc-domain:exemple.com", permissionLevel: "siteOwner" }] };
    const dims = (body as { dimensions?: string[] }).dimensions?.join(",") ?? "";
    const r = (keys: string[], position: number, impressions: number) => ({ keys, position, impressions, clicks: 1, ctr: 1 / impressions });
    if (!dims) return { rows: [r([], 8, 700)] };
    if (dims === "query") return { rows: [r(["Audit SEO Abidjan"], 6.5, 90), r(["agence web"], 12, 300)] };
    if (dims === "page") return { rows: [r(["https://exemple.com/page"], 6, 300)] };
    if (dims === "query,page") return { rows: [r(["agence web", "https://exemple.com/page"], 12, 300)] };
    return {};
  };
  return createGscClient({ clientEmail: "sa@projet.iam.gserviceaccount.com", privateKey: "k" }, transport);
}
const web = (async () => new Response("<html><head><title>P</title></head><body><main><h1>P</h1></main></body></html>", { headers: { "content-type": "text/html" } })) as unknown as typeof fetch;

describe("analyse SEO : dossier tiré de SeoRankCheck, propositions enregistrées", () => {
  const UMAMI = "umami-audit";
  const SITE = { id: UMAMI, name: "Exemple", domain: "exemple.com" };
  let auditId: string;
  let site: { id: string };

  it("le dossier contient les mots-clés suivis, leur 1re page relevée par la collecte et le classement des concurrents (aucune recherche à la demande)", async () => {
    site = await makeSite("Audit", UMAMI, { domain: "exemple.com" });
    const a = await keywordRow(site.id, UMAMI, "audit seo abidjan", { siteDomain: "exemple.com" });
    await keywordRow(site.id, UMAMI, "mot 9", { status: "REJECTED", siteDomain: "exemple.com" });
    await rank(site, a.id, { weeksAgo: 1, position: 4, results: [[1, "concurrent.com", "https://concurrent.com/a"], [4, "exemple.com", "https://exemple.com/page"]] });
    await rank(site, a.id, { weeksAgo: 0, position: 2, results: [[1, "concurrent.com", "https://concurrent.com/a"], [2, "exemple.com", "https://exemple.com/page"]] });
    const fetchSpy = vi.fn(web);

    const run = await audits.createAudit(fakeGoogle(), SITE, "30d", fetchSpy as unknown as typeof fetch, T0);
    auditId = run.id;
    const dossier = JSON.parse((await db.prisma.claudeRun.findUniqueOrThrow({ where: { id: run.id } })).dossier ?? "") as SeoDossier;
    const t = dossier.targets!;
    expect(t).toMatchObject({ trackedTotal: 1, maxTracked: 500, rejected: ["mot 9"], serpError: null });
    expect(t.tracked[0]).toMatchObject({ query: "audit seo abidjan", googlePosition: 2, searchConsole: { position: 6.5, impressions: 90 } });
    expect(t.serp.map((s) => [s.query, s.ownPosition])).toEqual([["audit seo abidjan", 2]]);
    expect(t.competitors[0].domain).toBe("concurrent.com");
    expect(run.body).toContain("mots-clés suivis : 1/500");
    // Aucune recherche Google à la demande : seules des adresses du site sont lues.
    expect(fetchSpy.mock.calls.every(([u]) => new URL(String(u)).hostname === "exemple.com")).toBe(true);
  });

  it("la consigne limite les propositions à 10 ; plus de « 6 recherches de plus » ni de titres de 1re page", async () => {
    const claimed = await runs.claimNextRun();
    if (claimed?.kind !== "SEO_AUDIT") throw new Error("analyse attendue");
    expect(claimed.prompt).toContain("targets.serp");
    expect(claimed.prompt).toContain("au plus 10 NOUVEAUX mots-clés à suivre");
    expect(claimed.prompt).toContain("ne sont PAS relevés");
    expect(claimed.prompt).not.toContain("6 recherches de plus");
    expect(claimed.prompt).not.toContain("10 objectifs");
  });

  it("le rapport enregistre les propositions de Claude : seoSiteId, source « agent » ; suivi et écarté intacts", async () => {
    const report = {
      summary: "S",
      keywordTargets: [
        { query: "Logiciel   Gestion Cabinet", reason: "Intention d'achat forte.", page: null },
        { query: "audit seo abidjan", reason: "déjà suivi" },
        { query: "mot 9", reason: "écarté" },
        { query: "logiciel gestion cabinet", reason: "doublon" },
      ],
      objectives: [{ query: "audit seo abidjan", diagnosis: "2e derrière concurrent.com." }],
      competition: "concurrent.com domine.",
    };
    await runs.recordReport(auditId, { events: [], status: "SUCCESS", report });
    const rows = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { query: "asc" } });
    expect(rows.map((r) => [r.query, r.status, r.source])).toEqual([
      ["audit seo abidjan", "TRACKED", "manual"],
      ["logiciel gestion cabinet", "PROPOSED", "agent"],
      ["mot 9", "REJECTED", "manual"],
    ]);
    expect(rows[1]).toMatchObject({ siteId: UMAMI, seoSiteId: site.id, reason: "Intention d'achat forte.", page: null, auditId });
    const dto = await kw.getKeywords(UMAMI, "exemple.com", true);
    expect(dto.proposed.map((p) => p.query)).toEqual(["logiciel gestion cabinet"]);

    // Le relais renvoie le rapport une 2e fois (run terminé) : rien ne change.
    await runs.recordReport(auditId, { events: [], status: "SUCCESS", report: { summary: "S", keywordTargets: [{ query: "autre", reason: "r" }] } });
    expect((await kw.getKeywords(UMAMI, "exemple.com", true)).proposed.map((p) => p.query)).toEqual(["logiciel gestion cabinet"]);
  });
});
