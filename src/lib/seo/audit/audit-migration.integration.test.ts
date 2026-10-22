import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_audit » contre de VRAIES bases SQLite temporaires :
 * base neuve (migrate deploy complet) puis usage via Prisma, cascade, unicités, caractère additif, absence de dérive.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

const NOUVELLES_TABLES = [
  "SiteAuditSettings",
  "SiteAudit",
  "AuditPage",
  "AuditLink",
  "AuditIssue",
  "SiteCheckOverride",
  "SiteCustomCheck",
  "PageSpeedMeasure",
];

function migrationAudit(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_seo_audit"));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-auditmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la dernière migration antérieure au chantier", () => {
    expect(migrationAudit() > "20261021130000").toBe(true);
  });

  it("ne contient que des CREATE TABLE / CREATE INDEX sur les nouvelles tables", () => {
    const sql = readFileSync(join(MIGRATIONS, migrationAudit(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bALTER\s+TABLE\b/i);
    // « ON DELETE CASCADE » des clés étrangères est légitime : on le retire avant de chercher des écritures de données.
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!);
    expect(creees.sort()).toEqual([...NOUVELLES_TABLES].sort());
    for (const m of code.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)) {
      expect(NOUVELLES_TABLES).toContain(m[1]);
    }
    // Les seules références à des tables existantes sont les clés étrangères vers Site.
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

  it("crée toutes les lignes d'un audit complet avec les valeurs par défaut", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });

    const reglages = await p.siteAuditSettings.create({ data: { siteId: site.id } });
    expect(reglages).toMatchObject({
      frequency: "DAILY",
      hour: 2,
      minute: 0,
      weekday: 1,
      bot: "MOBILE",
      requestsPerSecond: 2,
      maxPages: 5000,
      renderJs: false,
      sourceSite: true,
      sourceSitemap: true,
      sourceUrlList: false,
      urlList: "",
      includeRules: "[]",
      excludeRules: "[]",
      stripParams: "[]",
      httpCredentials: null,
      respectRobots: true,
      speedPages: "[]",
    });

    const audit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
    expect(audit).toMatchObject({ status: "QUEUED", pagesCrawled: 0, errorCount: 0, healthScore: null, detailsPurgedAt: null, settingsSnapshot: "{}" });

    const accueil = await p.auditPage.create({ data: { auditId: audit.id, url: "https://exemple.com/", statusCode: 200, depth: 0, title: "Accueil", titleLength: 7, inSitemap: true } });
    const page = await p.auditPage.create({ data: { auditId: audit.id, url: "https://exemple.com/a", statusCode: 404, depth: 1 } });
    expect(accueil).toMatchObject({ schemaInvalidCount: 0, indexable: true, blockedByRobots: false, h1Count: 0, rendered: false, redirectChain: "[]", hreflang: "[]", schemaTypes: "[]" });

    const lien = await p.auditLink.create({ data: { auditId: audit.id, fromPageId: accueil.id, toUrl: page.url, toPageId: page.id, isInternal: true, anchor: "A", toStatus: 404 } });
    expect(lien.nofollow).toBe(false);
    await p.auditLink.create({ data: { auditId: audit.id, fromPageId: accueil.id, toUrl: "https://autre.org/", isInternal: false } });

    await p.auditIssue.create({ data: { auditId: audit.id, checkId: "http-4xx", pageId: page.id, severity: "ERROR", detail: '{"code":404}' } });
    await p.auditIssue.create({ data: { auditId: audit.id, checkId: "custom:abc", pageId: null, severity: "NOTICE" } });

    await p.siteCheckOverride.create({ data: { siteId: site.id, checkId: "http-4xx", enabled: false } });
    const perso = await p.siteCustomCheck.create({
      data: { siteId: site.id, name: "Titres courts", severity: "WARNING", filter: '{"combinator":"and","children":[{"field":"titleLength","op":"lt","value":10}]}' },
    });
    expect(perso).toMatchObject({ enabled: true, report: null });

    const mesure = await p.pageSpeedMeasure.create({
      data: { siteId: site.id, auditId: audit.id, url: "https://exemple.com/", device: "MOBILE", date: "2026-10-21", cruxLcpMs: 2100, cruxScope: "ORIGINE", labScore: 88 },
    });
    expect(mesure).toMatchObject({ recommendations: "[]", cruxInpMs: null, error: null });

    expect(await p.auditIssue.count({ where: { auditId: audit.id } })).toBe(2);
    expect(await p.auditLink.count({ where: { auditId: audit.id } })).toBe(2);
  });

  it("supprimer le site supprime toutes ses données d'audit (cascade), et seulement les siennes", async () => {
    const p = db.prisma;
    const monter = async (domaine: string) => {
      const site = await p.site.create({ data: { name: domaine, domain: domaine, scopeValue: domaine } });
      await p.siteAuditSettings.create({ data: { siteId: site.id } });
      const audit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "SCHEDULED" } });
      const a = await p.auditPage.create({ data: { auditId: audit.id, url: `https://${domaine}/` } });
      const b = await p.auditPage.create({ data: { auditId: audit.id, url: `https://${domaine}/b` } });
      await p.auditLink.create({ data: { auditId: audit.id, fromPageId: a.id, toUrl: b.url, toPageId: b.id, isInternal: true } });
      await p.auditIssue.create({ data: { auditId: audit.id, checkId: "x", pageId: b.id, severity: "ERROR" } });
      await p.auditIssue.create({ data: { auditId: audit.id, checkId: "y", severity: "NOTICE" } });
      await p.siteCheckOverride.create({ data: { siteId: site.id, checkId: "x", enabled: false, severity: "WARNING" } });
      await p.siteCustomCheck.create({ data: { siteId: site.id, name: "c", severity: "NOTICE", filter: "{}" } });
      await p.pageSpeedMeasure.create({ data: { siteId: site.id, auditId: audit.id, url: a.url, device: "DESKTOP", date: "2026-10-21" } });
      return { site, audit };
    };
    const compter = async (siteId: string, auditId: string) => ({
      reglages: await p.siteAuditSettings.count({ where: { siteId } }),
      audits: await p.siteAudit.count({ where: { siteId } }),
      pages: await p.auditPage.count({ where: { auditId } }),
      liens: await p.auditLink.count({ where: { auditId } }),
      problemes: await p.auditIssue.count({ where: { auditId } }),
      surcharges: await p.siteCheckOverride.count({ where: { siteId } }),
      perso: await p.siteCustomCheck.count({ where: { siteId } }),
      mesures: await p.pageSpeedMeasure.count({ where: { siteId } }),
    });

    const cible = await monter("cascade-a.com");
    const voisin = await monter("cascade-b.com");
    expect(await compter(cible.site.id, cible.audit.id)).toEqual({ reglages: 1, audits: 1, pages: 2, liens: 1, problemes: 2, surcharges: 1, perso: 1, mesures: 1 });

    await p.site.delete({ where: { id: cible.site.id } });
    expect(await compter(cible.site.id, cible.audit.id)).toEqual({ reglages: 0, audits: 0, pages: 0, liens: 0, problemes: 0, surcharges: 0, perso: 0, mesures: 0 });
    expect(await compter(voisin.site.id, voisin.audit.id)).toEqual({ reglages: 1, audits: 1, pages: 2, liens: 1, problemes: 2, surcharges: 1, perso: 1, mesures: 1 });
  });

  it("supprimer un audit emporte ses pages, liens et problèmes mais garde les mesures PageSpeed (auditId remis à null)", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Audit seul", domain: "audit-seul.com", scopeValue: "audit-seul.com" } });
    const audit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
    const page = await p.auditPage.create({ data: { auditId: audit.id, url: "https://audit-seul.com/" } });
    await p.auditIssue.create({ data: { auditId: audit.id, checkId: "x", pageId: page.id, severity: "ERROR" } });
    await p.pageSpeedMeasure.create({ data: { siteId: site.id, auditId: audit.id, url: page.url, device: "MOBILE", date: "2026-10-21" } });
    await p.siteAudit.delete({ where: { id: audit.id } });
    expect(await p.auditPage.count({ where: { auditId: audit.id } })).toBe(0);
    expect(await p.auditIssue.count({ where: { auditId: audit.id } })).toBe(0);
    expect(await p.pageSpeedMeasure.findMany({ where: { siteId: site.id } })).toMatchObject([{ auditId: null }]);
  });

  it("supprimer une page supprime ses liens sortants et ses problèmes, et détache les liens entrants", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Pages", domain: "pages.com", scopeValue: "pages.com" } });
    const audit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
    const a = await p.auditPage.create({ data: { auditId: audit.id, url: "https://pages.com/" } });
    const b = await p.auditPage.create({ data: { auditId: audit.id, url: "https://pages.com/b" } });
    await p.auditLink.create({ data: { auditId: audit.id, fromPageId: a.id, toUrl: b.url, toPageId: b.id, isInternal: true } });
    await p.auditLink.create({ data: { auditId: audit.id, fromPageId: b.id, toUrl: a.url, toPageId: a.id, isInternal: true } });
    await p.auditIssue.create({ data: { auditId: audit.id, checkId: "x", pageId: b.id, severity: "ERROR" } });
    await p.auditPage.delete({ where: { id: b.id } });
    const liens = await p.auditLink.findMany({ where: { auditId: audit.id } });
    expect(liens).toHaveLength(1);
    expect(liens[0]).toMatchObject({ fromPageId: a.id, toPageId: null });
    expect(await p.auditIssue.count({ where: { auditId: audit.id } })).toBe(0);
  });

  it("indexe les clés étrangères enfants (suppression d'une page ou d'un audit sans balayage complet)", async () => {
    const indexes = async (table: string) => {
      const lignes = await db.prisma.$queryRawUnsafe<{ name: string }[]>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = '${table}'`,
      );
      return lignes.map((l) => l.name);
    };
    expect(await indexes("AuditLink")).toContain("AuditLink_toPageId_idx");
    expect(await indexes("AuditIssue")).toContain("AuditIssue_pageId_idx");
    expect(await indexes("PageSpeedMeasure")).toContain("PageSpeedMeasure_auditId_idx");
    // Les composites existants sont conservés.
    expect(await indexes("AuditLink")).toContain("AuditLink_auditId_toPageId_idx");
    expect(await indexes("AuditIssue")).toContain("AuditIssue_auditId_pageId_idx");
    // La colonne de tête de chaque index est bien la clé étrangère visée.
    const tete = async (index: string) => {
      const l = await db.prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA index_info('${index}')`);
      return l[0]?.name;
    };
    expect(await tete("AuditLink_toPageId_idx")).toBe("toPageId");
    expect(await tete("AuditIssue_pageId_idx")).toBe("pageId");
    expect(await tete("PageSpeedMeasure_auditId_idx")).toBe("auditId");
  });

  it("les suppressions par clé étrangère enfant passent par l'index (plan de requête SQLite, déterministe)", async () => {
    // Ce que fait la base quand une page disparaît : SetNull des liens entrants, cascade des problèmes. Sans index : balayage complet de la table.
    const plan = async (sql: string) =>
      (await db.prisma.$queryRawUnsafe<{ detail: string }[]>(`EXPLAIN QUERY PLAN ${sql}`)).map((l) => l.detail).join(" | ");
    const liens = await plan('DELETE FROM "AuditLink" WHERE "toPageId" = 1');
    expect(liens).toContain("AuditLink_toPageId_idx");
    expect(liens).not.toMatch(/SCAN/);
    const problemes = await plan('DELETE FROM "AuditIssue" WHERE "pageId" = 1');
    expect(problemes).toContain("AuditIssue_pageId_idx");
    expect(problemes).not.toMatch(/SCAN/);
    const mesures = await plan(`UPDATE "PageSpeedMeasure" SET "auditId" = NULL WHERE "auditId" = 'x'`);
    expect(mesures).toContain("PageSpeedMeasure_auditId_idx");
  });

  it("siteFacts vaut « {} » par défaut", async () => {
    const site = await db.prisma.site.create({ data: { name: "Faits", domain: "faits.com", scopeValue: "faits.com" } });
    const audit = await db.prisma.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
    expect(audit.siteFacts).toBe("{}");
  });

  // Banc de volume : non lancé par défaut (la durée dépend de la charge de la machine, donc instable en intégration continue).
  // SEO_PERF=1 npx vitest run src/lib/seo/audit/audit-migration.integration.test.ts
  it.skipIf(process.env.SEO_PERF !== "1")("supprimer 2 000 pages portant 100 000 liens reste rapide (pas de suppression quadratique)", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Gros", domain: "gros.com", scopeValue: "gros.com" } });
    const audit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
    // Insertion en SQL direct (CTE récursives) : 2 000 pages, 50 liens par page (100 000), 1 problème par page.
    await p.$executeRawUnsafe(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
       INSERT INTO "AuditPage" ("auditId", "url") SELECT '${audit.id}', 'https://gros.com/p' || i FROM n`,
    );
    const [{ min }] = await p.$queryRawUnsafe<{ min: number | bigint }[]>(`SELECT MIN(id) AS min FROM "AuditPage" WHERE "auditId" = '${audit.id}'`);
    const base = Number(min);
    await p.$executeRawUnsafe(
      `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 99999)
       INSERT INTO "AuditLink" ("auditId", "fromPageId", "toUrl", "toPageId", "isInternal")
       SELECT '${audit.id}', ${base} + (i / 50), 'https://gros.com/c' || i, ${base} + ((i * 7 + 1) % 2000), 1 FROM n`,
    );
    await p.$executeRawUnsafe(
      `INSERT INTO "AuditIssue" ("auditId", "checkId", "pageId", "severity") SELECT '${audit.id}', 'x', id, 'ERROR' FROM "AuditPage" WHERE "auditId" = '${audit.id}'`,
    );
    expect(await p.auditLink.count({ where: { auditId: audit.id } })).toBe(100_000);

    const debut = performance.now();
    // Suppression des pages seules (comme la purge de rétention) : chaque page vérifie ses liens entrants (SetNull) et ses problèmes (cascade).
    await p.auditPage.deleteMany({ where: { auditId: audit.id } });
    const duree = performance.now() - debut;
    console.info(`suppression de 2 000 pages / 100 000 liens : ${Math.round(duree)} ms`);

    expect(await p.auditPage.count({ where: { auditId: audit.id } })).toBe(0);
    expect(await p.auditLink.count({ where: { auditId: audit.id } })).toBe(0);
    expect(await p.auditIssue.count({ where: { auditId: audit.id } })).toBe(0);
    await p.site.delete({ where: { id: site.id } });
    // Sans index sur les clés étrangères enfants : 16 à 19 s mesurés (davantage sous charge). Avec : 1 à 2 s au repos, jusqu'à 7 s quand toute la suite tourne ;
    // le seuil sépare les deux régimes sans rendre le test instable. L'existence des index est aussi vérifiée plus haut.
    expect(duree).toBeLessThan(12_000);
  }, 60_000);

  it("applique les unicités", async () => {
    const p = db.prisma;
    const site = await p.site.create({ data: { name: "Unicité", domain: "unicite.com", scopeValue: "unicite.com" } });
    const audit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
    const autreAudit = await p.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });

    // une page par URL et par audit
    const page = await p.auditPage.create({ data: { auditId: audit.id, url: "https://unicite.com/" } });
    await expect(p.auditPage.create({ data: { auditId: audit.id, url: "https://unicite.com/" } })).rejects.toThrow();
    await p.auditPage.create({ data: { auditId: audit.id, url: "https://unicite.com/b" } });
    await p.auditPage.create({ data: { auditId: autreAudit.id, url: "https://unicite.com/" } });

    // un lien par page source et URL cible
    await p.auditLink.create({ data: { auditId: audit.id, fromPageId: page.id, toUrl: "https://unicite.com/b", isInternal: true } });
    await expect(p.auditLink.create({ data: { auditId: audit.id, fromPageId: page.id, toUrl: "https://unicite.com/b", isInternal: true } })).rejects.toThrow();

    // un seul réglage par site
    await p.siteAuditSettings.create({ data: { siteId: site.id } });
    await expect(p.siteAuditSettings.create({ data: { siteId: site.id } })).rejects.toThrow();

    // une surcharge par site et contrôle
    await p.siteCheckOverride.create({ data: { siteId: site.id, checkId: "x", enabled: true } });
    await expect(p.siteCheckOverride.create({ data: { siteId: site.id, checkId: "x", enabled: false } })).rejects.toThrow();

    // une mesure par page, appareil et jour
    const mesure = { siteId: site.id, url: "https://unicite.com/", device: "MOBILE" as const, date: "2026-10-21" };
    await p.pageSpeedMeasure.create({ data: mesure });
    await expect(p.pageSpeedMeasure.create({ data: mesure })).rejects.toThrow();
    await p.pageSpeedMeasure.create({ data: { ...mesure, device: "DESKTOP" } });
    await p.pageSpeedMeasure.create({ data: { ...mesure, date: "2026-10-22" } });
    await p.pageSpeedMeasure.create({ data: { ...mesure, url: "https://unicite.com/b" } });
    expect(await p.pageSpeedMeasure.count({ where: { siteId: site.id } })).toBe(4);
  });
});
