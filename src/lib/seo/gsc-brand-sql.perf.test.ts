import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { BrandFilter } from "@/lib/seo/gsc-brand";
import { resolvePeriod } from "@/lib/seo/period";
import type { PeriodKey, ResolvedPeriod } from "@/lib/seo/types";

/**
 * Banc du COÛT du filtre de marque (NON exécuté par défaut).
 *
 *   SEO_PERF=1 npx vitest run src/lib/seo/gsc-brand-sql.perf.test.ts
 *   SEO_PERF=1 SEO_PERF_OLD=1 npx vitest run src/lib/seo/gsc-brand-sql.perf.test.ts   (ancienne forme, pour comparer)
 *
 * Variables : SEO_PERF_DAYS (défaut 75), SEO_PERF_PER_DAY (défaut 4000) → 300 000 lignes GscRow, avec leurs agrégats (GscQueryDay,
 * GscPageDay) et GscDay. Mesure getGscOverview, getGscDimension (requête, page) et getGscCtrByPosition sans filtre, puis en modes
 * « marque » et « hors marque » avec 1, 3 et 10 termes, ainsi que la part de marque et les clics de marque par page. Les temps sont
 * AFFICHÉS ; assertions : 10 termes ne coûtent pas plus de 2 fois 1 terme (+ 300 ms) et, si SEO_PERF_MAX_MS est défini, au plus ce plafond ;
 * SEO_PERF_STRICT=1 ajoute le critère « au plus SEO_PERF_RATIO (3) fois la lecture sans filtre » (les lectures sans filtre lisent des agrégats de
 * quelques ms ; la condition de marque doit lire et plier les requêtes distinctes : plancher d'environ 0,3 s pour 60 000 requêtes).
 * SEO_PERF_KEEP=1 : conserve la base (son dossier est affiché) ; SEO_PERF_REUSE=<dossier> : la réutilise sans régénérer (jamais supprimée).
 * SEO_PERF_OUT : fichier où ajouter les lignes affichées (la console de vitest peut taire les messages).
 * SEO_PERF_OLD=1 remplace brandSqlCondition par l'ANCIENNE forme (pli recalculé pour chaque terme et chaque ligne) : mesure « avant »,
 * sans assertion.
 */
const ENABLED = process.env.SEO_PERF === "1";
const OLD = process.env.SEO_PERF_OLD === "1";
const DAYS = Number(process.env.SEO_PERF_DAYS ?? 75);
const PER_DAY = Number(process.env.SEO_PERF_PER_DAY ?? 4000);
const RATIO = Number(process.env.SEO_PERF_RATIO ?? 3);
const STRICT = process.env.SEO_PERF_STRICT === "1";
/** Plafond absolu facultatif (0 = aucun) : les temps varient de 2 à 3 fois quand d'autres processus chargent la machine. */
const MAX_MS = Number(process.env.SEO_PERF_MAX_MS ?? 0);
const TODAY = "2026-10-12";
const SITE = "perfb";

