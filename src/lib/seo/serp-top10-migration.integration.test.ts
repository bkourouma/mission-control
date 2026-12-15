import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « serp_top10 » (top 10 Google des mots-clés suivis) contre de VRAIES bases SQLite temporaires, appliquée par
 * `prisma migrate deploy` : strictement additive (4 colonnes avec défaut sur SerpCheck, 1 table de réglage, 3 index), les lignes
 * héritées restent intactes, et le SQL de retour documenté en tête du fichier s'exécute sur la base migrée.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "serp_top10";
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

function dossierMigration(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM_MIGRATION));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

const sql = () => readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
const sqlSansCommentaires = () =>
  sql()
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");

/** Instructions du « SQL DE RETOUR » : les lignes de commentaire indentées qui suivent l'en-tête, sans le préfixe `--   `. */
function sqlDeRetour(): string[] {
  return sql()
    .split(/\r?\n/)
    .filter((l) => /^--\s{3}(DELETE|DROP|ALTER)\b/.test(l))
    .map((l) => l.replace(/^--\s+/, ""));
}

function deploy(projet: string, migrations: string, url: string): string {
  const config = join(projet, "prisma.config.mjs");
  writeFileSync(config, `export default { schema: ${JSON.stringify(SCHEMA)}, migrations: { path: ${JSON.stringify(migrations)} }, datasource: { url: ${JSON.stringify(url)} } };\n`);
  return execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy", "--config", config], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" }).toString();
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10mig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

