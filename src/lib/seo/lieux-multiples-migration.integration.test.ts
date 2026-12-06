import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_mots_cles_lieux_multiples » (lot 18, décision H70) contre de VRAIES bases SQLite temporaires, appliquée par
 * `prisma migrate deploy` (le mécanisme du conteneur de production) :
 *  - opérations simples seulement (aucune table recréée, aucune ligne supprimée) ;
 *  - schéma et migrations concordent (`prisma migrate diff` vide) ;
 *  - sur une base remplie « d'avant » (lieu nul, lieu propre, code du pays explicite, orphelin) : aucune ligne perdue ni
 *    modifiée hors `placeKey`, clés étrangères intactes (SerpCheck, SeoRankCheck, SeoPaaQuestion) ;
 *  - nouvelles unicités (site, requête, lieu) et déclencheurs qui gardent `placeKey` juste pour une écriture qui l'ignore
 *    (ancienne version de l'application remise en service sur la base migrée).
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "seo_mots_cles_lieux_multiples";
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

function dossierMigration(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM_MIGRATION));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

const sqlSansCommentaires = () =>
  readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8")
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith("--"))
    .join("\n");

/** `prisma migrate deploy` avec un dossier de migrations et une base donnés (configuration Prisma temporaire). */
function deploy(projet: string, migrations: string, url: string): string {
  const config = join(projet, "prisma.config.mjs");
  writeFileSync(config, `export default { schema: ${JSON.stringify(SCHEMA)}, migrations: { path: ${JSON.stringify(migrations)} }, datasource: { url: ${JSON.stringify(url)} } };\n`);
  return execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy", "--config", config], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" }).toString();
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-lieuxmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("contenu de la migration", () => {
  it("trie après la migration qui l'a précédée sur master (20261205090000) ; d'autres migrations pourront venir après", () => {
    expect(dossierMigration() > "20261205090000_seo_rivaliser_fondations").toBe(true);
  });

  it("opérations simples : colonne avec défaut, remplissage, index recréés, déclencheurs ; aucune table recréée ni ligne supprimée", () => {
    const code = sqlSansCommentaires();
    expect(code).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(code).not.toMatch(/\bCREATE\s+TABLE\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);
    expect(code).not.toMatch(/\bDELETE\b/i);
    expect(code).not.toMatch(/\bINSERT\s+INTO\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).toContain('ALTER TABLE "SeoKeyword" ADD COLUMN "placeKey" INTEGER NOT NULL DEFAULT 0;');
    // Suppressions tolérantes : un index absent (autre nom sur une base) ne bloque pas le démarrage du conteneur.
    expect([...code.matchAll(/DROP INDEX IF EXISTS "(\w+)"/g)].map((m) => m[1]).sort()).toEqual(["SeoKeyword_seoSiteId_query_key", "SeoKeyword_siteId_query_key"]);
    expect(code.match(/\bDROP\s+INDEX\b/gi)).toHaveLength(2);
    expect([...code.matchAll(/CREATE UNIQUE INDEX "(\w+)" ON "SeoKeyword"\(([^)]*)\)/g)].map((m) => [m[1], m[2]]).sort()).toEqual([
      ["SeoKeyword_seoSiteId_query_placeKey_key", '"seoSiteId", "query", "placeKey"'],
      ["SeoKeyword_siteId_query_placeKey_key", '"siteId", "query", "placeKey"'],
    ]);
    // Seules écritures de données : le remplissage de placeKey (et le même calcul dans les déclencheurs).
    const updates = [...code.matchAll(/UPDATE "(\w+)" SET "(\w+)"/g)].map((m) => `${m[1]}.${m[2]}`);
    expect(new Set(updates)).toEqual(new Set(["SeoKeyword.placeKey"]));
    expect([...code.matchAll(/CREATE TRIGGER "(\w+)"/g)].map((m) => m[1]).sort()).toEqual(["SeoKeyword_placeKey_after_insert", "SeoKeyword_placeKey_after_update"]);
  });
});

