import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_originalite » contre de VRAIES bases SQLite temporaires : caractère additif (une table, un index),
 * absence de dérive, valeurs par défaut, suppression en cascade avec le texte et application sur une base déjà remplie
 * sans toucher une seule ligne existante.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "seo_originalite";
const NOUVELLES_TABLES = ["SeoOriginalityRun"];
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

function creerDocument(bdd: Database.Database, id: string): void {
  inserer(bdd, "SeoWritingDocument", { id, siteDomain: id + ".com", keyword: "agence seo", updatedAt: TS });
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-origmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la migration de la phase 2", () => {
    expect(dossierMigration() > "20261024090000_seo_phase2").toBe(true);
  });

  it("ne contient qu'un CREATE TABLE et un index, sans DROP ni ALTER", () => {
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

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!);
    expect(creees).toEqual(NOUVELLES_TABLES);
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes.length).toBeGreaterThan(0);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[1]);
    for (const m of code.matchAll(/REFERENCES "(\w+)"/g)) expect([...NOUVELLES_TABLES, "SeoWritingDocument"]).toContain(m[1]);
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

  it("applique les valeurs par défaut", () => {
    creerDocument(bdd, "defauts");
    inserer(bdd, "SeoOriginalityRun", { id: "r1", documentId: "defauts", contentHash: "abc", score: 92, level: "good", report: "{}" });
    const ligne = lire(bdd, "SeoOriginalityRun", `"id" = 'r1'`);
    expect(ligne).toMatchObject({ costUsd: 0, fromCache: 0, score: 92, level: "good", report: "{}" });
    expect(typeof ligne.createdAt).toBe("string");
  });

  it("refuse un relevé sans texte existant", () => {
    expect(() => inserer(bdd, "SeoOriginalityRun", { id: "orphelin", documentId: "inconnu", contentHash: "x", score: 1, level: "low", report: "{}" })).toThrow(/FOREIGN KEY|constraint/i);
  });

  it("autorise plusieurs relevés par texte (historique)", () => {
    creerDocument(bdd, "histo");
    for (const id of ["h1", "h2", "h3"]) inserer(bdd, "SeoOriginalityRun", { id, documentId: "histo", contentHash: id, score: 50, level: "low", report: "{}" });
    expect(compter(bdd, "SeoOriginalityRun", `"documentId" = 'histo'`)).toBe(3);
  });

  it("supprimer un texte emporte ses relevés, sans toucher ceux des autres", () => {
    creerDocument(bdd, "casc-a");
    creerDocument(bdd, "casc-b");
    for (const d of ["casc-a", "casc-b"]) inserer(bdd, "SeoOriginalityRun", { id: d + "-r", documentId: d, contentHash: "h", score: 80, level: "watch", report: "{}" });
    bdd.prepare('DELETE FROM "SeoWritingDocument" WHERE "id" = ?').run("casc-a");
    expect(compter(bdd, "SeoOriginalityRun", `"documentId" = 'casc-a'`)).toBe(0);
    expect(compter(bdd, "SeoOriginalityRun", `"documentId" = 'casc-b'`)).toBe(1);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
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

      inserer(bdd, "Site", { id: "siteA", name: "Site A", domain: "a.com", scopeValue: "a.com", language: "fr", updatedAt: TS });
      inserer(bdd, "SeoWritingDocument", { id: "docA", siteId: "siteA", siteDomain: "a.com", keyword: "agence seo", title: "Titre", content: "<p>Texte</p>", status: "VALIDATED", updatedAt: TS });
      inserer(bdd, "SeoWritingDocument", { id: "docB", siteDomain: "b.com", keyword: "seo agency", updatedAt: TS });

      const avant = instantane(bdd, anciennes);
      for (const t of ["Site", "SeoWritingDocument"]) expect(avant[t]!.length).toBeGreaterThan(0);

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      const apres = tables(bdd);
      expect(apres.filter((t) => !anciennes.includes(t))).toEqual(NOUVELLES_TABLES);
      for (const t of NOUVELLES_TABLES) expect(compter(bdd, t)).toBe(0);
      // Aucune table existante n'a bougé (pas même une colonne).
      expect(instantane(bdd, anciennes)).toEqual(avant);

      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      inserer(bdd, "SeoOriginalityRun", { id: "r1", documentId: "docA", contentHash: "h", score: 70, level: "watch", report: "{}" });
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
