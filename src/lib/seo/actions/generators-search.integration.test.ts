import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { parseIdeaRationale } from "@/lib/seo/actions/types";
import { GSC_LAG_DAYS, resolvePeriod, shiftDays, todayIso } from "@/lib/seo/period";

/**
 * Générateurs « Search Console, positions, éléments de la page de résultats » contre une VRAIE base SQLite temporaire
 * (migrations réelles) : lectures, isolation par site, repli sur les relevés, site sans donnée.
 */

let dir: string;
let db: typeof import("@/lib/db");
let gen: typeof import("@/lib/seo/actions/generators-search");

const NOW = new Date("2026-10-21T12:00:00Z"); // fenêtre Search Console : 2026-09-22 au 2026-10-19
const IN_WINDOW = "2026-10-01";
const BEFORE_WINDOW = "2026-08-01";
const WEEK = "2026-10-19";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gen-search-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  gen = await import("@/lib/seo/actions/generators-search");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoRankCheck.deleteMany();
  await p.seoKeywordMetric.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.gscRow.deleteMany();
  await p.gscQueryDay.deleteMany();
  await p.gscPageDay.deleteMany();
  await p.site.deleteMany();
});

const addSite = (name: string) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", language: "fr" } });

const queryDay = (siteId: string, query: string, impressions: number, position: number, clicks: number, date = IN_WINDOW) =>
  db.prisma.gscQueryDay.create({ data: { siteId, date, query, clicks, impressions, positionSum: impressions * position } });

const gscRow = (siteId: string, query: string, page: string, impressions: number, position = 6, clicks = 0, date = IN_WINDOW) =>
  db.prisma.gscRow.create({ data: { siteId, date, query, page, country: "civ", device: "MOBILE", clicks, impressions, ctr: impressions > 0 ? clicks / impressions : 0, position } });

async function track(siteId: string, query: string, opts: { volume?: number; features?: string[]; own?: string[]; weekStart?: string; status?: "TRACKED" | "PROPOSED"; url?: string; position?: number | null } = {}) {
  const kw = await db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "x.com", query, status: opts.status ?? "TRACKED" } });
  if (opts.features) {
    await db.prisma.seoRankCheck.create({
      data: {
        siteId,
        keywordId: kw.id,
        device: "mobile",
        locationCode: 2384,
        languageCode: "fr",
        weekStart: opts.weekStart ?? WEEK,
        position: opts.position === undefined ? 5 : opts.position,
        url: opts.url ?? null,
        features: JSON.stringify(opts.features),
        ownFeatures: JSON.stringify(opts.own ?? []),
      },
    });
  }
  if (opts.volume !== undefined) {
    await db.prisma.seoKeywordMetric.upsert({
      where: { query_locationCode_languageCode: { query, locationCode: 2384, languageCode: "fr" } },
      update: { volume: opts.volume },
      create: { query, locationCode: 2384, languageCode: "fr", volume: opts.volume },
    });
  }
  return kw;
}

/** Site complet : requêtes, table fine, mots-clés suivis avec relevés. */
async function seedFull(siteId: string, tag: string) {
  await queryDay(siteId, `${tag} proche`, 600, 8, 20); // distance de frappe, priorité haute
  await queryDay(siteId, `${tag} ctr`, 1000, 2, 5); // CTR faible
  await queryDay(siteId, `${tag} ancien`, 1000, 8, 0, BEFORE_WINDOW); // hors fenêtre
  await queryDay(siteId, `${tag} peu`, 40, 8, 0); // trop peu d'impressions
  await gscRow(siteId, `${tag} proche`, `https://${tag}.test/principale`, 500);
  await gscRow(siteId, `${tag} proche`, `https://${tag}.test/autre`, 100);
  await gscRow(siteId, `${tag} cannibale`, `https://${tag}.test/a`, 400);
  await gscRow(siteId, `${tag} cannibale`, `https://${tag}.test/b`, 350);
  await gscRow(siteId, `${tag} seule`, `https://${tag}.test/a`, 900); // une seule page : rien
  await track(siteId, `${tag} k1`, { volume: 700, features: ["featured_snippet", "video"] });
  await track(siteId, `${tag} k2`, { volume: 300, features: ["featured_snippet", "images"], own: ["images"] });
  await track(siteId, `${tag} k3`, { features: ["featured_snippet", "video"], own: [] });
  await track(siteId, `${tag} ancien`, { features: ["featured_snippet"], weekStart: "2026-07-06" }); // relevé trop ancien
  await track(siteId, `${tag} propose`, { status: "PROPOSED", features: ["featured_snippet"] });
  await track(siteId, `${tag} sans-releve`);
}

