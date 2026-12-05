import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GSC_LAG_DAYS, resolvePeriod, shiftDays, todayIso } from "@/lib/seo/period";
import { fingerprintOf, keyOf } from "../empreinte";
import type { CollectContext, CollectSite } from "./types";

/**
 * Collecteur « Search Console » contre une VRAIE base SQLite temporaire. Maintenant : 2026-10-20 ; période de 28 jours se terminant
 * le 2026-10-18 (courant 21 sept.→18 oct., précédent 24 août→20 sept.).
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let collecte: typeof import("./search-console");
let gscQueries: typeof import("@/lib/seo/gsc-queries");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-gsc-"));
  const url = toUrl(join(dir, "gsc.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  collecte = await import("./search-console");
  gscQueries = await import("@/lib/seo/gsc-queries");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany(); // les données Search Console partent en cascade
});

const NOW = new Date("2026-10-20T10:00:00.000Z");
const CUR = "2026-10-01";
const PREV = "2026-09-10";
const SITE_ID = "site-1";

const site = (over: Partial<CollectSite> = {}): CollectSite => ({ id: SITE_ID, name: "Exemple", domain: "exemple.com", umamiWebsiteId: null, hasWordPress: false, ...over });
const ctxOf = (s: CollectSite, since: Date | null = null): CollectContext => ({ site: s, now: NOW, since });
const url = (slug: string) => `https://exemple.com/${slug}`;

const mkSite = (gscProperty: string | null = "sc-domain:exemple.com") =>
  db.prisma.site.create({ data: { id: SITE_ID, name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", gscProperty } });

const addPage = (page: string, date: string, clicks: number, impressions: number, position: number) =>
  db.prisma.gscPageDay.create({ data: { siteId: SITE_ID, date, page, clicks, impressions, positionSum: position * impressions } });
const addQuery = (query: string, date: string, clicks: number, impressions: number, position: number) =>
  db.prisma.gscQueryDay.create({ data: { siteId: SITE_ID, date, query, clicks, impressions, positionSum: position * impressions } });
const addDay = (date: string) => db.prisma.gscDay.create({ data: { siteId: SITE_ID, date, device: "ALL", clicks: 10, impressions: 1000, ctr: 0.01, position: 5 } });
const addSync = (finishedAt: Date | null, status: "SUCCESS" | "FAILED" = "SUCCESS") =>
  db.prisma.seoSyncRun.create({ data: { siteId: SITE_ID, source: "GSC", kind: "DAILY", status, startedAt: new Date(finishedAt ? finishedAt.getTime() - 60_000 : NOW.getTime()), finishedAt } });

const LAST_OK = new Date("2026-10-19T06:00:00.000Z");
/** Fin théorique de la période à NOW (aujourd'hui à Paris moins 2 jours) : données « à jour » quand le dernier jour importé l'atteint. */
const LAST_DAY = "2026-10-18";

/** Jeu nominal (données à jour) : deux pages à faible CTR, deux chutes, une requête proche de la page 1, et des lignes qui ne déclenchent rien. */
async function seedNominal() {
  await mkSite();
  await addDay(CUR);
  await addDay(PREV);
  await addDay(LAST_DAY);
  await addPage(url("a"), CUR, 15, 1500, 4); // faible CTR, ≥ 1000 impressions : HIGH
  await addPage(url("b"), CUR, 3, 300, 6); // faible CTR : MEDIUM
  await addPage(url("c"), CUR, 30, 300, 5); // CTR de 10 % : rien
  await addPage(url("d"), CUR, 3, 300, 15); // position > 10 : rien
  await addPage(url("e"), CUR, 20, 100, 3); // 20 clics contre 80 : -75 % : HIGH
  await addPage(url("e"), PREV, 80, 400, 3);
  await addPage(url("f"), CUR, 60, 400, 3); // 60 contre 100 : -40 % : MEDIUM
  await addPage(url("f"), PREV, 100, 500, 3);
  await addPage(url("g"), CUR, 90, 400, 3); // -10 clics seulement : rien
  await addPage(url("g"), PREV, 100, 500, 3);
  await addPage(url("h"), CUR, 1, 50, 3); // 1 contre 25 : -96 % : HIGH
  await addPage(url("h"), PREV, 25, 200, 3);
  await addQuery("devis site web", CUR, 5, 100, 12);
  await addQuery("marque", CUR, 50, 100, 3);
  await addQuery("rare", CUR, 0, 10, 12);
  await addQuery("lointaine", CUR, 0, 100, 30);
  await addSync(LAST_OK);
}

