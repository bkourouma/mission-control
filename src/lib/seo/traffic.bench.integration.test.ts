/**
 * Banc d'essai de performance de l'écran « Trafic » : 1 000 000 de lignes GscRow, 12 mois AVEC comparaison.
 *
 * Exécuté SEULEMENT à la demande (il remplit une base temporaire de plusieurs centaines de Mo) :
 *   SEO_PERF=1 npx vitest run src/lib/seo/traffic.bench
 * Sans cette variable, le fichier est ignoré. `loadTrafficReport` lit l'agrégat GscPageDay (rempli ici en SQL depuis GscRow) ;
 * assertion : moins de SEO_PERF_MAX_MS ms (défaut 2000). Chiffres : environ 1,5 s machine au repos, 2,1 à 2,8 s machine chargée par
 * d'autres processus (relancer au calme ou passer SEO_PERF_MAX_MS=3000 pour une machine chargée), repli sur GscRow 2,7 s au repos et 6 à 11 s chargée. Compter ~2 minutes pour remplir la base (20 000 pages,
 * 97 requêtes, 24 mois dont 12 courants et 12 précédents). Variables : SEO_PERF_QPD = requêtes par page et par jour (défaut 10 ; 1 = pire cas, GscPageDay aussi gros que GscRow) ;
 * SEO_PERF_COVER=1 ajoute l'essai des index couvrants sur GscRow.
 * Essais INDICATIFS (sans assertion de durée) : repli sur GscRow (site sans agrégat, comportement d'avant les agrégats), indication
 * INDEXED BY sur GscPageDay, `PRAGMA mmap_size`, index couvrant. La base temporaire (migrations réelles) est supprimée à la fin.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolvePeriod } from "@/lib/seo/period";

const ENABLED = process.env.SEO_PERF === "1";
const NOW = new Date("2026-10-20T10:00:00Z");
const SITE = "site-banc";
/** Seuil de l'assertion (ms) ; à relever pour une machine chargée. */
const MAX_MS = Number(process.env.SEO_PERF_MAX_MS ?? 2000);
const ROWS = 1_000_000;
const PAGES = 20_000;
const QUERIES = 97;
const DAYS = 730; // 24 mois : 12 courants + 12 précédents
// Requêtes par couple (page, jour) : chaque page a ROWS / PAGES = 50 lignes, réparties sur 50 / QPD jours. Plus QPD est grand, plus
// l'agrégat GscPageDay est petit devant GscRow (1 = pire cas : aucun gain de volume). Défaut 10 : GscPageDay ≈ 100 000 lignes.
const QPD = Math.max(1, Number(process.env.SEO_PERF_QPD ?? 10));

let dir: string;
let db: typeof import("@/lib/db");
let traffic: typeof import("@/lib/seo/traffic");

