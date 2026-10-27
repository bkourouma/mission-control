import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « superviseur_pr_status » (suivi des PR, runs SUPERVISEUR et PR_FIX) contre de VRAIES bases SQLite temporaires :
 * caractère additif, absence de dérive, colonnes facultatives vides par défaut, application sur une base déjà remplie.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM = "superviseur_pr_status";
const COLONNES_RUN = ["prNumber", "fixAttempt", "fixMaxAttempts", "fixFailures"];
const COLONNES_RECO = ["reviewState", "hasConflicts", "fixState"];
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TS = "2026-10-27T00:00:00.000+00:00";

const dossier = (): string => {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM));
  expect(noms).toHaveLength(1);
  return noms[0]!;
};
const colonnes = (bdd: Database.Database, table: string) => (bdd.pragma(`table_info("${table}")`) as { name: string; notnull: number; dflt_value: string | null }[]);

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-prstatus-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("la migration est additive", () => {
  it("trie après la migration du superviseur et ne contient ni DROP ni suppression", () => {
    expect(dossier() > "20261027090000_superviseur_seo").toBe(true);
    const sql = readFileSync(join(MIGRATIONS, dossier(), "migration.sql"), "utf8");
    const code = sql.split(/\r?\n/).filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/\bDROP\b|\bDELETE\b|\bRENAME\b|\bUPDATE\b|\bPRAGMA\b/i);
    expect((code.match(/ALTER TABLE/gi) ?? []).length).toBe(COLONNES_RUN.length + COLONNES_RECO.length);
  });
});

describe("base remplie", () => {
  it("s'applique sans toucher une ligne, laisse les colonnes vides et ne dérive pas de schema.prisma", () => {
    const cible = dossier();
    const copie = join(dir, "projet", "migrations");
    mkdirSync(copie, { recursive: true });
    const tous = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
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
      bdd.prepare(`INSERT INTO "Site" ("id","name","domain","scopeValue","language","updatedAt") VALUES ('s1','S','s.com','s.com','fr',?)`).run(TS);
      bdd.prepare(`INSERT INTO "ClaudeRun" ("id","title","updatedAt") VALUES ('r1','Run',?)`).run(TS);
      bdd.prepare(`INSERT INTO "SeoRecommendation" ("id","siteId","source","fingerprint","title","updatedAt") VALUES ('c1','s1','AUDIT','f1','Titre',?)`).run(TS);
      const avantRun = bdd.prepare(`SELECT * FROM "ClaudeRun" WHERE id='r1'`).get() as Record<string, unknown>;
      const avantReco = bdd.prepare(`SELECT * FROM "SeoRecommendation" WHERE id='c1'`).get() as Record<string, unknown>;

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      for (const c of COLONNES_RUN) expect(colonnes(bdd, "ClaudeRun").find((i) => i.name === c), c).toMatchObject({ notnull: 0, dflt_value: null });
      for (const c of COLONNES_RECO) expect(colonnes(bdd, "SeoRecommendation").find((i) => i.name === c), c).toMatchObject({ notnull: 0, dflt_value: null });
      const apresRun = bdd.prepare(`SELECT * FROM "ClaudeRun" WHERE id='r1'`).get() as Record<string, unknown>;
      const apresReco = bdd.prepare(`SELECT * FROM "SeoRecommendation" WHERE id='c1'`).get() as Record<string, unknown>;
      for (const [k, v] of Object.entries(avantRun)) expect(apresRun[k], k).toEqual(v);
      for (const [k, v] of Object.entries(avantReco)) expect(apresReco[k], k).toEqual(v);
      for (const c of COLONNES_RUN) expect(apresRun[c]).toBeNull();
      for (const c of COLONNES_RECO) expect(apresReco[c]).toBeNull();
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 120_000);

  it("l'état des migrations ne dérive pas de schema.prisma", () => {
    const url = toUrl(join(dir, "diff.db"));
    const sortie = execFileSync(process.execPath, [PRISMA_CLI, "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--exit-code"], {
      env: { ...process.env, DATABASE_URL: url },
      stdio: "pipe",
    }).toString();
    expect(sortie).toContain("No difference detected");
  }, 90_000);
});
