import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolvePeriod } from "@/lib/seo/period";

/**
 * Écran « Trafic » contre une VRAIE base SQLite temporaire (migrations réelles) : GscRow, GscDay, Ga4DailyPage et SeoSyncRun
 * sont remplis ici (en production, par les lots d'import). La clé GSC_CREDENTIALS est simulée par `envState`.
 */

const envState = vi.hoisted(() => ({ credentials: "cle-factice" as string }));
vi.mock("@/lib/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/env")>();
  return { ...original, getEnv: () => ({ ...original.getEnv(), GSC_CREDENTIALS: envState.credentials || undefined }) };
});

let dir: string;
let db: typeof import("@/lib/db");
let traffic: typeof import("@/lib/seo/traffic");

// « Aujourd'hui » = 20 oct. 2026 → fin de période = 18 oct. (retard de 2 jours).
const NOW = new Date("2026-10-20T10:00:00Z");
const SITE = "site-trafic";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-trafic-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  traffic = await import("@/lib/seo/traffic");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function makeSite(id: string, over: { ga4PropertyId?: string | null; gscProperty?: string | null } = {}) {
  return db.prisma.site.create({
    data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", gscProperty: over.gscProperty === undefined ? "sc-domain:exemple.com" : over.gscProperty, ga4PropertyId: over.ga4PropertyId === undefined ? null : over.ga4PropertyId },
  });
}

const gscRow = (siteId: string, date: string, query: string, page: string, clicks: number, impressions: number, position: number) => ({
  siteId, date, query, page, country: "civ", device: "MOBILE", clicks, impressions, ctr: impressions ? clicks / impressions : 0, position,
});

