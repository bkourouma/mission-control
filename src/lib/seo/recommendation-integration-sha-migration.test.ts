import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, it } from "vitest";

/** Migration « seo_recommendation_integration_sha » sur une vraie base SQLite déjà peuplée : ajout, puis retour arrière. */
const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const NOM = "20270101100000_seo_recommendation_integration_sha";
const sqlOf = (m: string) => readFileSync(join(MIGRATIONS, m, "migration.sql"), "utf8").replace(/\r\n/g, "\n");

it("ajoute une colonne vide sans toucher aux lignes ; le SQL de retour remet la base d'avant", () => {
  const bdd = new Database(":memory:");
  try {
    const avant = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name < NOM).map((d) => d.name).sort();
    for (const m of avant) bdd.exec(sqlOf(m));
    bdd.prepare(`INSERT INTO "Site" ("id","name","domain","scopeValue","updatedAt") VALUES ('s','S','s.com','s.com','2027-01-01')`).run();
    bdd.prepare(`INSERT INTO "SeoRecommendation" ("id","siteId","source","fingerprint","title","integrationState","updatedAt") VALUES ('r','s','AUDIT','f','T','PREVIEW_READY','2027-01-01')`).run();
    const lire = () => bdd.prepare(`SELECT * FROM "SeoRecommendation"`).all() as Array<Record<string, unknown>>;
    const lignes = lire();

    const sql = sqlOf(NOM);
    bdd.exec(sql);
    expect(lire()).toEqual(lignes.map((l) => ({ ...l, integrationSha: null })));

    bdd.exec(`CREATE TABLE "_prisma_migrations" ("migration_name" TEXT)`);
    bdd.prepare(`INSERT INTO "_prisma_migrations" VALUES (?), ('autre')`).run(NOM);
    bdd.exec(sql.split("\n").filter((l) => /^--\s{3}(ALTER|DELETE)/.test(l)).map((l) => l.replace(/^--\s+/, "")).join("\n"));
    expect(lire()).toEqual(lignes);
    expect(bdd.prepare(`SELECT * FROM "_prisma_migrations"`).all()).toEqual([{ migration_name: "autre" }]);
  } finally {
    bdd.close();
  }
});
