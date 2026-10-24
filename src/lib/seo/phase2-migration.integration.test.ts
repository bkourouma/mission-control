import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_phase2 » contre de VRAIES bases SQLite temporaires : caractère additif (8 tables, 5 colonnes ajoutées),
 * absence de dérive, valeurs par défaut, unicités, suppressions (Cascade / SetNull) et application sur une base déjà remplie
 * sans toucher une seule ligne existante.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "seo_phase2";
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

const NOUVELLES_TABLES = [
  "AuditStructuredIssue",
  "SeoBacklinkSnapshot",
  "SeoBacklink",
  "SeoReferringDomain",
  "SeoAiPrompt",
  "SeoAiVisibilityRun",
  "SeoAiVisibilityResult",
  "SeoWordPressConnection",
];

const COLONNES_AJOUTEES: Record<string, string[]> = {
  AuditPage: ["schemaItems"],
  SeoWritingDocument: ["wpPostId", "wpPostUrl", "wpSentAt", "wpStatus"],
};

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
  inserer(bdd, "Site", { id, name: id, domain: id + ".com", scopeValue: id + ".com", updatedAt: TS });
}

/** Un audit et une page pour un site ; renvoie l'identifiant de la page. */
function creerPage(bdd: Database.Database, siteId: string, auditId: string): number {
  inserer(bdd, "SiteAudit", { id: auditId, siteId, trigger: "MANUAL" });
  inserer(bdd, "AuditPage", { auditId, url: `https://${siteId}.com/` });
  return (lire(bdd, "AuditPage", `"auditId" = '${auditId}'`) as { id: number }).id;
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-phase2mig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la migration des alertes et rapports", () => {
    expect(dossierMigration() > "20261022120000_seo_alertes_rapports").toBe(true);
  });

  it("ne contient que des CREATE TABLE, des index et des ALTER TABLE ADD COLUMN nullables", () => {
    const sql = readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!);
    expect(creees.sort()).toEqual([...NOUVELLES_TABLES].sort());
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes.length).toBeGreaterThan(0);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[1]);

    const instructions = code
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    const alters = instructions.filter((i) => /^ALTER\b/i.test(i));
    const attendues = Object.entries(COLONNES_AJOUTEES).flatMap(([t, cols]) => cols.map((c) => `${t}.${c}`));
    expect(alters).toHaveLength(attendues.length);
    const vues: string[] = [];
    for (const a of alters) {
      // Colonne nullable, sans NOT NULL : les lignes existantes restent valides.
      const m = /^ALTER TABLE "(\w+)" ADD COLUMN "(\w+)" (TEXT|INTEGER|DATETIME)$/.exec(a);
      expect(m, a).not.toBeNull();
      vues.push(`${m![1]}.${m![2]}`);
    }
    expect(vues.sort()).toEqual(attendues.sort());
    for (const i of instructions.filter((x) => !/^ALTER\b/i.test(x))) expect(i).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) /);

    for (const m of code.matchAll(/REFERENCES "(\w+)"/g)) {
      expect([...NOUVELLES_TABLES, "Site", "SiteAudit", "AuditPage"]).toContain(m[1]);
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

  it("applique les valeurs par défaut de chaque table", () => {
    creerSite(bdd, "defauts");
    const pageId = creerPage(bdd, "defauts", "aud-defauts");
    expect(lire(bdd, "AuditPage", `"id" = ${pageId}`)).toMatchObject({ schemaItems: null });

    inserer(bdd, "AuditStructuredIssue", { auditId: "aud-defauts", pageId, type: "Product", severity: "error", message: "Prix manquant" });
    expect(lire(bdd, "AuditStructuredIssue", `"auditId" = 'aud-defauts'`)).toMatchObject({ property: null, code: "", syntax: null, value: null });

    inserer(bdd, "SeoBacklinkSnapshot", { id: "bs1", siteId: "defauts", date: "2026-10-24" });
    expect(lire(bdd, "SeoBacklinkSnapshot", `"id" = 'bs1'`)).toMatchObject({
      totalBacklinks: 0, referringDomains: 0, dofollow: 0, nofollow: 0, domainRank: null, breakdown: "{}", costUsd: 0,
    });
    inserer(bdd, "SeoBacklink", { snapshotId: "bs1", sourceUrl: "https://x.com/a", targetUrl: "https://defauts.com/" });
    expect(lire(bdd, "SeoBacklink", `"snapshotId" = 'bs1'`)).toMatchObject({ dofollow: 1, anchor: null, firstSeen: null, sourceRank: null });
    inserer(bdd, "SeoReferringDomain", { snapshotId: "bs1", domain: "x.com" });
    expect(lire(bdd, "SeoReferringDomain", `"snapshotId" = 'bs1'`)).toMatchObject({ backlinks: 0, rank: null, country: null });

    inserer(bdd, "SeoAiPrompt", { id: "ap1", siteId: "defauts", text: "Meilleure agence SEO à Abidjan ?", updatedAt: TS });
    expect(lire(bdd, "SeoAiPrompt", `"id" = 'ap1'`)).toMatchObject({ active: 1, origin: "manual" });
    inserer(bdd, "SeoAiVisibilityRun", { id: "ar1", siteId: "defauts" });
    expect(lire(bdd, "SeoAiVisibilityRun", `"id" = 'ar1'`)).toMatchObject({
      models: "[]", promptCount: 0, promptsSnapshot: null, estimatedCostUsd: 0, costUsd: 0, state: "RUNNING", finishedAt: null, error: null,
    });
    inserer(bdd, "SeoAiVisibilityResult", { runId: "ar1", promptId: "ap1", promptText: "q", model: "perplexity/sonar" });
    expect(lire(bdd, "SeoAiVisibilityResult", `"runId" = 'ar1'`)).toMatchObject({
      cited: 0, mentioned: 0, sourceRank: null, excerpt: null, sources: "[]", competitors: "[]", costUsd: 0, state: "OK", error: null,
    });

    inserer(bdd, "SeoWordPressConnection", { id: "wp1", siteId: "defauts", url: "https://blog.defauts.com", credentialsEnc: "x", updatedAt: TS });
    expect(lire(bdd, "SeoWordPressConnection", `"id" = 'wp1'`)).toMatchObject({ defaultCategoryId: null, lastTestAt: null, lastTestOk: null, lastTestMessage: null });

    inserer(bdd, "SeoWritingDocument", { id: "doc1", siteId: "defauts", siteDomain: "defauts.com", keyword: "seo", updatedAt: TS });
    expect(lire(bdd, "SeoWritingDocument", `"id" = 'doc1'`)).toMatchObject({ wpPostId: null, wpPostUrl: null, wpStatus: null, wpSentAt: null });
  });

  it("applique les unicités", () => {
    creerSite(bdd, "uni-a");
    creerSite(bdd, "uni-b");
    const refuse = (table: string, ligne: Record<string, string | number | null>) => expect(() => inserer(bdd, table, ligne)).toThrow(/UNIQUE|constraint/i);

    // une seule connexion WordPress par site
    inserer(bdd, "SeoWordPressConnection", { id: "uw-a", siteId: "uni-a", url: "https://a.com", credentialsEnc: "x", updatedAt: TS });
    refuse("SeoWordPressConnection", { id: "uw-a2", siteId: "uni-a", url: "https://a2.com", credentialsEnc: "x", updatedAt: TS });
    inserer(bdd, "SeoWordPressConnection", { id: "uw-b", siteId: "uni-b", url: "https://b.com", credentialsEnc: "x", updatedAt: TS });

    // une invite par site et texte
    inserer(bdd, "SeoAiPrompt", { id: "up-a", siteId: "uni-a", text: "Question", updatedAt: TS });
    refuse("SeoAiPrompt", { id: "up-a2", siteId: "uni-a", text: "Question", updatedAt: TS });
    inserer(bdd, "SeoAiPrompt", { id: "up-b", siteId: "uni-b", text: "Question", updatedAt: TS });

    // un résultat par relevé, invite et modèle
    inserer(bdd, "SeoAiVisibilityRun", { id: "ur-a", siteId: "uni-a" });
    const resultat = { runId: "ur-a", promptId: "up-a", promptText: "Question", model: "perplexity/sonar" };
    inserer(bdd, "SeoAiVisibilityResult", resultat);
    refuse("SeoAiVisibilityResult", resultat);
    inserer(bdd, "SeoAiVisibilityResult", { ...resultat, model: "autre/modele" });

    // un domaine référent par instantané
    inserer(bdd, "SeoBacklinkSnapshot", { id: "us-a", siteId: "uni-a", date: "2026-10-24" });
    inserer(bdd, "SeoBacklinkSnapshot", { id: "us-b", siteId: "uni-a", date: "2026-10-24" }); // deux relevés le même jour : permis
    inserer(bdd, "SeoReferringDomain", { snapshotId: "us-a", domain: "x.com" });
    refuse("SeoReferringDomain", { snapshotId: "us-a", domain: "x.com" });
    inserer(bdd, "SeoReferringDomain", { snapshotId: "us-b", domain: "x.com" });
  });

  it("supprimer un site emporte backlinks, invites, relevés, résultats, connexion WordPress et problèmes structurés", () => {
    const monter = (site: string) => {
      creerSite(bdd, site);
      const pageId = creerPage(bdd, site, site + "-aud");
      inserer(bdd, "AuditStructuredIssue", { auditId: site + "-aud", pageId, type: "t", severity: "error", message: "m" });
      inserer(bdd, "SeoBacklinkSnapshot", { id: site + "-bs", siteId: site, date: "2026-10-24" });
      inserer(bdd, "SeoBacklink", { snapshotId: site + "-bs", sourceUrl: "s", targetUrl: "t" });
      inserer(bdd, "SeoReferringDomain", { snapshotId: site + "-bs", domain: "d.com" });
      inserer(bdd, "SeoAiPrompt", { id: site + "-ap", siteId: site, text: "q", updatedAt: TS });
      inserer(bdd, "SeoAiVisibilityRun", { id: site + "-ar", siteId: site });
      inserer(bdd, "SeoAiVisibilityResult", { runId: site + "-ar", promptId: site + "-ap", promptText: "q", model: "m" });
      inserer(bdd, "SeoWordPressConnection", { id: site + "-wp", siteId: site, url: "https://x.com", credentialsEnc: "x", updatedAt: TS });
    };
    const comptes = (site: string) => ({
      structure: compter(bdd, "AuditStructuredIssue", `"auditId" = '${site}-aud'`),
      snapshots: compter(bdd, "SeoBacklinkSnapshot", `"siteId" = '${site}'`),
      liens: compter(bdd, "SeoBacklink", `"snapshotId" = '${site}-bs'`),
      domaines: compter(bdd, "SeoReferringDomain", `"snapshotId" = '${site}-bs'`),
      invites: compter(bdd, "SeoAiPrompt", `"siteId" = '${site}'`),
      releves: compter(bdd, "SeoAiVisibilityRun", `"siteId" = '${site}'`),
      resultats: compter(bdd, "SeoAiVisibilityResult", `"runId" = '${site}-ar'`),
      wordpress: compter(bdd, "SeoWordPressConnection", `"siteId" = '${site}'`),
    });
    const un = { structure: 1, snapshots: 1, liens: 1, domaines: 1, invites: 1, releves: 1, resultats: 1, wordpress: 1 };
    const zero = { structure: 0, snapshots: 0, liens: 0, domaines: 0, invites: 0, releves: 0, resultats: 0, wordpress: 0 };

    monter("suppr-a");
    monter("suppr-b");
    expect(comptes("suppr-a")).toEqual(un);

    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("suppr-a");

    expect(comptes("suppr-a")).toEqual(zero);
    expect(comptes("suppr-b")).toEqual(un);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });

  it("supprimer une page ou un audit emporte ses problèmes structurés", () => {
    creerSite(bdd, "page-site");
    const p1 = creerPage(bdd, "page-site", "page-aud1");
    // Deuxième audit du même site : la page porte la même URL, mais dans un autre audit.
    inserer(bdd, "SiteAudit", { id: "page-aud2", siteId: "page-site", trigger: "MANUAL" });
    inserer(bdd, "AuditPage", { auditId: "page-aud2", url: "https://page-site.com/" });
    const p2 = (lire(bdd, "AuditPage", `"auditId" = 'page-aud2'`) as { id: number }).id;
    for (const [aud, pageId] of [["page-aud1", p1], ["page-aud2", p2]] as const) {
      inserer(bdd, "AuditStructuredIssue", { auditId: aud, pageId, type: "t", severity: "warning", message: "m" });
    }
    bdd.prepare('DELETE FROM "AuditPage" WHERE "id" = ?').run(p1);
    expect(compter(bdd, "AuditStructuredIssue", `"auditId" = 'page-aud1'`)).toBe(0);
    bdd.prepare('DELETE FROM "SiteAudit" WHERE "id" = ?').run("page-aud2");
    expect(compter(bdd, "AuditStructuredIssue", `"auditId" = 'page-aud2'`)).toBe(0);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });

  it("supprimer une invite garde ses résultats (promptId remis à NULL, texte conservé)", () => {
    creerSite(bdd, "invite-site");
    inserer(bdd, "SeoAiVisibilityRun", { id: "iv-run", siteId: "invite-site" });
    for (const p of ["iv-a", "iv-b"]) {
      inserer(bdd, "SeoAiPrompt", { id: p, siteId: "invite-site", text: "texte " + p, updatedAt: TS });
      inserer(bdd, "SeoAiVisibilityResult", { runId: "iv-run", promptId: p, promptText: "texte " + p, model: "m" });
    }
    bdd.prepare('DELETE FROM "SeoAiPrompt" WHERE "id" = ?').run("iv-a");
    expect(compter(bdd, "SeoAiVisibilityResult", `"runId" = 'iv-run'`)).toBe(2);
    expect(lire(bdd, "SeoAiVisibilityResult", `"promptText" = 'texte iv-a'`)).toMatchObject({ promptId: null });
    expect(lire(bdd, "SeoAiVisibilityResult", `"promptText" = 'texte iv-b'`)).toMatchObject({ promptId: "iv-b" });
  });

  it("supprimer un instantané emporte ses liens et domaines, sans toucher les autres", () => {
    creerSite(bdd, "snap-site");
    for (const s of ["sn-a", "sn-b"]) {
      inserer(bdd, "SeoBacklinkSnapshot", { id: s, siteId: "snap-site", date: "2026-10-24" });
      inserer(bdd, "SeoBacklink", { snapshotId: s, sourceUrl: "s", targetUrl: "t" });
      inserer(bdd, "SeoReferringDomain", { snapshotId: s, domain: "d.com" });
    }
    bdd.prepare('DELETE FROM "SeoBacklinkSnapshot" WHERE "id" = ?').run("sn-a");
    expect(compter(bdd, "SeoBacklink", `"snapshotId" = 'sn-a'`)).toBe(0);
    expect(compter(bdd, "SeoReferringDomain", `"snapshotId" = 'sn-a'`)).toBe(0);
    expect(compter(bdd, "SeoBacklink", `"snapshotId" = 'sn-b'`)).toBe(1);
    expect(compter(bdd, "SeoReferringDomain", `"snapshotId" = 'sn-b'`)).toBe(1);
  });

  it("supprimer un site garde ses textes de rédaction (SetNull) avec leurs colonnes WordPress", () => {
    creerSite(bdd, "doc-site");
    inserer(bdd, "SeoWritingDocument", {
      id: "doc-wp", siteId: "doc-site", siteDomain: "doc-site.com", keyword: "seo", wpPostId: 42, wpPostUrl: "https://b.com/?p=42", wpStatus: "draft", wpSentAt: TS, updatedAt: TS,
    });
    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("doc-site");
    expect(lire(bdd, "SeoWritingDocument", `"id" = 'doc-wp'`)).toMatchObject({ siteId: null, wpPostId: 42, wpStatus: "draft" });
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

  function peupler(bdd: Database.Database) {
    inserer(bdd, "Site", { id: "siteA", name: "Site A", domain: "a.com", scopeValue: "a.com", language: "fr", updatedAt: TS });
    inserer(bdd, "Site", { id: "siteB", name: "Site B", domain: "b.com", scopeValue: "b.com", language: "en", updatedAt: TS });
    inserer(bdd, "SiteAudit", { id: "aud1", siteId: "siteA", trigger: "MANUAL", status: "SUCCESS", pagesCrawled: 12 });
    const pg = bdd.prepare('INSERT INTO "AuditPage" ("auditId","url","statusCode") VALUES (?,?,?)');
    pg.run("aud1", "https://a.com/", 200);
    pg.run("aud1", "https://a.com/404", 404);
    inserer(bdd, "SeoWritingDocument", { id: "docA", siteId: "siteA", siteDomain: "a.com", keyword: "agence seo", title: "Titre", content: "<p>Texte</p>", status: "VALIDATED", updatedAt: TS });
    inserer(bdd, "SeoWritingDocument", { id: "docB", siteId: "siteB", siteDomain: "b.com", keyword: "seo agency", updatedAt: TS });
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
      const colonnes = (t: string) => (bdd.pragma(`table_info("${t}")`) as { name: string }[]).map((c) => c.name);
      for (const [t, cols] of Object.entries(COLONNES_AJOUTEES)) for (const c of cols) expect(colonnes(t)).not.toContain(c);
      peupler(bdd);

      const avant = instantane(bdd, anciennes);
      for (const t of ["Site", "SiteAudit", "AuditPage", "SeoWritingDocument"]) expect(avant[t]!.length).toBeGreaterThan(0);

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      // Les 8 tables sont créées, vides.
      const apres = tables(bdd);
      expect(apres.filter((t) => !anciennes.includes(t)).sort()).toEqual([...NOUVELLES_TABLES].sort());
      for (const t of NOUVELLES_TABLES) expect(compter(bdd, t)).toBe(0);

      // Toutes les tables existantes sont identiques ; AuditPage et SeoWritingDocument gagnent des colonnes à NULL.
      const maintenant = instantane(bdd, anciennes);
      for (const t of anciennes.filter((x) => !(x in COLONNES_AJOUTEES))) expect(maintenant[t], t).toEqual(avant[t]);
      for (const [t, cols] of Object.entries(COLONNES_AJOUTEES)) {
        expect(maintenant[t]).toHaveLength(avant[t]!.length);
        maintenant[t]!.forEach((ligne, i) => {
          expect(ligne, t).toEqual({ ...avant[t]![i], ...Object.fromEntries(cols.map((c) => [c, null])) });
        });
      }

      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      // Les nouvelles tables sont utilisables et rattachées à des lignes existantes.
      inserer(bdd, "SeoWordPressConnection", { id: "w1", siteId: "siteA", url: "https://a.com", credentialsEnc: "x", updatedAt: TS });
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