describe("rapport complet : périodes courante et précédente", () => {
  beforeAll(async () => {
    await makeSite(SITE, { ga4PropertyId: "123456" });
    await db.prisma.gscRow.createMany({
      data: [
        // « /tarifs » vu sous deux adresses brutes (www + paramètre, et sans www avec barre finale)
        gscRow(SITE, "2026-10-01", "prix seo", "https://www.exemple.com/Tarifs/?x=1", 10, 100, 2),
        gscRow(SITE, "2026-10-02", "agence seo", "https://www.exemple.com/Tarifs/?x=1", 5, 50, 4),
        gscRow(SITE, "2026-10-03", "prix seo", "https://exemple.com/tarifs/", 3, 30, 3),
        gscRow(SITE, "2026-10-04", "tarif", "https://exemple.com/tarifs/", 1, 10, 5),
        gscRow(SITE, "2026-10-05", "seo", "https://www.exemple.com/blog", 2, 200, 8),
        gscRow(SITE, "2026-10-06", "solo", "https://www.exemple.com/solo", 0, 40, 12),
        // période précédente (24 août – 20 sept.)
        gscRow(SITE, "2026-09-10", "prix seo", "https://www.exemple.com/tarifs", 8, 80, 3),
        gscRow(SITE, "2026-09-12", "ancien", "https://www.exemple.com/perdue", 4, 40, 4),
        // hors période : ne doit rien changer
        gscRow(SITE, "2026-10-19", "futur", "https://www.exemple.com/hors-periode", 99, 999, 1),
        gscRow(SITE, "2026-08-01", "vieux", "https://www.exemple.com/hors-periode", 99, 999, 1),
      ],
    });
    // Agrégats journaliers « tous appareils » (exacts, anonymisées comprises) ; la ligne DESKTOP ne doit pas être comptée.
    const day = (date: string, device: string, clicks: number) => ({ siteId: SITE, date, device, clicks, impressions: clicks * 10, ctr: 0.1, position: 4 });
    await db.prisma.gscDay.createMany({
      data: [day("2026-10-01", "ALL", 12), day("2026-10-02", "ALL", 5), day("2026-10-03", "ALL", 4), day("2026-10-05", "ALL", 2), day("2026-10-01", "DESKTOP", 7), day("2026-09-10", "ALL", 8), day("2026-09-12", "ALL", 4), day("2026-10-18", "ALL", 0)],
    });
    const ga = (date: string, landingPage: string, sessions: number, conversions: number) => ({ siteId: SITE, date, landingPage, sessions, conversions });
    await db.prisma.ga4DailyPage.createMany({
      data: [
        ga("2026-10-01", "/tarifs", 20, 2),
        ga("2026-10-02", "/Tarifs", 10, 1.5),
        ga("2026-10-04", "/contact", 7, 1),
        ga("2026-10-04", "(not set)", 3, 0),
        ga("2026-09-10", "/tarifs", 12, 1),
        ga("2026-09-12", "/perdue", 4, 0),
        ga("2026-10-18", "(not set)", 0, 0), // import à jour jusqu'à la fin de période : aucune courbe tronquée
      ],
    });
  });

  it("croise Search Console et GA4 par page normalisée, avec comparaison", async () => {
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    expect(period.current).toEqual({ from: "2026-09-21", to: "2026-10-18" });
    const report = await traffic.loadTrafficReport(SITE, period, { now: NOW });
    expect(report).not.toBeNull();
    const r = report!;
    expect(r).toMatchObject({ siteId: SITE, domain: "exemple.com", hasGscProperty: true, hasGscData: true, truncated: false });

    // 5 pages dans la période ou la précédente : tarifs, blog, solo, contact, perdue ; « (not set) » n'est pas une ligne
    expect(r.rows.map((x) => x.key)).toEqual(["/tarifs", "/blog", "/contact", "/perdue", "/solo"]);
    expect(r.totalPages).toBe(5);

    const tarifs = r.rows.find((x) => x.key === "/tarifs")!;
    expect(tarifs.path).toBe("/Tarifs"); // casse la plus fréquente en clics + sessions : « /Tarifs » 15 + 10 contre « /tarifs » 4 + 20
    expect(tarifs.url).toBe("https://www.exemple.com/Tarifs/?x=1"); // URL la plus cliquée
    expect(tarifs.clicks).toBe(19);
    expect(tarifs.impressions).toBe(190);
    expect(tarifs.ctr).toBeCloseTo(19 / 190, 10);
    expect(tarifs.position).toBeCloseTo(540 / 190, 10);
    expect(tarifs.queryCount).toBe(3); // « prix seo » vu sous deux adresses n'est compté qu'une fois
    expect(tarifs.topQueries).toEqual([
      { query: "prix seo", clicks: 13 },
      { query: "agence seo", clicks: 5 },
      { query: "tarif", clicks: 1 },
    ]);
    expect(tarifs.sessions).toBe(30);
    expect(tarifs.conversions).toBeCloseTo(3.5, 10);
    expect(tarifs.conversionRate).toBeCloseTo(3.5 / 30, 10);
    expect(tarifs.previous).toEqual({ clicks: 8, impressions: 80, sessions: 12, conversions: 1 });
    expect(tarifs).toMatchObject({ inGsc: true, inGa4: true });

    const solo = r.rows.find((x) => x.key === "/solo")!;
    expect(solo).toMatchObject({ sessions: 0, conversions: 0, conversionRate: null, inGa4: false, clicks: 0, position: 12 });
    const contact = r.rows.find((x) => x.key === "/contact")!;
    expect(contact).toMatchObject({ url: null, clicks: 0, sessions: 7, conversionRate: 1 / 7, inGsc: false, inGa4: true });
    const perdue = r.rows.find((x) => x.key === "/perdue")!;
    expect(perdue).toMatchObject({ clicks: 0, sessions: 0, previous: { clicks: 4, impressions: 40, sessions: 4, conversions: 0 } });
  });

  it("indicateurs : sessions « (not set) » comptées, clics GscDay « tous appareils », variations", async () => {
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport(SITE, period, { now: NOW }))!;
    expect(r.kpis.sessions).toEqual({ current: 40, previous: 16, change: (40 - 16) / 16 });
    // La page « (not set) » n'a pas de ligne mais ses 3 sessions sont dans l'indicateur : tableau + inconnues = indicateur.
    expect(r.ga4NotSetSessions).toBe(3);
    expect(r.rows.reduce((s, x) => s + (x.sessions ?? 0), 0) + r.ga4NotSetSessions).toBe(r.kpis.sessions!.current);
    expect(r.kpis.conversions!.current).toBeCloseTo(4.5, 10);
    expect(r.kpis.conversions!.previous).toBe(1);
    expect(r.kpis.conversionRate!.current).toBeCloseTo(4.5 / 40, 10);
    expect(r.kpis.conversionRate!.previous).toBeCloseTo(1 / 16, 10);
    expect(r.kpis.clicks).toEqual({ current: 23, previous: 12, change: (23 - 12) / 12 });
  });

  it("courbes : un point par jour, jours manquants à 0, précédente alignée par rang", async () => {
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport(SITE, period, { now: NOW }))!;
    const { sessions, conversions, clicks } = r.trends;
    expect(sessions!.points).toHaveLength(28);
    expect(sessions!.previous).toHaveLength(28);
    expect(sessions!.points[0]).toEqual({ date: "2026-09-21", value: 0 });
    expect(sessions!.points.find((p) => p.date === "2026-10-01")!.value).toBe(20);
    expect(sessions!.points.find((p) => p.date === "2026-10-04")!.value).toBe(10); // 7 + 3 (not set)
    expect(sessions!.previous![0]).toEqual({ date: "2026-08-24", value: 0 });
    expect(sessions!.previous!.find((p) => p.date === "2026-09-10")!.value).toBe(16 - 4);
    expect(conversions!.points.find((p) => p.date === "2026-10-02")!.value).toBe(1.5);
    expect(clicks!.points.find((p) => p.date === "2026-10-01")!.value).toBe(12); // la ligne DESKTOP (7) n'est pas additionnée
    expect(clicks!.points.reduce((s, p) => s + p.value, 0)).toBe(23);
  });

  it("sans comparaison : pas de période précédente nulle part", async () => {
    const period = resolvePeriod({ key: "28d", compare: false, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport(SITE, period, { now: NOW }))!;
    expect(r.rows.every((x) => x.previous === null)).toBe(true);
    expect(r.rows.map((x) => x.key)).toEqual(["/tarifs", "/blog", "/contact", "/solo"]);
    expect(r.kpis.sessions).toEqual({ current: 40, previous: null, change: null });
    expect(r.trends.sessions!.previous).toBeUndefined();
  });

  it("plafond de lignes : les mieux classées, totalPages et truncated renseignés", async () => {
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport(SITE, period, { now: NOW, maxRows: 2 }))!;
    expect(r.rows.map((x) => x.key)).toEqual(["/tarifs", "/blog"]);
    expect(r.totalPages).toBe(5);
    expect(r.truncated).toBe(true);
  });

  it("plafond de lignes : une page retenue garde requêtes exactes et période précédente (adresses multiples comprises)", async () => {
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport(SITE, period, { now: NOW, maxRows: 1 }))!;
    expect(r.rows).toHaveLength(1);
    expect(r.totalPages).toBe(5);
    expect(r.truncated).toBe(true);
    expect(r.rows[0]).toMatchObject({ key: "/tarifs", clicks: 19, impressions: 190, queryCount: 3, previous: { clicks: 8, impressions: 80, sessions: 12, conversions: 1 } });
    expect(r.rows[0].topQueries).toEqual([
      { query: "prix seo", clicks: 13 },
      { query: "agence seo", clicks: 5 },
      { query: "tarif", clicks: 1 },
    ]);
    expect(r.ga4NotSetSessions).toBe(3); // indépendant du plafond
  });

  it("site inconnu : null", async () => {
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    expect(await traffic.loadTrafficReport("n-existe-pas", period)).toBeNull();
  });
});

