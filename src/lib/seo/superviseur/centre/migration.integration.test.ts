import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « superviseur_centre » (règles et exécutions du centre de pilotage) contre une VRAIE base SQLite temporaire :
 * caractère additif, absence de dérive, valeurs par défaut, unicité (site, action) avec sentinelle "*", index, cascade.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const NOM_MIGRATION = "superviseur_centre";
const NOUVELLES_TABLES = ["SeoCentreExecution", "SeoCentreRegle"];
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TS = "2026-11-30T00:00:00.000+00:00";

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

function regle(bdd: Database.Database, id: string, siteId: string, actionId: string): void {
  inserer(bdd, "SeoCentreRegle", { id, siteId, actionId, intervalHours: 24, updatedAt: TS });
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-centremig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la dernière migration antérieure", () => {
    expect(dossierMigration() > "20261120210000_site_form_reception").toBe(true);
  });

  it("ne contient que deux CREATE TABLE et quatre index, sans DROP ni ALTER", () => {
    const sql = readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\b(DROP|PRAGMA|RENAME|ALTER)\b/i);
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!).sort();
    expect(creees).toEqual(NOUVELLES_TABLES);
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes).toHaveLength(4);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[1]);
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

  it("crée les tables avec les colonnes attendues", () => {
    const noms = (t: string) => (bdd.pragma(`table_info("${t}")`) as { name: string }[]).map((c) => c.name).sort();
    expect(noms("SeoCentreRegle")).toEqual(
      ["id", "siteId", "actionId", "active", "intervalHours", "maxCostUsd", "autoRetry", "maxRetries", "nextRunAt", "lastRunAt", "consecutiveFailures", "createdAt", "updatedAt"].sort(),
    );
    expect(noms("SeoCentreExecution")).toEqual(
      ["id", "siteId", "actionId", "trigger", "status", "refId", "costUsd", "message", "attempt", "startedAt", "finishedAt"].sort(),
    );
  });

  it("applique les valeurs par défaut d'une règle", () => {
    regle(bdd, "g1", "*", "AUDIT_TECHNIQUE");
    const r = lire(bdd, "SeoCentreRegle", `"id" = 'g1'`);
    expect(r).toMatchObject({ active: 0, autoRetry: 1, maxRetries: 2, consecutiveFailures: 0, maxCostUsd: null, nextRunAt: null, lastRunAt: null, intervalHours: 24 });
    expect(typeof r.createdAt).toBe("string");
    expect(r.createdAt).toBeTruthy();
  });

  it("refuse le doublon (siteId, actionId), y compris pour la sentinelle étoile", () => {
    expect(() => regle(bdd, "g2", "*", "AUDIT_TECHNIQUE")).toThrow(/UNIQUE|constraint/i);
    regle(bdd, "g3", "*", "AUTRE_ACTION");
    regle(bdd, "s1", "site-x", "AUDIT_TECHNIQUE");
    expect(() => regle(bdd, "s2", "site-x", "AUDIT_TECHNIQUE")).toThrow(/UNIQUE|constraint/i);
    expect(compter(bdd, "SeoCentreRegle", `"actionId" = 'AUDIT_TECHNIQUE'`)).toBe(2);
  });

  it("n'a aucune clé étrangère sur les règles (la sentinelle n'est pas un site)", () => {
    expect(bdd.pragma('foreign_key_list("SeoCentreRegle")')).toEqual([]);
  });

  it("crée les index attendus", () => {
    const cols = (idx: string) => (bdd.pragma(`index_info("${idx}")`) as { name: string }[]).map((c) => c.name);
    const regles = bdd.pragma('index_list("SeoCentreRegle")') as { name: string; unique: number }[];
    expect(regles.find((i) => i.name === "SeoCentreRegle_siteId_actionId_key")?.unique).toBe(1);
    expect(cols("SeoCentreRegle_siteId_actionId_key")).toEqual(["siteId", "actionId"]);
    expect(cols("SeoCentreRegle_active_nextRunAt_idx")).toEqual(["active", "nextRunAt"]);
    expect(cols("SeoCentreExecution_siteId_actionId_startedAt_idx")).toEqual(["siteId", "actionId", "startedAt"]);
    expect(cols("SeoCentreExecution_status_startedAt_idx")).toEqual(["status", "startedAt"]);
  });

  it("insère une exécution avec ses valeurs par défaut et refuse un site inconnu", () => {
    creerSite(bdd, "ex-a");
    inserer(bdd, "SeoCentreExecution", { id: "e1", siteId: "ex-a", actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL" });
    const e = lire(bdd, "SeoCentreExecution", `"id" = 'e1'`);
    expect(e).toMatchObject({ status: "EN_FILE", attempt: 1, refId: null, costUsd: null, message: null, finishedAt: null });
    expect(typeof e.startedAt).toBe("string");
    expect(() => inserer(bdd, "SeoCentreExecution", { id: "e2", siteId: "inconnu", actionId: "A", trigger: "AUTO" })).toThrow(/FOREIGN KEY|constraint/i);
  });

  it("supprimer un site emporte ses exécutions, sans toucher celles des autres ni les règles", () => {
    creerSite(bdd, "casc-a");
    creerSite(bdd, "casc-b");
    regle(bdd, "rc-a", "casc-a", "AUDIT_TECHNIQUE");
    for (const s of ["casc-a", "casc-b"]) inserer(bdd, "SeoCentreExecution", { id: s + "-ex", siteId: s, actionId: "AUDIT_TECHNIQUE", trigger: "AUTO" });
    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("casc-a");
    expect(compter(bdd, "SeoCentreExecution", `"siteId" = 'casc-a'`)).toBe(0);
    expect(compter(bdd, "SeoCentreExecution", `"siteId" = 'casc-b'`)).toBe(1);
    expect(compter(bdd, "SeoCentreRegle", `"siteId" = 'casc-a'`)).toBe(1);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });
});