describe("base neuve : migrate deploy, concordance avec schema.prisma, contraintes", () => {
  let fichier: string;
  let url: string;

  beforeAll(() => {
    fichier = join(dir, "neuve.db");
    url = toUrl(fichier);
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  }, 120_000);

  it("l'état des migrations ne dérive pas de schema.prisma (diff vide)", () => {
    // Code de sortie 2 (donc exception) s'il existe la moindre différence. Les déclencheurs ne sont pas vus par Prisma.
    const sortie = execFileSync(
      process.execPath,
      [PRISMA_CLI, "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--exit-code"],
      { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
    ).toString();
    expect(sortie).toContain("No difference detected");
  }, 120_000);

  it("index et déclencheurs en place ; anciennes unicités supprimées", () => {
    const bdd = new Database(fichier, { readonly: true });
    try {
      const objets = bdd.prepare(`SELECT type, name FROM sqlite_master WHERE tbl_name = 'SeoKeyword' AND type IN ('index','trigger') ORDER BY name`).all() as { type: string; name: string }[];
      const noms = objets.map((o) => o.name);
      expect(noms).toContain("SeoKeyword_siteId_query_placeKey_key");
      expect(noms).toContain("SeoKeyword_seoSiteId_query_placeKey_key");
      expect(noms).not.toContain("SeoKeyword_siteId_query_key");
      expect(noms).not.toContain("SeoKeyword_seoSiteId_query_key");
      expect(objets.filter((o) => o.type === "trigger").map((o) => o.name)).toEqual(["SeoKeyword_placeKey_after_insert", "SeoKeyword_placeKey_after_update"]);
    } finally {
      bdd.close();
    }
  });
});

describe("base remplie « d'avant » : aucune perte, clés étrangères intactes, nouvelles règles appliquées", () => {
  const dossiers = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const ts = "2026-11-01T00:00:00.000+00:00";

  function peupler(bdd: Database.Database) {
    const site = bdd.prepare('INSERT INTO "Site" ("id","name","domain","scopeValue","language","country","umamiWebsiteId","updatedAt") VALUES (?,?,?,?,?,?,?,?)');
    site.run("siteA", "Site A", "a.com", "a.com", "fr", "ci", "umami-a", ts);
    site.run("siteB", "Site B", "b.com", "b.com", "fr", "sn", null, ts);
    const kw = bdd.prepare(
      'INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","locationCode","locationLabel","languageCode","tags","source","updatedAt") VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    );
    kw.run("k-site", "umami-a", "a.com", "agence web", "TRACKED", "siteA", null, null, null, '["a"]', "manual", ts); // lieu du site
    kw.run("k-ville", "umami-a", "a.com", "audit seo", "TRACKED", "siteA", 1001, "Abidjan, Côte d'Ivoire", "fr", "[]", "csv", ts); // lieu propre
    kw.run("k-pays", "umami-a", "a.com", "agence seo", "REJECTED", "siteA", 2384, "Côte d'Ivoire", null, "[]", "manual", ts); // code du pays explicite
    kw.run("k-orphelin", "siteA", "a.com", "agence web", "PROPOSED", null, null, null, null, "[]", "agent", ts); // orphelin (seoSiteId nul, siteId = Site.id), même requête que k-site
    kw.run("k-orphelin2", "ancien-umami", "old.com", "logiciel immo", "TRACKED", null, 2840, "États-Unis", "en", "[]", "serper", ts); // orphelin d'un site supprimé
    kw.run("k-b", "siteB", "b.com", "agence web", "TRACKED", "siteB", null, null, null, "[]", "manual", ts); // même requête, autre site
    const serp = bdd.prepare('INSERT INTO "SerpCheck" ("id","keywordId","country","ownPosition","results") VALUES (?,?,?,?,?)');
    serp.run("s1", "k-site", "ci", 3, "[]");
    serp.run("s2", "k-orphelin2", "us", null, "[]");
    const rc = bdd.prepare('INSERT INTO "SeoRankCheck" ("siteId","keywordId","device","locationCode","languageCode","weekStart","position") VALUES (?,?,?,?,?,?,?)');
    rc.run("siteA", "k-site", "desktop", 2384, "fr", "2026-11-02", 4);
    rc.run("siteA", "k-ville", "mobile", 1001, "fr", "2026-11-02", 9);
    rc.run(null, "k-orphelin2", "desktop", 2840, "en", "2026-10-26", null);
    const paa = bdd.prepare('INSERT INTO "SeoPaaQuestion" ("siteId","keywordId","keyword","question") VALUES (?,?,?,?)');
    paa.run("siteA", "k-site", "agence web", "Combien coûte une agence web ?");
    paa.run("siteA", "k-ville", "audit seo", "Qu'est-ce qu'un audit SEO ?");
  }

  const colonnes = (bdd: Database.Database, table: string) => (bdd.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name);
  const lignes = (bdd: Database.Database, table: string) => bdd.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all() as Record<string, unknown>[];

  it("migrate deploy sur la base remplie : lignes et liens conservés, placeKey rempli, unicités (site, requête, lieu), déclencheurs", () => {
    const cible = dossierMigration();
    const projet = join(dir, "projet-rempli");
    const copie = join(projet, "migrations");
    mkdirSync(copie, { recursive: true });
    for (const d of dossiers.filter((x) => x < cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
    cpSync(join(MIGRATIONS, "migration_lock.toml"), join(copie, "migration_lock.toml"));
    const fichier = join(dir, "remplie.db");
    const url = toUrl(fichier);
    deploy(projet, copie, url);

    // 1. Base « d'avant » : remplie avec l'ancien schéma.
    let bdd = new Database(fichier);
    const avant: Record<string, Record<string, unknown>[]> = {};
    try {
      bdd.pragma("foreign_keys = ON");
      expect(colonnes(bdd, "SeoKeyword")).not.toContain("placeKey");
      peupler(bdd);
      for (const t of ["Site", "SeoKeyword", "SerpCheck", "SeoRankCheck", "SeoPaaQuestion"]) avant[t] = lignes(bdd, t);
    } finally {
      bdd.close();
    }

    // 2. Migration appliquée par le mécanisme de production (prisma migrate deploy), puis rejouée : rien de plus à appliquer.
    cpSync(join(MIGRATIONS, cible), join(copie, cible), { recursive: true });
    expect(deploy(projet, copie, url)).toContain(cible);
    expect(deploy(projet, copie, url)).toMatch(/No pending migrations to apply/i);

    bdd = new Database(fichier);
    try {
      bdd.pragma("foreign_keys = ON");
      // Aucune ligne perdue ni modifiée : les tables liées sont identiques, SeoKeyword aussi hors la nouvelle colonne.
      for (const t of ["Site", "SerpCheck", "SeoRankCheck", "SeoPaaQuestion"]) expect(lignes(bdd, t)).toEqual(avant[t]);
      const apres = lignes(bdd, "SeoKeyword");
      expect(apres.map((r) => Object.fromEntries(Object.entries(r).filter(([colonne]) => colonne !== "placeKey")))).toEqual(avant.SeoKeyword);
      expect(Object.fromEntries(apres.map((r) => [r.id, r.placeKey]))).toEqual({
        "k-site": 0,
        "k-ville": 1001,
        "k-pays": 2384,
        "k-orphelin": 0,
        "k-orphelin2": 2840,
        "k-b": 0,
      });
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      // 3. Nouvelles règles.
      const insert = bdd.prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","locationCode","placeKey","updatedAt") VALUES (?,?,?,?,?,?,?,?,?)');
      // Même requête, autre lieu, même site : accepté (une ligne par lieu).
      insert.run("n-abidjan", "umami-a", "a.com", "agence web", "TRACKED", "siteA", 1001, 1001, ts);
      // Même (site, requête, lieu) : refusé, par la clé seoSiteId comme par la clé siteId.
      expect(() => insert.run("n-dup", "umami-a", "a.com", "agence web", "TRACKED", "siteA", null, 0, ts)).toThrow(/UNIQUE constraint failed: SeoKeyword\.seoSiteId, SeoKeyword\.query, SeoKeyword\.placeKey/);
      expect(() => insert.run("n-dup2", "umami-a", "a.com", "audit seo", "TRACKED", null, 1001, 1001, ts)).toThrow(/UNIQUE constraint failed: SeoKeyword\.siteId, SeoKeyword\.query, SeoKeyword\.placeKey/);
      // Même requête au lieu du site sur un autre site : accepté.
      insert.run("n-autre", "siteB", "b.com", "audit seo", "TRACKED", "siteB", null, 0, ts);

      // 4. Ancienne version de l'application (ne connaît pas placeKey) : les déclencheurs gardent la clé juste.
      const ancien = bdd.prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","locationCode","updatedAt") VALUES (?,?,?,?,?,?,?,?)');
      ancien.run("o-ville", "siteB", "b.com", "nouveau mot", "TRACKED", "siteB", 1003, ts);
      ancien.run("o-site", "siteB", "b.com", "autre mot", "TRACKED", "siteB", null, ts);
      const cle = (id: string) => (bdd.prepare('SELECT "placeKey" FROM "SeoKeyword" WHERE "id" = ?').get(id) as { placeKey: number }).placeKey;
      expect(cle("o-ville")).toBe(1003);
      expect(cle("o-site")).toBe(0);
      bdd.prepare('UPDATE "SeoKeyword" SET "locationCode" = ? WHERE "id" = ?').run(1001, "o-site");
      expect(cle("o-site")).toBe(1001);
      bdd.prepare('UPDATE "SeoKeyword" SET "locationCode" = NULL WHERE "id" = ?').run("o-site");
      expect(cle("o-site")).toBe(0);
      // Clé incohérente écrite directement : corrigée.
      bdd.prepare('UPDATE "SeoKeyword" SET "placeKey" = 42 WHERE "id" = ?').run("k-ville");
      expect(cle("k-ville")).toBe(1001);
      // Un autre champ modifié : la clé ne bouge pas.
      bdd.prepare('UPDATE "SeoKeyword" SET "status" = ? WHERE "id" = ?').run("REJECTED", "k-ville");
      expect(cle("k-ville")).toBe(1001);

      // 5. Suppression d'une ligne : les liens suivent leurs règles (Cascade / SetNull), comme avant.
      bdd.prepare('DELETE FROM "SeoKeyword" WHERE "id" = ?').run("k-site");
      expect((bdd.prepare('SELECT count(*) n FROM "SeoRankCheck" WHERE "keywordId" = ?').get("k-site") as { n: number }).n).toBe(0);
      expect((bdd.prepare('SELECT "keywordId" FROM "SeoPaaQuestion" WHERE "question" = ?').get("Combien coûte une agence web ?") as { keywordId: string | null }).keywordId).toBeNull();
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 180_000);

  it("ancien index d'un autre nom : la migration passe quand même (pas de panne au démarrage) ; l'ancienne unicité reste et refuse un second lieu", () => {
    const cible = dossierMigration();
    const projet = join(dir, "projet-autre-nom");
    const copie = join(projet, "migrations");
    mkdirSync(copie, { recursive: true });
    for (const d of dossiers.filter((x) => x < cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
    cpSync(join(MIGRATIONS, "migration_lock.toml"), join(copie, "migration_lock.toml"));
    const fichier = join(dir, "autre-nom.db");
    const url = toUrl(fichier);
    deploy(projet, copie, url);

    let bdd = new Database(fichier);
    try {
      bdd.exec('DROP INDEX "SeoKeyword_siteId_query_key"; CREATE UNIQUE INDEX "ancien_nom_site_requete" ON "SeoKeyword"("siteId", "query");');
      peupler(bdd);
    } finally {
      bdd.close();
    }

    cpSync(join(MIGRATIONS, cible), join(copie, cible), { recursive: true });
    expect(deploy(projet, copie, url)).toContain(cible);

    bdd = new Database(fichier);
    try {
      const noms = (bdd.prepare(`SELECT name FROM sqlite_master WHERE tbl_name = 'SeoKeyword' AND type = 'index'`).all() as { name: string }[]).map((o) => o.name);
      expect(noms).toContain("ancien_nom_site_requete");
      expect(noms).toContain("SeoKeyword_siteId_query_placeKey_key");
      expect(noms).not.toContain("SeoKeyword_seoSiteId_query_key");
      // Second lieu refusé par l'ancienne unicité restée en place (l'application répond alors par un 409 lisible).
      const insert = bdd.prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","locationCode","placeKey","updatedAt") VALUES (?,?,?,?,?,?,?,?,?)');
      expect(() => insert.run("n-abidjan", "umami-a", "a.com", "agence web", "TRACKED", "siteA", 1001, 1001, ts)).toThrow(/UNIQUE constraint failed: SeoKeyword\.siteId, SeoKeyword\.query$/);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);
    } finally {
      bdd.close();
    }
  }, 180_000);
});