describe("site sans GA4", () => {
  it("sans propriété GA4 : sessions, conversions, taux et courbes à null, Search Console intacte", async () => {
    await makeSite("site-sans-ga4");
    await db.prisma.gscRow.createMany({ data: [gscRow("site-sans-ga4", "2026-10-05", "seo", "https://exemple.com/a", 4, 40, 3), gscRow("site-sans-ga4", "2026-10-18", "seo", "https://exemple.com/a", 0, 0, 3)] });
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport("site-sans-ga4", period))!;
    expect(r.ga4.state).toBe("NOT_CONFIGURED");
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ clicks: 4, sessions: null, conversions: null, conversionRate: null });
    expect(r.rows[0].previous).toMatchObject({ sessions: null, conversions: null });
    expect(r.kpis).toMatchObject({ sessions: null, conversions: null, conversionRate: null });
    expect(r.ga4NotSetSessions).toBe(0);
    expect(r.kpis.clicks).toEqual({ current: 4, previous: 0, change: null }); // à défaut de GscDay : somme de GscRow
    expect(r.trends.sessions).toBeNull();
    expect(r.trends.conversions).toBeNull();
    expect(r.trends.clicks!.points.find((p) => p.date === "2026-10-05")!.value).toBe(4);
  });

  it("propriété renseignée mais aucune ligne GA4 : même résultat, état PENDING", async () => {
    await makeSite("site-ga4-vide", { ga4PropertyId: "999" });
    await db.prisma.gscRow.create({ data: gscRow("site-ga4-vide", "2026-10-05", "seo", "https://exemple.com/a", 4, 40, 3) });
    const period = resolvePeriod({ key: "28d", compare: false, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport("site-ga4-vide", period))!;
    expect(r.ga4).toMatchObject({ state: "PENDING", propertyId: "999", lastSuccessAt: null, lastRun: null, coveredFrom: null, coveredTo: null });
    expect(r.rows[0].sessions).toBeNull();
    expect(r.kpis.sessions).toBeNull();
    expect(r.ga4NotSetSessions).toBe(0);
  });

  it("site sans propriété Search Console ni donnée : rapport vide, hasGscProperty et hasGscData à faux", async () => {
    await makeSite("site-vide", { gscProperty: null });
    const period = resolvePeriod({ key: "28d", compare: true, today: "2026-10-20", lagDays: 2 });
    const r = (await traffic.loadTrafficReport("site-vide", period))!;
    expect(r).toMatchObject({ hasGscProperty: false, hasGscData: false, rows: [], totalPages: 0, truncated: false });
    expect(r.kpis.clicks).toBeNull();
    expect(r.trends.clicks).toBeNull();
  });
});

