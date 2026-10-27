import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « superviseur_seo » (boîte de réception unique du superviseur SEO) contre de VRAIES bases SQLite temporaires :
 * caractère additif (trois tables, sept index, cinq colonnes facultatives sur ProjectRepo), absence de dérive, valeurs par
 * défaut, unicité, cascades, SetNull du run Claude et application sur une base déjà remplie sans toucher une ligne existante.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "superviseur_seo";
const NOUVELLES_TABLES = ["SeoActionRun", "SeoRecommendation", "SeoSupervisorPass"];
const COLONNES_REPO = ["integrationBranch", "installCommand", "buildCommand", "startCommand", "previewPort"];
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TS = "2026-10-27T00:00:00.000+00:00";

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

function creerRun(bdd: Database.Database, id: string): void {
  inserer(bdd, "ClaudeRun", { id, title: id, updatedAt: TS });
}

function creerReco(bdd: Database.Database, id: string, siteId: string, fingerprint = id): void {
  inserer(bdd, "SeoRecommendation", { id, siteId, source: "audit", fingerprint, title: id, updatedAt: TS });
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-supmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la migration des originalités de pages", () => {
    expect(dossierMigration() > "20261024200000_seo_phase3").toBe(true);
  });

  it("ne contient que trois CREATE TABLE, sept index et cinq ADD COLUMN sur ProjectRepo, sans DROP", () => {
    const sql = readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);

    const alters = [...code.matchAll(/ALTER TABLE "(\w+)" ADD COLUMN "(\w+)" (\w+)/g)];
    expect(alters.map((m) => m[2]!).sort()).toEqual([...COLONNES_REPO].sort());
    for (const m of alters) expect(m[1]).toBe("ProjectRepo");
    expect(code.match(/\bALTER\b/gi)).toHaveLength(5);
    // Colonnes facultatives : aucun NOT NULL ni DEFAULT sur les ajouts.
    for (const l of code.split("\n").filter((x) => /^ALTER TABLE/.test(x))) expect(l).not.toMatch(/NOT NULL|DEFAULT/i);

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!).sort();
    expect(creees).toEqual(NOUVELLES_TABLES);
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes).toHaveLength(7);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[1]);
    for (const m of code.matchAll(/REFERENCES "(\w+)"/g)) expect([...NOUVELLES_TABLES, "Site", "ClaudeRun"]).toContain(m[1]);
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

  it("ajoute les cinq colonnes facultatives de ProjectRepo, vides par défaut", () => {
    const infos = bdd.pragma('table_info("ProjectRepo")') as { name: string; notnull: number; dflt_value: string | null }[];
    for (const c of COLONNES_REPO) {
      const info = infos.find((i) => i.name === c);
      expect(info, c).toBeDefined();
      expect(info!.notnull).toBe(0);
      expect(info!.dflt_value).toBeNull();
    }
    inserer(bdd, "Project", { id: "pj-neuf", name: "Projet", updatedAt: TS });
    inserer(bdd, "ProjectRepo", { id: "r-neuf", projectId: "pj-neuf", fullName: "acme/neuf" });
    expect(lire(bdd, "ProjectRepo", `"id" = 'r-neuf'`)).toMatchObject({
      integrationBranch: null, installCommand: null, buildCommand: null, startCommand: null, previewPort: null,
    });
  });

  it("applique les valeurs par défaut d'une recommandation", () => {
    creerSite(bdd, "defauts");
    creerReco(bdd, "r1", "defauts");
    const r = lire(bdd, "SeoRecommendation", `"id" = 'r1'`);
    expect(r).toMatchObject({
      status: "PROPOSED", priority: "MEDIUM", effort: "MEDIUM", kind: "CODE", seenCount: 1, detail: "", rationale: "",
      sourceRef: null, pageUrl: null, claudeRunId: null, prUrl: null, prNumber: null, prState: null, ciState: null,
      integrationState: null, previewUrl: null, integrationBranch: null, lastError: null, dismissReason: null, decidedAt: null,
    });
    for (const c of ["firstSeenAt", "lastSeenAt", "createdAt"]) {
      expect(typeof r[c], c).toBe("string");
      expect(r[c], c).toBeTruthy();
    }
  });

  it("applique les valeurs par défaut d'une exécution et d'un passage du superviseur", () => {
    inserer(bdd, "SeoActionRun", { id: "a1", recommendationId: "r1", kind: "DELEGATE" });
    const a = lire(bdd, "SeoActionRun", `"id" = 'a1'`);
    expect(a).toMatchObject({ status: "RUNNING", log: "", finishedAt: null, costUsd: null });
    expect(typeof a.startedAt).toBe("string");

    inserer(bdd, "SeoSupervisorPass", { id: "pass1" });
    const p = lire(bdd, "SeoSupervisorPass", `"id" = 'pass1'`);
    expect(p).toMatchObject({ sitesChecked: 0, newRecommendations: 0, updatedRecommendations: 0, errors: "", trigger: "AUTO", finishedAt: null });
    expect(typeof p.startedAt).toBe("string");
  });

  it("refuse une recommandation sans site, une exécution sans recommandation et un run inconnu", () => {
    expect(() => creerReco(bdd, "orph", "inconnu")).toThrow(/FOREIGN KEY|constraint/i);
    expect(() => inserer(bdd, "SeoActionRun", { id: "aorph", recommendationId: "inconnue", kind: "DELEGATE" })).toThrow(/FOREIGN KEY|constraint/i);
    creerSite(bdd, "run-inconnu");
    expect(() =>
      inserer(bdd, "SeoRecommendation", { id: "rinc", siteId: "run-inconnu", source: "audit", fingerprint: "f", title: "t", claudeRunId: "nexiste-pas", updatedAt: TS }),
    ).toThrow(/FOREIGN KEY|constraint/i);
  });

  it("garantit l'unicité (site, empreinte) : même empreinte sur deux sites, doublon refusé sur un site", () => {
    creerSite(bdd, "uni-a");
    creerSite(bdd, "uni-b");
    creerReco(bdd, "ua1", "uni-a", "empreinte");
    creerReco(bdd, "ub1", "uni-b", "empreinte");
    expect(() => creerReco(bdd, "ua2", "uni-a", "empreinte")).toThrow(/UNIQUE|constraint/i);
    creerReco(bdd, "ua3", "uni-a", "autre");
    expect(compter(bdd, "SeoRecommendation", `"siteId" = 'uni-a'`)).toBe(2);
  });

  it("crée l'index (site, statut) et l'index unique (site, empreinte)", () => {
    const index = bdd.pragma('index_list("SeoRecommendation")') as { name: string; unique: number }[];
    expect(index.map((i) => i.name)).toContain("SeoRecommendation_siteId_status_idx");
    const colonnes = (bdd.pragma('index_info("SeoRecommendation_siteId_status_idx")') as { name: string }[]).map((c) => c.name);
    expect(colonnes).toEqual(["siteId", "status"]);
    expect(index.find((i) => i.name === "SeoRecommendation_siteId_fingerprint_key")?.unique).toBe(1);
  });

  it("supprimer un site emporte ses recommandations et leurs exécutions, sans toucher celles des autres", () => {
    for (const s of ["casc-a", "casc-b"]) {
      creerSite(bdd, s);
      creerReco(bdd, s + "-reco", s);
      inserer(bdd, "SeoActionRun", { id: s + "-run", recommendationId: s + "-reco", kind: "DELEGATE" });
    }
    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("casc-a");
    expect(compter(bdd, "SeoRecommendation", `"siteId" = 'casc-a'`)).toBe(0);
    expect(compter(bdd, "SeoActionRun", `"recommendationId" = 'casc-a-reco'`)).toBe(0);
    expect(compter(bdd, "SeoRecommendation", `"siteId" = 'casc-b'`)).toBe(1);
    expect(compter(bdd, "SeoActionRun", `"recommendationId" = 'casc-b-reco'`)).toBe(1);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });

  it("supprimer une recommandation emporte ses exécutions", () => {
    creerSite(bdd, "casc-reco");
    creerReco(bdd, "cr1", "casc-reco");
    creerReco(bdd, "cr2", "casc-reco");
    for (const [id, recommendationId] of [["ca1", "cr1"], ["ca2", "cr1"], ["ca3", "cr2"]] as const) inserer(bdd, "SeoActionRun", { id, recommendationId, kind: "DELEGATE" });
    bdd.prepare('DELETE FROM "SeoRecommendation" WHERE "id" = ?').run("cr1");
    expect(compter(bdd, "SeoActionRun", `"recommendationId" = 'cr1'`)).toBe(0);
    expect(compter(bdd, "SeoActionRun", `"recommendationId" = 'cr2'`)).toBe(1);
  });

  it("supprimer le run Claude met claudeRunId à NULL sans supprimer la recommandation", () => {
    creerSite(bdd, "setnull");
    creerRun(bdd, "run-x");
    inserer(bdd, "SeoRecommendation", { id: "sn1", siteId: "setnull", source: "audit", fingerprint: "f", title: "t", claudeRunId: "run-x", updatedAt: TS });
    expect(lire(bdd, "SeoRecommendation", `"id" = 'sn1'`).claudeRunId).toBe("run-x");
    bdd.prepare('DELETE FROM "ClaudeRun" WHERE "id" = ?').run("run-x");
    expect(compter(bdd, "SeoRecommendation", `"id" = 'sn1'`)).toBe(1);
    expect(lire(bdd, "SeoRecommendation", `"id" = 'sn1'`).claudeRunId).toBeNull();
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

  function colonnes(bdd: Database.Database, table: string): string[] {
    return (bdd.pragma(`table_info("${table}")`) as { name: string }[]).map((c) => c.name);
  }

  /** Lignes de chaque table, restreintes aux colonnes données (ProjectRepo gagne des colonnes : on compare les anciennes). */
  function instantane(bdd: Database.Database, cols: Record<string, string[]>): Record<string, Record<string, unknown>[]> {
    return Object.fromEntries(
      Object.entries(cols).map(([n, c]) => [n, bdd.prepare(`SELECT ${c.map((x) => `"${x}"`).join(",")} FROM "${n}" ORDER BY rowid`).all() as Record<string, unknown>[]]),
    );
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
      const anciennesColonnes = Object.fromEntries(anciennes.map((t) => [t, colonnes(bdd, t)]));
      for (const c of COLONNES_REPO) expect(anciennesColonnes.ProjectRepo).not.toContain(c);

      creerSite(bdd, "siteA");
      inserer(bdd, "SeoWritingDocument", { id: "docA", siteId: "siteA", siteDomain: "siteA.com", keyword: "agence seo", title: "Titre", content: "<p>Texte</p>", status: "VALIDATED", updatedAt: TS });
      inserer(bdd, "Project", { id: "pjA", name: "Projet A", updatedAt: TS });
      inserer(bdd, "ProjectRepo", { id: "repoA", projectId: "pjA", fullName: "acme/a", siteId: "siteA", defaultBranch: "main", openPrs: 2 });
      creerRun(bdd, "runA");

      const avant = instantane(bdd, anciennesColonnes);
      for (const t of ["Site", "SeoWritingDocument", "Project", "ProjectRepo", "ClaudeRun"]) expect(avant[t]!.length).toBeGreaterThan(0);

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      const apres = tables(bdd);
      expect(apres.filter((t) => !anciennes.includes(t)).sort()).toEqual(NOUVELLES_TABLES);
      for (const t of NOUVELLES_TABLES) expect(compter(bdd, t)).toBe(0);
      // Aucune ligne existante n'a bougé ; seule ProjectRepo gagne ses cinq colonnes, vides sur la ligne existante.
      expect(instantane(bdd, anciennesColonnes)).toEqual(avant);
      for (const t of anciennes.filter((x) => x !== "ProjectRepo")) expect(colonnes(bdd, t)).toEqual(anciennesColonnes[t]);
      expect(colonnes(bdd, "ProjectRepo").filter((c) => !anciennesColonnes.ProjectRepo!.includes(c)).sort()).toEqual([...COLONNES_REPO].sort());
      expect(lire(bdd, "ProjectRepo", `"id" = 'repoA'`)).toMatchObject({
        integrationBranch: null, installCommand: null, buildCommand: null, startCommand: null, previewPort: null, defaultBranch: "main", openPrs: 2,
      });

      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      inserer(bdd, "SeoRecommendation", { id: "rec1", siteId: "siteA", source: "audit", fingerprint: "f", title: "t", claudeRunId: "runA", updatedAt: TS });
      inserer(bdd, "SeoActionRun", { id: "act1", recommendationId: "rec1", kind: "DELEGATE" });
      inserer(bdd, "SeoSupervisorPass", { id: "pass1" });
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