const colonnes = (bdd: Database.Database, table: string) => (bdd.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name);
const indexDe = (bdd: Database.Database, table: string) => (bdd.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name`).all(table) as { name: string }[]).map((i) => i.name);

describe("contenu de la migration", () => {
  it("opérations simples : 4 ADD COLUMN avec défaut, 1 table, index ; aucune table recréée ni ligne supprimée", () => {
    const code = sqlSansCommentaires();
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);
    expect(code).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(code).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(code).not.toMatch(/\bUPDATE\s+"/i);
    expect([...code.matchAll(/ALTER TABLE "SerpCheck" ADD COLUMN "(\w+)"/g)].map((m) => m[1])).toEqual(["appareil", "codeLieu", "siteId", "blocs"]);
    expect([...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1])).toEqual(["SeoSerpTop10Settings"]);
  });

  it("le SQL de retour documenté est complet (suppression des lignes, index, colonnes, table, marqueur de migration)", () => {
    const retour = sqlDeRetour();
    expect(retour).toHaveLength(10);
    expect(retour[0]).toBe('DELETE FROM "SerpCheck" WHERE "codeLieu" > 0;');
    expect(retour.at(-1)).toContain(`'${dossierMigration()}'`);
  });
});

describe("base neuve : concordance avec schema.prisma", () => {
  it("l'état des migrations ne dérive pas de schema.prisma (diff vide)", () => {
    const fichier = join(dir, "neuve.db");
    const url = toUrl(fichier);
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    const sortie = execFileSync(process.execPath, [PRISMA_CLI, "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--exit-code"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    }).toString();
    expect(sortie).toContain("No difference detected");
  }, 120_000);
});

describe("base remplie « d'avant » : lignes héritées intactes, défauts, index, retour arrière", () => {
  const dossiers = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const ts = "2026-11-01T00:00:00.000+00:00";

  function peupler(bdd: Database.Database) {
    bdd.prepare('INSERT INTO "Site" ("id","name","domain","scopeValue","language","country","umamiWebsiteId","updatedAt") VALUES (?,?,?,?,?,?,?,?)').run("siteA", "Site A", "a.com", "a.com", "fr", "ci", "umami-a", ts);
    bdd
      .prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","tags","source","updatedAt") VALUES (?,?,?,?,?,?,?,?,?)')
      .run("k1", "umami-a", "a.com", "agence web", "TRACKED", "siteA", "[]", "manual", ts);
    const serp = bdd.prepare('INSERT INTO "SerpCheck" ("id","keywordId","country","ownPosition","ownUrl","results","checkedAt") VALUES (?,?,?,?,?,?,?)');
    serp.run("s1", "k1", "ci", 3, "https://a.com/x", '[{"position":1,"domain":"b.com","url":"https://b.com/","title":"B"}]', "2025-01-05T08:00:00.000+00:00");
    serp.run("s2", "k1", "ci", null, null, "[]", "2024-06-01T00:00:00.000+00:00");
  }

  it("migrate deploy : lignes conservées avec appareil « desktop », codeLieu 0, siteId vide, blocs « [] » ; index ; défaut du réglage ; retour arrière", () => {
    const cible = dossierMigration();
    const projet = join(dir, "projet-rempli");
    const copie = join(projet, "migrations");
    mkdirSync(copie, { recursive: true });
    for (const d of dossiers.filter((x) => x < cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
    cpSync(join(MIGRATIONS, "migration_lock.toml"), join(copie, "migration_lock.toml"));
    const fichier = join(dir, "remplie.db");
    const url = toUrl(fichier);
    deploy(projet, copie, url);

    let bdd = new Database(fichier);
    let avant: Record<string, unknown>[];
    try {
      bdd.pragma("foreign_keys = ON");
      expect(colonnes(bdd, "SerpCheck")).not.toContain("appareil");
      peupler(bdd);
      avant = bdd.prepare('SELECT * FROM "SerpCheck" ORDER BY id').all() as Record<string, unknown>[];
      expect(avant).toHaveLength(2);
    } finally {
      bdd.close();
    }

    cpSync(join(MIGRATIONS, cible), join(copie, cible), { recursive: true });
    expect(deploy(projet, copie, url)).toContain(cible);
    expect(deploy(projet, copie, url)).toMatch(/No pending migrations to apply/i);

    bdd = new Database(fichier);
    try {
      bdd.pragma("foreign_keys = ON");
      const apres = bdd.prepare('SELECT * FROM "SerpCheck" ORDER BY id').all() as Record<string, unknown>[];
      // Colonnes d'avant : mêmes valeurs ; colonnes nouvelles : défauts des lignes héritées.
      const nouvelles = ["appareil", "codeLieu", "siteId", "blocs"];
      expect(apres.map((r) => Object.fromEntries(Object.entries(r).filter(([c]) => !nouvelles.includes(c))))).toEqual(avant);
      for (const r of apres) expect(r).toMatchObject({ appareil: "desktop", codeLieu: 0, siteId: null, blocs: "[]" });
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      expect(indexDe(bdd, "SerpCheck")).toEqual(
        expect.arrayContaining(["SerpCheck_checkedAt_idx", "SerpCheck_keywordId_appareil_codeLieu_checkedAt_idx", "SerpCheck_keywordId_checkedAt_idx", "SerpCheck_siteId_checkedAt_idx"]),
      );
      expect(indexDe(bdd, "SeoSerpTop10Settings")).toContain("SeoSerpTop10Settings_siteId_key");

      // Défaut du réglage : mode « tous », une seule ligne par site, supprimée avec le site.
      bdd.prepare('INSERT INTO "SeoSerpTop10Settings" ("siteId","updatedAt") VALUES (?,?)').run("siteA", ts);
      expect(bdd.prepare('SELECT mode FROM "SeoSerpTop10Settings" WHERE "siteId" = ?').get("siteA")).toEqual({ mode: "tous" });
      expect(() => bdd.prepare('INSERT INTO "SeoSerpTop10Settings" ("siteId","updatedAt") VALUES (?,?)').run("siteA", ts)).toThrow(/UNIQUE/i);

      // Une ligne écrite par le lot (codeLieu > 0) existe aussi : le retour arrière la supprime, jamais les lignes héritées.
      bdd
        .prepare('INSERT INTO "SerpCheck" ("id","keywordId","country","results","codeLieu","appareil","siteId","blocs") VALUES (?,?,?,?,?,?,?,?)')
        .run("s3", "k1", "ci", "[]", 2384, "mobile", "siteA", '[{"type":"images"}]');

      // 4. SQL de retour : exécuté tel quel (sauf le marqueur de migration, absent d'une base sans historique Prisma ici).
      for (const instruction of sqlDeRetour()) {
        if (instruction.includes("_prisma_migrations")) continue;
        bdd.exec(instruction);
      }
      const restant = bdd.prepare('SELECT * FROM "SerpCheck" ORDER BY id').all() as Record<string, unknown>[];
      expect(restant).toEqual(avant);
      expect(colonnes(bdd, "SerpCheck")).not.toContain("appareil");
      expect(colonnes(bdd, "SerpCheck")).not.toContain("blocs");
      expect(indexDe(bdd, "SeoSerpTop10Settings")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);
    } finally {
      bdd.close();
    }
  }, 180_000);
});
