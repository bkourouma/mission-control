import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_motscles_ia » contre de VRAIES bases SQLite temporaires :
 * caractère additif, absence de dérive, valeurs par défaut, unicités, suppressions (SetNull / Cascade),
 * cache Labs existant réutilisé, et application sur une base déjà remplie sans toucher une seule ligne existante.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "seo_motscles_ia";
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

const NOUVELLES_TABLES = [
  "SeoKeywordList",
  "SeoKeywordListItem",
  "SeoContentStrategy",
  "SeoWritingProfile",
  "SeoWritingDocument",
  "SeoWritingVersion",
  "SeoAiSpend",
  "SeoAiSettings",
];

function dossierMigration(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM_MIGRATION));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-motclesmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la migration de réévaluation de l'audit", () => {
    expect(dossierMigration() > "20261021210000_seo_audit_reevaluation").toBe(true);
  });

  it("ne contient que des CREATE TABLE / CREATE INDEX sur les 8 nouvelles tables", () => {
    const sql = readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bALTER\b/i);
    // « ON DELETE CASCADE / SET NULL » des clés étrangères est légitime : on le retire avant de chercher des écritures de données.
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!);
    expect(creees.sort()).toEqual([...NOUVELLES_TABLES].sort());
    const indexes = [...code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes.length).toBeGreaterThan(0);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[1]);
    // Toute instruction est un CREATE TABLE ou un CREATE INDEX.
    const instructions = code
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const i of instructions) expect(i).toMatch(/^CREATE (TABLE|UNIQUE INDEX|INDEX) /);
    // La seule référence à une table existante est la clé étrangère vers Site.
    for (const m of code.matchAll(/REFERENCES "(\w+)"/g)) {
      expect([...NOUVELLES_TABLES, "Site"]).toContain(m[1]);
    }
  });
});

