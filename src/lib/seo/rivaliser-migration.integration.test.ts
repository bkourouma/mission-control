import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_rivaliser_fondations » (lot 0 du chantier « seo-rivaliser », contrat docs/seo/CONTRAT-DONNEES-2026-12-05.md)
 * contre de VRAIES bases SQLite temporaires : caractère strictement additif, absence de dérive, valeurs par défaut, unicités,
 * cascades, et application sur une base déjà remplie sans toucher une ligne.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "seo_rivaliser_fondations";
const NOUVELLES_TABLES = [
  "SeoAiReferralDay",
  "SeoAiVisibilitySchedule",
  "SeoBotVisitDay",
  "SeoChartAnnotation",
  "SeoCompetitorPage",
  "SeoCompetitorSnapshot",
  "SeoCtrCurve",
  "SeoDisavow",
  "SeoIndexNowSubmission",
  "SeoPaaQuestion",
  "SeoWebVitalDay",
];
/** Colonnes ajoutées aux tables existantes : [table, colonne, NOT NULL, défaut SQLite]. */
const NOUVELLES_COLONNES: [string, string, number, string | null][] = [
  ["AuditPage", "simhash", 0, null],
  ["AuditPage", "securityHeaders", 0, null],
  ["AuditPage", "imagesLegacyFormat", 0, null],
  ["AuditPage", "imagesWithoutSize", 0, null],
  ["SiteAudit", "optimizationScore", 0, null],
  ["Site", "brandTerms", 0, null],
  ["Site", "indexNowKey", 0, null],
  ["Site", "webVitalsKey", 0, null],
  ["SiteCompetitor", "sitemapUrl", 0, null],
  ["SiteCompetitor", "sitemapCheckedAt", 0, null],
  ["SiteCompetitor", "sitemapStatus", 0, null],
  ["SeoWritingDocument", "authorName", 0, null],
  ["SeoWritingDocument", "authorBio", 0, null],
  ["SeoWritingDocument", "sources", 0, null],
  ["SeoWritingDocument", "slug", 0, null],
  ["SeoWritingDocument", "structuredData", 0, null],
  ["SeoWritingDocument", "seoTitle", 0, null],
  ["SeoWritingDocument", "metaDescription", 0, null],
  ["SeoWritingProfile", "authorName", 0, null],
  ["SeoWritingProfile", "authorBio", 0, null],
  ["SeoAiPrompt", "persona", 0, null],
  ["SeoAiVisibilityResult", "sentiment", 0, null],
  ["SeoAiVisibilityResult", "brandRank", 0, null],
  ["SeoSiteAlertSettings", "emailEnabled", 1, "false"],
  ["SeoSiteAlertSettings", "emailTo", 0, null],
  ["SeoIdea", "opportunityScore", 0, null],
];
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TS = "2026-12-05T00:00:00.000+00:00";

function dossierMigration(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM_MIGRATION));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

/** Le SQL de la migration sans ses lignes de commentaire. */
function codeMigration(): string {
  return readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8")
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");
}