describe("statut GA4", () => {
  const run = (siteId: string, over: Record<string, unknown>) =>
    db.prisma.seoSyncRun.create({ data: { siteId, source: "GA4", kind: "DAILY", status: "SUCCESS", startedAt: new Date("2026-10-19T03:00:00Z"), finishedAt: new Date("2026-10-19T03:01:00Z"), ...over } as never });
  const period = () => resolvePeriod({ key: "7d", compare: false, today: "2026-10-20", lagDays: 2 });

  it.each([
    ["PENDING", "PENDING", null],
    ["BACKFILLING", "BACKFILLING", { kind: "BACKFILL", status: "RUNNING", finishedAt: null }],
    ["OK", "OK", { kind: "DAILY", status: "SUCCESS" }],
    ["RETRYING", "RETRYING", { kind: "DAILY", status: "RETRYING", attempts: 2, error: "Google a répondu trop lentement.", finishedAt: null }],
    ["FAILED", "FAILED", { kind: "DAILY", status: "FAILED", attempts: 3, error: "Accès refusé à la propriété GA4." }],
  ] as const)("état %s", async (nom, attendu, runData) => {
    const id = `site-statut-${nom}`;
    await makeSite(id, { ga4PropertyId: "42" });
    if (runData) await run(id, runData);
    const r = (await traffic.loadTrafficReport(id, period()))!;
    expect(r.ga4.state).toBe(attendu);
    expect(r.ga4.propertyId).toBe("42");
    if (runData) expect(r.ga4.lastRun).toMatchObject({ kind: runData.kind, status: runData.status });
  });

  it("la dernière collecte réussie et la couverture sont renseignées", async () => {
    const id = "site-statut-couverture";
    await makeSite(id, { ga4PropertyId: "42" });
    await run(id, { kind: "BACKFILL", rangeFrom: "2026-01-01", rangeTo: "2026-10-01", rowCount: 10, finishedAt: new Date("2026-10-02T04:00:00Z"), startedAt: new Date("2026-10-02T03:00:00Z") });
    await run(id, { kind: "DAILY", status: "FAILED", attempts: 3, error: "Échec.", startedAt: new Date("2026-10-19T03:00:00Z"), finishedAt: new Date("2026-10-19T03:05:00Z") });
    await db.prisma.ga4DailyPage.createMany({ data: [{ siteId: id, date: "2026-03-05", landingPage: "/", sessions: 1, conversions: 0 }, { siteId: id, date: "2026-10-17", landingPage: "/", sessions: 2, conversions: 0 }] });
    const r = (await traffic.loadTrafficReport(id, period()))!;
    expect(r.ga4).toMatchObject({ state: "FAILED", lastSuccessAt: "2026-10-02T04:00:00.000Z", coveredFrom: "2026-03-05", coveredTo: "2026-10-17" });
    expect(r.ga4.lastRun).toMatchObject({ kind: "DAILY", status: "FAILED", attempts: 3, error: "Échec." });
    // GA4 disponible (propriété + lignes) : les sessions sont des nombres
    expect(r.kpis.sessions).toMatchObject({ current: 2 });
  });

  it("sans clé GSC_CREDENTIALS sur le serveur : NO_CREDENTIALS (la valeur n'est jamais exposée)", async () => {
    const id = "site-statut-sans-cle";
    await makeSite(id, { ga4PropertyId: "42" });
    await run(id, { kind: "DAILY", status: "SUCCESS" });
    envState.credentials = "";
    try {
      const r = (await traffic.loadTrafficReport(id, period()))!;
      expect(r.ga4.state).toBe("NO_CREDENTIALS");
      expect(JSON.stringify(r)).not.toContain("cle-factice");
    } finally {
      envState.credentials = "cle-factice";
    }
  });

  it("propriété absente : NOT_CONFIGURED, même sans clé", async () => {
    const id = "site-statut-non-configure";
    await makeSite(id);
    envState.credentials = "";
    try {
      expect((await traffic.loadTrafficReport(id, period()))!.ga4.state).toBe("NOT_CONFIGURED");
    } finally {
      envState.credentials = "cle-factice";
    }
  });
});