// Ancienne forme (avant correction) : copie de l'ancienne gsc-brand-sql.ts, uniquement pour la mesure « avant ».
vi.mock("./gsc-brand-sql", async (importOriginal) => {
  const real = await importOriginal<typeof import("./gsc-brand-sql")>();
  if (process.env.SEO_PERF_OLD !== "1") return real;
  const { Prisma } = await import("@/generated/prisma/client");
  const { BRAND_TERM_MIN_CHARS, foldBrandText } = await import("./gsc-brand");
  const accents: Array<[string, string]> = [
    ...[..."àâäáãåÀÂÄÁÃÅ"].map((c) => [c, "a"] as [string, string]), ...[..."éèêëÉÈÊË"].map((c) => [c, "e"] as [string, string]),
    ...[..."îïíìÎÏÍÌ"].map((c) => [c, "i"] as [string, string]), ...[..."ôöóòõÔÖÓÒÕ"].map((c) => [c, "o"] as [string, string]),
    ...[..."ùûüúÙÛÜÚ"].map((c) => [c, "u"] as [string, string]), ...[..."çÇ"].map((c) => [c, "c"] as [string, string]),
    ...[..."ÿŸ"].map((c) => [c, "y"] as [string, string]), ...[..."ñÑ"].map((c) => [c, "n"] as [string, string]),
    ["œ", "oe"], ["Œ", "oe"], ["æ", "ae"], ["Æ", "ae"],
  ];
  const stripped = [" ", "-", "\u2010", "\u2013", "\u2014", "'", "\u2019", "`", ".", "_", "\t", "\n", "\r"];
  const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
  const foldExpr = (column: InstanceType<typeof Prisma.Sql>) => {
    let expr = "lower(__COL__)";
    for (const [f, t] of accents) expr = `REPLACE(${expr}, ${lit(f)}, ${lit(t)})`;
    for (const ch of stripped) expr = `REPLACE(${expr}, ${lit(ch)}, '')`;
    const [head, tail] = expr.split("__COL__");
    return Prisma.sql`${Prisma.raw(head)}${column}${Prisma.raw(tail)}`;
  };
  const brandSqlCondition = (column: InstanceType<typeof Prisma.Sql>, terms: readonly string[], mode: "brand" | "nonbrand") => {
    const folded = [...new Set(terms.map(foldBrandText).filter((f) => f.length >= BRAND_TERM_MIN_CHARS))];
    if (folded.length === 0) return mode === "brand" ? Prisma.sql`1 = 0` : Prisma.sql`1 = 1`;
    const any = Prisma.join(folded.map((f) => Prisma.sql`instr(${foldExpr(column)}, ${f}) > 0`), " OR ");
    return mode === "brand" ? Prisma.sql`(${any})` : Prisma.sql`NOT (${any})`;
  };
  return {
    ...real,
    brandSqlCondition,
    brandFilterSql: (column: InstanceType<typeof Prisma.Sql>, filter: BrandFilter | null | undefined) =>
      !filter || filter.mode === "all" ? null : brandSqlCondition(column, filter.terms, filter.mode),
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/gsc-queries");

const TERMS_ALL = ["immotopia", "alliance consultants", "café olympique", "œuvre", "marque zéro", "zzmarque3", "zzmarque4", "zzmarque5", "zzmarque6", "zzmarque7"];
const COUNTS = [1, 3, 10];

async function ms<T>(fn: () => Promise<T>): Promise<number> {
  const t = performance.now();
  await fn();
  return performance.now() - t;
}

/** Meilleur de deux passages (le premier chauffe le cache de pages) ; un seul passage avec l'ancienne forme (trop lente). */
async function best(fn: () => Promise<unknown>): Promise<number> {
  const a = await ms(fn);
  if (OLD) return a;
  const b = await ms(fn);
  return Math.min(a, b);
}

describe.skipIf(!ENABLED)(`banc du filtre de marque (${DAYS} jours x ${PER_DAY}, ${OLD ? "ANCIENNE forme" : "forme actuelle"})`, () => {
  beforeAll(async () => {
    const reuse = process.env.SEO_PERF_REUSE && existsSync(join(process.env.SEO_PERF_REUSE, "perf.db"));
    dir = reuse ? process.env.SEO_PERF_REUSE! : mkdtempSync(join(tmpdir(), "mc-brand-perf-"));
    const url = `file:${join(dir, "perf.db").replace(/\\/g, "/")}`;
    process.env.DATABASE_URL = url;
    if (!reuse) execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    db = await import("@/lib/db");
    q = await import("@/lib/seo/gsc-queries");
    const files = await db.prisma.$queryRawUnsafe<Array<{ file: string }>>(`SELECT file FROM pragma_database_list WHERE name = 'main'`);
    if (!files[0]?.file.replace(/\\/g, "/").includes(dir.replace(/\\/g, "/"))) throw new Error(`Banc branché sur une autre base que la base temporaire : ${files[0]?.file}`);
    if (reuse) return;
    await db.prisma.site.create({ data: { id: SITE, name: SITE, domain: "perfb.com", scopeValue: "perfb.com" } });
    const first = new Date(`${TODAY}T00:00:00Z`).getTime() - (DAYS - 1) * 86_400_000;
    const firstDay = new Date(first).toISOString().slice(0, 10);
    for (let d0 = 0; d0 < DAYS; d0 += 30) {
      const d1 = Math.min(DAYS, d0 + 30);
      // Environ 60 000 requêtes distinctes : une sur dix « de marque » (Immo-Topia / café olympique), environ 23 % avec des accents (réaliste en français).
      await db.prisma.$executeRawUnsafe(`
        WITH RECURSIVE n(x) AS (SELECT ${d0 * PER_DAY} UNION ALL SELECT x + 1 FROM n WHERE x < ${d1 * PER_DAY - 1}),
        r AS (SELECT x / ${PER_DAY} AS d, x % ${PER_DAY} AS j FROM n),
        k AS (SELECT d, j, (j * 37 + d * 101) % 60000 AS v FROM r)
        INSERT INTO "GscRow" ("siteId", "date", "query", "page", "country", "device", "clicks", "impressions", "ctr", "position")
        SELECT '${SITE}', date('${firstDay}', '+' || d || ' days'),
          CASE v % 10 WHEN 0 THEN 'Immo-Topia avis ' || v WHEN 1 THEN 'café olympique ' || v ELSE CASE WHEN v % 7 = 0 THEN 'requête spécifique ' ELSE 'requete specifique ' END || v END,
          'https://perfb.com/page-' || ((j * 13 + d) % 3000),
          CASE j % 5 WHEN 0 THEN 'fra' WHEN 1 THEN 'sen' WHEN 2 THEN 'cmr' ELSE 'civ' END,
          CASE j % 3 WHEN 0 THEN 'DESKTOP' WHEN 1 THEN 'MOBILE' ELSE 'TABLET' END,
          CASE WHEN j % 50 = 0 THEN 20 + (d % 9) WHEN j % 7 = 0 THEN 3 WHEN j % 3 = 0 THEN 1 ELSE 0 END,
          5 + ((j * (d + 3)) % 300), 0.02, 1 + ((j * 31 + d) % 400) / 10.0
        FROM k`);
    }
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO "GscDay" ("siteId", "date", "device", "clicks", "impressions", "ctr", "position")
      SELECT "siteId", "date", 'ALL', SUM("clicks"), SUM("impressions"), CAST(SUM("clicks") AS REAL) / SUM("impressions"), SUM("position" * "impressions") / SUM("impressions")
      FROM "GscRow" GROUP BY "siteId", "date"`);
    for (const [table, key] of [["GscQueryDay", "query"], ["GscPageDay", "page"]]) {
      await db.prisma.$executeRawUnsafe(`INSERT INTO "${table}" ("siteId", "date", "${key}", "clicks", "impressions", "positionSum")
        SELECT "siteId", "date", "${key}", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
        FROM "GscRow" WHERE "siteId" = '${SITE}' GROUP BY "date", "${key}" ORDER BY "date", "${key}"`);
    }
    await db.prisma.$queryRawUnsafe(`ANALYZE`);
    const [{ n }] = await db.prisma.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT COUNT(*) AS n FROM "GscRow"`);
    console.info(`[perf-marque] ${n} lignes GscRow, ${OLD ? "ANCIENNE forme" : "forme actuelle"}`);
  }, 1_800_000);

  afterAll(async () => {
    await db?.prisma.$disconnect();
    if (dir && !process.env.SEO_PERF_REUSE && process.env.SEO_PERF_KEEP !== "1") rmSync(dir, { recursive: true, force: true });
    else if (dir) console.log(`[perf-marque] base conservée : ${dir}`);
  }, 60_000);

  // Ancienne forme : seule la vue 28 jours est mesurée (l'historique entier de 75 jours est presque aussi grand).
  const views: Array<[string, PeriodKey]> = OLD ? [["28 jours + comparaison", "28d"]] : [["28 jours + comparaison", "28d"], ["tout l'historique", "all"]];
  for (const [name, key] of views) {
    it(`coût du filtre, ${name}`, async () => {
      const period: ResolvedPeriod = resolvePeriod({ key, compare: key !== "all", today: TODAY });
      const reads: Array<[string, (brand: BrandFilter | null) => Promise<unknown>]> = [
        ["overview", (brand) => q.getGscOverview(SITE, period, { brand })],
        ["dimension query", (brand) => q.getGscDimension(SITE, period, "query", { brand })],
        ["dimension page", (brand) => q.getGscDimension(SITE, period, "page", { brand })],
        ["ctr par position", (brand) => q.getGscCtrByPosition(SITE, period, { brand })],
      ];
      const lines: string[] = [];
      const failures: string[] = [];
      for (const [label, read] of reads) {
        const base = await best(() => read(null));
        let line = `${label.padEnd(18)} sans filtre ${base.toFixed(0).padStart(6)} ms`;
        for (const mode of ["brand", "nonbrand"] as const) {
          let oneTerm = 0;
          for (const n of COUNTS) {
            const t = await best(() => read({ mode, terms: TERMS_ALL.slice(0, n) }));
            if (n === 1) oneTerm = t;
            line += ` | ${n}t ${mode === "brand" ? "marque" : "hors"} ${t.toFixed(0)} ms (x${(t / base).toFixed(1)})`;
            if (n === 10) {
              // Défaut corrigé : le coût ne doit plus croître avec le nombre de termes (pli calculé une fois par requête distincte).
              if (t > oneTerm * 2 + 300) failures.push(`${label} ${mode} : 10 termes ${t.toFixed(0)} ms contre 1 terme ${oneTerm.toFixed(0)} ms`);
              if (MAX_MS > 0 && t > MAX_MS) failures.push(`${label} ${mode} 10 termes : ${t.toFixed(0)} ms (> ${MAX_MS} ms)`);
              // Critère strict « au plus 3 fois la lecture sans filtre » : indicatif par défaut (les lectures sans filtre lisent des agrégats
              // de quelques ms ; la condition de marque lit et plie les requêtes distinctes, coût plancher d'environ 0,3 s sur 60 000 requêtes).
              if (STRICT && t / base > RATIO) failures.push(`${label} ${mode} 10 termes : x${(t / base).toFixed(1)}`);
            }
          }
        }
        lines.push(line);
      }
      // Part de la marque (total « Tout » déjà lu) et clics de marque par page.
      const overview = await q.getGscOverview(SITE, period);
      const pages = (await q.getGscDimension(SITE, period, "page", { limit: 50 })).rows.map((r) => r.key);
      for (const n of COUNTS) {
        const share = await best(() => q.getGscBrandShare(SITE, period, TERMS_ALL.slice(0, n), overview.totals.clicks));
        const pageClicks = await best(() => q.getGscPageBrandClicks(SITE, period, TERMS_ALL.slice(0, n), pages));
        lines.push(`part de marque / clics par page, ${n} terme(s) : ${share.toFixed(0)} ms / ${pageClicks.toFixed(0)} ms`);
      }
      const report = `[perf-marque] ${OLD ? "AVANT" : "APRES"} ${name}\n${lines.join("\n")}\n`;
      console.log(report);
      if (process.env.SEO_PERF_OUT) appendFileSync(process.env.SEO_PERF_OUT, report);
      if (!OLD) expect(failures, failures.join("; ")).toEqual([]);
    }, 3_600_000);
  }
});