describe("base neuve : migrate deploy + Prisma", () => {
  let db: typeof import("@/lib/db");
  let url: string;

  beforeAll(async () => {
    url = toUrl(join(dir, "neuve.db"));
    process.env.DATABASE_URL = url;
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    db = await import("@/lib/db");
  }, 90_000);

  afterAll(async () => {
    await db?.prisma.$disconnect();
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

  it("applique les valeurs par défaut de chaque modèle", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Défauts", domain: "defauts.com", scopeValue: "defauts.com" } });

    const liste = await p.seoKeywordList.create({ data: { siteId: site.id, name: "Ma liste" } });
    expect(liste).toMatchObject({ tags: "[]", siteId: site.id });

    const element = await p.seoKeywordListItem.create({ data: { listId: liste.id, keyword: "agence seo", locationCode: 2250, languageCode: "fr" } });
    expect(element).toMatchObject({ data: "{}", dataAt: null, tags: "[]", note: null, locationLabel: null });

    const strategie = await p.seoContentStrategy.create({ data: { siteId: site.id, seeds: '["agence seo"]', locationCode: 2250, languageCode: "fr" } });
    expect(strategie).toMatchObject({ status: "PENDING", result: null, costUsd: 0, error: null, completedAt: null });

    const fiche = await p.seoWritingProfile.create({ data: { siteId: site.id } });
    expect(fiche).toMatchObject({ activity: "", audience: "", tone: 3, avoidWords: "[]", instructions: "" });

    const document = await p.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: "defauts.com", keyword: "agence seo" } });
    expect(document).toMatchObject({
      status: "DRAFT",
      type: "ARTICLE",
      languageCode: "fr",
      title: "",
      brief: "{}",
      content: "",
      author: "vous",
      locationCode: null,
      sourceUrl: null,
    });

    const version = await p.seoWritingVersion.create({ data: { documentId: document.id, kind: "MANUAL_SAVE", content: "<p>x</p>" } });
    expect(version).toMatchObject({ title: "", label: null });

    const depense = await p.seoAiSpend.create({ data: { month: "2026-10", usage: "brief", model: "deepseek/deepseek-v4.1-flash-1017", costUsd: 0.002 } });
    expect(depense).toMatchObject({ inputTokens: 0, outputTokens: 0, cachedTokens: 0, costSource: "reported", generationId: null, documentId: null, siteId: null });
    expect(typeof depense.id).toBe("number");

    const reglages = await p.seoAiSettings.create({ data: {} });
    expect(reglages).toMatchObject({ id: 1, monthlyCapUsd: 30 });
  });

  it("applique les unicités", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Unicité", domain: "unicite-mc.com", scopeValue: "unicite-mc.com" } });
    const autre = await p.site.create({ data: { name: "Autre", domain: "autre-mc.com", scopeValue: "autre-mc.com" } });

    // un nom de liste par site
    const liste = await p.seoKeywordList.create({ data: { siteId: site.id, name: "Prioritaires" } });
    await expect(p.seoKeywordList.create({ data: { siteId: site.id, name: "Prioritaires" } })).rejects.toThrow();
    await p.seoKeywordList.create({ data: { siteId: autre.id, name: "Prioritaires" } });
    // les listes sans site (NULL) ne sont pas contraintes par la base : la logique le vérifie
    await p.seoKeywordList.create({ data: { siteId: null, name: "Sans site" } });
    await p.seoKeywordList.create({ data: { siteId: null, name: "Sans site" } });

    // un élément par liste, mot-clé, lieu et langue
    const element = { listId: liste.id, keyword: "agence seo", locationCode: 2250, languageCode: "fr" };
    await p.seoKeywordListItem.create({ data: element });
    await expect(p.seoKeywordListItem.create({ data: element })).rejects.toThrow();
    await p.seoKeywordListItem.create({ data: { ...element, locationCode: 2840 } });
    await p.seoKeywordListItem.create({ data: { ...element, languageCode: "en" } });
    await p.seoKeywordListItem.create({ data: { ...element, keyword: "autre mot" } });
    const autreListe = await p.seoKeywordList.create({ data: { siteId: site.id, name: "Autre liste" } });
    await p.seoKeywordListItem.create({ data: { ...element, listId: autreListe.id } });
    expect(await p.seoKeywordListItem.count({ where: { listId: liste.id } })).toBe(4);

    // une fiche par site
    await p.seoWritingProfile.create({ data: { siteId: site.id } });
    await expect(p.seoWritingProfile.create({ data: { siteId: site.id } })).rejects.toThrow();
    await p.seoWritingProfile.create({ data: { siteId: autre.id } });

    // une seule ligne de réglages IA (id = 1)
    await p.seoAiSettings.upsert({ where: { id: 1 }, update: {}, create: {} });
    await expect(p.seoAiSettings.create({ data: { id: 1 } })).rejects.toThrow();
    expect(await p.seoAiSettings.count()).toBe(1);
  });

  it("supprimer un site : stratégies et fiche partent, listes, documents, versions et dépenses sont conservés (siteId nul)", async () => {
    const p = db.prisma;
    const monter = async (domaine: string) => {
      const site = await p.site.create({ data: { name: domaine, domain: domaine, scopeValue: domaine } });
      const liste = await p.seoKeywordList.create({ data: { siteId: site.id, name: "Liste " + domaine } });
      await p.seoKeywordListItem.create({ data: { listId: liste.id, keyword: "mot", locationCode: 2250, languageCode: "fr" } });
      await p.seoContentStrategy.create({ data: { siteId: site.id, seeds: "[]", locationCode: 2250, languageCode: "fr" } });
      await p.seoWritingProfile.create({ data: { siteId: site.id } });
      const document = await p.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: domaine, keyword: "mot" } });
      await p.seoWritingVersion.create({ data: { documentId: document.id, kind: "AI_GENERATION", content: "<p>v1</p>" } });
      await p.seoWritingVersion.create({ data: { documentId: document.id, kind: "MANUAL_SAVE", content: "<p>v2</p>" } });
      const depense = await p.seoAiSpend.create({ data: { month: "2026-10", usage: "article", model: "m", costUsd: 0.01, siteId: site.id, documentId: document.id } });
      return { site, liste, document, depense };
    };
    const compter = async (m: Awaited<ReturnType<typeof monter>>) => ({
      listesDuSite: await p.seoKeywordList.count({ where: { siteId: m.site.id } }),
      strategies: await p.seoContentStrategy.count({ where: { siteId: m.site.id } }),
      fiches: await p.seoWritingProfile.count({ where: { siteId: m.site.id } }),
      documentsDuSite: await p.seoWritingDocument.count({ where: { siteId: m.site.id } }),
      depensesDuSite: await p.seoAiSpend.count({ where: { siteId: m.site.id } }),
    });

    const cible = await monter("suppr-a.com");
    const voisin = await monter("suppr-b.com");
    expect(await compter(cible)).toEqual({ listesDuSite: 1, strategies: 1, fiches: 1, documentsDuSite: 1, depensesDuSite: 1 });

    await p.site.delete({ where: { id: cible.site.id } });

    expect(await compter(cible)).toEqual({ listesDuSite: 0, strategies: 0, fiches: 0, documentsDuSite: 0, depensesDuSite: 0 });
    // conservés, détachés du site
    expect(await p.seoKeywordList.findUniqueOrThrow({ where: { id: cible.liste.id } })).toMatchObject({ siteId: null, name: "Liste suppr-a.com" });
    expect(await p.seoKeywordListItem.count({ where: { listId: cible.liste.id } })).toBe(1);
    expect(await p.seoWritingDocument.findUniqueOrThrow({ where: { id: cible.document.id } })).toMatchObject({ siteId: null, siteDomain: "suppr-a.com", keyword: "mot" });
    expect(await p.seoWritingVersion.count({ where: { documentId: cible.document.id } })).toBe(2);
    expect(await p.seoAiSpend.findUniqueOrThrow({ where: { id: cible.depense.id } })).toMatchObject({ siteId: null, documentId: cible.document.id });

    // le voisin n'est pas touché
    expect(await compter(voisin)).toEqual({ listesDuSite: 1, strategies: 1, fiches: 1, documentsDuSite: 1, depensesDuSite: 1 });
    expect(await p.seoKeywordListItem.count({ where: { listId: voisin.liste.id } })).toBe(1);
    expect(await p.seoWritingVersion.count({ where: { documentId: voisin.document.id } })).toBe(2);
    expect(await p.seoAiSpend.findUniqueOrThrow({ where: { id: voisin.depense.id } })).toMatchObject({ siteId: voisin.site.id, documentId: voisin.document.id });
  });

  it("supprimer une liste emporte ses éléments, sans toucher les autres listes", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Listes", domain: "listes-mc.com", scopeValue: "listes-mc.com" } });
    const a = await p.seoKeywordList.create({ data: { siteId: site.id, name: "A" } });
    const b = await p.seoKeywordList.create({ data: { siteId: site.id, name: "B" } });
    for (const l of [a, b]) {
      await p.seoKeywordListItem.create({ data: { listId: l.id, keyword: "un", locationCode: 2250, languageCode: "fr" } });
      await p.seoKeywordListItem.create({ data: { listId: l.id, keyword: "deux", locationCode: 2250, languageCode: "fr" } });
    }
    await p.seoKeywordList.delete({ where: { id: a.id } });
    expect(await p.seoKeywordListItem.count({ where: { listId: a.id } })).toBe(0);
    expect(await p.seoKeywordListItem.count({ where: { listId: b.id } })).toBe(2);
    expect(await p.seoKeywordList.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("supprimer un document emporte ses versions et laisse ses dépenses IA (documentId nul)", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Docs", domain: "docs-mc.com", scopeValue: "docs-mc.com" } });
    const cible = await p.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: "docs-mc.com", keyword: "a" } });
    const voisin = await p.seoWritingDocument.create({ data: { siteId: site.id, siteDomain: "docs-mc.com", keyword: "b" } });
    for (const d of [cible, voisin]) {
      await p.seoWritingVersion.create({ data: { documentId: d.id, kind: "AI_COMMAND", label: "Reformuler", content: "x" } });
      await p.seoAiSpend.create({ data: { month: "2026-10", usage: "command", model: "m", costUsd: 0.001, siteId: site.id, documentId: d.id } });
    }
    await p.seoWritingDocument.delete({ where: { id: cible.id } });
    expect(await p.seoWritingVersion.count({ where: { documentId: cible.id } })).toBe(0);
    expect(await p.seoAiSpend.count({ where: { documentId: cible.id } })).toBe(0);
    expect(await p.seoAiSpend.count({ where: { documentId: null, siteId: site.id } })).toBe(1);
    expect(await p.seoWritingVersion.count({ where: { documentId: voisin.id } })).toBe(1);
    expect(await p.seoAiSpend.count({ where: { documentId: voisin.id } })).toBe(1);
  });

  it("le cache Labs existant accepte des lignes de mots-clés avec son unicité habituelle (aucune nouvelle table)", async () => {
    const p = db.prisma;
    const ligne = { kind: "kw_overview", target: "agence seo|a1b2c3", locationCode: 2250, languageCode: "fr", payload: '{"volume":1000}', itemCount: 1 };
    const creee = await p.seoLabsCache.create({ data: ligne });
    expect(creee.collectedAt).toBeInstanceOf(Date);
    await expect(p.seoLabsCache.create({ data: ligne })).rejects.toThrow();
    // même mot-clé avec une autre empreinte de paramètres, un autre kind ou un autre lieu : lignes distinctes
    await p.seoLabsCache.create({ data: { ...ligne, target: "agence seo|d4e5f6" } });
    await p.seoLabsCache.create({ data: { ...ligne, kind: "kw_ideas_suggestions" } });
    await p.seoLabsCache.create({ data: { ...ligne, locationCode: 2840 } });
    expect(await p.seoLabsCache.count({ where: { target: { startsWith: "agence seo" } } })).toBe(4);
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
    const ts = "2026-10-01T00:00:00.000+00:00";
    const site = bdd.prepare('INSERT INTO "Site" ("id","name","domain","scopeValue","language","updatedAt") VALUES (?,?,?,?,?,?)');
    site.run("siteA", "Site A", "a.com", "a.com", "fr", ts);
    site.run("siteB", "Site B", "b.com", "b.com", "en", ts);
    const conc = bdd.prepare('INSERT INTO "SiteCompetitor" ("id","siteId","domain","name") VALUES (?,?,?,?)');
    conc.run("c1", "siteA", "concurrent-un.com", "Concurrent un");
    conc.run("c2", "siteA", "concurrent-deux.com", null);
    conc.run("c3", "siteB", "concurrent-trois.com", "Trois");
    const kw = bdd.prepare('INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","seoSiteId","updatedAt") VALUES (?,?,?,?,?,?,?)');
    kw.run("k1", "siteA", "a.com", "agence seo", "TRACKED", "siteA", ts);
    kw.run("k2", "siteA", "a.com", "référencement abidjan", "PROPOSED", "siteA", ts);
    kw.run("k3", "siteB", "b.com", "seo agency", "TRACKED", "siteB", ts);
    const rc = bdd.prepare('INSERT INTO "SeoRankCheck" ("siteId","keywordId","device","locationCode","languageCode","weekStart","position","url") VALUES (?,?,?,?,?,?,?,?)');
    rc.run("siteA", "k1", "desktop", 2384, "fr", "2026-10-12", 4, "https://a.com/seo");
    rc.run("siteA", "k1", "mobile", 2384, "fr", "2026-10-19", null, null);
    rc.run("siteA", "k2", "desktop", 2384, "fr", "2026-10-19", 12, "https://a.com/abidjan");
    rc.run("siteB", "k3", "desktop", 2840, "en", "2026-10-19", 7, "https://b.com/");
    const km = bdd.prepare('INSERT INTO "SeoKeywordMetric" ("query","locationCode","languageCode","volume","difficulty","intent","cpc","trend") VALUES (?,?,?,?,?,?,?,?)');
    km.run("agence seo", 2384, "fr", 880, 41, "commercial", 1.2, "[10,20,30]");
    km.run("seo agency", 2840, "en", 2400, 55, "commercial", 6.5, "[]");
    const sp = bdd.prepare('INSERT INTO "DataForSeoSpend" ("month","service","costUsd","taskId") VALUES (?,?,?,?)');
    sp.run("2026-10", "serp", 0.0006, "task-1");
    sp.run("2026-10", "keyword_overview", 0.01, null);
    const lc = bdd.prepare('INSERT INTO "SeoLabsCache" ("kind","target","locationCode","languageCode","payload","itemCount") VALUES (?,?,?,?,?,?)');
    lc.run("domain_overview", "a.com", 2384, "fr", '{"keywords":120}', 1);
    lc.run("ranked_keywords", "a.com", 2384, "fr", '[{"k":"agence seo"}]', 1);
    const au = bdd.prepare('INSERT INTO "SiteAudit" ("id","siteId","trigger","status","pagesCrawled") VALUES (?,?,?,?,?)');
    au.run("aud1", "siteA", "MANUAL", "DONE", 12);
    au.run("aud2", "siteB", "SCHEDULED", "QUEUED", 0);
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
    // Seules les migrations antérieures à la cible : une migration plus récente peut modifier une table que la cible crée.
    for (const d of dossiers.filter((x) => x < cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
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
      peupler(bdd);

      const avant = instantane(bdd, anciennes);
      for (const t of ["Site", "SiteCompetitor", "SeoKeyword", "SeoRankCheck", "SeoKeywordMetric", "DataForSeoSpend", "SeoLabsCache", "SiteAudit", "AuditPage"]) {
        expect(avant[t]!.length).toBeGreaterThan(0);
      }

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      // Les 8 tables sont créées, vides ; les tables existantes n'ont pas changé d'un octet (comptes et contenu).
      const apres = tables(bdd);
      expect(apres.filter((t) => !anciennes.includes(t)).sort()).toEqual([...NOUVELLES_TABLES].sort());
      for (const t of NOUVELLES_TABLES) expect((bdd.prepare(`SELECT count(*) n FROM "${t}"`).get() as { n: number }).n).toBe(0);
      expect(instantane(bdd, anciennes)).toEqual(avant);

      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      // Les nouvelles tables sont utilisables et rattachées à un site existant.
      bdd.prepare('INSERT INTO "SeoKeywordList" ("id","siteId","name","updatedAt") VALUES (?,?,?,?)').run("l1", "siteA", "Liste", "2026-10-22T00:00:00.000+00:00");
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
