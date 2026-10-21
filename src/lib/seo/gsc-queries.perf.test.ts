import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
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
 *   SEO_PERF_REUSE    dossier d'une base conservée (SEO_PERF_KEEP) : réutilisée telle quelle, sans régénérer (gain de plusieurs minutes).
 *   SEO_PERF_COVER    index couvrants supplémentaires à essayer dans la base du banc (liste séparée par des virgules). ATTENTION : agg et date
 *                     existent déjà dans le schéma (migrations seo_agregats et seo_agregats_index_ctr), seuls row et rowc sont des essais :
 *                     row = GscRow (siteId, page, query, date, clicks, impressions, position) ; rowc = GscRow (siteId, page, date, query, …) ;
 *                     date = GscRow (siteId, date, position, clicks, impressions) ; agg = GscQueryDay et GscPageDay
 *                     (siteId, clé, date, clicks, impressions, positionSum). Sans valeur, ils sont supprimés.
 *   SEO_PERF_SCOPE    "1" : ajoute un site à portée restreinte (SUBFOLDER, un tiers des pages dans « /blog/ ») et mesure ses lectures.
 *   SEO_PERF_OUT      fichier où ajouter une ligne « libellé<TAB>ms » par mesure (la console de vitest peut taire console.info).
 *   SEO_PERF_AGG_ORDER "0" : agrégats construits par `rebuildGscAggregates` tel quel (rangés par clé) au lieu de l'ordre par jour.
 *   SEO_PERF_MAX_MS   seuil des assertions sur 12 mois (défaut 2000 ms) ; la vue 28 jours est tenue à la moitié (1 s). Alias : SEO_PERF_LIMIT_MS.
 *                     Machine chargée par d'autres processus : les temps montent de 30 à 80 %, relever le seuil ou relancer au calme.
 *
 * Crée une base SQLite temporaire (migrations réelles), la remplit en SQL (CTE récursive, sans passer par Node) : GscRow, GscDay,
 * puis les trois agrégats par jour (GscQueryDay, GscPageDay, GscCountryDay) via `rebuildGscAggregates`.
 * Mesure chaque lecture sur 12 mois avec comparaison et sur 28 jours avec comparaison (la vue par défaut), puis, EN DERNIER, les
 * lectures de repli (agrégats vidés → lecture de GscRow comme avant les agrégats).
 * Supprimée en fin de banc, SAUF si SEO_PERF_KEEP=1 ou si SEO_PERF_REUSE est défini : un dossier fourni par SEO_PERF_REUSE n'est JAMAIS supprimé
 * (c'est la base de quelqu'un, longue à régénérer). Les temps sont AFFICHÉS (console.info, autorisé ici seulement) ; les assertions sont celles de
 * l'objectif : < 2 s sur 12 mois avec comparaison, < 1 s sur 28 jours avec comparaison, pour la propriété entière lue par les agrégats.
 * Les séries « repli sur GscRow » et « portée restreinte » sont INDICATIVES (aucune assertion de durée) : elles lisent GscRow, plus lente.
 *
 * Mesures de référence (1,46 M de lignes, mesures au repos puis machine chargée (+30 à 80 %) ; avant = code d'origine, après = agrégats ordonnés par jour +
 * index couvrants) : requêtes 12 mois 2,5 s → 1,1 s ; pages 3,0 s → 0,8 s ; pays 1,9 s → 6 ms ; CTR par position 1,75 s → 1,5 s (index
 * couvrant par date) ; 28 jours : toutes les lectures sous 0,8 s. Voir docs/ARCHITECTURE.md, section « Module SEO ».
 */
const ENABLED = process.env.SEO_PERF === "1";
const DAYS = Number(process.env.SEO_PERF_DAYS ?? 130);
const PER_DAY = Number(process.env.SEO_PERF_PER_DAY ?? 4000);
const TODAY = "2026-10-12";
const SITE = "perf";
const SCOPED = "perfscope";
const LIMIT_MS = Number(process.env.SEO_PERF_MAX_MS ?? process.env.SEO_PERF_LIMIT_MS ?? 2000);
const COVER = (process.env.SEO_PERF_COVER ?? "").split(",").filter(Boolean);
const WITH_SCOPE = process.env.SEO_PERF_SCOPE === "1";
const REUSE = process.env.SEO_PERF_REUSE;