describe.skipIf(!ENABLED)("banc d'essai : 1 M de lignes GscRow, 12 mois avec comparaison", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "mc-trafic-banc-"));
    const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
    process.env.DATABASE_URL = url;
    execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    db = await import("@/lib/db");
    traffic = await import("@/lib/seo/traffic");
    await db.prisma.site.create({ data: { id: SITE, name: SITE, domain: "exemple.com", scopeValue: "exemple.com", gscProperty: "sc-domain:exemple.com", ga4PropertyId: "55" } });
    // Page p = i % 20000, rang k = i / 20000 (0..49) : jour = (p × 37 + (k / QPD) × 150) mod 730, requête = i mod 97. Pour une même page,
    // les requêtes sont distinctes (20000 ≡ 18 mod 97) : (jour, requête, page) distincts. Une page sur 10 existe aussi sous une 2e adresse
    // (sans www) : cas des clés partagées entre plusieurs adresses brutes.
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO "GscRow" ("siteId","date","query","page","country","device","clicks","impressions","ctr","position")
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS})
       SELECT '${SITE}', date('2024-10-19', '+' || (((i % ${PAGES}) * 37 + ((i / ${PAGES}) / ${QPD}) * 150) % ${DAYS}) || ' day'), 'requête ' || (i % ${QUERIES}),
              CASE WHEN (i % ${PAGES}) % 10 = 0 AND i % 3 = 0 THEN 'https://exemple.com/Page-' || (i % ${PAGES})
                   ELSE 'https://www.exemple.com/page-' || (i % ${PAGES}) || '/' END,
              'civ', 'MOBILE', i % 5, 10 + i % 50, (i % 5) * 1.0 / (10 + i % 50), 1 + (i % 30)
       FROM n`,
    );
    // Agrégat par page et par jour (GscPageDay), construit en SQL depuis GscRow comme le fait la migration.
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO "GscPageDay" ("siteId","date","page","clicks","impressions","positionSum")
       SELECT "siteId","date","page", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
       FROM "GscRow" WHERE "siteId" = '${SITE}' GROUP BY "siteId","date","page" ORDER BY "siteId","date","page"`,
    );
    // Agrégats journaliers « tous appareils » (alimentés par la collecte en production) : source des clics par jour.
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO "GscDay" ("siteId","date","device","clicks","impressions","ctr","position")
       WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${DAYS - 1})
       SELECT '${SITE}', date('2024-10-19', '+' || i || ' day'), 'ALL', 1370, 20000, 0.07, 14 FROM n`,
    );
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO "Ga4DailyPage" ("siteId","date","landingPage","sessions","conversions")
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000)
       SELECT '${SITE}', date('2024-10-19', '+' || (i % ${DAYS}) || ' day'), '/page-' || (i % ${PAGES}), i % 7, (i % 3) * 0.5 FROM n`,
    );
  }, 1_800_000);

  afterAll(async () => {
    await db?.prisma.$disconnect();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const period12m = () => resolvePeriod({ key: "12m", compare: true, today: "2026-10-20", lagDays: 2 });

  /** Un tour de chauffe (ouverture de la base, plans préparés), puis 3 passes mesurées. */
  async function passes(): Promise<{ times: number[]; report: Awaited<ReturnType<typeof traffic.loadTrafficReport>> }> {
    await traffic.loadTrafficReport(SITE, period12m(), { now: NOW });
    const times: number[] = [];
    let report = null;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      report = await traffic.loadTrafficReport(SITE, period12m(), { now: NOW });
      times.push(performance.now() - t0);
    }
    return { times, report };
  }
  const fmt = (times: number[]) => `passes ${times.map((t) => `${Math.round(t)} ms`).join(", ")} (moyenne ${Math.round(times.reduce((s, t) => s + t, 0) / times.length)} ms)`;

  it("loadTrafficReport (agrégat GscPageDay) en moins de SEO_PERF_MAX_MS (2 s par défaut)", async () => {
    const count = await db.prisma.gscRow.count({ where: { siteId: SITE } });
    expect(count).toBe(ROWS);
    const { times, report } = await passes();
    const r = report!;
    console.info(`[banc] ${count} lignes GscRow, 12 mois avec comparaison, agrégat GscPageDay : ${fmt(times)}, ${r.totalPages} pages, ${r.rows.length} lignes renvoyées`);
    expect(r.totalPages).toBeGreaterThan(0);
    expect(r.rows[0].topQueries.length).toBeGreaterThan(0);
    // Objectif : moins de 2 s (seuil SEO_PERF_MAX_MS, défaut 2000). Mesuré : environ 1,5 s machine au repos (1,5 à 1,7 s) avec les agrégats,
    // les index couvrants et PRAGMA mmap_size (src/lib/db.ts) ; 2,1 à 2,8 s machine chargée par d'autres processus. Le repli sur GscRow
    // (site sans agrégat) donne 2,7 s au repos et 6 à 11 s chargée ; avant les agrégats : 4,4 à 5,2 s mesurés sur machine chargée.
    expect(Math.max(...times)).toBeLessThan(MAX_MS);
  }, 600_000);

  it("indicatif : repli sur GscRow (site sans agrégat), mêmes pages et mêmes clics", async () => {
    const withAgg = (await traffic.loadTrafficReport(SITE, period12m(), { now: NOW }))!;
    await db.prisma.$executeRawUnsafe(`DELETE FROM "GscPageDay" WHERE "siteId" = '${SITE}'`);
    try {
      const { times, report } = await passes();
      console.info(`[banc] repli sur GscRow (avant la mise en place des agrégats) : ${fmt(times)}`);
      expect(report!.totalPages).toBe(withAgg.totalPages);
      expect(report!.rows.map((x) => [x.key, x.clicks, x.impressions, x.queryCount])).toEqual(withAgg.rows.map((x) => [x.key, x.clicks, x.impressions, x.queryCount]));
    } finally {
      await db.prisma.$executeRawUnsafe(
        `INSERT INTO "GscPageDay" ("siteId","date","page","clicks","impressions","positionSum")
         SELECT "siteId","date","page", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
         FROM "GscRow" WHERE "siteId" = '${SITE}' GROUP BY "siteId","date","page" ORDER BY "siteId","date","page"`,
      );
    }
  }, 600_000);

  it("indicatif : indication INDEXED BY sur GscPageDay (plan et temps du GROUP BY page)", async () => {
    const { from, to } = period12m().current;
    const sql = (hint: string) =>
      `SELECT page, SUM(clicks) AS c, SUM(impressions) AS i, SUM("positionSum") AS p FROM "GscPageDay" ${hint} WHERE siteId = '${SITE}' AND date >= '${from}' AND date <= '${to}' GROUP BY page`;
    for (const [label, hint] of [["sans indication", ""], ["INDEXED BY GscPageDay_siteId_page_date_clicks_impressions_positionSum_idx", "INDEXED BY GscPageDay_siteId_page_date_clicks_impressions_positionSum_idx"]] as const) {
      const plan = (await db.prisma.$queryRawUnsafe<Array<{ detail: string }>>(`EXPLAIN QUERY PLAN ${sql(hint)}`)).map((x) => x.detail).join(" | ");
      await db.prisma.$queryRawUnsafe(sql(hint));
      const t: number[] = [];
      for (let k = 0; k < 5; k++) {
        const t0 = performance.now();
        await db.prisma.$queryRawUnsafe(sql(hint));
        t.push(performance.now() - t0);
      }
      console.info(`[banc] GROUP BY page sur GscPageDay, ${label} : ${fmt(t)} ; plan : ${plan}`);
    }
    expect(true).toBe(true);
  }, 600_000);

  it("indicatif : PRAGMA mmap_size (3 rondes alternées sans / avec, même base, aucune assertion de durée)", async () => {
    const off: number[] = [];
    const on: number[] = [];
    for (let ronde = 0; ronde < 3; ronde++) {
      for (const [liste, size] of [[off, 0], [on, 1073741824]] as const) {
        await db.prisma.$queryRawUnsafe(`PRAGMA mmap_size = ${size}`);
        liste.push(...(await passes()).times);
      }
    }
    await db.prisma.$queryRawUnsafe("PRAGMA mmap_size = 0");
    const mean = (l: number[]) => Math.round(l.reduce((x, y) => x + y, 0) / l.length);
    console.info(
      `[banc] rapport complet (agrégat GscPageDay), 3 rondes alternées de 3 passes — mmap_size = 0 : moyenne ${mean(off)} ms (min ${Math.round(Math.min(...off))}, max ${Math.round(Math.max(...off))}) ;` +
        ` mmap_size = 1 Go : moyenne ${mean(on)} ms (min ${Math.round(Math.min(...on))}, max ${Math.round(Math.max(...on))})`,
    );
    expect(off.length + on.length).toBe(18);
  }, 600_000);

  // Index couvrants GscRow pour la lecture des requêtes des pages retenues (attachQueries). À la demande : SEO_PERF=1 SEO_PERF_COVER=1.
  // Chiffre la seule lecture « requêtes des pages du rapport » et le rapport complet avant / après CREATE INDEX (jamais ajouté au schéma).
  it.skipIf(process.env.SEO_PERF_COVER !== "1")("indicatif : index couvrants GscRow pour attachQueries", async () => {
    const { from, to } = period12m().current;
    const report = (await traffic.loadTrafficReport(SITE, period12m(), { now: NOW }))!;
    const pages = report.rows.map((x) => x.url).filter((u): u is string => !!u);
    const readQueries = async (hint: string) => {
      const t0 = performance.now();
      for (let i = 0; i < pages.length; i += 500) {
        const chunk = pages.slice(i, i + 500);
        const marks = chunk.map(() => "?").join(",");
        await db.prisma.$queryRawUnsafe(
          `SELECT page, query, SUM(clicks) AS c, SUM(impressions) AS i FROM "GscRow" ${hint} WHERE siteId = ? AND date >= ? AND date <= ? AND page IN (${marks}) GROUP BY page, query`,
          SITE, from, to, ...chunk,
        );
      }
      return performance.now() - t0;
    };
    const mesure = async (hint: string) => {
      await readQueries(hint);
      return [await readQueries(hint), await readQueries(hint), await readQueries(hint)];
    };
    const sizeMo = async () => Number((await db.prisma.$queryRawUnsafe<Array<{ s: bigint | number }>>(`SELECT page_count * page_size AS s FROM pragma_page_count(), pragma_page_size()`))[0].s) / 1e6;
    const lines: string[] = [];
    const base = await mesure("");
    const { times: reportBase } = await passes();
    lines.push(`${pages.length} pages ; base ${Math.round(await sizeMo())} Mo ; AUCUN index couvrant : requêtes ${fmt(base)}, rapport ${fmt(reportBase)}`);
    // A : (siteId, page, query, date, …) ; B : (siteId, page, date, query, …) couvre aussi la plage de dates et pourrait REMPLACER
    // l'index existant (siteId, page, date).
    for (const [nom, cols] of [["A", `"siteId","page","query","date","clicks","impressions"`], ["B", `"siteId","page","date","query","clicks","impressions"`]] as const) {
      const t0 = performance.now();
      await db.prisma.$executeRawUnsafe(`CREATE INDEX "GscRow_cover_${nom}" ON "GscRow" (${cols})`);
      const created = performance.now() - t0;
      const sql = `SELECT page, query, SUM(clicks), SUM(impressions) FROM "GscRow" INDEXED BY GscRow_cover_${nom} WHERE siteId = '${SITE}' AND date >= '${from}' AND date <= '${to}' AND page IN ('a','b') GROUP BY page, query`;
      const plan = (await db.prisma.$queryRawUnsafe<Array<{ detail: string }>>(`EXPLAIN QUERY PLAN ${sql}`)).map((x) => x.detail).join(" | ");
      const forced = await mesure(`INDEXED BY GscRow_cover_${nom}`);
      const auto = await mesure("");
      const { times: reportAuto } = await passes();
      lines.push(`index ${nom} (${cols}) : création ${Math.round(created)} ms, base ${Math.round(await sizeMo())} Mo ; requêtes forcé ${fmt(forced)}, choix du planificateur ${fmt(auto)} ; rapport ${fmt(reportAuto)} ; plan forcé : ${plan}`);
      await db.prisma.$executeRawUnsafe(`DROP INDEX "GscRow_cover_${nom}"`);
    }
    // C : l'index B REMPLACE (siteId, page, date) : aucun index de plus, l'indication INDEXED BY de l'ancien nom retombe sur le repli.
    await db.prisma.$executeRawUnsafe(`DROP INDEX "GscRow_siteId_page_date_idx"`);
    await db.prisma.$executeRawUnsafe(`CREATE INDEX "GscRow_cover_C" ON "GscRow" ("siteId","page","date","query","clicks","impressions")`);
    const autoC = await mesure("");
    const { times: reportC } = await passes();
    const repliC = await (async () => {
      await db.prisma.gscPageDay.deleteMany({ where: { siteId: SITE } });
      try {
        return fmt((await passes()).times);
      } finally {
        await db.prisma.$executeRawUnsafe(
          `INSERT INTO "GscPageDay" ("siteId","date","page","clicks","impressions","positionSum") SELECT "siteId","date","page", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions") FROM "GscRow" WHERE "siteId" = '${SITE}' GROUP BY "siteId","date","page" ORDER BY "siteId","date","page"`,
        );
      }
    })();
    lines.push(`index C = B à la place de (siteId, page, date) : base ${Math.round(await sizeMo())} Mo ; requêtes (planificateur) ${fmt(autoC)} ; rapport ${fmt(reportC)} ; repli GscRow ${repliC}`);
    await db.prisma.$executeRawUnsafe(`DROP INDEX "GscRow_cover_C"`);
    await db.prisma.$executeRawUnsafe(`CREATE INDEX "GscRow_siteId_page_date_idx" ON "GscRow" ("siteId","page","date")`);
    console.info(`[banc] index couvrants GscRow :\n  ${lines.join("\n  ")}`);
    expect(lines).toHaveLength(4);
  }, 900_000);
});
