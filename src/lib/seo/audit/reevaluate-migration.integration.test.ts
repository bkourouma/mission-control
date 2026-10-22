import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « seo_audit_reevaluation » (SiteAudit.reevaluateRequestedAt) contre de VRAIES bases SQLite temporaires :
 * base neuve, passage depuis l'état précédent avec données, caractère additif, absence de dérive avec le schéma.
 */

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "prisma", "migrations");
const PRISMA_CLI = join(ROOT, "node_modules/prisma/build/index.js");
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

function migrationName(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_seo_audit_reevaluation"));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-reevalmig-"));
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function prismaCli(args: string[], url: string, cwd = ROOT): string {
  return execFileSync(process.execPath, [PRISMA_CLI, ...args], { cwd, env: { ...process.env, DATABASE_URL: url }, stdio: "pipe", encoding: "utf8" });
}

describe("migration seo_audit_reevaluation", () => {
  it("est additive : un seul ALTER TABLE ADD COLUMN, ni DROP, ni RENAME, ni CREATE TABLE", () => {
    const sql = readFileSync(join(MIGRATIONS, migrationName(), "migration.sql"), "utf8");
    expect(sql).toMatch(/ALTER TABLE "SiteAudit" ADD COLUMN "reevaluateRequestedAt" DATETIME/);
    expect(sql).not.toMatch(/\b(DROP|RENAME|CREATE\s+TABLE)\b/i);
    expect(sql.match(/ALTER TABLE/gi)).toHaveLength(1);
  });

  it("base neuve : la colonne existe, nullable, sans valeur par défaut, et Prisma l'écrit et la relit", async () => {
    const url = toUrl(join(dir, "neuve.db"));
    prismaCli(["migrate", "deploy"], url);
    process.env.DATABASE_URL = url;
    const db = await import("@/lib/db");
    try {
      const cols = await db.prisma.$queryRaw<{ name: string; type: string; notnull: number; dflt_value: string | null }[]>`PRAGMA table_info("SiteAudit")`;
      const col = cols.find((c) => c.name === "reevaluateRequestedAt");
      expect(col).toBeDefined();
      expect(col!.type).toBe("DATETIME");
      expect(Number(col!.notnull)).toBe(0);
      expect(col!.dflt_value).toBeNull();

      const site = await db.prisma.site.create({ data: { name: "T", domain: "exemple.com", scopeValue: "exemple.com" } });
      const audit = await db.prisma.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL" } });
      expect((await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: audit.id } })).reevaluateRequestedAt).toBeNull();
      const when = new Date("2026-10-21T10:00:00Z");
      await db.prisma.siteAudit.update({ where: { id: audit.id }, data: { reevaluateRequestedAt: when } });
      expect((await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: audit.id } })).reevaluateRequestedAt).toEqual(when);
      await db.prisma.siteAudit.update({ where: { id: audit.id }, data: { reevaluateRequestedAt: null } });
      expect((await db.prisma.siteAudit.findUniqueOrThrow({ where: { id: audit.id } })).reevaluateRequestedAt).toBeNull();
    } finally {
      await db.prisma.$disconnect();
    }
  }, 60_000);

  it("depuis l'état précédent : les données d'un audit existant sont intactes et le champ vaut null", async () => {
    const nom = migrationName();
    // Dossier de migrations SANS la nouvelle migration : l'état précédent.
    const avant = join(dir, "avant");
    mkdirSync(avant, { recursive: true });
    for (const entree of readdirSync(MIGRATIONS)) {
      if (entree === nom) continue;
      cpSync(join(MIGRATIONS, entree), join(avant, entree), { recursive: true });
    }
    const url = toUrl(join(dir, "ancienne.db"));
    // La configuration doit vivre dans le projet pour résoudre « prisma/config » ; fichier temporaire supprimé en fin de test.
    const cfg = join(ROOT, `prisma.avant-${process.pid}.config.ts`);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(
      cfg,
      `import { defineConfig } from "prisma/config";\nexport default defineConfig({ schema: ${JSON.stringify(join(ROOT, "prisma", "schema.prisma"))}, migrations: { path: ${JSON.stringify(avant)} }, datasource: { url: ${JSON.stringify(url)} } });\n`,
    );
    try {
      prismaCli(["migrate", "deploy", "--config", cfg], url);
    } finally {
      rmSync(cfg, { force: true });
    }

    // Une ligne SiteAudit insérée en SQL brut, avec l'ancien jeu de colonnes (sans reevaluateRequestedAt).
    const { DatabaseSync } = await import("node:sqlite");
    const raw = new DatabaseSync(join(dir, "ancienne.db"));
    raw.exec(`INSERT INTO "Site" ("id","name","domain","scopeValue","createdAt","updatedAt") VALUES ('s1','T','exemple.com','exemple.com',0,0)`);
    raw.exec(`INSERT INTO "SiteAudit" ("id","siteId","status","trigger","pagesCrawled","errorCount","healthScore") VALUES ('a1','s1','SUCCESS','MANUAL',12,3,87.5)`);
    raw.close();

    prismaCli(["migrate", "deploy"], url); // applique la nouvelle migration (dossier complet)
    const apres = new DatabaseSync(join(dir, "ancienne.db"));
    const ligne = apres.prepare(`SELECT "id","status","pagesCrawled","errorCount","healthScore","reevaluateRequestedAt" FROM "SiteAudit" WHERE "id" = 'a1'`).get() as Record<string, unknown>;
    apres.close();
    expect(ligne).toMatchObject({ id: "a1", status: "SUCCESS", pagesCrawled: 12, errorCount: 3, healthScore: 87.5, reevaluateRequestedAt: null });
  }, 90_000);

  it("aucune dérive entre les migrations et le schéma Prisma", () => {
    const sortie = prismaCli(["migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--script"], toUrl(join(dir, "diff.db")));
    expect(sortie).toMatch(/empty migration/i);
  }, 60_000);
});
