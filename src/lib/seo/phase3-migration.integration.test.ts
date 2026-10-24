import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_phase3 » (originalité des pages publiées) contre de VRAIES bases SQLite temporaires : caractère additif
 * (deux tables, deux index), absence de dérive, valeurs par défaut, cascades (site -> scan -> pages) et application sur une
 * base déjà remplie sans toucher une seule ligne existante.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "seo_phase3";
const NOUVELLES_TABLES = ["SeoPageOriginality", "SeoPageOriginalityScan"];
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TS = "2026-10-24T00:00:00.000+00:00";

function dossierMigration(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM_MIGRATION));
  expect(noms).toHaveLength(1);
  return noms[0]!;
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

function creerSite(bdd: Database.Database, id: string): void {
  inserer(bdd, "Site", { id, name: id, domain: id + ".com", scopeValue: id + ".com", language: "fr", updatedAt: TS });
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-p3mig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la migration du score d'originalité", () => {
    expect(dossierMigration() > "20261024140000_seo_originalite").toBe(true);
  });

  it("ne contient que deux CREATE TABLE et leurs index, sans DROP ni ALTER", () => {
    const sql = readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);
    expect(code).not.toMatch(/\bALTER\b/i);
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!).sort();
    expect(creees).toEqual(NOUVELLES_TABLES);
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes).toHaveLength(2);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[1]);
    for (const m of code.matchAll(/REFERENCES "(\w+)"/g)) expect([...NOUVELLES_TABLES, "Site"]).toContain(m[1]);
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

  it("applique les valeurs par défaut du scan et de la page", () => {
    creerSite(bdd, "defauts");
    inserer(bdd, "SeoPageOriginalityScan", { id: "s1", siteId: "defauts", status: "RUNNING", origin: "audit" });
    const scan = lire(bdd, "SeoPageOriginalityScan", `"id" = 's1'`);
    expect(scan).toMatchObject({ status: "RUNNING", origin: "audit", pagesPlanned: 0, pagesRead: 0, pagesScored: 0, error: null, finishedAt: null });
    expect(typeof scan.startedAt).toBe("string");

    inserer(bdd, "SeoPageOriginality", { id: "p1", scanId: "s1", url: "https://defauts.com/a" });
    expect(lire(bdd, "SeoPageOriginality", `"id" = 'p1'`)).toMatchObject({
      title: null, wordCount: 0, score: null, level: null, contentHash: null, duplicates: "[]", readError: null,
    });
  });

  it("refuse un scan sans site et une page sans scan", () => {
    expect(() => inserer(bdd, "SeoPageOriginalityScan", { id: "orphelin", siteId: "inconnu", status: "DONE", origin: "sitemap" })).toThrow(/FOREIGN KEY|constraint/i);
    expect(() => inserer(bdd, "SeoPageOriginality", { id: "pageorph", scanId: "inconnu", url: "https://x.com" })).toThrow(/FOREIGN KEY|constraint/i);
  });

  it("supprimer un site emporte ses scans et leurs pages, sans toucher ceux des autres", () => {
    for (const s of ["casc-a", "casc-b"]) {
      creerSite(bdd, s);
      inserer(bdd, "SeoPageOriginalityScan", { id: s + "-scan", siteId: s, status: "DONE", origin: "audit" });
      inserer(bdd, "SeoPageOriginality", { id: s + "-page", scanId: s + "-scan", url: `https://${s}.com/`, score: 80, level: "watch" });
    }
    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("casc-a");
    expect(compter(bdd, "SeoPageOriginalityScan", `"siteId" = 'casc-a'`)).toBe(0);
    expect(compter(bdd, "SeoPageOriginality", `"scanId" = 'casc-a-scan'`)).toBe(0);
    expect(compter(bdd, "SeoPageOriginalityScan", `"siteId" = 'casc-b'`)).toBe(1);
    expect(compter(bdd, "SeoPageOriginality", `"scanId" = 'casc-b-scan'`)).toBe(1);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });

  it("supprimer un scan emporte ses pages", () => {
    creerSite(bdd, "casc-scan");
    inserer(bdd, "SeoPageOriginalityScan", { id: "cs1", siteId: "casc-scan", status: "DONE", origin: "sitemap" });
    inserer(bdd, "SeoPageOriginalityScan", { id: "cs2", siteId: "casc-scan", status: "DONE", origin: "sitemap" });
    for (const [id, scanId] of [["cp1", "cs1"], ["cp2", "cs1"], ["cp3", "cs2"]] as const) inserer(bdd, "SeoPageOriginality", { id, scanId, url: `https://casc-scan.com/${id}` });
    bdd.prepare('DELETE FROM "SeoPageOriginalityScan" WHERE "id" = ?').run("cs1");
    expect(compter(bdd, "SeoPageOriginality", `"scanId" = 'cs1'`)).toBe(0);
    expect(compter(bdd, "SeoPageOriginality", `"scanId" = 'cs2'`)).toBe(1);
  });
});