describe("generateSearchIdeas", () => {
  it("site sans aucune donnée : liste vide", async () => {
    const site = await addSite("Vide");
    expect(await gen.generateSearchIdeas(site.id, NOW)).toEqual([]);
  });

  it("site inconnu : liste vide", async () => {
    expect(await gen.generateSearchIdeas("inconnu", NOW)).toEqual([]);
  });

  it("quatre règles sur les données du site, sans rien du second site", async () => {
    const a = await addSite("Alpha");
    const b = await addSite("Beta");
    await seedFull(a.id, "alpha");
    await seedFull(b.id, "beta");

    const out = await gen.generateSearchIdeas(a.id, NOW);
    expect(out.length).toBeGreaterThan(0);
    // isolation : rien du second site, ni dans les sujets, ni dans les pages, ni dans les justifications
    expect(JSON.stringify(out)).not.toContain("beta");
    for (const c of out) {
      expect(c.title.length).toBeLessThanOrEqual(200);
      expect(parseIdeaRationale(JSON.stringify(c.rationale))).toEqual(c.rationale);
    }

    const rule = (r: string) => out.filter((c) => c.rule === r);

    // distance de frappe : seule la requête en fenêtre, assez vue, en position 4 à 20
    const striking = rule("striking-distance");
    expect(striking.map((c) => c.subject)).toEqual(["alpha proche"]);
    expect(striking[0]).toMatchObject({ type: "strategy", source: "gsc", priority: "high", page: "https://alpha.test/principale", keyword: "alpha proche" });
    expect(striking[0].rationale).toMatchObject({ position_moyenne: 8, impressions: 600, clics: 20 });

    // CTR faible
    const low = rule("low-ctr");
    expect(low.map((c) => c.subject)).toEqual(["alpha ctr"]);
    expect(low[0]).toMatchObject({ priority: "high", source: "gsc" });
    expect(low[0].rationale).toMatchObject({ impressions: 1000, clics: 5, ctr_attendu_pct: 15, clics_manquants: 145 });

    // cannibalisation (table fine) : seule la requête à deux pages significatives
    const cannibal = rule("cannibalization");
    expect(cannibal.map((c) => c.subject)).toEqual(["alpha cannibale"]);
    expect(cannibal[0]).toMatchObject({ source: "gsc", priority: "medium", page: "https://alpha.test/a" });
    expect(cannibal[0].rationale).toMatchObject({ pages: 2, impressions: 750, page_1: "https://alpha.test/a (53 % des impressions)" });

    // éléments manquants : extrait optimisé (k1, k2, k3) et vidéos (k1, k3) ; images détenu par le site ; relevé ancien et mot-clé proposé ignorés
    const serp = rule("serp-feature-gap");
    expect(serp.map((c) => c.subject)).toEqual(["featured_snippet", "video"]);
    expect(serp[0]).toMatchObject({ type: "serp_features", source: "serp", priority: "low" });
    expect(serp[0].rationale).toMatchObject({ element: "Extrait optimisé", mots_cles: 3, volume_cumule: 1000 });
    expect(serp[0].rationale.exemples).toBe("alpha k1, alpha k2, alpha k3");
    expect(serp[1].rationale).toMatchObject({ mots_cles: 2, volume_cumule: 700 });
  });

  it("l'autre site n'est pas touché par les données du premier", async () => {
    const a = await addSite("Alpha");
    const b = await addSite("Beta");
    await seedFull(a.id, "alpha");
    expect(await gen.generateSearchIdeas(b.id, NOW)).toEqual([]);
  });

  it("repli sans GscRow : cannibalisation d'après les relevés de positions (source « ranks »)", async () => {
    const site = await addSite("Releves");
    const kw = await track(site.id, "mot cannibale", { volume: 500, features: [], url: "https://releves.test/a", weekStart: "2026-10-12" });
    await db.prisma.seoRankCheck.create({
      data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", position: 7, url: "https://releves.test/b", features: "[]", ownFeatures: "[]" },
    });
    await track(site.id, "mot sain", { features: [], url: "https://releves.test/c" });

    const out = (await gen.generateSearchIdeas(site.id, NOW)).filter((c) => c.rule === "cannibalization");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source: "ranks", subject: "mot cannibale", type: "strategy", priority: "medium", keyword: "mot cannibale" });
    expect(out[0].rationale).toMatchObject({ pages: 2, recherches_mensuelles: 500 });
  });

  it("GscRow présente mais sans cannibalisation : pas de repli", async () => {
    const site = await addSite("Sain");
    await gscRow(site.id, "requete", "https://sain.test/a", 500);
    const kw = await track(site.id, "mot", { features: [], url: "https://sain.test/a", weekStart: "2026-10-12" });
    await db.prisma.seoRankCheck.create({
      data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", position: 7, url: "https://sain.test/b", features: "[]", ownFeatures: "[]" },
    });
    expect((await gen.generateSearchIdeas(site.id, NOW)).filter((c) => c.rule === "cannibalization")).toEqual([]);
  });

  describe("portée du site (sous-dossier)", () => {
    const addSubfolder = (name: string) =>
      db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scope: "SUBFOLDER", scopeValue: `${name.toLowerCase()}.com/blog`, country: "ci", language: "fr" } });

    it("cannibalisation : seules les pages du sous-dossier comptent", async () => {
      const site = await addSubfolder("Dossier");
      const base = "https://dossier.com";
      // dans la portée : deux pages significatives
      await gscRow(site.id, "requete dedans", `${base}/blog/a`, 400);
      await gscRow(site.id, "requete dedans", `${base}/blog/b`, 350);
      // une page dans la portée et une hors portée : plus de cannibalisation
      await gscRow(site.id, "requete mixte", `${base}/blog/a`, 400);
      await gscRow(site.id, "requete mixte", `${base}/boutique/z`, 500);
      // entièrement hors portée
      await gscRow(site.id, "requete dehors", `${base}/boutique/x`, 400);
      await gscRow(site.id, "requete dehors", `${base}/boutique/y`, 400);
      // piège : « /blogger » n'est pas dans « /blog »
      await gscRow(site.id, "requete piege", `${base}/blog/a`, 300);
      await gscRow(site.id, "requete piege", `${base}/blogger/a`, 300);

      const out = (await gen.generateSearchIdeas(site.id, NOW)).filter((c) => c.rule === "cannibalization");
      expect(out.map((c) => c.subject)).toEqual(["requete dedans"]);
      expect(out[0]).toMatchObject({ source: "gsc", rationale: expect.objectContaining({ pages: 2, impressions: 750 }) });
    });

    it("page affichée d'une requête : la meilleure page DANS la portée, ou aucune", async () => {
      const site = await addSubfolder("Affichee");
      const base = "https://affichee.com";
      await queryDay(site.id, "requete dedans", 600, 8, 20);
      await queryDay(site.id, "requete dehors", 600, 8, 20);
      // la page la plus vue est hors portée : la page affichée est la meilleure page du sous-dossier
      await gscRow(site.id, "requete dedans", `${base}/boutique/z`, 900);
      await gscRow(site.id, "requete dedans", `${base}/blogger/z`, 800);
      await gscRow(site.id, "requete dedans", `${base}/blog/petite`, 100);
      await gscRow(site.id, "requete dedans", `${base}/blog/grande`, 300);
      // aucune page dans la portée : aucune page affichée
      await gscRow(site.id, "requete dehors", `${base}/boutique/x`, 700);

      const out = (await gen.generateSearchIdeas(site.id, NOW)).filter((c) => c.rule === "striking-distance");
      const bySubject = new Map(out.map((c) => [c.subject, c]));
      expect(bySubject.get("requete dedans")?.page).toBe(`${base}/blog/grande`);
      expect(bySubject.get("requete dehors")?.page ?? null).toBeNull();
    });

    it("site sans restriction : toutes les pages comptent", async () => {
      const site = await addSite("Libre");
      await gscRow(site.id, "requete mixte", "https://libre.com/blog/a", 400);
      await gscRow(site.id, "requete mixte", "https://libre.com/boutique/z", 500);
      const out = (await gen.generateSearchIdeas(site.id, NOW)).filter((c) => c.rule === "cannibalization");
      expect(out.map((c) => c.subject)).toEqual(["requete mixte"]);
    });

    it("GscRow toutes hors portée : pas de repli sur les relevés", async () => {
      const site = await addSubfolder("Dehors");
      await gscRow(site.id, "q", "https://dehors.com/boutique/a", 500);
      const kw = await track(site.id, "mot", { features: [], url: "https://dehors.com/blog/a", weekStart: "2026-10-12" });
      await db.prisma.seoRankCheck.create({
        data: { siteId: site.id, keywordId: kw.id, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", position: 7, url: "https://dehors.com/blog/b", features: "[]", ownFeatures: "[]" },
      });
      expect((await gen.generateSearchIdeas(site.id, NOW)).filter((c) => c.rule === "cannibalization")).toEqual([]);
    });
  });
});