let dir: string;
let db: typeof import("@/lib/db");
let q: typeof import("@/lib/seo/gsc-queries");
let rebuildGscAggregates: typeof import("@/lib/seo/gsc-aggregates").rebuildGscAggregates;
const timings: Array<[string, number]> = [];

/** Le dossier de la base peut-il être supprimé en fin de banc ? Jamais si SEO_PERF_REUSE est défini ou si SEO_PERF_KEEP=1. */
export function mayDeleteDir(env: Record<string, string | undefined> = process.env): boolean {
  return !env.SEO_PERF_REUSE && env.SEO_PERF_KEEP !== "1";
}

async function timed<T>(label: string, fn: () => Promise<T>, limit = LIMIT_MS): Promise<T> {
  const t = performance.now();
  const out = await fn();
  const ms = performance.now() - t;
  timings.push([label, ms]);
  console.info(`[perf] ${label} : ${ms.toFixed(0)} ms`);
  if (process.env.SEO_PERF_OUT) appendFileSync(process.env.SEO_PERF_OUT, `${label}	${ms.toFixed(0)}
`);
  expect(ms, label).toBeLessThan(limit);
  return out;
}

describe.skipIf(!ENABLED)(`banc de volume GscRow (${DAYS} jours x ${PER_DAY})`, () => {
  /**
   * Construit les trois agrégats d'un site. Par défaut : INSERT … SELECT … ORDER BY date, clé, donc des lignes rangées PAR JOUR
   * (comme celles de l'import quotidien) : une plage de dates se lit alors presque séquentiellement. SEO_PERF_AGG_ORDER=0 :
   * `rebuildGscAggregates` tel quel (GROUP BY date, clé sans ORDER BY : SQLite range alors les lignes par CLÉ, et les lectures
   * par plage de dates sont environ 4 à 5 fois plus lentes) pour mesurer cet écart.
   */
  async function buildAggregates(site: string) {
    if (process.env.SEO_PERF_AGG_ORDER === "0") {
      await rebuildGscAggregates(site);
      return;
    }
    for (const [table, key] of [["GscQueryDay", "query"], ["GscPageDay", "page"], ["GscCountryDay", "country"]]) {
      await db.prisma.$executeRawUnsafe(`DELETE FROM "${table}" WHERE "siteId" = '${site}'`);
      await db.prisma.$executeRawUnsafe(`INSERT INTO "${table}" ("siteId", "date", "${key}", "clicks", "impressions", "positionSum")
        SELECT "siteId", "date", "${key}", SUM("clicks"), SUM("impressions"), SUM("position" * "impressions")
        FROM "GscRow" WHERE "siteId" = '${site}' GROUP BY "date", "${key}" ORDER BY "date", "${key}"`);
    }
  }

  /** Génère GscRow et GscDay en SQL pur, puis les agrégats. */
  async function generate() {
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
    // Agrégats par jour : même définition que la migration (positionSum = Σ position × impressions).
    const ta = performance.now();
    await buildAggregates(SITE);
    console.info(`[perf] agrégats construits en ${((performance.now() - ta) / 1000).toFixed(1)} s`);
  }

  /** Second site, mêmes lignes, un tiers des pages sous « /blog/ » et le reste sous « /autre/ » ; portée SUBFOLDER « perf.com/blog ». */
  async function generateScoped() {
    const exists = await db.prisma.site.findUnique({ where: { id: SCOPED } });
    if (exists) return;
    await db.prisma.site.create({ data: { id: SCOPED, name: SCOPED, domain: "perf.com", scope: "SUBFOLDER", scopeValue: "perf.com/blog" } });
    const t = performance.now();
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO "GscRow" ("siteId", "date", "query", "page", "country", "device", "clicks", "impressions", "ctr", "position")
      SELECT '${SCOPED}', "date", "query",
        CASE WHEN CAST(substr("page", 22) AS INTEGER) % 3 = 0 THEN 'https://perf.com/blog/' ELSE 'https://perf.com/autre/' END || substr("page", 17),
        "country", "device", "clicks", "impressions", "ctr", "position"
      FROM "GscRow" WHERE "siteId" = '${SITE}'`);
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO "GscDay" ("siteId", "date", "device", "clicks", "impressions", "ctr", "position")
      SELECT '${SCOPED}', "date", "device", "clicks", "impressions", "ctr", "position" FROM "GscDay" WHERE "siteId" = '${SITE}'`);
    await buildAggregates(SCOPED);
    console.info(`[perf] site à portée restreinte construit en ${((performance.now() - t) / 1000).toFixed(1)} s`);
  }

  beforeAll(async () => {
    const reuse = REUSE && existsSync(join(REUSE, "perf.db"));
    dir = reuse ? REUSE! : mkdtempSync(join(tmpdir(), "mc-gsc-perf-"));
    const url = `file:${join(dir, "perf.db").replace(/\\/g, "/")}`;
    process.env.DATABASE_URL = url;
    if (!reuse) execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    db = await import("@/lib/db");
    // Imports dynamiques APRÈS DATABASE_URL : un import statique de `@/lib/db` (même indirect) se brancherait sur la base par défaut.
    q = await import("@/lib/seo/gsc-queries");
    ({ rebuildGscAggregates } = await import("@/lib/seo/gsc-aggregates"));
    // Garde-fou : on ne travaille QUE sur la base temporaire du banc.
    const files = await db.prisma.$queryRawUnsafe<Array<{ file: string }>>(`SELECT file FROM pragma_database_list WHERE name = 'main'`);
    if (!files[0]?.file.replace(/\\/g, "/").endsWith("/perf.db") || !files[0].file.replace(/\\/g, "/").includes(dir.replace(/\\/g, "/"))) throw new Error(`Banc branché sur une autre base que la base temporaire : ${files[0]?.file}`);
    if (!reuse) await generate();
    else {
      // Une exécution précédente a vidé les agrégats (section « repli ») : on les reconstruit.
      if (process.env.SEO_PERF_REBUILD === "1" || !(await db.prisma.gscQueryDay.findFirst({ where: { siteId: SITE } }))) await buildAggregates(SITE);
    }
    if (WITH_SCOPE) await generateScoped();
    // Index couvrants à l'essai (liste séparée par des virgules), tous supprimés s'ils ne sont pas demandés.
    const covers: Record<string, string> = {
      perf_cover: `CREATE INDEX "perf_cover" ON "GscRow" ("siteId", "page", "query", "date", "clicks", "impressions", "position")`,
      perf_cover_c: `CREATE INDEX "perf_cover_c" ON "GscRow" ("siteId", "page", "date", "query", "clicks", "impressions", "position")`,
      perf_cover_date: `CREATE INDEX "perf_cover_date" ON "GscRow" ("siteId", "date", "position", "clicks", "impressions")`,
      perf_cover_q: `CREATE INDEX "perf_cover_q" ON "GscQueryDay" ("siteId", "query", "date", "clicks", "impressions", "positionSum")`,
      perf_cover_p: `CREATE INDEX "perf_cover_p" ON "GscPageDay" ("siteId", "page", "date", "clicks", "impressions", "positionSum")`,
    };
    const wanted: Record<string, string[]> = { row: ["perf_cover"], rowc: ["perf_cover_c"], date: ["perf_cover_date"], agg: ["perf_cover_q", "perf_cover_p"] };
    const active = new Set(COVER.flatMap((c) => wanted[c] ?? []));
    for (const [name, ddl] of Object.entries(covers)) {
      await db.prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "${name}"`);
      if (!active.has(name)) continue;
      const t = performance.now();
      await db.prisma.$executeRawUnsafe(ddl);
      console.info(`[perf] index ${name} créé en ${((performance.now() - t) / 1000).toFixed(1)} s`);
    }
    await db.prisma.$queryRawUnsafe(`ANALYZE`);
  }, 3_600_000);

  afterAll(async () => {
    // Base conservée : on rétablit les agrégats que la section « repli » a vidés, pour qu'elle serve à nouveau telle quelle.
    if (process.env.SEO_PERF_KEEP === "1" && db && !(await db.prisma.gscQueryDay.findFirst({ where: { siteId: SITE } }))) await buildAggregates(SITE);
    await db?.prisma.$disconnect();
    // RÈGLE : avec SEO_PERF_REUSE (même si le dossier n'existait pas encore) ou SEO_PERF_KEEP=1, on ne supprime JAMAIS le dossier de la base.
    // Seule une base temporaire créée par ce banc, sans demande de conservation, est supprimée.
    if (dir && !mayDeleteDir()) console.info(`[perf] base conservée : ${dir}`);
    else if (dir) rmSync(dir, { recursive: true, force: true });
    if (timings.length) console.info(`[perf] RÉCAPITULATIF${COVER.length ? ` (index ${COVER.join("+")})` : ""}\n${timings.map(([l, ms]) => `  ${l.padEnd(52)} ${ms.toFixed(0).padStart(6)} ms`).join("\n")}`);
  }, 900_000);

  const views: Array<[string, PeriodKey]> = [["12 mois + comparaison", "12m"], ["28 jours + comparaison (défaut)", "28d"]];
  /** Seuil par vue : 2 s sur 12 mois, la moitié (1 s) sur 28 jours. */
  const limitOf = (key: PeriodKey) => (key === "28d" ? LIMIT_MS / 2 : LIMIT_MS);

  /** Toutes les lectures pour un site ; `prefix` distingue les séries dans le récapitulatif. */
  function suite(site: string, prefix: string, key: PeriodKey) {
    const p = (): ResolvedPeriod => resolvePeriod({ key, compare: true, today: TODAY });
    const tag = (s: string) => `${prefix}${key} ${s}`;
    // Séries « repli sur GscRow » et « portée restreinte » : INDICATIVES (lecture de GscRow, plus lente par nature, voir l'en-tête) ;
    // seule la série de la propriété entière sur agrégats porte l'assertion de l'objectif.
    const limit = prefix === "" ? limitOf(key) : Number.POSITIVE_INFINITY;

    it("getGscOverview", async () => {
      const o = await timed(tag("overview"), () => q.getGscOverview(site, p()), limit);
      expect(o.hasData).toBe(true);
    }, 120_000);

    for (const dim of ["query", "page", "country", "device"] as const) {
      it(`getGscDimension ${dim}`, async () => {
        const r = await timed(tag(`dimension ${dim}`), () => q.getGscDimension(site, p(), dim), limit);
        expect(r.rows.length).toBeGreaterThan(0);
        expect(r.total).toBeGreaterThanOrEqual(r.rows.length);
      }, 120_000);
    }

    it("getGscCtrByPosition", async () => {
      const pts = await timed(tag("ctr par position"), () => q.getGscCtrByPosition(site, p()), limit);
      expect(pts.length).toBeGreaterThan(0);
    }, 120_000);

    for (const dim of ["query", "page"] as const) {
      it(`getGscMovers ${dim}`, async () => {
        const m = await timed(tag(`movers ${dim}`), () => q.getGscMovers(site, p(), dim), limit);
        // 12 mois : la période précédente est vide dans ce jeu (historique d'un an) → vides ; 28 jours : les deux périodes ont des données.
        if (key === "28d") expect(m.gains.length + m.losses.length).toBeGreaterThan(0);
      }, 120_000);
    }
  }

  for (const [name, key] of views) describe(name, () => suite(SITE, "", key));

  describe.skipIf(!WITH_SCOPE)("site à portée restreinte (SUBFOLDER)", () => {
    for (const [name, key] of views) describe(name, () => suite(SCOPED, "portée ", key));
  });

  // EN DERNIER : vide les agrégats du site pour mesurer le repli (lecture de GscRow comme avant les agrégats).
  describe("repli sur GscRow (agrégats absents)", () => {
    beforeAll(async () => {
      await db.prisma.$executeRawUnsafe(`DELETE FROM "GscQueryDay" WHERE "siteId" = '${SITE}'`);
      await db.prisma.$executeRawUnsafe(`DELETE FROM "GscPageDay" WHERE "siteId" = '${SITE}'`);
      await db.prisma.$executeRawUnsafe(`DELETE FROM "GscCountryDay" WHERE "siteId" = '${SITE}'`);
    }, 600_000);
    for (const [name, key] of views) describe(name, () => suite(SITE, "repli ", key));
  });
});

// Toujours exécuté (aucune base) : la règle de suppression du dossier du banc.
describe("banc de volume : suppression du dossier", () => {
  it("ne supprime jamais un dossier réutilisé ou conservé", () => {
    expect(mayDeleteDir({})).toBe(true);
    expect(mayDeleteDir({ SEO_PERF_REUSE: "C:/bases/perf" })).toBe(false);
    expect(mayDeleteDir({ SEO_PERF_REUSE: "C:/bases/perf", SEO_PERF_KEEP: "1" })).toBe(false);
    expect(mayDeleteDir({ SEO_PERF_KEEP: "1" })).toBe(false);
  });
});
