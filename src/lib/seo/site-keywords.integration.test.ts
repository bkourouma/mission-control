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
  it("même requête dans un autre lieu : une ligne de plus, l'autre lieu reste suivi, le rapport le dit (décision H70)", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web" }], { source: "manual" });
    const report = await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    expect(report).toMatchObject({ added: 1, reactivated: 0, alreadyTracked: 0 });
    expect(report.addedPlaces).toEqual([{ query: "agence web", place: "Abidjan, Côte d'Ivoire", others: ["la Côte d'Ivoire"] }]);
    expect(report.notice).toBe(
      "« agence web » est ajouté pour Abidjan, Côte d'Ivoire ; il reste suivi pour la Côte d'Ivoire. Chaque lieu suivi compte comme un mot-clé et coûte un relevé de plus.",
    );
    const rows = await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { placeKey: "asc" } });
    expect(rows.map((r) => [r.query, r.status, r.locationCode, r.placeKey])).toEqual([
      ["agence web", "TRACKED", null, 0],
      ["agence web", "TRACKED", 1001, 1001],
    ]);
    // Une troisième ville : les deux autres lieux sont cités.
    const third = await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 1003, locationLabel: "Bouaké, Côte d'Ivoire" }], { source: "manual" });
    expect(third.addedPlaces?.[0]?.others).toEqual(["la Côte d'Ivoire", "Abidjan, Côte d'Ivoire"]);
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, status: "TRACKED" } })).toBe(3);
  });

  it("pas de doublon payant : lieu du site = code du pays du site ; deux fois la même ville = déjà suivi", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web" }, { query: "audit seo", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    // Code du pays du site donné explicitement (recherche de mots-clés, API) : même lieu que « lieu du site ».
    const same = await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 2384, locationLabel: "Côte d'Ivoire" }], { source: "manual" });
    expect(same).toMatchObject({ added: 0, reactivated: 0, alreadyTracked: 1 });
    expect(same.notice).toBeUndefined();
    // Même ville deux fois (et dans le même envoi) : déjà suivi, aucune ligne de plus.
    const city = await kw.addSiteKeywords(
      site.id,
      [
        { query: "audit seo", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" },
        { query: "Audit SEO", locationCode: 1001 },
      ],
      { source: "manual" },
    );
    expect(city).toMatchObject({ added: 0, alreadyTracked: 2 });
    // Suivi d'abord avec le code du pays, puis demandé sans lieu : déjà suivi aussi.
    await kw.addSiteKeywords(site.id, [{ query: "mot pays", locationCode: 2384 }], { source: "manual" });
    expect(await kw.addSiteKeywords(site.id, [{ query: "mot pays" }], { source: "manual" })).toMatchObject({ added: 0, alreadyTracked: 1 });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(3);
  });

  it("un envoi avec plusieurs lieux d'une requête nouvelle : une ligne par lieu, chacune comptée dans le plafond, sans notice", async () => {
    vi.stubEnv("SEO_MAX_KEYWORDS_PER_SITE", "2");
    vi.resetModules();
    const small = await import("@/lib/seo/site-keywords");
    vi.unstubAllEnvs();
    const site = await mkSite({ country: "ci" });
    const report = await small.addSiteKeywords(
      site.id,
      [{ query: "mot un" }, { query: "mot un", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }, { query: "mot un", locationCode: 1003, locationLabel: "Bouaké, Côte d'Ivoire" }],
      { source: "csv" },
    );
    expect(report).toMatchObject({ added: 2, overLimit: ["mot un"] });
    expect(report.addedPlaces).toBeUndefined();
    expect(report.notice).toBeUndefined();
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, status: "TRACKED" } })).toBe(2);
  });

  it("lieu de plus remis en suivi : la ligne écartée de ce lieu est reprise (ses relevés avec), pas recréée", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web" }, { query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    const abidjan = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "agence web", placeKey: 1001 } });
    await kw.removeSiteKeyword(site.id, abidjan.id);
    // Retirer un lieu laisse l'autre suivi.
    expect((await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "agence web", placeKey: 0 } })).status).toBe("TRACKED");
    const again = await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    expect(again).toMatchObject({ added: 0, reactivated: 1 });
    expect(again.addedPlaces).toEqual([{ query: "agence web", place: "Abidjan, Côte d'Ivoire", others: ["la Côte d'Ivoire"] }]);
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: abidjan.id } })).toMatchObject({ status: "TRACKED", locationCode: 1001, placeKey: 1001 });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(2);
  });

  it("devis (dryRun) d'un lieu de plus : même notice, rien n'est écrit", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web" }], { source: "manual" });
    const quote = await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "csv", dryRun: true });
    expect(quote).toMatchObject({ added: 1 });
    expect(quote.notice).toContain("est ajouté pour Abidjan, Côte d'Ivoire");
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(1);
  });

  it("devis (dryRun) SANS ville d'un mot-clé suivi seulement dans une ville : avis « ajouté pour la Côte d'Ivoire », compté ; puis l'ajout réel dit pareil", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    const expected = "« agence web » est ajouté pour la Côte d'Ivoire ; il reste suivi pour Abidjan, Côte d'Ivoire. Chaque lieu suivi compte comme un mot-clé et coûte un relevé de plus.";
    const quote = await kw.addSiteKeywords(site.id, [{ query: "agence web" }], { source: "csv", dryRun: true });
    expect(quote).toMatchObject({ added: 1, alreadyTracked: 0, notice: expected });
    expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id } })).toBe(1);
    const real = await kw.addSiteKeywords(site.id, [{ query: "agence web" }], { source: "manual" });
    expect(real).toMatchObject({ added: 1, notice: expected });
    expect((await db.prisma.seoKeyword.findMany({ where: { seoSiteId: site.id }, orderBy: { placeKey: "asc" } })).map((k) => k.placeKey)).toEqual([0, 1001]);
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

  it("changer le lieu vers un lieu déjà présent pour la requête : 409 clair, rien n'est modifié ; vers un lieu libre : accepté", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web" }, { query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    const country = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "agence web", placeKey: 0 } });
    const abidjan = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "agence web", placeKey: 1001 } });
    expect(await fail(kw.updateSiteKeyword(site.id, country.id, { locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }))).toEqual({
      status: 409,
      message: "Ce mot-clé est déjà suivi pour Abidjan, Côte d'Ivoire. Choisissez un autre lieu.",
    });
    // Retour au lieu du site depuis Abidjan : le lieu du site existe déjà.
    expect(await fail(kw.updateSiteKeyword(site.id, abidjan.id, { locationCode: null }))).toEqual({
      status: 409,
      message: "Ce mot-clé est déjà suivi pour la Côte d'Ivoire. Choisissez un autre lieu.",
    });
    // Code du pays du site = même lieu que « lieu du site » : refusé aussi (pas de doublon payant).
    expect(await fail(kw.updateSiteKeyword(site.id, abidjan.id, { locationCode: 2384 }))).toMatchObject({ status: 409 });
    // Ligne écartée au lieu visé : message adapté.
    await kw.removeSiteKeyword(site.id, country.id);
    expect(await fail(kw.updateSiteKeyword(site.id, abidjan.id, { locationCode: null }))).toEqual({
      status: 409,
      message: "Ce mot-clé a déjà été retiré du suivi pour la Côte d'Ivoire : remettez-le en suivi ou choisissez un autre lieu.",
    });
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: abidjan.id } })).toMatchObject({ locationCode: 1001, placeKey: 1001 });
    // Lieu libre : accepté, la clé de lieu suit.
    expect(await kw.updateSiteKeyword(site.id, abidjan.id, { locationCode: 1003, locationLabel: "Bouaké, Côte d'Ivoire" })).toMatchObject({ locationCode: 1003, place: "Bouaké, Côte d'Ivoire" });
    expect((await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: abidjan.id } })).placeKey).toBe(1003);
    // Autres champs sans toucher au lieu : jamais refusés.
    expect(await kw.updateSiteKeyword(site.id, abidjan.id, { tags: ["x"] })).toMatchObject({ tags: ["x"] });
  });

  it("écriture concurrente (contrôle passé, mais le lieu est pris entre-temps) : la violation d'unicité devient un 409 lisible", async () => {
    const site = await mkSite({ country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web" }, { query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
    const country = await db.prisma.seoKeyword.findFirstOrThrow({ where: { seoSiteId: site.id, query: "agence web", placeKey: 0 } });
    // Le contrôle préalable (seule lecture `findMany` de la modification) ne voit pas l'autre lieu, comme lors d'une course.
    const spy = vi.spyOn(db.prisma.seoKeyword, "findMany").mockResolvedValueOnce([]);
    try {
      expect(await fail(kw.updateSiteKeyword(site.id, country.id, { locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }))).toEqual({
        status: 409,
        message: "Ce mot-clé existe déjà pour ce lieu sur ce site : rechargez la page, il est peut-être déjà suivi.",
      });
    } finally {
      spy.mockRestore();
    }
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: country.id } })).toMatchObject({ locationCode: null, placeKey: 0 });
  });

  it("la clé de lieu suit le lieu (retour au lieu du site : 0)", async () => {
    const site = await mkSite();
    await kw.addSiteKeywords(site.id, [{ query: "mot" }], { source: "manual" });
    const row = await rowOf(site.id, "mot");
    await kw.updateSiteKeyword(site.id, row.id, { locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" });
    expect((await rowOf(site.id, "mot")).placeKey).toBe(1001);
    await kw.updateSiteKeyword(site.id, row.id, { locationCode: null });
    expect(await rowOf(site.id, "mot")).toMatchObject({ locationCode: null, locationLabel: null, placeKey: 0 });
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

  it("deux lieux d'une même requête : deux lignes distinguées par leur lieu, recherche et filtres ligne par ligne", async () => {
    const site = await mkSite({ country: "ci", language: "fr" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web", tags: ["a"] }, { query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", tags: ["b"] }], { source: "manual" });
    const list = await kw.listSiteKeywords(site.id);
    expect(list.counts.tracked).toBe(2);
    expect(list.keywords.map((k) => `${k.query} | ${k.place ?? "lieu du site"}`).sort()).toEqual([
      "agence web | Abidjan, Côte d'Ivoire",
      "agence web | lieu du site",
    ]);
    expect((await kw.listSiteKeywords(site.id, { search: "web" })).keywords).toHaveLength(2);
    expect((await kw.listSiteKeywords(site.id, { tag: "b" })).keywords.map((k) => k.place)).toEqual(["Abidjan, Côte d'Ivoire"]);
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

    it("requête déjà suivie dans une ville : pas candidate (déjà suivie dans un lieu = déjà suivie)", async () => {
      const site = await mkSite();
      await seed(site.id);
      await kw.addSiteKeywords(site.id, [{ query: "populaire", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }], { source: "manual" });
      const r = await kw.importFromSearchConsole(site.id, { days: 30, now });
      expect(r).toMatchObject({ candidates: 1, selected: 1, report: { added: 1 } });
      expect(await db.prisma.seoKeyword.count({ where: { seoSiteId: site.id, query: "populaire" } })).toBe(1);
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

  it("orphelin d'une requête suivie dans un autre lieu : rattaché ; au même lieu : sauté", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI, country: "ci" });
    await kw.addSiteKeywords(site.id, [{ query: "agence web", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire" }, { query: "audit seo" }], { source: "manual" });
    const other = await orphan(UMAMI, "agence web");
    // Même lieu effectif (code du pays du site) que « audit seo » au lieu du site : sauté.
    await db.prisma.seoKeyword.create({ data: { siteId: site.id, siteDomain: "x.com", query: "audit seo", status: "TRACKED", locationCode: 2384, placeKey: 2384 } });
    expect(await kw.adoptOrphans(site.id)).toEqual({ adopted: 1, skipped: 1, overLimit: 0 });
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ seoSiteId: site.id, placeKey: 0 });
  });

  it("liste des orphelins : deux lieux d'une même requête se distinguent par leur lieu propre", async () => {
    await orphan("ancien-site", "agence web");
    await db.prisma.seoKeyword.create({ data: { siteId: "ancien-site", siteDomain: "x.com", query: "agence web", status: "TRACKED", locationCode: 1001, locationLabel: "Abidjan, Côte d'Ivoire", placeKey: 1001 } });
    const listed = await kw.listOrphanKeywords();
    expect(listed.keywords.map((k) => `${k.query} | ${k.place ?? "lieu du site"}`)).toEqual(["agence web | lieu du site", "agence web | Abidjan, Côte d'Ivoire"]);
  });

  it("ajout d'une requête déjà orpheline : la ligne est rattachée, pas dupliquée", async () => {
    const site = await mkSite({ umamiWebsiteId: UMAMI });
    const o = await orphan(UMAMI, "heritage", "REJECTED");
    const r = await kw.addSiteKeywords(site.id, [{ query: "heritage" }], { source: "manual" });
    expect(r).toMatchObject({ added: 0, reactivated: 1 });
    expect(await db.prisma.seoKeyword.findUniqueOrThrow({ where: { id: o.id } })).toMatchObject({ seoSiteId: site.id, status: "TRACKED", siteId: UMAMI });
  });
});