describe("resolveTrafficPeriod", () => {
  it("fin de période = avant-hier ; comparaison de même durée", async () => {
    const p = await traffic.resolveTrafficPeriod(SITE, { key: "7d", compare: true }, NOW);
    expect(p.current).toEqual({ from: "2026-10-12", to: "2026-10-18" });
    expect(p.previous).toEqual({ from: "2026-10-05", to: "2026-10-11" });
  });

  it("« Tout » démarre à la plus petite date présente (GA4 ou GscDay)", async () => {
    await makeSite("site-tout", { ga4PropertyId: "7" });
    await db.prisma.ga4DailyPage.create({ data: { siteId: "site-tout", date: "2026-05-10", landingPage: "/", sessions: 1, conversions: 0 } });
    await db.prisma.gscDay.createMany({
      data: ["2026-04-02", "2026-10-18"].map((date) => ({ siteId: "site-tout", date, device: "ALL", clicks: 1, impressions: 2, ctr: 0.5, position: 3 })),
    });
    const p = await traffic.resolveTrafficPeriod("site-tout", { key: "all", compare: true }, NOW);
    expect(p.current).toEqual({ from: "2026-04-02", to: "2026-10-18" });
    expect(p.previous).toBeNull();
  });

  it("« Tout » sans aucune donnée : historique par défaut de 16 mois", async () => {
    await makeSite("site-tout-vide");
    const p = await traffic.resolveTrafficPeriod("site-tout-vide", { key: "all", compare: false }, NOW);
    expect(p.current).toEqual({ from: "2025-06-18", to: "2026-10-18" });
  });
});

describe("essai de volume", () => {
  const VOLUME = 200_000;
  it(`${VOLUME} lignes Search Console sur 12 mois : le rapport reste sous 4 s`, async () => {
    const id = "site-volume";
    await makeSite(id, { ga4PropertyId: "55" });
    // Génération par SQL (récursion) : 2000 pages, 97 requêtes, 545 jours (avril 2025 – sept. 2026) : ~110 000 lignes dans les
    // 12 derniers mois et ~90 000 dans les 12 mois précédents (comparaison). (jour, requête, page) distincts pour i < 582 000.
    // Les 100 premières pages existent aussi sous une 2e adresse (sans www), comme dans la vraie vie : cas des clés partagées.
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO "GscRow" ("siteId","date","query","page","country","device","clicks","impressions","ctr","position")
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${VOLUME})
       SELECT '${id}', date('2025-04-01', '+' || (i % 545) || ' day'), 'requête ' || (i % 97),
              CASE WHEN i % 2000 < 100 AND i % 3 = 0 THEN 'https://exemple.com/Page-' || (i % 2000) ELSE 'https://www.exemple.com/page-' || (i % 2000) || '/' END,
              'civ', 'MOBILE', i % 5, 10 + i % 50, (i % 5) * 1.0 / (10 + i % 50), 1 + (i % 30)
       FROM n`,
    );
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO "Ga4DailyPage" ("siteId","date","landingPage","sessions","conversions")
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000)
       SELECT '${id}', date('2025-04-01', '+' || ((i / 2000) % 545) || ' day'), '/page-' || (i % 2000), i % 7, (i % 3) * 0.5 FROM n`,
    );
    const count = await db.prisma.gscRow.count({ where: { siteId: id } });
    expect(count).toBe(VOLUME);

    const period = resolvePeriod({ key: "12m", compare: true, today: "2026-10-20", lagDays: 2 });
    const t0 = performance.now();
    const r = (await traffic.loadTrafficReport(id, period, { now: NOW }))!;
    const ms = performance.now() - t0;
    console.info(`[volume] ${VOLUME} lignes GscRow, 12 mois avec comparaison : ${Math.round(ms)} ms, ${r.totalPages} pages`);
    expect(r.totalPages).toBe(2000); // /page-N et /Page-N sont la même page : 2000 clés
    expect(r.rows[0].topQueries.length).toBeGreaterThan(0);
    expect(r.rows.every((x) => x.sessions !== null)).toBe(true);
    // Essai de volume de la suite normale : moins de 4 s (marge pour la suite qui tourne en parallèle). L'objectif de 2 s sur
    // 1 000 000 de lignes est mesuré à part par le banc d'essai : SEO_PERF=1 npx vitest run src/lib/seo/traffic.bench
    expect(ms).toBeLessThan(4000);
  }, 120_000);
});