describe("collecteSearchConsole", () => {
  it("applique les trois règles de données avec leurs priorités, leurs types et un tri par priorité", async () => {
    await seedNominal();
    const res = await collecte.collecteSearchConsole(ctxOf(site()));
    expect(res.source).toBe("SEARCH_CONSOLE");
    expect(res.unchanged).toBe(false);
    const keys = res.candidates.map((c) => c.key);
    expect(keys).toEqual([
      keyOf("faible-ctr", url("a")),
      keyOf("chute-clics", url("e")),
      keyOf("chute-clics", url("h")),
      keyOf("chute-clics", url("f")),
      keyOf("faible-ctr", url("b")),
      keyOf("proche-page-1", "devis site web"),
    ]);

    const a = res.candidates[0];
    expect(a).toMatchObject({ siteId: SITE_ID, source: "SEARCH_CONSOLE", pageUrl: url("a"), priority: "HIGH", effort: "SMALL", kind: "CODE" });
    expect(a.rationale).toBe("1 500 impressions, 1,0 % de clics, position 4,0 sur 28 jours.");
    expect(res.candidates.find((c) => c.key === keyOf("faible-ctr", url("b")))).toMatchObject({ priority: "MEDIUM", effort: "SMALL" });

    const chute = res.candidates.find((c) => c.key === keyOf("chute-clics", url("e")));
    expect(chute).toMatchObject({ pageUrl: url("e"), priority: "HIGH", effort: "MEDIUM", kind: "EXTERNAL_MANUAL" });
    expect(chute?.rationale).toContain("20 clics contre 80");
    expect(res.candidates.find((c) => c.key === keyOf("chute-clics", url("f")))?.priority).toBe("MEDIUM");

    const requete = res.candidates.find((c) => c.key === keyOf("proche-page-1", "devis site web"));
    expect(requete).toMatchObject({ pageUrl: null, priority: "MEDIUM", effort: "MEDIUM", kind: "CODE" });
    expect(requete?.rationale).toContain("100 impressions");
    expect(keys).not.toContain("import-ancien");
  });

  it("ne renvoie aucune candidate sans données importées", async () => {
    await mkSite();
    await addSync(LAST_OK);
    expect(await collecte.collecteSearchConsole(ctxOf(site()))).toEqual({ source: "SEARCH_CONSOLE", unchanged: false, candidates: [] });
  });

  it("limite chaque règle à 10 candidates, les plus affichées d'abord", async () => {
    await mkSite();
    await addDay(CUR);
    await addDay(LAST_DAY);
    for (let i = 0; i < 12; i++) await addPage(url(`p${String(i).padStart(2, "0")}`), CUR, 1, 300 + i, 5);
    await addSync(LAST_OK);
    const res = await collecte.collecteSearchConsole(ctxOf(site()));
    expect(res.candidates).toHaveLength(10);
    expect(res.candidates[0].pageUrl).toBe(url("p11"));
    expect(res.candidates.map((c) => c.pageUrl)).not.toContain(url("p00"));
  });

  it("garde les mêmes clés d'une lecture à l'autre et après une nouvelle collecte", async () => {
    await seedNominal();
    const first = (await collecte.collecteSearchConsole(ctxOf(site()))).candidates.map((c) => c.key);
    expect((await collecte.collecteSearchConsole(ctxOf(site()))).candidates.map((c) => c.key)).toEqual(first);
    await addSync(new Date("2026-10-20T08:00:00.000Z"));
    expect((await collecte.collecteSearchConsole(ctxOf(site()))).candidates.map((c) => c.key)).toEqual(first);
  });

  it("répond « inchangé » quand la dernière collecte réussie n'est pas plus récente que since", async () => {
    await seedNominal();
    const apres = await collecte.collecteSearchConsole(ctxOf(site(), new Date("2026-10-19T07:00:00.000Z")));
    expect(apres).toEqual({ source: "SEARCH_CONSOLE", unchanged: true, candidates: [] });
    const avant = await collecte.collecteSearchConsole(ctxOf(site(), new Date("2026-10-19T05:00:00.000Z")));
    expect(avant.unchanged).toBe(false);
    expect(avant.candidates.length).toBeGreaterThan(0);
  });

  it("propose un brouillon WordPress pour les contenus, pas pour la chute de clics", async () => {
    await seedNominal();
    const res = await collecte.collecteSearchConsole(ctxOf(site({ hasWordPress: true })));
    expect(res.candidates.find((c) => c.key === keyOf("faible-ctr", url("a")))?.kind).toBe("WORDPRESS_DRAFT");
    expect(res.candidates.find((c) => c.key === keyOf("proche-page-1", "devis site web"))?.kind).toBe("WORDPRESS_DRAFT");
    expect(res.candidates.find((c) => c.key === keyOf("chute-clics", url("e")))?.kind).toBe("EXTERNAL_MANUAL");
  });

  describe("import ancien", () => {
    it("signale une collecte réussie vieille de plus de 3 jours et relit même sans changement", async () => {
      await mkSite();
      await addDay(CUR);
      await addSync(new Date("2026-10-15T06:00:00.000Z")); // 5 jours
      const res = await collecte.collecteSearchConsole(ctxOf(site(), new Date("2026-10-19T00:00:00.000Z")));
      expect(res.unchanged).toBe(false);
      expect(res.candidates).toHaveLength(1);
      expect(res.candidates[0]).toMatchObject({
        key: "import-ancien",
        title: "La collecte Search Console n'a pas abouti depuis plusieurs jours",
        priority: "MEDIUM",
        effort: "SMALL",
        kind: "EXTERNAL_AUTO",
      });
    });

    it("ne signale rien avant 3 jours, sans propriété Search Console ou avec une collecte en échec seulement récente", async () => {
      await mkSite();
      await addDay(CUR);
      await addSync(new Date("2026-10-17T12:00:00.000Z")); // 2,9 jours
      expect((await collecte.collecteSearchConsole(ctxOf(site()))).candidates.map((c) => c.key)).not.toContain("import-ancien");
      await addSync(new Date("2026-10-19T12:00:00.000Z"), "FAILED"); // un échec récent ne compte pas comme réussite
      await db.prisma.seoSyncRun.updateMany({ where: { status: "SUCCESS" }, data: { finishedAt: new Date("2026-10-10T00:00:00.000Z") } });
      expect((await collecte.collecteSearchConsole(ctxOf(site()))).candidates.map((c) => c.key)).toContain("import-ancien");
      await db.prisma.site.update({ where: { id: SITE_ID }, data: { gscProperty: null } });
      expect((await collecte.collecteSearchConsole(ctxOf(site()))).candidates.map((c) => c.key)).not.toContain("import-ancien");
    });
  });

  describe("sélection de la page dominante pour une requête proche de la page 1", () => {
    it("choisit la page dominante sur la période analysée et ignore un pic historique ancien hors période", async () => {
      await mkSite();
      await addDay(CUR);
      await addDay(LAST_DAY);
      await addSync(LAST_OK);
      await addQuery("logiciel gestion", CUR, 8, 120, 11);

      // Ligne historique ancienne (hors période) avec un énorme pic de clics
      await db.prisma.gscRow.create({
        data: {
          siteId: SITE_ID,
          date: "2025-05-01",
          query: "logiciel gestion",
          page: url("ancienne-page-obsolete"),
          clicks: 999,
          impressions: 5000,
          ctr: 0.2,
          position: 2,
          device: "ALL",
          country: "FRA",
        },
      });

      // Lignes récentes (période courante) pour la nouvelle page dominante
      await db.prisma.gscRow.create({
        data: {
          siteId: SITE_ID,
          date: CUR,
          query: "logiciel gestion",
          page: url("nouvelle-page-recente"),
          clicks: 8,
          impressions: 120,
          ctr: 0.06,
          position: 11,
          device: "ALL",
          country: "FRA",
        },
      });

      const res = await collecte.collecteSearchConsole(ctxOf(site()));
      const cand = res.candidates.find((c) => c.key === keyOf("proche-page-1", "logiciel gestion"));
      expect(cand).toBeDefined();
      // Doit sélectionner la page de la période courante, JAMAIS l'ancienne ligne historique
      expect(cand?.pageUrl).toBe(url("nouvelle-page-recente"));
      expect(cand?.pageUrl).not.toBe(url("ancienne-page-obsolete"));
    });

    it("agrège plusieurs lignes quotidiennes pour une même URL dans la période", async () => {
      await mkSite();
      await addDay(CUR);
      await addDay(LAST_DAY);
      await addSync(LAST_OK);
      await addQuery("devis en ligne", CUR, 10, 200, 12);

      // Page A : 2 jours à 4 clics = 8 clics au total
      await db.prisma.gscRow.create({
        data: { siteId: SITE_ID, date: "2026-10-01", query: "devis en ligne", page: url("page-multi-jours"), clicks: 4, impressions: 50, ctr: 0.08, position: 12, device: "ALL", country: "FRA" },
      });
      await db.prisma.gscRow.create({
        data: { siteId: SITE_ID, date: "2026-10-02", query: "devis en ligne", page: url("page-multi-jours"), clicks: 4, impressions: 50, ctr: 0.08, position: 12, device: "ALL", country: "FRA" },
      });

      // Page B : 1 jour à 6 clics (inférieur au total de 8 de Page A)
      await db.prisma.gscRow.create({
        data: { siteId: SITE_ID, date: "2026-10-01", query: "devis en ligne", page: url("page-un-seul-jour"), clicks: 6, impressions: 80, ctr: 0.07, position: 12, device: "ALL", country: "FRA" },
      });

      const res = await collecte.collecteSearchConsole(ctxOf(site()));
      const cand = res.candidates.find((c) => c.key === keyOf("proche-page-1", "devis en ligne"));
      expect(cand?.pageUrl).toBe(url("page-multi-jours"));
    });

    it("détecte et signale des pages concurrentes significatives", async () => {
      await mkSite();
      await addDay(CUR);
      await addDay(LAST_DAY);
      await addSync(LAST_OK);
      await addQuery("solution cloud", CUR, 15, 300, 10);

      // Page dominante (10 clics) et page concurrente (5 clics = 50% de la dominante)
      await db.prisma.gscRow.create({
        data: { siteId: SITE_ID, date: CUR, query: "solution cloud", page: url("solution-primaire"), clicks: 10, impressions: 200, ctr: 0.05, position: 10, device: "ALL", country: "FRA" },
      });
      await db.prisma.gscRow.create({
        data: { siteId: SITE_ID, date: CUR, query: "solution cloud", page: url("solution-secondaire"), clicks: 5, impressions: 100, ctr: 0.05, position: 10, device: "ALL", country: "FRA" },
      });

      const res = await collecte.collecteSearchConsole(ctxOf(site()));
      const cand = res.candidates.find((c) => c.key === keyOf("proche-page-1", "solution cloud"));
      expect(cand?.pageUrl).toBe(url("solution-primaire"));
      expect(cand?.rationale).toContain("Plusieurs pages concurrentes");
      expect(cand?.rationale).toContain(url("solution-secondaire"));
    });

    it("sans URL fiable sur la période, produit une tâche de diagnostic technique", async () => {
      await mkSite();
      await addDay(CUR);
      await addDay(LAST_DAY);
      await addSync(LAST_OK);
      await addQuery("requete sans url", CUR, 0, 150, 14);

      const res = await collecte.collecteSearchConsole(ctxOf(site()));
      const cand = res.candidates.find((c) => c.key === keyOf("proche-page-1", "requete sans url"));
      expect(cand).toBeDefined();
      expect(cand?.pageUrl).toBeNull();
      expect(cand?.detail).toContain("diagnostic d'indexation");
    });
  });
});