describe("base remplie : la migration ne touche aucune donnée existante", () => {
  const dossiers = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  function tables(bdd: Database.Database): string[] {
    const lignes = bdd
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_prisma_migrations' ORDER BY name`)
      .all() as { name: string }[];
    return lignes.map((t) => t.name);
  }

  function instantane(bdd: Database.Database, noms: string[]): Record<string, Record<string, unknown>[]> {
    return Object.fromEntries(noms.map((n) => [n, bdd.prepare(`SELECT * FROM "${n}" ORDER BY rowid`).all() as Record<string, unknown>[]]));
  }

  it("conserve intactes toutes les lignes préexistantes et laisse une base saine", () => {
    const cible = dossierMigration();
    const projet = join(dir, "projet-rempli");
    const copie = join(projet, "migrations");
    mkdirSync(copie, { recursive: true });
    for (const d of dossiers.filter((x) => x !== cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
    cpSync(join(MIGRATIONS, "migration_lock.toml"), join(copie, "migration_lock.toml"));
    const fichier = join(dir, "remplie.db");
    const url = toUrl(fichier);
    const config = join(projet, "prisma.config.mjs");
    writeFileSync(config, `export default { schema: ${JSON.stringify(SCHEMA)}, migrations: { path: ${JSON.stringify(copie)} }, datasource: { url: ${JSON.stringify(url)} } };\n`);
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy", "--config", config], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });

    const bdd = new Database(fichier);
    try {
      bdd.pragma("foreign_keys = ON");
      const anciennes = tables(bdd);
      for (const t of NOUVELLES_TABLES) expect(anciennes).not.toContain(t);

      creerSite(bdd, "siteA");
      inserer(bdd, "SeoWritingDocument", { id: "docA", siteId: "siteA", siteDomain: "siteA.com", keyword: "agence seo", title: "Titre", content: "<p>Texte</p>", status: "VALIDATED", updatedAt: TS });
      inserer(bdd, "SeoOriginalityRun", { id: "run1", documentId: "docA", contentHash: "h", score: 70, level: "watch", report: "{}" });

      const avant = instantane(bdd, anciennes);
      for (const t of ["Site", "SeoWritingDocument", "SeoOriginalityRun"]) expect(avant[t]!.length).toBeGreaterThan(0);

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      const apres = tables(bdd);
      expect(apres.filter((t) => !anciennes.includes(t)).sort()).toEqual(NOUVELLES_TABLES);
      for (const t of NOUVELLES_TABLES) expect(compter(bdd, t)).toBe(0);
      // Aucune table existante n'a bougé (pas même une colonne).
      expect(instantane(bdd, anciennes)).toEqual(avant);

      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      inserer(bdd, "SeoPageOriginalityScan", { id: "s1", siteId: "siteA", status: "DONE", origin: "audit" });
      inserer(bdd, "SeoPageOriginality", { id: "p1", scanId: "s1", url: "https://sitea.com/", score: 90, level: "good" });
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