// ── Agrégat GscPageDay, repli GscRow et portée du site ───────────────────────────────────────────────

/**
 * Jeu commun : adresses multiples par clé (www / sans www / barre finale / paramètre), plusieurs requêtes le même jour sur la même
 * page, dossier « /blog » et ses voisins (« /blogger », « /tarifs »), période précédente, et des chemins GA4 correspondants.
 * Positions entières : les sommes sont exactes, quel que soit l'ordre d'addition (ligne par ligne ou via l'agrégat).
 */
async function seedScopeData(siteId: string): Promise<void> {
  await db.prisma.gscRow.createMany({
    data: [
      gscRow(siteId, "2026-10-01", "q1", "https://www.exemple.com/blog/article-a", 5, 50, 2),
      gscRow(siteId, "2026-10-01", "q2", "https://www.exemple.com/blog/article-a", 1, 10, 4),
      gscRow(siteId, "2026-10-02", "q1", "https://exemple.com/blog/article-a/", 2, 20, 3),
      gscRow(siteId, "2026-10-03", "q3", "https://www.exemple.com/blog", 3, 30, 5),
      gscRow(siteId, "2026-10-03", "q4", "https://www.exemple.com/blogger", 50, 500, 1),
      gscRow(siteId, "2026-10-04", "q5", "https://www.exemple.com/tarifs", 7, 70, 2),
      gscRow(siteId, "2026-10-05", "q1", "https://www.exemple.com/blog/article-b?x=1", 4, 40, 6),
      gscRow(siteId, "2026-10-06", "q6", "https://www.exemple.com/tarifs/promo", 11, 110, 3),
      gscRow(siteId, "2026-09-10", "q1", "https://www.exemple.com/blog/article-a", 6, 60, 3),
      gscRow(siteId, "2026-09-11", "q9", "https://www.exemple.com/tarifs", 9, 90, 2),
      gscRow(siteId, "2026-09-12", "q9", "https://www.exemple.com/blog/vieille", 2, 20, 4),
    ],
  });
  // Le même jour et la même page, sur un autre appareil : deux lignes GscRow pour une seule ligne d'agrégat.
  await db.prisma.gscRow.create({ data: { ...gscRow(siteId, "2026-10-01", "q1", "https://www.exemple.com/blog/article-a", 2, 20, 4), device: "DESKTOP" } });
  const day = (date: string, clicks: number) => ({ siteId, date, device: "ALL", clicks, impressions: clicks * 10, ctr: 0.1, position: 4 });
  await db.prisma.gscDay.createMany({ data: [day("2026-10-01", 100), day("2026-10-02", 100), day("2026-09-10", 100), day("2026-10-18", 0)] });
  const ga = (date: string, landingPage: string, sessions: number, conversions: number) => ({ siteId, date, landingPage, sessions, conversions });
  await db.prisma.ga4DailyPage.createMany({
    data: [
      ga("2026-10-01", "/blog/article-a", 10, 1),
      ga("2026-10-03", "/blog", 4, 0),
      ga("2026-10-03", "/blogger", 99, 9),
      ga("2026-10-04", "/tarifs", 20, 2),
      ga("2026-10-05", "/blog/article-b?x=1", 3, 0),
      ga("2026-10-06", "/tarifs/promo", 40, 4),
      ga("2026-10-04", "(not set)", 5, 0),
      ga("2026-09-10", "/blog/article-a", 8, 1),
      ga("2026-09-11", "/tarifs", 30, 3),
      ga("2026-10-18", "(not set)", 0, 0),
    ],
  });
}

const period28 = (compare = true) => resolvePeriod({ key: "28d", compare, today: "2026-10-20", lagDays: 2 });

/** Site avec ses données ; `aggregated` = true : agrégats GscPageDay reconstruits (sinon repli sur GscRow). */
async function makeScopeSite(id: string, scope: "DOMAIN" | "SUBFOLDER" | "URL", scopeValue: string, aggregated: boolean): Promise<void> {
  await db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scope, scopeValue, gscProperty: "sc-domain:exemple.com", ga4PropertyId: "123" } });
  await seedScopeData(id);
  if (aggregated) await (await import("@/lib/seo/gsc-aggregates")).rebuildGscAggregates(id);
}