function inserer(bdd: Database.Database, table: string, ligne: Record<string, string | number | null>): void {
  const cols = Object.keys(ligne);
  bdd
    .prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`)
    .run(...Object.values(ligne));
}

function compter(bdd: Database.Database, table: string, ou = "1 = 1"): number {
  return (bdd.prepare(`SELECT count(*) n FROM "${table}" WHERE ${ou}`).get() as { n: number }).n;
}

function lire(bdd: Database.Database, table: string, ou: string): Record<string, unknown> {
  return bdd.prepare(`SELECT * FROM "${table}" WHERE ${ou}`).get() as Record<string, unknown>;
}

const colonnes = (bdd: Database.Database, table: string) =>
  bdd.pragma(`table_info("${table}")`) as { name: string; notnull: number; dflt_value: string | null }[];

function creerSite(bdd: Database.Database, id: string): void {
  inserer(bdd, "Site", { id, name: id, domain: id + ".com", scopeValue: id + ".com", language: "fr", updatedAt: TS });
}

/** Une ligne minimale dans chaque nouvelle table rattachée au site. */
function remplirSite(bdd: Database.Database, s: string): void {
  inserer(bdd, "SeoChartAnnotation", { id: s + "-an", siteId: s, date: "2026-12-01", type: "deploy", label: "Mise en ligne" });
  inserer(bdd, "SeoPaaQuestion", { siteId: s, keyword: "audit seo", question: "Combien coûte un audit ?" });
  inserer(bdd, "SeoCtrCurve", { siteId: s, device: "all", points: "[]" });
  inserer(bdd, "SeoCompetitorSnapshot", { siteId: s, domain: "rival.com", month: "2026-11" });
  inserer(bdd, "SeoCompetitorPage", { siteId: s, domain: "rival.com", url: "https://rival.com/a" });
  inserer(bdd, "SeoDisavow", { id: s + "-dv", siteId: s, type: "domain", value: "spam.com" });
  inserer(bdd, "SeoAiVisibilitySchedule", { id: s + "-pl", siteId: s, updatedAt: TS });
  inserer(bdd, "SeoBotVisitDay", { siteId: s, day: "2026-12-01", bot: "GPTBot", path: "/", status: 200 });
  inserer(bdd, "SeoAiReferralDay", { siteId: s, day: "2026-12-01", source: "chatgpt" });
  inserer(bdd, "SeoIndexNowSubmission", { siteId: s, urlCount: 1 });
  inserer(bdd, "SeoWebVitalDay", { siteId: s, day: "2026-12-01", path: "/", device: "mobile", metric: "LCP", p75: 2500 });
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-rivalisermig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est strictement additive", () => {
  it("trie après la dernière migration antérieure", () => {
    expect(dossierMigration() > "20261130090000_superviseur_centre").toBe(true);
  });

  it("ne contient ni DROP, ni PRAGMA, ni RENAME, ni recopie de table, ni écriture de données", () => {
    const code = codeMigration();
    expect(code).not.toMatch(/\b(DROP|PRAGMA|RENAME)\b/i);
    expect(code).not.toMatch(/new_\w+/); // signature d'une table recréée par Prisma (« RedefineTables »)
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });

  it("crée exactement les nouvelles tables, et ses index ne portent que sur elles ou sur une colonne nouvelle", () => {
    const code = codeMigration();
    expect([...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!).sort()).toEqual(NOUVELLES_TABLES);
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "(\w+)" ON "(\w+)"\(([^)]*)\)/g)];
    expect(indexes).toHaveLength(17);
    for (const [, nom, table, cols] of indexes) {
      if (NOUVELLES_TABLES.includes(table!)) continue;
      // seule exception : l'unicité de la nouvelle colonne Site.webVitalsKey
      expect([nom, table, cols]).toEqual(["Site_webVitalsKey_key", "Site", '"webVitalsKey"']);
    }
  });

  it("chaque ALTER TABLE ajoute une colonne facultative ou à défaut constant, et rien d'autre", () => {
    const alters = codeMigration()
      .split("\n")
      .filter((l) => /\bALTER\b/i.test(l));
    expect(alters).toHaveLength(NOUVELLES_COLONNES.length);
    for (const l of alters) {
      expect(l).toMatch(/^ALTER TABLE "\w+" ADD COLUMN "\w+" (TEXT|INTEGER|REAL|DATETIME|BOOLEAN)( NOT NULL DEFAULT (false|true|\d+|'[^']*'))?;$/);
      expect(l).not.toMatch(/REFERENCES|UNIQUE|PRIMARY/i);
    }
  });
});

describe("base neuve : migrate deploy + SQL direct", () => {
  let url: string;
  let bdd: Database.Database;

  beforeAll(() => {
    const fichier = join(dir, "neuve.db");
    url = toUrl(fichier);
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    bdd = new Database(fichier);
    bdd.pragma("foreign_keys = ON");
  }, 90_000);

  afterAll(() => {
    bdd?.close();
  });

  it("l'état des migrations ne dérive pas de schema.prisma", () => {
    const sortie = execFileSync(
      process.execPath,
      [PRISMA_CLI, "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--exit-code"],
      { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
    ).toString();
    expect(sortie).toContain("No difference detected");
  }, 90_000);

  it("ajoute les colonnes attendues aux tables existantes", () => {
    for (const [table, col, notnull, dflt] of NOUVELLES_COLONNES) {
      expect(colonnes(bdd, table).find((c) => c.name === col), `${table}.${col}`).toMatchObject({ notnull, dflt_value: dflt });
    }
  });

  it("applique les valeurs par défaut des nouvelles tables", () => {
    creerSite(bdd, "def");
    remplirSite(bdd, "def");
    expect(lire(bdd, "SeoChartAnnotation", `"id" = 'def-an'`)).toMatchObject({ source: "manual", url: null });
    expect(lire(bdd, "SeoPaaQuestion", `"siteId" = 'def'`)).toMatchObject({ seenCount: 1, keywordId: null, locationCode: null, languageCode: null });
    expect(lire(bdd, "SeoCtrCurve", `"siteId" = 'def'`)).toMatchObject({ sampleImpressions: 0 });
    expect(lire(bdd, "SeoCompetitorSnapshot", `"siteId" = 'def'`)).toMatchObject({ organicTraffic: null, keywordsCount: null, top3: null, top10: null, authority: null, referringDomains: null });
    expect(lire(bdd, "SeoAiVisibilitySchedule", `"siteId" = 'def'`)).toMatchObject({ frequency: "none", day: 1, maxCostUsd: null, lastRunAt: null, nextRunAt: null });
    expect(lire(bdd, "SeoBotVisitDay", `"siteId" = 'def'`)).toMatchObject({ hits: 0 });
    expect(lire(bdd, "SeoAiReferralDay", `"siteId" = 'def'`)).toMatchObject({ visits: 0 });
    expect(lire(bdd, "SeoIndexNowSubmission", `"siteId" = 'def'`)).toMatchObject({ urlsSample: "[]", ok: 0, httpStatus: null, error: null });
    expect(lire(bdd, "SeoWebVitalDay", `"siteId" = 'def'`)).toMatchObject({ goodCount: 0, needsImprovementCount: 0, poorCount: 0, samples: 0 });
    for (const t of ["SeoChartAnnotation", "SeoPaaQuestion", "SeoCompetitorPage"]) {
      const r = lire(bdd, t, `"siteId" = 'def'`);
      for (const [k, v] of Object.entries(r)) if (/(createdAt|SeenAt)$/.test(k)) expect(v, `${t}.${k}`).toBeTruthy();
    }
  });

  it("refuse les doublons sur chaque clé unique", () => {
    creerSite(bdd, "uni");
    remplirSite(bdd, "uni");
    const doublons: [string, Record<string, string | number | null>][] = [
      ["SeoPaaQuestion", { siteId: "uni", keyword: "audit seo", question: "Combien coûte un audit ?" }],
      ["SeoCtrCurve", { siteId: "uni", device: "all", points: "[]" }],
      ["SeoCompetitorSnapshot", { siteId: "uni", domain: "rival.com", month: "2026-11" }],
      ["SeoCompetitorPage", { siteId: "uni", domain: "rival.com", url: "https://rival.com/a" }],
      ["SeoDisavow", { id: "uni-dv2", siteId: "uni", type: "domain", value: "spam.com" }],
      ["SeoAiVisibilitySchedule", { id: "uni-pl2", siteId: "uni", updatedAt: TS }],
      ["SeoBotVisitDay", { siteId: "uni", day: "2026-12-01", bot: "GPTBot", path: "/", status: 200 }],
      ["SeoAiReferralDay", { siteId: "uni", day: "2026-12-01", source: "chatgpt" }],
      ["SeoWebVitalDay", { siteId: "uni", day: "2026-12-01", path: "/", device: "mobile", metric: "LCP", p75: 1 }],
    ];
    for (const [table, ligne] of doublons) expect(() => inserer(bdd, table, ligne), table).toThrow(/UNIQUE|constraint/i);
    // une valeur voisine passe : l'unicité porte bien sur toute la clé
    inserer(bdd, "SeoDisavow", { id: "uni-dv3", siteId: "uni", type: "url", value: "spam.com" });
    inserer(bdd, "SeoBotVisitDay", { siteId: "uni", day: "2026-12-01", bot: "GPTBot", path: "/", status: 404 });
    inserer(bdd, "SeoWebVitalDay", { siteId: "uni", day: "2026-12-01", path: "/", device: "desktop", metric: "LCP", p75: 1 });
  });

  it("Site.webVitalsKey est unique quand il est renseigné, plusieurs sites peuvent ne pas en avoir", () => {
    creerSite(bdd, "wv-a");
    creerSite(bdd, "wv-b");
    creerSite(bdd, "wv-c");
    bdd.prepare(`UPDATE "Site" SET "webVitalsKey" = 'cle-1' WHERE "id" = 'wv-a'`).run();
    expect(() => bdd.prepare(`UPDATE "Site" SET "webVitalsKey" = 'cle-1' WHERE "id" = 'wv-b'`).run()).toThrow(/UNIQUE|constraint/i);
    expect(compter(bdd, "Site", `"id" IN ('wv-b','wv-c') AND "webVitalsKey" IS NULL`)).toBe(2);
  });

  it("refuse un site inconnu", () => {
    expect(() => inserer(bdd, "SeoWebVitalDay", { siteId: "inconnu", day: "2026-12-01", path: "/", device: "mobile", metric: "CLS", p75: 0.1 })).toThrow(/FOREIGN KEY|constraint/i);
  });

  it("supprimer un site emporte ses lignes, sans toucher un autre site ni les annotations globales ; supprimer un mot-clé garde ses questions", () => {
    creerSite(bdd, "casc-a");
    creerSite(bdd, "casc-b");
    remplirSite(bdd, "casc-a");
    remplirSite(bdd, "casc-b");
    inserer(bdd, "SeoChartAnnotation", { id: "global-1", siteId: null, date: "2026-11-11", type: "google_update", label: "Mise à jour Google" });
    inserer(bdd, "SeoKeyword", { id: "kw-b", siteId: "umami-b", siteDomain: "casc-b.com", query: "audit", seoSiteId: "casc-b", updatedAt: TS });
    inserer(bdd, "SeoPaaQuestion", { siteId: "casc-b", keywordId: "kw-b", keyword: "audit", question: "Pourquoi ?" });

    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("casc-a");
    for (const t of NOUVELLES_TABLES) {
      expect(compter(bdd, t, `"siteId" = 'casc-a'`), t).toBe(0);
      expect(compter(bdd, t, `"siteId" = 'casc-b'`), t).toBeGreaterThan(0);
    }
    expect(compter(bdd, "SeoChartAnnotation", `"id" = 'global-1'`)).toBe(1);

    bdd.prepare('DELETE FROM "SeoKeyword" WHERE "id" = ?').run("kw-b");
    expect(lire(bdd, "SeoPaaQuestion", `"question" = 'Pourquoi ?'`)).toMatchObject({ siteId: "casc-b", keywordId: null, keyword: "audit" });
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });
});

describe("base remplie", () => {
  it("s'applique sans toucher une ligne existante, et les nouvelles colonnes prennent leur valeur par défaut", () => {
    const cible = dossierMigration();
    const copie = join(dir, "projet", "migrations");
    mkdirSync(copie, { recursive: true });
    const tous = readdirSync(MIGRATIONS, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    for (const d of tous.filter((x) => x < cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
    cpSync(join(MIGRATIONS, "migration_lock.toml"), join(copie, "migration_lock.toml"));
    const fichier = join(dir, "remplie.db");
    const url = toUrl(fichier);
    const config = join(dir, "projet", "prisma.config.mjs");
    writeFileSync(config, `export default { schema: ${JSON.stringify(SCHEMA)}, migrations: { path: ${JSON.stringify(copie)} }, datasource: { url: ${JSON.stringify(url)} } };\n`);
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy", "--config", config], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });

    const bdd = new Database(fichier);
    try {
      bdd.pragma("foreign_keys = ON");
      creerSite(bdd, "s1");
      inserer(bdd, "SiteCompetitor", { id: "c1", siteId: "s1", domain: "rival.com" });
      inserer(bdd, "SiteAudit", { id: "a1", siteId: "s1", trigger: "MANUAL", healthScore: 87.5 });
      inserer(bdd, "AuditPage", { auditId: "a1", url: "https://s1.com/" });
      inserer(bdd, "SeoWritingProfile", { id: "wp1", siteId: "s1", updatedAt: TS });
      inserer(bdd, "SeoWritingDocument", { id: "wd1", siteId: "s1", siteDomain: "s1.com", keyword: "audit", updatedAt: TS });
      inserer(bdd, "SeoSiteAlertSettings", { siteId: "s1", updatedAt: TS });
      inserer(bdd, "SeoIdea", { id: "i1", siteId: "s1", type: "content", source: "gsc", dedupKey: "k1", title: "Idée", updatedAt: TS });
      inserer(bdd, "SeoAiPrompt", { id: "p1", siteId: "s1", text: "Quel cabinet ?", updatedAt: TS });
      inserer(bdd, "SeoAiVisibilityRun", { id: "r1", siteId: "s1" });
      inserer(bdd, "SeoAiVisibilityResult", { runId: "r1", promptId: "p1", promptText: "Quel cabinet ?", model: "m" });
      const tables = [...new Set(NOUVELLES_COLONNES.map(([t]) => t))];
      const avant = new Map(tables.map((t) => [t, bdd.prepare(`SELECT * FROM "${t}"`).all() as Record<string, unknown>[]]));

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      for (const t of tables) {
        const apres = bdd.prepare(`SELECT * FROM "${t}"`).all() as Record<string, unknown>[];
        const lignesAvant = avant.get(t)!;
        expect(apres, t).toHaveLength(lignesAvant.length);
        expect(lignesAvant.length, t).toBeGreaterThan(0);
        lignesAvant.forEach((ligne, i) => {
          for (const [k, v] of Object.entries(ligne)) expect(apres[i]![k], `${t}.${k}`).toEqual(v);
        });
        for (const [table, col, , dflt] of NOUVELLES_COLONNES) {
          if (table !== t) continue;
          for (const ligne of apres) expect(ligne[col], `${t}.${col}`).toBe(dflt === "false" ? 0 : null);
        }
      }
      for (const t of NOUVELLES_TABLES) expect(compter(bdd, t), t).toBe(0);
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