describe("collecteSearchConsole : jours pas encore livrés par Google", () => {
  /** Série quotidienne importée sans trou : une ligne GscDay « ALL » par jour et, pour chaque page, `clicksOn(jour)` clics (CTR 10 %, position 3). */
  async function seedSeries(from: string, to: string, pages: Record<string, (day: string) => number>) {
    const days: string[] = [];
    for (let d = from; d <= to; d = shiftDays(d, 1)) days.push(d);
    await db.prisma.gscDay.createMany({ data: days.map((date) => ({ siteId: SITE_ID, date, device: "ALL", clicks: 0, impressions: 0, ctr: 0, position: 0 })) });
    await db.prisma.gscPageDay.createMany({
      data: days.flatMap((date) =>
        Object.entries(pages).map(([slug, clicksOn]) => {
          const clicks = clicksOn(date);
          return { siteId: SITE_ID, date, page: url(slug), clicks, impressions: clicks * 10, positionSum: 3 * clicks * 10 };
        }),
      ),
    });
  }
  /** Fenêtres théoriques à `now` (celles lues avant la correction). */
  const nominalAt = (now: Date) => resolvePeriod({ key: "28d", compare: true, today: todayIso(now), lagDays: GSC_LAG_DAYS });
  const drop = (slug: string) => keyOf("chute-clics", url(slug));

  it("non-régression : données à jour, fenêtres théoriques inchangées (bornes exactes)", async () => {
    await mkSite();
    await addSync(LAST_OK);
    // Fenêtres théoriques à NOW : courante 21 sept.→18 oct., précédente 24 août→20 sept. Le 20 sept. est dans la précédente ;
    // il passerait dans la courante si les fenêtres reculaient de 2 jours.
    await seedSeries("2026-09-15", LAST_DAY, { bord: (d) => (d === "2026-09-20" ? 40 : d === LAST_DAY ? 10 : 0) });
    const res = await collecte.collecteSearchConsole(ctxOf(site()));
    const cand = res.candidates.find((c) => c.key === drop("bord"));
    expect(cand).toMatchObject({ priority: "HIGH", kind: "EXTERNAL_MANUAL" });
    expect(cand?.rationale).toBe("10 clics contre 40 sur la période précédente (-30 clics, -75,0 %), sur 28 jours.");
  });

  it.each([1, 2, 3])("Google en retard de %i jour(s) : mêmes conclusions qu'avec des données complètes, plus de chute fictive", async (lag) => {
    await mkSite();
    await addSync(LAST_OK);
    const latest = shiftDays(LAST_DAY, -lag); // dernier jour livré ; fin théorique à NOW : 18 oct.
    const BREAK = shiftDays(latest, -27); // début de la fenêtre courante une fois décalée
    await seedSeries("2026-08-01", latest, {
      stable: () => 10,
      "baisse-29": (d) => (d < BREAK ? 100 : 71), // vraie baisse de 29 % : sous le seuil de 30 %
      "vraie-chute": (d) => (d < BREAK ? 20 : 8), // vraie baisse de 60 %
    });
    // Données complètes : lu `lag` jours plus tôt, la fin théorique est le dernier jour importé.
    const complete = await collecte.collecteSearchConsole({ site: site(), now: new Date(`${shiftDays(latest, 2)}T10:00:00.000Z`), since: null });
    // Même base lue à NOW : les `lag` derniers jours de la fenêtre théorique ne sont pas encore livrés.
    const lagged = await collecte.collecteSearchConsole(ctxOf(site()));
    expect(lagged).toEqual(complete);
    expect(lagged.candidates.map((c) => c.key)).toEqual([drop("vraie-chute")]);
    expect(lagged.candidates[0].rationale).toBe("224 clics contre 560 sur la période précédente (-336 clics, -60,0 %), sur 28 jours.");
    // Fenêtres décalées (= celles des données complètes) : variation nulle pour le trafic stable.
    const shifted = await gscQueries.getGscMovers(SITE_ID, nominalAt(new Date(`${shiftDays(latest, 2)}T10:00:00.000Z`)), "page", { limit: 500 });
    expect([...shifted.gains, ...shifted.losses].map((m) => m.key)).not.toContain(url("stable"));

    // Preuve du défaut : les fenêtres théoriques lisent 28 - lag jours livrés en courante, et `lag` jours de baisse en précédente.
    const biased = await gscQueries.getGscMovers(SITE_ID, nominalAt(NOW), "page", { limit: 500 });
    const fake = biased.losses.find((m) => m.key === url("baisse-29"));
    expect(fake).toMatchObject({ clicks: (28 - lag) * 71, previousClicks: (28 - lag) * 100 + lag * 71 });
    expect(fake!.change!).toBeLessThanOrEqual(-0.3); // de -30,8 % (1 jour) à -34,6 % (3 jours) : « chute de clics » fictive
  });

  describe("données arrêtées depuis 10 jours", () => {
    const NEAR_QUERY = "devis site web";
    /** Une recommandation déjà proposée par chacune des trois règles, une chute résolue, et une page stable qui donnerait une chute fictive. */
    async function seedStopped() {
      await mkSite();
      await seedSeries("2026-08-01", "2026-10-08", { stable: () => 10 });
      const rec = (key: string, data: { title: string; status?: string; pageUrl?: string | null; priority: string; kind: string }) =>
        db.prisma.seoRecommendation.create({
          data: {
            siteId: SITE_ID,
            source: "SEARCH_CONSOLE",
            fingerprint: fingerprintOf({ siteId: SITE_ID, source: "SEARCH_CONSOLE", key }),
            detail: `Détail ${key}`,
            rationale: `Justification ${key}`,
            status: data.status ?? "PROPOSED",
            title: data.title,
            pageUrl: data.pageUrl ?? null,
            priority: data.priority,
            kind: data.kind,
          },
        });
      await rec(drop("ancienne-chute"), { title: `Chute de clics : ${url("ancienne-chute")}`, pageUrl: url("ancienne-chute"), priority: "HIGH", kind: "EXTERNAL_MANUAL" });
      await rec(keyOf("faible-ctr", url("faible")), { title: `Page très affichée mais peu cliquée : ${url("faible")}`, pageUrl: url("faible"), priority: "HIGH", kind: "CODE" });
      await rec(keyOf("proche-page-1", NEAR_QUERY), { title: `Requête proche de la page 1 : « ${NEAR_QUERY} »`, priority: "MEDIUM", kind: "CODE" });
      await rec(drop("resolue"), { title: `Chute de clics : ${url("resolue")}`, pageUrl: url("resolue"), status: "RESOLVED", priority: "MEDIUM", kind: "EXTERNAL_MANUAL" });
    }
    const snapshot = () =>
      db.prisma.seoRecommendation.findMany({
        where: { siteId: SITE_ID, source: "SEARCH_CONSOLE" },
        orderBy: { fingerprint: "asc" },
        select: { fingerprint: true, status: true, title: true, detail: true, rationale: true, priority: true, pageUrl: true, seenCount: true, lastSeenAt: true },
      });
    const runPass = async () => {
      const passage = await import("../passage");
      await db.prisma.seoSupervisorPass.deleteMany();
      return passage.runSupervisorPass({ trigger: "MANUAL", now: NOW, siteIds: [SITE_ID], deps: { collectors: [collecte.collecteSearchConsole] } });
    };

    it("import réussi : source « inchangée », un passage complet ne résout, ne modifie ni ne crée rien", async () => {
      await seedStopped();
      await addSync(LAST_OK); // collecte réussie récente : Google ne livre simplement plus rien
      // Preuve du défaut : sur les fenêtres théoriques, la page stable perd 100 clics (-35,7 %), faute de données après le 8 oct.
      const biased = await gscQueries.getGscMovers(SITE_ID, nominalAt(NOW), "page", { limit: 500 });
      expect(biased.losses.find((m) => m.key === url("stable"))).toMatchObject({ clicks: 180, previousClicks: 280, delta: -100 });

      expect(await collecte.collecteSearchConsole(ctxOf(site()))).toEqual({ source: "SEARCH_CONSOLE", unchanged: true, candidates: [] });
      const before = await snapshot();
      const pass = await runPass();
      expect(pass).toMatchObject({ sourcesUnchanged: 1, sourcesRead: 0, newRecommendations: 0, updatedRecommendations: 0, resolved: 0, errors: [] });
      expect(await snapshot()).toEqual(before); // statut, titre, détail, priorité, seenCount, lastSeenAt identiques ; aucune création
      expect(before.map((r) => r.status).sort()).toEqual(["PROPOSED", "PROPOSED", "PROPOSED", "RESOLVED"]);
    });

    it("import en échec : « import ancien » reste signalé, les trois recommandations proposées ne sont ni résolues ni réécrites", async () => {
      await seedStopped();
      await addSync(new Date("2026-10-10T00:00:00.000Z")); // dernière réussite il y a 10 jours
      const before = await snapshot();
      const pass = await runPass();
      expect(pass).toMatchObject({ sourcesRead: 1, newRecommendations: 1, resolved: 0, vanished: [], errors: [] });
      const after = await snapshot();
      const created = after.filter((r) => !before.some((b) => b.fingerprint === r.fingerprint));
      expect(created.map((r) => r.title)).toEqual(["La collecte Search Console n'a pas abouti depuis plusieurs jours"]); // aucune chute fictive
      for (const b of before) {
        const a = after.find((r) => r.fingerprint === b.fingerprint)!;
        // Contenu et statut inchangés (la résolue n'est pas rouverte) ; les proposées sont seulement « revues » par le passage.
        expect({ ...a, seenCount: 0, lastSeenAt: null }).toEqual({ ...b, seenCount: 0, lastSeenAt: null });
        expect(a.seenCount).toBe(b.status === "PROPOSED" ? b.seenCount + 1 : b.seenCount);
      }
    });
  });
});