describe("agrégat GscPageDay et repli GscRow : résultats identiques", () => {
  beforeAll(async () => {
    await makeScopeSite("site-repli", "DOMAIN", "exemple.com", false);
    await makeScopeSite("site-agregat", "DOMAIN", "exemple.com", true);
  });

  const asComparable = (r: NonNullable<Awaited<ReturnType<typeof traffic.loadTrafficReport>>>) => JSON.parse(JSON.stringify({ ...r, siteId: "x" }));

  it("les agrégats existent pour un site et pas pour l'autre", async () => {
    expect(await db.prisma.gscPageDay.count({ where: { siteId: "site-agregat" } })).toBeGreaterThan(0);
    expect(await db.prisma.gscPageDay.count({ where: { siteId: "site-repli" } })).toBe(0);
  });

  it.each([
    ["avec comparaison", { compare: true, maxRows: undefined }],
    ["sans comparaison", { compare: false, maxRows: undefined }],
    ["plafond de 3 lignes", { compare: true, maxRows: 3 }],
    ["plafond de 1 ligne", { compare: true, maxRows: 1 }],
  ])("rapport complet identique (%s)", async (_nom, { compare, maxRows }) => {
    const options = { now: NOW, ...(maxRows ? { maxRows } : {}) };
    const viaRows = (await traffic.loadTrafficReport("site-repli", period28(compare), options))!;
    const viaAgg = (await traffic.loadTrafficReport("site-agregat", period28(compare), options))!;
    expect(asComparable(viaAgg)).toEqual(asComparable(viaRows));
    expect(viaAgg.rows.length).toBeGreaterThan(0);
    expect(viaAgg.scopeRestricted).toBe(false);
    // Le jeu n'est pas trivial : adresses multiples pour une clé, requêtes distinctes comptées une fois, période précédente.
    if (!maxRows || maxRows >= 3) {
      const a = viaAgg.rows.find((x) => x.key === "/blog/article-a")!;
      expect(a).toMatchObject({ clicks: 10, impressions: 100, queryCount: 2 });
      if (compare) expect(a.previous).toMatchObject({ clicks: 6, impressions: 60 });
      expect(a.position).toBeCloseTo((2 * 50 + 4 * 10 + 3 * 20 + 4 * 20) / 100, 10);
    }
  });

  it("l'agrégat est bien la source lue quand il existe (une valeur modifiée à la main se retrouve dans le rapport)", async () => {
    const where = { siteId: "site-agregat", page: "https://www.exemple.com/blog", date: "2026-10-03" };
    await db.prisma.gscPageDay.updateMany({ where, data: { clicks: 1003 } });
    try {
      const r = (await traffic.loadTrafficReport("site-agregat", period28(false), { now: NOW }))!;
      expect(r.rows.find((x) => x.key === "/blog")!.clicks).toBe(1003);
      const rows = (await traffic.loadTrafficReport("site-repli", period28(false), { now: NOW }))!;
      expect(rows.rows.find((x) => x.key === "/blog")!.clicks).toBe(3);
    } finally {
      await db.prisma.gscPageDay.updateMany({ where, data: { clicks: 3 } });
    }
  });

  it("sans ligne d'agrégat pour le site, le repli GscRow donne le même rapport que l'agrégat complet", async () => {
    const agg = await import("@/lib/seo/gsc-aggregates");
    await db.prisma.gscPageDay.deleteMany({ where: { siteId: "site-agregat" } });
    try {
      const r = (await traffic.loadTrafficReport("site-agregat", period28(), { now: NOW }))!;
      const reference = (await traffic.loadTrafficReport("site-repli", period28(), { now: NOW }))!;
      expect(asComparable(r)).toEqual(asComparable(reference));
    } finally {
      await agg.rebuildGscAggregates("site-agregat");
    }
  });
});

