import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « autopilote_seo » (politique, curseurs, état par recommandation, journal, états des lieux) contre de VRAIES bases SQLite
 * temporaires : caractère additif, absence de dérive, application sur une base déjà remplie, cascades.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM = "autopilote_seo";
const TABLES = ["AutopilotPolicy", "AutopilotSitePolicy", "AutopilotSiteState", "AutopilotRecState", "AutopilotEvent", "AutopilotStatusReport"];
const COLONNES = ["ClaudeRun.authMode", "AlertSettings.alertAutopilot", "AlertSettings.autopilotWeekly"];
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TS = "2026-10-31T00:00:00.000+00:00";

const dossier = (): string => {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM));
  expect(noms).toHaveLength(1);
  return noms[0]!;
};

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-autopilote-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Applique toutes les migrations antérieures à `cible` dans une base neuve ; renvoie son fichier. */
function baseAvant(cible: string, nom: string): string {
  const copie = join(dir, nom, "migrations");
  mkdirSync(copie, { recursive: true });
  const tous = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  for (const d of tous.filter((x) => x < cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
  cpSync(join(MIGRATIONS, "migration_lock.toml"), join(copie, "migration_lock.toml"));
  const fichier = join(dir, `${nom}.db`);
  const url = toUrl(fichier);
  const config = join(dir, nom, "prisma.config.mjs");
  writeFileSync(config, `export default { schema: ${JSON.stringify(SCHEMA)}, migrations: { path: ${JSON.stringify(copie)} }, datasource: { url: ${JSON.stringify(url)} } };\n`);
  execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy", "--config", config], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  return fichier;
}

const colonnes = (bdd: Database.Database, table: string) => bdd.pragma(`table_info("${table}")`) as { name: string; notnull: number; dflt_value: string | null }[];

describe("la migration est additive", () => {
  it("trie après la migration précédente et ne contient ni DROP, ni suppression, ni modification de ligne", () => {
    expect(dossier() > "20261027120000_superviseur_pr_status").toBe(true);
    const sql = readFileSync(join(MIGRATIONS, dossier(), "migration.sql"), "utf8");
    const code = sql.split(/\r?\n/).filter((l) => !l.trim().startsWith("--")).join("\n");
    // Les clauses de clé étrangère « ON DELETE/UPDATE … » sont des définitions de table, pas des instructions.
    const sansCles = code.replace(/\bON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT|NO ACTION)\b/gi, "");
    expect(sansCles).not.toMatch(/\bDROP\b|\bDELETE\b|\bRENAME\b|\bUPDATE\b|\bPRAGMA\b/i);
    expect((code.match(/CREATE TABLE/gi) ?? []).length).toBe(TABLES.length);
    expect((code.match(/ALTER TABLE/gi) ?? []).length).toBe(COLONNES.length);
    for (const c of COLONNES) {
      const [table, colonne] = c.split(".");
      expect(code, c).toMatch(new RegExp(`ALTER TABLE "${table}" ADD COLUMN "${colonne}"`));
    }
    // Rien d'autre que des CREATE TABLE, ALTER TABLE ... ADD COLUMN et CREATE [UNIQUE] INDEX.
    const instructions = code.split(";").map((s) => s.trim()).filter(Boolean);
    for (const i of instructions) expect(i, i.slice(0, 60)).toMatch(/^(CREATE TABLE|CREATE (UNIQUE )?INDEX|ALTER TABLE "\w+" ADD COLUMN)/);
  });
});

describe("base remplie", () => {
  it("s'applique sans toucher une ligne et ne dérive pas de schema.prisma", () => {
    const cible = dossier();
    const fichier = baseAvant(cible, "remplie");
    const bdd = new Database(fichier);
    try {
      bdd.pragma("foreign_keys = ON");
      bdd.prepare(`INSERT INTO "Site" ("id","name","domain","scopeValue","language","updatedAt") VALUES ('s1','S','s.com','s.com','fr',?)`).run(TS);
      bdd.prepare(`INSERT INTO "ClaudeRun" ("id","title","updatedAt") VALUES ('r1','Run',?)`).run(TS);
      bdd.prepare(`INSERT INTO "SeoRecommendation" ("id","siteId","source","fingerprint","title","updatedAt") VALUES ('c1','s1','AUDIT','f1','Titre',?)`).run(TS);
      const alerte = bdd.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='AlertSettings'`).get();
      if (alerte) bdd.prepare(`INSERT INTO "AlertSettings" ("id","updatedAt") VALUES ('default',?)`).run(TS);
      const lire = (table: string, id: string) => bdd.prepare(`SELECT * FROM "${table}" WHERE id=?`).get(id) as Record<string, unknown> | undefined;
      const avant = { ClaudeRun: lire("ClaudeRun", "r1")!, SeoRecommendation: lire("SeoRecommendation", "c1")!, Site: lire("Site", "s1")!, AlertSettings: alerte ? lire("AlertSettings", "default")! : null };

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      const apres = { ClaudeRun: lire("ClaudeRun", "r1")!, SeoRecommendation: lire("SeoRecommendation", "c1")!, Site: lire("Site", "s1")!, AlertSettings: alerte ? lire("AlertSettings", "default")! : null };
      for (const t of ["ClaudeRun", "SeoRecommendation", "Site"] as const) for (const [k, v] of Object.entries(avant[t])) expect(apres[t][k], `${t}.${k}`).toEqual(v);
      expect(apres.ClaudeRun.authMode).toBeNull();
      expect(colonnes(bdd, "ClaudeRun").find((c) => c.name === "authMode")).toMatchObject({ notnull: 0, dflt_value: null });

      expect(alerte, "AlertSettings existe").toBeTruthy();
      for (const [k, v] of Object.entries(avant.AlertSettings!)) expect(apres.AlertSettings![k], `AlertSettings.${k}`).toEqual(v);
      expect(apres.AlertSettings!.alertAutopilot).toBe(1);
      expect(apres.AlertSettings!.autopilotWeekly).toBe(1);

      for (const t of TABLES) expect((bdd.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n, t).toBe(0);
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

describe("cascades", () => {
  it("supprimer un site supprime sa surcharge, son curseur, ses rapports et ses événements ; supprimer une recommandation supprime son état et détache les événements", () => {
    const fichier = baseAvant("99999999999999_fin", "cascades");
    const bdd = new Database(fichier);
    try {
      bdd.pragma("foreign_keys = ON");
      const n = (table: string) => (bdd.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
      bdd.prepare(`INSERT INTO "Site" ("id","name","domain","scopeValue","language","updatedAt") VALUES ('s1','S','s.com','s.com','fr',?)`).run(TS);
      bdd.prepare(`INSERT INTO "SeoRecommendation" ("id","siteId","source","fingerprint","title","updatedAt") VALUES ('c1','s1','AUDIT','f1','Titre',?)`).run(TS);
      bdd.prepare(`INSERT INTO "AutopilotSitePolicy" ("siteId","updatedAt") VALUES ('s1',?)`).run(TS);
      bdd.prepare(`INSERT INTO "AutopilotSiteState" ("siteId","updatedAt") VALUES ('s1',?)`).run(TS);
      bdd.prepare(`INSERT INTO "AutopilotStatusReport" ("id","siteId","weekKey","data","markdown","fileName") VALUES ('rp1','s1','2026-W44','{}','#','x.md')`).run();
      bdd.prepare(`INSERT INTO "AutopilotRecState" ("recommendationId","updatedAt") VALUES ('c1',?)`).run(TS);
      bdd.prepare(`INSERT INTO "AutopilotEvent" ("id","siteId","recommendationId","type","message") VALUES ('e1','s1','c1','AUTO_APPROVED','x')`).run();
      bdd.prepare(`INSERT INTO "AutopilotEvent" ("id","siteId","recommendationId","type","message") VALUES ('e2','s1',NULL,'PASS_TRIGGERED','y')`).run();

      // Recommandation : son état disparaît, l'événement reste mais n'y est plus rattaché.
      bdd.prepare(`DELETE FROM "SeoRecommendation" WHERE id='c1'`).run();
      expect(n("AutopilotRecState")).toBe(0);
      expect(n("AutopilotEvent")).toBe(2);
      expect((bdd.prepare(`SELECT recommendationId FROM "AutopilotEvent" WHERE id='e1'`).get() as { recommendationId: string | null }).recommendationId).toBeNull();

      // Site : tout ce qui lui est rattaché disparaît.
      bdd.prepare(`DELETE FROM "Site" WHERE id='s1'`).run();
      for (const t of ["AutopilotSitePolicy", "AutopilotSiteState", "AutopilotStatusReport", "AutopilotEvent"]) expect(n(t), t).toBe(0);
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 120_000);
});
