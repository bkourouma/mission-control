import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";

/** Mots-clés d'un site contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let kw: typeof import("@/lib/seo/site-keywords");

const UMAMI = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-kw-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  kw = await import("@/lib/seo/site-keywords");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeywordMetric.deleteMany();
  await db.prisma.gscQueryDay.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (data: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, message: e.message };
    throw e;
  }
  throw new Error("devait échouer");
};
const bulk = (n: number, prefix = "mot") => Array.from({ length: n }, (_, i) => ({ query: `${prefix} numero ${i}` }));
const rowOf = (siteId: string, query: string) => db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: siteId, query } });

describe("addSiteKeywords", () => {
  it("mot-clé déjà suivi rajouté avec une autre ville : dit dans la réponse, ville inchangée ; même ville ou sans ville : rien à signaler", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "audit seo", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    const report = await kw.addSiteKeywords(
      site.id,
      [{ query: "audit seo", locationCode: 1003, locationLabel: "Bouaké, Côte d'Ivoire" }],
      { source: "manual" },
    );
    expect(report).toMatchObject({ added: 0, alreadyTracked: 1, cityUnchanged: ["audit seo"] });
    expect(report.notice).toBe(
      "« audit seo » est déjà suivi pour Abidjan, Côte d'Ivoire. Un mot-clé ne peut être suivi que dans un lieu à la fois pour l'instant : changez son lieu dans sa fiche.",
    );
    expect((await rowOf(site.id, "audit seo")).locationCode).toBe(1001);
    const same = await kw.addSiteKeywords(site.id, [{ query: "audit seo", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    expect(same.cityUnchanged).toBeUndefined();
    expect(same.notice).toBeUndefined();
    const none = await kw.addSiteKeywords(site.id, [{ query: "audit seo" }], { source: "manual" });
    expect(none.notice).toBeUndefined();
  });

  it("suivi pour la Côte d'Ivoire puis demandé pour Abidjan (constat de production) : refus explicite, un seul mot-clé, lieu inchangé", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web" }], { source: "manual" });
    const report = await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    expect(report).toMatchObject({ added: 0, reactivated: 0, alreadyTracked: 1, cityUnchanged: ["agence web"] });
    expect(report.notice).toBe(
      "« agence web » est déjà suivi pour la Côte d'Ivoire. Un mot-clé ne peut être suivi que dans un lieu à la fois pour l'instant : changez son lieu dans sa fiche.",
    );
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(1);
    expect((await rowOf(site.id, "agence web")).locationCode).toBeNull();
    // Le code du pays du site donné explicitement = même lieu : rien à signaler.
    const same = await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 2384, locationLabel: "Côte d'Ivoire" }], { source: "manual" });
    expect(same.notice).toBeUndefined();
  });

  it("plusieurs mots-clés déjà suivis ailleurs : un seul message qui dit le lieu de chacun", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "mot un" }, { query: "mot deux", locationCode: 1003, locationLabel: "Bouaké, Côte d'Ivoire" }], { source: "manual" });
    const report = await kw.addSiteKeywords(
      site.id,
      [
        { query: "mot un", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" },
        { query: "mot deux", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" },
      ],
      { source: "csv" },
    );
    expect(report.notice).toBe(
      "« mot un » (déjà suivi pour la Côte d'Ivoire), « mot deux » (déjà suivi pour Bouaké, Côte d'Ivoire) : non ajoutés dans le lieu demandé. Un mot-clé ne peut être suivi que dans un lieu à la fois pour l'instant : changez son lieu dans sa fiche.",
    );
  });

  it("devis (dryRun) : même rapport qu'un vrai ajout, rien n'est écrit (ni création, ni remise en suivi, ni étiquettes)", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "deja suivi" }, { query: "retire" }], { source: "manual" });
    await db.prisma.seoKeyword.updateMany({ where: { seoSiteId: site.id, query: "retire" }, data: { status: "REJECTED" } });
    const before = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { query: "asc" } });
    const items = [{ query: "nouveau un" }, { query: "nouveau deux" }, { query: "retire" }, { query: "deja suivi", tags: ["nouvelle"] }];
    const quote = await kw.addSiteKeywords(site.id, items, { source: "csv", dryRun: true });
    expect(quote).toMatchObject({ added: 2, reactivated: 1, alreadyTracked: 1 });
    expect(await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { query: "asc" } })).toEqual(before);
    const real = await kw.addSiteKeywords(site.id, items, { source: "csv" });
    expect(real).toEqual(quote);
  });

  it("import en devis (dryRun) : lignes lues et rapport, rien n'est écrit", async () => {
    const site = await mkSite();
    const report = await kw.importKeywords(site.id, ["mot un", "mot deux", "x", ""].join("\n"), "x.txt", { dryRun: true });
    expect(report).toMatchObject({ added: 2, tooShort: 1 });
    expect(await db.prisma.seoKeyword.count()).toBe(0);
  });

  it("ville demandée sur un site au pays inconnu : 400 avec le message du pays, rien n'est écrit", async () => {
    const site = await mkSite({ country: "zz" });
    const err = await fail(kw.addSiteKeyword(site.id, { query: "audit seo", city: "Abidjan" }, { source: "manual" }));
    expect(err).toEqual({ status: 400, message: "Le pays de ce site n'est pas renseigné : indiquez-le dans les paramètres avant de choisir une ville." });
    expect(await db.prisma.seoKeyword.count()).toBe(0);
  });

  it("normalise, ajoute en TRACKED et pose siteId / seoSiteId (sans Umami : Site.id)", async () => {
    const site = await mkSite();
    const report = await kw.addSiteKeywords(site.id, [{ query: "  Logiciel   IMMO " }, { query: "a" }, { query: "x".repeat(130) }], { source: "manual" });
    expect(report).toMatchObject({ added: 1, tooShort: 1, reactivated: 0, alreadyTracked: 0, overLimit: [] });
    expect(report.invalid).toHaveLength(1);
    const row = await rowOf(site.id, "logiciel immo");
    expect(row).toMatchObject({ status: "TRACKED", siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", source: "manual" });
  });

  it("avec Umami : siteId = UUID Umami, seoSiteId = Site.id", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    await kw.addSiteKeywords(site.id, [{ query: "mot un" }], { source: "csv" });
    expect(await rowOf(site.id, "mot un")).toMatchObject({ siteId: UMAMI, seoSiteId: site.id, source: "csv" });
  });

  it("doublon : n'écrase pas mais fusionne les étiquettes ; doublon dans le lot compté", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "mot", tags: ["a"], page: "/p" }], { source: "manual" });
    const report = await kw.addSiteKeywords(site.id, [{ query: "MOT", tags: ["b", "A"], page: "/autre" }, { query: "nouveau", tags: ["x"] }, { query: "nouveau", tags: ["y"] }], { source: "manual" });
    expect(report).toMatchObject({ added: 1, alreadyTracked: 2 });
    const row = await rowOf(site.id, "mot");
    expect(JSON.parse(row.tags)).toEqual(["a", "b"]);
    expect(row.page).toBe("/p");
    expect(JSON.parse((await rowOf(site.id, "nouveau")).tags)).toEqual(["x", "y"]);
  });

  it("limite de 500 exacte en masse : la 501e est dans overLimit", async () => {
    const site = await mkSite();
    const report = await kw.addSiteKeywords(site.id, bulk(501), { source: "csv" });
    expect(report.added).toBe(500);
    expect(report.overLimit).toEqual(["mot numero 500"]);
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, status: "TRACKED" } })).toBe(500);
    const again = await kw.addSiteKeywords(site.id, [{ query: "encore un" }, { query: "mot numero 3" }], { source: "csv" });
    expect(again).toMatchObject({ added: 0, alreadyTracked: 1, overLimit: ["encore un"] });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(500);
  });

  it("limite : ajout unitaire plein -> 409 ; les écartés ne comptent pas", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, bulk(500), { source: "csv" });
    expect(await fail(kw.addSiteKeyword(site.id, { query: "de trop" }, { source: "manual" }))).toMatchObject({ status: 409 });
    const first = await rowOf(site.id, "mot numero 0");
    await kw.removeSiteKeyword(site.id, first.id);
    await expect(kw.addSiteKeyword(site.id, { query: "de trop" }, { source: "manual" })).resolves.toMatchObject({ added: 1 });
  });

  it("plafond réglé par SEO_MAX_KEYWORDS_PER_SITE : refus et message avec la valeur réelle", async () => {
    vi.stubEnv("SEO_MAX_KEYWORDS_PER_SITE", "3");
    vi.resetModules();
    const small = await import("@/lib/seo/site-keywords");
    vi.unstubAllEnvs();
    expect(small.MAX_SITE_KEYWORDS).toBe(3);
    const site = await mkSite();
    const report = await small.addSiteKeywords(site.id, bulk(5), { source: "csv" });
    expect(report.added).toBe(3);
    expect(report.overLimit).toHaveLength(2);
    await expect(small.addSiteKeyword(site.id, { query: "de trop" }, { source: "manual" })).rejects.toMatchObject({
      status: 409,
      message: "Limite de 3 mots-clés suivis atteinte : écartez-en avant d'en ajouter.",
    });
    const { loadKeywordAdmin } = await import("@/lib/seo/rank-keyword-admin");
    expect((await loadKeywordAdmin(site.id)).maxKeywords).toBe(3);
  });

  it("ajout unitaire invalide : 400", async () => {
    const site = await mkSite();
    expect(await fail(kw.addSiteKeyword(site.id, { query: "a" }, { source: "manual" }))).toMatchObject({ status: 400 });
    expect(await fail(kw.addSiteKeyword(site.id, { query: "mot", page: "pas une page" }, { source: "manual" }))).toMatchObject({ status: 400 });
  });

  it("réactive un mot-clé écarté ou proposé", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "mot", tags: ["a"] }], { source: "manual" });
    const row = await rowOf(site.id, "mot");
    await kw.removeSiteKeyword(site.id, row.id);
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: "propose", status: "PROPOSED" } });
    const report = await kw.addSiteKeywords(site.id, [{ query: "mot", tags: ["b"] }, { query: "propose" }], { source: "manual" });
    expect(report).toMatchObject({ added: 0, reactivated: 2 });
    expect(await rowOf(site.id, "mot")).toMatchObject({ id: row.id, status: "TRACKED" });
    expect(JSON.parse((await rowOf(site.id, "mot")).tags)).toEqual(["a", "b"]);
  });

  it("site archivé : toutes les écritures refusées (400) ; site inconnu : 404", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "mot" }], { source: "manual" });
    const row = await rowOf(site.id, "mot");
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    const refused = [
      kw.addSiteKeywords(site.id, [{ query: "autre" }], { source: "manual" }),
      kw.updateSiteKeyword(site.id, row.id, { tags: ["x"] }),
      kw.removeSiteKeyword(site.id, row.id),
      kw.importKeywords(site.id, "mot deux"),
      kw.importFromSearchConsole(site.id),
      kw.adoptOrphans(site.id),
    ];
    for (const p of refused) expect(await fail(p)).toMatchObject({ status: 400, message: expect.stringContaining("réactivez") });
    expect(await fail(kw.addSiteKeywords("inconnu", [{ query: "mot" }], { source: "manual" }))).toMatchObject({ status: 404 });
    expect(await fail(kw.listSiteKeywords("inconnu"))).toMatchObject({ status: 404 });
  });
});

describe("updateSiteKeyword / removeSiteKeyword", () => {
  it("statut, étiquettes, page cible, lieu", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "mot", tags: ["a"] }], { source: "manual" });
    const row = await rowOf(site.id, "mot");
    expect(await kw.updateSiteKeyword(site.id, row.id, { status: "REJECTED" })).toMatchObject({ status: "REJECTED" });
    expect(await kw.updateSiteKeyword(site.id, row.id, { status: "PROPOSED", tags: [" B ", "b", "c"] })).toMatchObject({ status: "PROPOSED", tags: ["b", "c"] });
    expect(await kw.updateSiteKeyword(site.id, row.id, { page: "/cible" })).toMatchObject({ page: "/cible" });
    expect(await kw.updateSiteKeyword(site.id, row.id, { page: "" })).toMatchObject({ page: null });
    expect(await kw.updateSiteKeyword(site.id, row.id, { locationCode: 2384, locationLabel: "Côte d'Ivoire", languageCode: "FR" })).toMatchObject({
      locationCode: 2384,
      locationLabel: "Côte d'Ivoire",
      languageCode: "fr",
    });
    expect(await kw.updateSiteKeyword(site.id, row.id, { locationCode: null, languageCode: null })).toMatchObject({ locationCode: null, locationLabel: null, languageCode: null });
    expect(await fail(kw.updateSiteKeyword(site.id, row.id, { page: "nimporte quoi" }))).toMatchObject({ status: 400 });
  });

  it("passer en TRACKED respecte la limite (409)", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, bulk(500), { source: "csv" });
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, seoSiteId: site.id, siteDomain: "exemple.com", query: "propose", status: "PROPOSED" } });
    const row = await rowOf(site.id, "propose");
    expect(await fail(kw.updateSiteKeyword(site.id, row.id, { status: "TRACKED" }))).toMatchObject({ status: 409 });
    expect(await kw.updateSiteKeyword(site.id, row.id, { status: "REJECTED" })).toMatchObject({ status: "REJECTED" });
  });

  it("mot-clé d'un autre site : 404", async () => {
    const a = await mkSite();
    const b = await mkSite({ domain: "autre.com", scopeValue: "autre.com" });
    await kw.addSiteKeywords(a.id, [{ query: "mot" }], { source: "manual" });
    const row = await rowOf(a.id, "mot");
    expect(await fail(kw.updateSiteKeyword(b.id, row.id, { tags: ["x"] }))).toMatchObject({ status: 404 });
    expect(await fail(kw.removeSiteKeyword(b.id, row.id))).toMatchObject({ status: 404 });
  });

  it("retrait = REJECTED, relevés conservés, ré-ajout remet en TRACKED", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "mot" }], { source: "manual" });
    const row = await rowOf(site.id, "mot");
    await db.prisma.seoRankCheck.create({ data: { siteId: site.id, keywordId: row.id, device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-12", position: 4 } });
    await kw.removeSiteKeyword(site.id, row.id);
    expect((await rowOf(site.id, "mot")).status).toBe("REJECTED");
    expect(await db.prisma.seoRankCheck.count({ where: { keywordId: row.id } })).toBe(1);
    await kw.addSiteKeywords(site.id, [{ query: "mot" }], { source: "manual" });
    expect(await rowOf(site.id, "mot")).toMatchObject({ id: row.id, status: "TRACKED" });
  });
});

describe("listSiteKeywords", () => {
  it("DTO, métriques du lieu résolu, dernière semaine relevée, compteurs, filtres", async () => {
    const site = await mkSite({ country: "ci", language: "fr" });
    await kw.addSiteKeywords(site.id, [{ query: "alpha", tags: ["blog"] }, { query: "beta", locationCode: 2250, languageCode: "fr" }, { query: "gamma" }], { source: "manual" });
    await kw.removeSiteKeyword(site.id, (await rowOf(site.id, "gamma")).id);
    const alpha = await rowOf(site.id, "alpha");
    const checks = [
      { keywordId: alpha.id, device: "desktop", weekStart: "2026-10-05", position: 9, locationCode: 2384 },
      { keywordId: alpha.id, device: "desktop", weekStart: "2026-10-12", position: 3, locationCode: 2384 },
      { keywordId: alpha.id, device: "mobile", weekStart: "2026-10-12", position: null, locationCode: 2384 },
    ];
    for (const c of checks) await db.prisma.seoRankCheck.create({ data: { siteId: site.id, languageCode: "fr", ...c } });
    await db.prisma.seoKeywordMetric.createMany({
      data: [
        { query: "alpha", locationCode: 2384, languageCode: "fr", volume: 900, difficulty: 40, intent: "commercial", cpc: 0.5 },
        { query: "beta", locationCode: 2384, languageCode: "fr", volume: 1 },
      ],
    });
    await db.prisma.seoKeyword.create({ data: { siteId: "orphelin", siteDomain: "x.com", query: "orphelin" } });

    const all = await kw.listSiteKeywords(site.id);
    expect(all.counts).toEqual({ tracked: 2, proposed: 0, rejected: 1, limit: 500, remaining: 498 });
    expect(all.orphans).toEqual({ count: 1, attachable: 0 });
    const a = all.keywords.find((k) => k.query === "alpha")!;
    expect(a).toMatchObject({ tags: ["blog"], status: "TRACKED", metric: { volume: 900, difficulty: 40, intent: "commercial", cpc: 0.5 } });
    expect(a.lastRank).toEqual({ weekStart: "2026-10-12", mobile: null, desktop: 3 });
    const b = all.keywords.find((k) => k.query === "beta")!;
    expect(b.metric).toBeNull(); // lieu propre (2250) sans métrique
    expect(b.lastRank).toEqual({ weekStart: "2026-10-12", mobile: undefined, desktop: undefined });

    expect((await kw.listSiteKeywords(site.id, { status: "REJECTED" })).keywords.map((k) => k.query)).toEqual(["gamma"]);
    expect((await kw.listSiteKeywords(site.id, { tag: "BLOG" })).keywords.map((k) => k.query)).toEqual(["alpha"]);
    expect((await kw.listSiteKeywords(site.id, { search: "ET" })).keywords.map((k) => k.query)).toEqual(["beta"]);
  });

  it("site sans relevé : lastRank null", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "alpha" }], { source: "manual" });
    expect((await kw.listSiteKeywords(site.id)).keywords[0].lastRank).toBeNull();
  });
});

describe("imports", () => {
  it("importKeywords : rapport complet, étiquettes communes, source csv", async () => {
    const site = await mkSite();
    const csv = "keyword;tags;page\nmot un;a;/p\nmot un;b;\nx;;\n=\nmot deux;;\n";
    const report = await kw.importKeywords(site.id, csv, "liste.csv", { tags: ["Import"] });
    expect(report).toMatchObject({ added: 2, alreadyTracked: 1, tooShort: 1, read: 5 });
    expect(report.ignored).toHaveLength(1);
    const row = await rowOf(site.id, "mot un");
    expect(row.source).toBe("csv");
    expect(JSON.parse(row.tags)).toEqual(["a", "import", "b"]);
  });

  describe("Search Console", () => {
    const now = new Date("2026-10-21T10:00:00Z");
    const day = (offset: number) => new Date(Date.UTC(2026, 9, 21) - offset * 86_400_000).toISOString().slice(0, 10);
    const seed = async (siteId: string) => {
      const rows = [
        { date: day(1), query: "populaire", impressions: 100 },
        { date: day(2), query: "populaire", impressions: 50 },
        { date: day(3), query: "moyen", impressions: 120 },
        { date: day(4), query: "petit", impressions: 5 },
        { date: day(5), query: "connu", impressions: 500 },
        { date: day(6), query: "ecarte", impressions: 400 },
        { date: day(40), query: "ancien", impressions: 300 },
      ];
      await db.prisma.gscQueryDay.createMany({ data: rows.map((r) => ({ siteId, clicks: 1, positionSum: 3, ...r })) });
      await kw.addSiteKeywords(siteId, [{ query: "connu" }, { query: "ecarte" }], { source: "manual" });
      await kw.removeSiteKeyword(siteId, (await rowOf(siteId, "ecarte")).id);
    };

    it("tri par impressions, hors existants, seuil, fenêtre de jours, étiquettes", async () => {
      const site = await mkSite({ umamiWebsiteId: UMAMI });
      await seed(site.id);
      const r = await kw.importFromSearchConsole(site.id, { days: 30, limit: 50, minImpressions: 10, tags: ["gsc-auto"], now });
      expect(r).toMatchObject({ candidates: 2, selected: 2, report: { added: 2 } });
      const rows = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id, source: "gsc" }, orderBy: { query: "asc" } });
      expect(rows.map((x) => x.query)).toEqual(["moyen", "populaire"]);
      expect(rows.every((x) => x.status === "TRACKED" && x.siteId === UMAMI && x.tags === '["gsc-auto"]')).toBe(true);
      // Fenêtre plus large : « ancien » devient candidat.
      const wide = await kw.importFromSearchConsole(site.id, { days: 90, now });
      expect(wide).toMatchObject({ candidates: 1, selected: 1 });
    });

    it("limite demandée : les plus vues d'abord", async () => {
      const site = await mkSite();
      await seed(site.id);
      const r = await kw.importFromSearchConsole(site.id, { days: 90, limit: 1, now });
      expect(r).toMatchObject({ candidates: 3, selected: 1 });
      expect((await db.prisma.seoKeyword.findMany({ where: { source: "gsc" } })).map((x) => x.query)).toEqual(["ancien"]);
    });

    it("place restante : jamais plus de 500 suivis", async () => {
      const site = await mkSite();
      await seed(site.id);
      await kw.addSiteKeywords(site.id, bulk(497, "rempli"), { source: "csv" }); // 1 + 497 = 498 suivis (« ecarte » est écarté)
      const r = await kw.importFromSearchConsole(site.id, { days: 90, limit: 50, now });
      expect(r.selected).toBe(2);
      expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, status: "TRACKED" } })).toBe(500);
    });

    it("sans donnée : rien à ajouter", async () => {
      const site = await mkSite();
      expect(await kw.importFromSearchConsole(site.id)).toMatchObject({ candidates: 0, selected: 0 });
    });
  });
});

describe("orphelins", () => {
  const orphan = (siteId: string, query: string, status: "TRACKED" | "PROPOSED" | "REJECTED" = "TRACKED") =>
    db.prisma.seoKeyword.create({ data: { siteId, siteDomain: "x.com", query, status } });

  it("compteur, liste, adoption par UUID Umami ou Site.id, sans toucher à siteId", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    await orphan(UMAMI, "un");
    await orphan(site.id, "deux");
    await orphan("autre-site", "trois");
    expect(await kw.countOrphanKeywords()).toBe(3);
    const listed = await kw.listOrphanKeywords();
    expect(listed.count).toBe(3);
    expect(listed.keywords.map((k) => k.query).sort()).toEqual(["deux", "trois", "un"]);
    expect((await kw.listSiteKeywords(site.id)).orphans).toEqual({ count: 3, attachable: 2 });
    expect(await kw.adoptOrphans(site.id)).toEqual({ adopted: 2, skipped: 0, overLimit: 0 });
    const adopted = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { query: "asc" } });
    expect(adopted.map((k) => [k.query, k.siteId])).toEqual([
      ["deux", site.id],
      ["un", UMAMI],
    ]);
    expect(await kw.countOrphanKeywords()).toBe(1);
    expect((await kw.listSiteKeywords(site.id)).orphans).toEqual({ count: 1, attachable: 0 });
  });

  it("conflit sauté : l'orphelin reste visible", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    await kw.addSiteKeywords(site.id, [{ query: "doublon" }], { source: "manual" });
    await orphan(site.id, "doublon");
    await orphan(UMAMI, "libre");
    expect(await kw.adoptOrphans(site.id)).toEqual({ adopted: 1, skipped: 1, overLimit: 0 });
    expect((await kw.listOrphanKeywords()).keywords.map((k) => k.query)).toEqual(["doublon"]);
  });

  it("ajout d'une requête déjà orpheline : la ligne est rattachée, pas dupliquée", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    const o = await orphan(UMAMI, "heritage", "REJECTED");
    const r = await kw.addSiteKeywords(site.id, [{ query: "heritage" }], { source: "manual" });
    expect(r).toMatchObject({ added: 0, reactivated: 1 });
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: o.id } })).toMatchObject({ seoSiteId: site.id, status: "TRACKED", siteId: UMAMI });
  });
});
