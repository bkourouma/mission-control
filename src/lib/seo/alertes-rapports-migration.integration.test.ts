import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_alertes_rapports » contre de VRAIES bases SQLite temporaires :
 * caractère additif (9 tables + une colonne ajoutée à AlertSettings), absence de dérive, valeurs par défaut,
 * unicités, suppressions (Cascade / SetNull), et application sur une base déjà remplie sans toucher une seule ligne existante.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "seo_alertes_rapports";
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

const NOUVELLES_TABLES = [
  "SeoAlert",
  "SeoAlertRule",
  "SeoSiteAlertSettings",
  "SeoPageProbe",
  "SeoIdea",
  "SeoTask",
  "SeoReport",
  "SeoReportRun",
  "SeoBranding",
];

const TS = "2026-10-22T00:00:00.000+00:00";

function dossierMigration(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM_MIGRATION));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

/** Insère une ligne (colonnes = clés de l'objet) en SQL direct. */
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
  inserer(bdd, "Site", { id, name: id, domain: id + ".com", scopeValue: id + ".com", updatedAt: TS });
}

function creerCompte(bdd: Database.Database, id: string): void {
  inserer(bdd, "Account", { id, label: id, email: id + "@exemple.com", provider: "IMAP", settings: "{}", credentialsEnc: "x", updatedAt: TS });
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-alertesmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la migration des mots-clés IA", () => {
    expect(dossierMigration() > "20261022090000_seo_motscles_ia").toBe(true);
  });

  it("ne contient que 9 CREATE TABLE, leurs index et l'unique ALTER TABLE AlertSettings ADD COLUMN", () => {
    const sql = readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);
    // « ON DELETE CASCADE / SET NULL » des clés étrangères est légitime : on le retire avant de chercher des écritures de données.
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!);
    expect(creees.sort()).toEqual([...NOUVELLES_TABLES].sort());
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes.length).toBeGreaterThan(0);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[1]);

    // Chaque instruction est un CREATE TABLE, un CREATE [UNIQUE] INDEX, ou l'unique ALTER ... ADD COLUMN sur AlertSettings.
    const instructions = code
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const alters = instructions.filter((i) => /^ALTER\b/i.test(i));
    expect(alters).toHaveLength(1);
    expect(alters[0]).toMatch(/^ALTER TABLE "AlertSettings" ADD COLUMN "alertSeo" BOOLEAN NOT NULL DEFAULT true$/);
    for (const i of instructions.filter((x) => !/^ALTER\b/i.test(x))) expect(i).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) /);

    // Les seules tables référencées sont les nouvelles, Site et Account.
    for (const m of code.matchAll(/REFERENCES "(\w+)"/g)) {
      expect([...NOUVELLES_TABLES, "Site", "Account"]).toContain(m[1]);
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
    // Code de sortie 2 (donc exception) s'il existe la moindre différence.
    const sortie = execFileSync(
      process.execPath,
      [PRISMA_CLI, "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--exit-code"],
      { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
    ).toString();
    expect(sortie).toContain("No difference detected");
  }, 90_000);

  it("applique les valeurs par défaut de chaque table", () => {
    creerSite(bdd, "defauts");

    inserer(bdd, "SeoAlert", { id: "al1", siteId: "defauts", kind: "page_error", dedupKey: "d-al1", subject: "https://defauts.com/", title: "Page en erreur" });
    const alerte = lire(bdd, "SeoAlert", `"id" = 'al1'`);
    expect(alerte).toMatchObject({ status: "OPEN", severity: "warning", detail: "{}", autoResolved: 0, resolvedAt: null, notifiedAt: null, ruleId: null });
    expect(alerte.firstSeenAt).toBeTruthy();
    expect(alerte.lastSeenAt).toBeTruthy();

    inserer(bdd, "SeoSiteAlertSettings", { siteId: "defauts", updatedAt: TS });
    expect(lire(bdd, "SeoSiteAlertSettings", `"siteId" = 'defauts'`)).toMatchObject({
      enabled: 1,
      pageError: 1,
      positionDrop: 1,
      leaveTop10: 1,
      newKeywords: 1,
      trafficDrop: 1,
      newBlockingIssue: 1,
      competitorAhead: 1,
      weeklyDigest: 1,
      taskReminders: 1,
      positionDropPlaces: 5,
      trafficDropPct: 30,
      trafficMinClicks: 20,
      newKeywordMinImpressions: 10,
      priorityTag: "prioritaire",
    });

    inserer(bdd, "SeoIdea", { id: "id1", siteId: "defauts", type: "content", source: "gsc", dedupKey: "d-id1", title: "Idée", updatedAt: TS });
    expect(lire(bdd, "SeoIdea", `"id" = 'id1'`)).toMatchObject({ priority: "medium", status: "NEW", rationale: "{}", page: null, keyword: null });

    inserer(bdd, "SeoTask", { id: "ta1", siteId: "defauts", title: "Tâche", updatedAt: TS });
    expect(lire(bdd, "SeoTask", `"id" = 'ta1'`)).toMatchObject({ type: "other", priority: "NORMAL", status: "TODO", sourceKind: "manual", completedAt: null });

    inserer(bdd, "SeoReport", { id: "re1", siteId: "defauts", name: "Rapport", updatedAt: TS });
    expect(lire(bdd, "SeoReport", `"id" = 're1'`)).toMatchObject({
      template: "custom",
      blocks: "[]",
      schedule: "none",
      recipients: "[]",
      autoSend: 1,
      periodPreset: "last_month",
      senderAccountId: null,
    });

    inserer(bdd, "SeoReportRun", { id: "ru1", reportId: "re1", siteId: "defauts", periodStart: "2026-09-01", periodEnd: "2026-09-30", dedupKey: "d-ru1" });
    expect(lire(bdd, "SeoReportRun", `"id" = 'ru1'`)).toMatchObject({ status: "DRAFT", sentAt: null, pdfPath: null });

    inserer(bdd, "SeoBranding", { updatedAt: TS });
    expect(lire(bdd, "SeoBranding", "1 = 1")).toMatchObject({ id: 1, name: "", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logoMime: null, logoData: null });

    inserer(bdd, "SeoAlertRule", { id: "ru-regle", siteId: "defauts", name: "Règle", target: "keyword", condition: "position_below", threshold: 10, updatedAt: TS });
    expect(lire(bdd, "SeoAlertRule", `"id" = 'ru-regle'`)).toMatchObject({ enabled: 1, keywordId: null, tag: null, device: null });

    inserer(bdd, "SeoPageProbe", { siteId: "defauts", url: "https://defauts.com/" });
    expect(lire(bdd, "SeoPageProbe", `"siteId" = 'defauts'`)).toMatchObject({ failures: 0, lastStatus: null, lastCheckedAt: null, lastError: null });

    // Une ligne AlertSettings insérée sans préciser alertSeo reçoit 1.
    inserer(bdd, "AlertSettings", { id: "defaut-test", updatedAt: TS });
    expect(lire(bdd, "AlertSettings", `"id" = 'defaut-test'`)).toMatchObject({ alertSeo: 1 });
  });

  it("applique les unicités", () => {
    creerSite(bdd, "uni-a");
    creerSite(bdd, "uni-b");
    const refuse = (table: string, ligne: Record<string, string | number | null>) => expect(() => inserer(bdd, table, ligne)).toThrow(/UNIQUE|constraint/i);

    // dedupKey unique pour les alertes, les idées et les rapports produits (tous sites confondus)
    const alerte = { id: "ua1", siteId: "uni-a", kind: "k", dedupKey: "dup-alerte", subject: "s", title: "t" };
    inserer(bdd, "SeoAlert", alerte);
    refuse("SeoAlert", { ...alerte, id: "ua2" });
    refuse("SeoAlert", { ...alerte, id: "ua3", siteId: "uni-b" });

    const idee = { id: "ui1", siteId: "uni-a", type: "t", source: "s", dedupKey: "dup-idee", title: "t", updatedAt: TS };
    inserer(bdd, "SeoIdea", idee);
    refuse("SeoIdea", { ...idee, id: "ui2" });

    inserer(bdd, "SeoReport", { id: "ur1", siteId: "uni-a", name: "R", updatedAt: TS });
    const run = { id: "urun1", reportId: "ur1", siteId: "uni-a", periodStart: "2026-09-01", periodEnd: "2026-09-30", dedupKey: "dup-run" };
    inserer(bdd, "SeoReportRun", run);
    refuse("SeoReportRun", { ...run, id: "urun2" });

    // un seul réglage d'alertes par site
    inserer(bdd, "SeoSiteAlertSettings", { siteId: "uni-a", updatedAt: TS });
    refuse("SeoSiteAlertSettings", { siteId: "uni-a", updatedAt: TS });
    inserer(bdd, "SeoSiteAlertSettings", { siteId: "uni-b", updatedAt: TS });

    // une sonde par site et URL ; la même URL est acceptée pour un autre site, et une autre URL pour le même site
    inserer(bdd, "SeoPageProbe", { siteId: "uni-a", url: "https://x.com/page" });
    refuse("SeoPageProbe", { siteId: "uni-a", url: "https://x.com/page" });
    inserer(bdd, "SeoPageProbe", { siteId: "uni-b", url: "https://x.com/page" });
    inserer(bdd, "SeoPageProbe", { siteId: "uni-a", url: "https://x.com/autre" });
    expect(compter(bdd, "SeoPageProbe", `"url" = 'https://x.com/page'`)).toBe(2);

    // une seule ligne d'identité visuelle (id = 1) : la ligne par défaut du test précédent existe déjà ou est créée ici
    bdd.prepare('INSERT OR IGNORE INTO "SeoBranding" ("id","updatedAt") VALUES (1, ?)').run(TS);
    refuse("SeoBranding", { id: 1, updatedAt: TS });
    expect(compter(bdd, "SeoBranding")).toBe(1);
  });

  it("supprimer un site emporte alertes, règles, réglages, sondes, idées, tâches, rapports et rapports produits", () => {
    const monter = (site: string) => {
      creerSite(bdd, site);
      inserer(bdd, "SeoAlertRule", { id: site + "-regle", siteId: site, name: "R", target: "keyword", condition: "c", threshold: 1, updatedAt: TS });
      inserer(bdd, "SeoAlert", { id: site + "-al", siteId: site, kind: "k", dedupKey: site + "-al", subject: "s", title: "t", ruleId: site + "-regle" });
      inserer(bdd, "SeoSiteAlertSettings", { siteId: site, updatedAt: TS });
      inserer(bdd, "SeoPageProbe", { siteId: site, url: "https://" + site + ".com/" });
      inserer(bdd, "SeoIdea", { id: site + "-idee", siteId: site, type: "t", source: "s", dedupKey: site + "-idee", title: "t", updatedAt: TS });
      inserer(bdd, "SeoTask", { id: site + "-tache", siteId: site, title: "t", updatedAt: TS });
      inserer(bdd, "SeoReport", { id: site + "-rap", siteId: site, name: "R", updatedAt: TS });
      inserer(bdd, "SeoReportRun", { id: site + "-run", reportId: site + "-rap", siteId: site, periodStart: "a", periodEnd: "b", dedupKey: site + "-run" });
    };
    const tables = ["SeoAlert", "SeoAlertRule", "SeoSiteAlertSettings", "SeoPageProbe", "SeoIdea", "SeoTask", "SeoReport", "SeoReportRun"];
    const parSite = (site: string) => Object.fromEntries(tables.map((t) => [t, compter(bdd, t, `"siteId" = '${site}'`)]));
    const un = Object.fromEntries(tables.map((t) => [t, 1]));
    const zero = Object.fromEntries(tables.map((t) => [t, 0]));

    monter("suppr-a");
    monter("suppr-b");
    expect(parSite("suppr-a")).toEqual(un);

    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("suppr-a");

    expect(parSite("suppr-a")).toEqual(zero);
    expect(parSite("suppr-b")).toEqual(un);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });

  it("supprimer un compte e-mail laisse le rapport et remet son compte d'envoi à NULL", () => {
    creerSite(bdd, "compte-site");
    creerCompte(bdd, "compte-a");
    creerCompte(bdd, "compte-b");
    inserer(bdd, "SeoReport", { id: "rc-a", siteId: "compte-site", name: "A", senderAccountId: "compte-a", updatedAt: TS });
    inserer(bdd, "SeoReport", { id: "rc-b", siteId: "compte-site", name: "B", senderAccountId: "compte-b", updatedAt: TS });
    bdd.prepare('DELETE FROM "Account" WHERE "id" = ?').run("compte-a");
    expect(lire(bdd, "SeoReport", `"id" = 'rc-a'`)).toMatchObject({ name: "A", senderAccountId: null });
    expect(lire(bdd, "SeoReport", `"id" = 'rc-b'`)).toMatchObject({ senderAccountId: "compte-b" });
  });

  it("supprimer une règle laisse ses alertes (ruleId remis à NULL)", () => {
    creerSite(bdd, "regle-site");
    for (const r of ["rg-a", "rg-b"]) {
      inserer(bdd, "SeoAlertRule", { id: r, siteId: "regle-site", name: r, target: "keyword", condition: "c", threshold: 1, updatedAt: TS });
      inserer(bdd, "SeoAlert", { id: "al-" + r, siteId: "regle-site", kind: "custom", dedupKey: "dk-" + r, subject: "s", title: "t", ruleId: r });
    }
    bdd.prepare('DELETE FROM "SeoAlertRule" WHERE "id" = ?').run("rg-a");
    expect(compter(bdd, "SeoAlertRule", `"id" = 'rg-a'`)).toBe(0);
    expect(lire(bdd, "SeoAlert", `"id" = 'al-rg-a'`)).toMatchObject({ ruleId: null });
    expect(lire(bdd, "SeoAlert", `"id" = 'al-rg-b'`)).toMatchObject({ ruleId: "rg-b" });
  });

  it("supprimer un rapport emporte ses rapports produits, sans toucher les autres", () => {
    creerSite(bdd, "rap-site");
    for (const r of ["rp-a", "rp-b"]) {
      inserer(bdd, "SeoReport", { id: r, siteId: "rap-site", name: r, updatedAt: TS });
      inserer(bdd, "SeoReportRun", { id: "run1-" + r, reportId: r, siteId: "rap-site", periodStart: "a", periodEnd: "b", dedupKey: "dk1-" + r });
      inserer(bdd, "SeoReportRun", { id: "run2-" + r, reportId: r, siteId: "rap-site", periodStart: "c", periodEnd: "d", dedupKey: "dk2-" + r });
    }
    bdd.prepare('DELETE FROM "SeoReport" WHERE "id" = ?').run("rp-a");
    expect(compter(bdd, "SeoReportRun", `"reportId" = 'rp-a'`)).toBe(0);
    expect(compter(bdd, "SeoReportRun", `"reportId" = 'rp-b'`)).toBe(2);
    expect(compter(bdd, "SeoReport", `"siteId" = 'rap-site'`)).toBe(1);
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

  function instantane(bdd: Database.Database, noms: string[]): Record<string, unknown[]> {
    return Object.fromEntries(noms.map((n) => [n, bdd.prepare(`SELECT * FROM "${n}" ORDER BY rowid`).all()]));
  }

  function peupler(bdd: Database.Database) {
    inserer(bdd, "Site", { id: "siteA", name: "Site A", domain: "a.com", scopeValue: "a.com", language: "fr", updatedAt: TS });
    inserer(bdd, "Site", { id: "siteB", name: "Site B", domain: "b.com", scopeValue: "b.com", language: "en", updatedAt: TS });
    creerCompte(bdd, "compteA");
    creerCompte(bdd, "compteB");
    // Réglages d'alertes avec des valeurs NON par défaut : la migration ne doit rien y changer, sauf ajouter alertSeo.
    inserer(bdd, "AlertSettings", {
      id: "default",
      enabled: 1,
      recipient: "+22500000000",
      enabledSince: TS,
      alertEmail: 0,
      alertBlocked: 0,
      alertYoutube: 0,
      morningDigest: 0,
      digestTime: "06:45",
      quietEnabled: 0,
      quietStart: "23:15",
      quietEnd: "06:30",
      updatedAt: TS,
    });
    const kw = bdd.prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","updatedAt") VALUES (?,?,?,?,?,?,?)');
    kw.run("k1", "siteA", "a.com", "agence seo", "TRACKED", "siteA", TS);
    kw.run("k2", "siteB", "b.com", "seo agency", "PROPOSED", "siteB", TS);
    const rc = bdd.prepare('INSERT INTO "SeoRankCheck" ("siteId","keywordId","device","locationCode","languageCode","weekStart","position","url") VALUES (?,?,?,?,?,?,?,?)');
    rc.run("siteA", "k1", "desktop", 2384, "fr", "2026-10-12", 4, "https://a.com/seo");
    rc.run("siteA", "k1", "mobile", 2384, "fr", "2026-10-19", null, null);
    rc.run("siteB", "k2", "desktop", 2840, "en", "2026-10-19", 7, "https://b.com/");
    const au = bdd.prepare('INSERT INTO "SiteAudit" ("id","siteId","trigger","status","pagesCrawled") VALUES (?,?,?,?,?)');
    au.run("aud1", "siteA", "MANUAL", "DONE", 12);
    const pg = bdd.prepare('INSERT INTO "AuditPage" ("auditId","url","statusCode") VALUES (?,?,?)');
    pg.run("aud1", "https://a.com/", 200);
    pg.run("aud1", "https://a.com/404", 404);
  }

  it("conserve intactes toutes les lignes préexistantes et laisse une base saine", () => {
    // Copie du dossier de migrations sans la nouvelle, appliquée par « migrate deploy » (configuration Prisma temporaire).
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
      // Avant la migration, la colonne alertSeo n'existe pas encore.
      const colonnesAvant = (bdd.pragma('table_info("AlertSettings")') as { name: string }[]).map((c) => c.name);
      expect(colonnesAvant).not.toContain("alertSeo");
      peupler(bdd);

      const avant = instantane(bdd, anciennes);
      for (const t of ["Site", "Account", "AlertSettings", "SeoKeyword", "SeoRankCheck", "SiteAudit", "AuditPage"]) {
        expect(avant[t]!.length).toBeGreaterThan(0);
      }

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      // Les 9 tables sont créées, vides.
      const apres = tables(bdd);
      expect(apres.filter((t) => !anciennes.includes(t)).sort()).toEqual([...NOUVELLES_TABLES].sort());
      for (const t of NOUVELLES_TABLES) expect(compter(bdd, t)).toBe(0);

      // Toutes les tables existantes sont identiques, colonne par colonne ; seule AlertSettings gagne alertSeo (= 1).
      const maintenant = instantane(bdd, anciennes);
      for (const t of anciennes.filter((x) => x !== "AlertSettings")) expect(maintenant[t], t).toEqual(avant[t]);
      const reglagesAvant = avant.AlertSettings as Record<string, unknown>[];
      const reglagesApres = maintenant.AlertSettings as Record<string, unknown>[];
      expect(reglagesApres).toHaveLength(reglagesAvant.length);
      expect(reglagesApres[0]).toEqual({ ...reglagesAvant[0], alertSeo: 1 });
      expect(reglagesApres[0]).toMatchObject({ enabled: 1, recipient: "+22500000000", alertEmail: 0, digestTime: "06:45", quietStart: "23:15" });

      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      // Les nouvelles tables sont utilisables et rattachées à un site et à un compte existants.
      inserer(bdd, "SeoReport", { id: "r1", siteId: "siteA", name: "Mensuel", senderAccountId: "compteA", updatedAt: TS });
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
