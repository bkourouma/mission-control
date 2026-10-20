/**
 * Banc d'essai de performance de l'écran « Trafic » : 1 000 000 de lignes GscRow, 12 mois AVEC comparaison.
 *
 * Exécuté SEULEMENT à la demande (il remplit une base temporaire de plusieurs centaines de Mo) :
 *   SEO_PERF=1 npx vitest run src/lib/seo/traffic.bench
 * Sans cette variable, le fichier est ignoré. Objectif : `loadTrafficReport` en moins de 2 s (assertion). Compter ~2 minutes
 * pour remplir la base (20 000 pages, 97 requêtes, 24 mois, dont 12 courants et 12 précédents).
 * Un second essai, INDICATIF (sans assertion), relève le temps avec `PRAGMA mmap_size` pour chiffrer l'effet de la lecture mappée.
 * La base temporaire (migrations réelles) est supprimée à la fin.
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
const ROWS = 1_000_000;
const PAGES = 20_000;
const QUERIES = 97;
const DAYS = 730; // 24 mois : 12 courants + 12 précédents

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
    // (jour, requête, page) distincts tant que i < ppcm(730, 97, 20000) ≈ 141 M. Une page sur 10 existe aussi sous une 2e adresse
    // (sans www) : cas des clés partagées entre plusieurs adresses brutes.
    await db.prisma.$executeRawUnsafe(
      `INSERT INTO "GscRow" ("siteId","date","query","page","country","device","clicks","impressions","ctr","position")
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS})
       SELECT '${SITE}', date('2024-10-19', '+' || (i % ${DAYS}) || ' day'), 'requête ' || (i % ${QUERIES}),
              CASE WHEN (i % ${PAGES}) % 10 = 0 AND i % 3 = 0 THEN 'https://exemple.com/Page-' || (i % ${PAGES})
                   ELSE 'https://www.exemple.com/page-' || (i % ${PAGES}) || '/' END,
              'civ', 'MOBILE', i % 5, 10 + i % 50, (i % 5) * 1.0 / (10 + i % 50), 1 + (i % 30)
       FROM n`,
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
  }, 600_000);

  afterAll(async () => {
    await db?.prisma.$disconnect();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("loadTrafficReport en moins de 2 s", async () => {
    const count = await db.prisma.gscRow.count({ where: { siteId: SITE } });
    expect(count).toBe(ROWS);
    const period = resolvePeriod({ key: "12m", compare: true, today: "2026-10-20", lagDays: 2 });
    // un tour de chauffe (ouverture de la base, plans préparés), puis la mesure : la meilleure et la moyenne de 3 passes
    await traffic.loadTrafficReport(SITE, period, { now: NOW });
    const times: number[] = [];
    let report = null;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      report = await traffic.loadTrafficReport(SITE, period, { now: NOW });
      times.push(performance.now() - t0);
    }
    const r = report!;
    const mean = times.reduce((s, t) => s + t, 0) / times.length;
    console.info(
      `[banc] ${count} lignes GscRow, 12 mois avec comparaison : passes ${times.map((t) => `${Math.round(t)} ms`).join(", ")}` +
        ` (moyenne ${Math.round(mean)} ms), ${r.totalPages} pages, ${r.rows.length} lignes renvoyées`,
    );
    expect(r.totalPages).toBeGreaterThan(0);
    expect(r.rows[0].topQueries.length).toBeGreaterThan(0);
    expect(Math.max(...times)).toBeLessThan(2000);
  }, 600_000);

  it("indicatif : même mesure avec PRAGMA mmap_size (aucune assertion de durée)", async () => {
    await db.prisma.$queryRawUnsafe("PRAGMA mmap_size = 1073741824");
    const period = resolvePeriod({ key: "12m", compare: true, today: "2026-10-20", lagDays: 2 });
    await traffic.loadTrafficReport(SITE, period, { now: NOW });
    const times: number[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      await traffic.loadTrafficReport(SITE, period, { now: NOW });
      times.push(performance.now() - t0);
    }
    console.info(`[banc] avec mmap_size : passes ${times.map((t) => `${Math.round(t)} ms`).join(", ")}`);
    expect(times.every((t) => t > 0)).toBe(true);
  }, 600_000);
});