describe.each([
  ["repli GscRow", false],
  ["agrégat GscPageDay", true],
])("portée du site (%s)", (_nom, aggregated) => {
  const tag = aggregated ? "a" : "r";

  it("DOMAIN : aucun filtre, scopeRestricted faux, GscDay pour les clics", async () => {
    const id = `portee-domaine-${tag}`;
    await makeScopeSite(id, "DOMAIN", "exemple.com", aggregated);
    const r = (await traffic.loadTrafficReport(id, period28(), { now: NOW }))!;
    expect(r.scopeRestricted).toBe(false);
    expect(r.totalPages).toBe(7); // article-a, article-b, blog, blogger, tarifs, tarifs/promo + vieille (période précédente)
    expect(r.kpis.clicks).toEqual({ current: 200, previous: 100, change: 1 }); // GscDay « tous appareils » : requêtes anonymisées comprises
    expect(r.ga4NotSetSessions).toBe(5);
  });

  it("SUBFOLDER « exemple.com/blog » : pages, GA4, courbes, hasGscData et totalPages restreints au dossier", async () => {
    const id = `portee-dossier-${tag}`;
    await makeScopeSite(id, "SUBFOLDER", "exemple.com/blog", aggregated);
    const r = (await traffic.loadTrafficReport(id, period28(), { now: NOW }))!;
    expect(r.scopeRestricted).toBe(true);
    expect(r.hasGscData).toBe(true);
    // « /blogger » et « /tarifs » sont exclus ; « /blog/vieille » n'existe qu'à la période précédente mais compte (comme avant).
    expect(r.rows.map((x) => x.key).sort()).toEqual(["/blog", "/blog/article-a", "/blog/article-b", "/blog/vieille"]);
    expect(r.totalPages).toBe(4);
    expect(r.truncated).toBe(false);
    const a = r.rows.find((x) => x.key === "/blog/article-a")!;
    expect(a).toMatchObject({ clicks: 10, impressions: 100, queryCount: 2, sessions: 10, previous: { clicks: 6, impressions: 60, sessions: 8, conversions: 1 } });
    expect(r.rows.find((x) => x.key === "/blog")).toMatchObject({ clicks: 3, sessions: 4 });
    // GA4 : « /blogger », « /tarifs », « /tarifs/promo » et « (not set) » sont hors portée.
    expect(r.kpis.sessions).toEqual({ current: 17, previous: 8, change: (17 - 8) / 8 });
    expect(r.ga4NotSetSessions).toBe(0);
    expect(r.rows.reduce((s, x) => s + (x.sessions ?? 0), 0)).toBe(17);
    // Courbe de clics : somme des pages du dossier par jour (pas la ligne GscDay de 100 clics).
    expect(r.kpis.clicks).toEqual({ current: 17, previous: 8, change: (17 - 8) / 8 });
    expect(r.trends.clicks!.points.find((p) => p.date === "2026-10-01")!.value).toBe(8); // 5 + 1 + 2 (appareil DESKTOP)
    expect(r.trends.clicks!.points.find((p) => p.date === "2026-10-04")!.value).toBe(0); // /tarifs exclu
    expect(r.trends.sessions!.points.find((p) => p.date === "2026-10-03")!.value).toBe(4); // /blogger (99) exclu
  });

  it("URL « https://www.exemple.com/tarifs » : cette page seule, pas les pages en dessous", async () => {
    const id = `portee-url-${tag}`;
    await makeScopeSite(id, "URL", "https://www.exemple.com/tarifs", aggregated);
    const r = (await traffic.loadTrafficReport(id, period28(), { now: NOW }))!;
    expect(r.scopeRestricted).toBe(true);
    expect(r.rows.map((x) => x.key)).toEqual(["/tarifs"]);
    expect(r.totalPages).toBe(1);
    expect(r.rows[0]).toMatchObject({ clicks: 7, impressions: 70, sessions: 20, previous: { clicks: 9, impressions: 90, sessions: 30, conversions: 3 } });
    expect(r.kpis.sessions).toEqual({ current: 20, previous: 30, change: (20 - 30) / 30 });
    expect(r.kpis.clicks).toEqual({ current: 7, previous: 9, change: (7 - 9) / 9 });
    expect(r.trends.clicks!.points.find((p) => p.date === "2026-10-06")!.value).toBe(0); // /tarifs/promo exclu
  });

  it("portée sans aucune donnée : pas de données Search Console, courbe de clics absente, aucune ligne", async () => {
    const id = `portee-vide-${tag}`;
    await makeScopeSite(id, "SUBFOLDER", "exemple.com/inexistant", aggregated);
    const r = (await traffic.loadTrafficReport(id, period28(), { now: NOW }))!;
    expect(r).toMatchObject({ scopeRestricted: true, hasGscData: false, rows: [], totalPages: 0, truncated: false });
    expect(r.kpis.clicks).toBeNull(); // GscDay (100 clics/jour) n'est pas utilisé quand la portée est restreinte
    expect(r.trends.clicks).toBeNull();
    expect(r.kpis.sessions).toEqual({ current: 0, previous: 0, change: null });
  });

  it("valeur de portée inexploitable : aucun filtre (comme DOMAIN)", async () => {
    const id = `portee-invalide-${tag}`;
    await makeScopeSite(id, "SUBFOLDER", "exemple.com", aggregated); // pas de chemin : règle nulle
    const r = (await traffic.loadTrafficReport(id, period28(), { now: NOW }))!;
    expect(r.scopeRestricted).toBe(false);
    expect(r.totalPages).toBe(7);
  });
});
