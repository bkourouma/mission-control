import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolvePeriod } from "@/lib/seo/period";
import type { PeriodKey, ResolvedPeriod } from "@/lib/seo/types";

/**
 * Banc de volume des lectures Search Console (NON exécuté par défaut).
 *
 * Commande :
 *   SEO_PERF=1 npx vitest run src/lib/seo/gsc-queries.perf.test.ts
 * Variables facultatives :
 *   SEO_PERF_DAYS     nombre de jours de données (défaut 130 → 520 000 lignes GscRow ; 365 → 1,46 M).
 *   SEO_PERF_PER_DAY  lignes GscRow par jour (défaut 4000).
 *   SEO_PERF_KEEP     "1" : conserve la base temporaire (son chemin est affiché) pour examiner les plans d'exécution.
 *
 * Crée une base SQLite temporaire (migrations réelles), la remplit en SQL (CTE récursive, sans passer par Node), puis mesure
 * chaque lecture sur 12 mois avec comparaison (et sur 28 jours avec comparaison, la vue par défaut). Supprimée en fin de banc.
 * Les temps sont AFFICHÉS (console.info, autorisé ici seulement) ; les assertions sont celles de l'objectif : < 2 s chacune.
 */
const ENABLED = process.env.SEO_PERF === "1";
const DAYS = Number(process.env.SEO_PERF_DAYS ?? 130);
const PER_DAY = Number(process.env.SEO_PERF_PER_DAY ?? 4000);
const TODAY = "2026-10-12";
const SITE = "perf";
const LIMIT_MS = 2000;

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/gsc-queries");
const timings: Array<[string, number]> = [];

async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const t = performance.now();
  const out = await fn();
  const ms = performance.now() - t;
  timings.push([label, ms]);
  console.info(`[perf] ${label} : ${ms.toFixed(0)} ms`);
  expect(ms, label).toBeLessThan(LIMIT_MS);
  return out;
}

describe.skipIf(!ENABLED)(`banc de volume GscRow (${DAYS} jours x ${PER_DAY})`, () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "mc-gsc-perf-"));
    const url = `file:${join(dir, "perf.db").replace(/\\/g, "/")}`;
    process.env.DATABASE_URL = url;
    execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    db = await import("@/lib/db");
    q = await import("@/lib/seo/gsc-queries");
    await db.prisma.site.create({ data: { id: SITE, name: SITE, domain: "perf.com", scopeValue: "perf.com" } });

    const first = new Date(`${TODAY}T00:00:00Z`).getTime() - (DAYS - 1) * 86_400_000;
    const t0 = performance.now();
    // Par lots de 30 jours : une ligne = (jour d, rang j). Requête distincte par jour (j * 37 + d * 101) % 60000, donc unique.
    for (let d0 = 0; d0 < DAYS; d0 += 30) {
      const d1 = Math.min(DAYS, d0 + 30);
      await db.prisma.$executeRawUnsafe(`
        WITH RECURSIVE n(x) AS (SELECT ${d0 * PER_DAY} UNION ALL SELECT x + 1 FROM n WHERE x < ${d1 * PER_DAY - 1}),
        r AS (SELECT x / ${PER_DAY} AS d, x % ${PER_DAY} AS j FROM n)
        INSERT INTO "GscRow" ("siteId", "date", "query", "page", "country", "device", "clicks", "impressions", "ctr", "position")
        SELECT '${SITE}', date('${new Date(first).toISOString().slice(0, 10)}', '+' || d || ' days'),
          'requete ' || ((j * 37 + d * 101) % 60000),
          'https://perf.com/page-' || ((j * 13 + d) % 3000),
          CASE j % 5 WHEN 0 THEN 'fra' WHEN 1 THEN 'sen' WHEN 2 THEN 'cmr' ELSE 'civ' END,
          CASE j % 3 WHEN 0 THEN 'DESKTOP' WHEN 1 THEN 'MOBILE' ELSE 'TABLET' END,
          CASE WHEN j % 50 = 0 THEN 20 + (d % 9) WHEN j % 7 = 0 THEN 3 WHEN j % 3 = 0 THEN 1 ELSE 0 END,
          5 + ((j * (d + 3)) % 300),
          0.02,
          1 + ((j * 31 + d) % 400) / 10.0
        FROM r`);
    }
    // GscDay cohérent : somme des lignes par jour (ALL et par appareil).
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO "GscDay" ("siteId", "date", "device", "clicks", "impressions", "ctr", "position")
      SELECT "siteId", "date", "device", SUM("clicks"), SUM("impressions"), CAST(SUM("clicks") AS REAL) / SUM("impressions"),
        SUM("position" * "impressions") / SUM("impressions")
      FROM "GscRow" GROUP BY "siteId", "date", "device"`);
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO "GscDay" ("siteId", "date", "device", "clicks", "impressions", "ctr", "position")
      SELECT "siteId", "date", 'ALL', SUM("clicks"), SUM("impressions"), CAST(SUM("clicks") AS REAL) / SUM("impressions"),
        SUM("position" * "impressions") / SUM("impressions")
      FROM "GscRow" GROUP BY "siteId", "date"`);
    const [{ n }] = await db.prisma.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT COUNT(*) AS n FROM "GscRow"`);
    console.info(`[perf] ${n} lignes GscRow générées en ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    await db.prisma.$queryRawUnsafe(`ANALYZE`);
  }, 900_000);

  afterAll(async () => {
    await db?.prisma.$disconnect();
    if (dir && process.env.SEO_PERF_KEEP === "1") console.info(`[perf] base conservée : ${dir}`);
    else if (dir) rmSync(dir, { recursive: true, force: true });
    if (timings.length) console.info(`[perf] RÉCAPITULATIF\n${timings.map(([l, ms]) => `  ${l.padEnd(46)} ${ms.toFixed(0).padStart(6)} ms`).join("\n")}`);
  });

  const views: Array<[string, PeriodKey]> = [["12 mois + comparaison", "12m"], ["28 jours + comparaison (défaut)", "28d"]];
  for (const [name, key] of views) {
    describe(name, () => {
      const p = (): ResolvedPeriod => resolvePeriod({ key, compare: true, today: TODAY });
      const tag = (s: string) => `${key} ${s}`;

      it("getGscOverview", async () => {
        const o = await timed(tag("overview"), () => q.getGscOverview(SITE, p()));
        expect(o.hasData).toBe(true);
      }, 60_000);

      for (const dim of ["query", "page", "country", "device"] as const) {
        it(`getGscDimension ${dim}`, async () => {
          const r = await timed(tag(`dimension ${dim}`), () => q.getGscDimension(SITE, p(), dim));
          expect(r.rows.length).toBeGreaterThan(0);
          expect(r.total).toBeGreaterThanOrEqual(r.rows.length);
        }, 60_000);
      }

      it("getGscCtrByPosition", async () => {
        const pts = await timed(tag("ctr par position"), () => q.getGscCtrByPosition(SITE, p()));
        expect(pts.length).toBeGreaterThan(0);
      }, 60_000);

      for (const dim of ["query", "page"] as const) {
        it(`getGscMovers ${dim}`, async () => {
          const m = await timed(tag(`movers ${dim}`), () => q.getGscMovers(SITE, p(), dim));
          // 12 mois : la période précédente est vide dans ce jeu (historique d'un an) → vides ; 28 jours : les deux périodes ont des données.
          if (key === "28d") expect(m.gains.length + m.losses.length).toBeGreaterThan(0);
        }, 60_000);
      }
    });
  }
});