describe("generateSearchIdeas : jours pas encore livrés par Google", () => {
  /** Une ligne GscDay « ALL » par jour importé (`from` → `to`) et, pour chaque requête, `impressionsOn(jour)` impressions sans clic. */
  async function seedDays(siteId: string, from: string, to: string, queries: Record<string, { position: number; impressionsOn: (day: string) => number }>) {
    const days: string[] = [];
    for (let d = from; d <= to; d = shiftDays(d, 1)) days.push(d);
    await db.prisma.gscDay.createMany({ data: days.map((date) => ({ siteId, date, device: "ALL", clicks: 0, impressions: 0, ctr: 0, position: 0 })) });
    await db.prisma.gscQueryDay.createMany({
      data: days.flatMap((date) =>
        Object.entries(queries).map(([query, q]) => {
          const impressions = q.impressionsOn(date);
          return { siteId, date, query, clicks: 0, impressions, positionSum: impressions * q.position };
        }),
      ),
    });
  }
  const bySubject = (ideas: Awaited<ReturnType<typeof gen.generateSearchIdeas>>, rule: string) => new Map(ideas.filter((c) => c.rule === rule).map((c) => [c.subject, c]));

  it.each([1, 2, 3])("Google en retard de %i jour(s) : mêmes idées qu'avec des données complètes, l'idée « CTR faible » au seuil reste produite", async (lag) => {
    const site = await addSite(`Retard${lag}`);
    // Fenêtre théorique à NOW : 22 sept.→19 oct. ; dernier jour importé : 19 oct. moins `lag` jours.
    const latest = shiftDays("2026-10-19", -lag);
    const first = shiftDays(latest, -27); // premier jour de la fenêtre décalée, hors de la fenêtre théorique
    await seedDays(site.id, "2026-09-01", latest, {
      "frappe stable": { position: 8, impressionsOn: () => 2 },
      "ctr seuil": { position: 2, impressionsOn: (d) => (d === first ? 27 : 7) }, // 216 impressions sur les 28 vrais jours
    });
    const lagged = await gen.generateSearchIdeas(site.id, NOW);
    // Mêmes données lues `lag` jours plus tôt : la fin théorique est le dernier jour importé (données complètes).
    const complete = await gen.generateSearchIdeas(site.id, new Date(`${shiftDays(latest, 2)}T12:00:00Z`));
    expect(lagged).toEqual(complete);
    expect(bySubject(lagged, "striking-distance").get("frappe stable")?.rationale.impressions).toBe(56);
    expect(bySubject(lagged, "low-ctr").get("ctr seuil")?.rationale.impressions).toBe(216);

    // Preuve du défaut : la fenêtre théorique ne lit que 28 - lag jours livrés (les derniers valent zéro).
    const { getGscDimension } = await import("@/lib/seo/gsc-queries");
    const nominal = resolvePeriod({ key: "28d", compare: false, today: todayIso(NOW), lagDays: GSC_LAG_DAYS });
    const rows = new Map((await getGscDimension(site.id, nominal, "query")).rows.map((r) => [r.key, r.impressions]));
    expect(rows.get("frappe stable")).toBe(2 * (28 - lag));
    expect(rows.get("ctr seuil")).toBe(7 * (28 - lag)); // 189 à 175 : sous le seuil de 200, l'idée « CTR faible » manquait
  });

  it("non-régression : données à jour, fenêtre théorique inchangée (bornes exactes)", async () => {
    const site = await addSite("Ajour");
    await seedDays(site.id, "2026-09-01", "2026-10-19", { bord: { position: 8, impressionsOn: (d) => (d === "2026-09-21" ? 100 : d === "2026-10-19" ? 60 : 0) } });
    // Le 21 sept. est hors de la fenêtre théorique (22 sept.→19 oct.) : seules les 60 impressions du 19 oct. comptent.
    expect(bySubject(await gen.generateSearchIdeas(site.id, NOW), "striking-distance").get("bord")?.rationale.impressions).toBe(60);
  });

  it("données arrêtées depuis 10 jours : fenêtre théorique conservée (pas de comparaison, rien d'autre ne change)", async () => {
    const site = await addSite("Arret");
    await seedDays(site.id, "2026-09-01", "2026-10-09", { "frappe dense": { position: 8, impressionsOn: () => 10 } });
    // 22 sept.→9 oct. : 18 jours livrés sur les 28 de la fenêtre théorique.
    expect(bySubject(await gen.generateSearchIdeas(site.id, NOW), "striking-distance").get("frappe dense")?.rationale.impressions).toBe(180);
  });
});
