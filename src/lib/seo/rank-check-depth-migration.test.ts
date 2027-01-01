import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it } from "vitest";

/** Migration « seo_rank_check_depth » sur une vraie base SQLite déjà peuplée : ajout, remplissage borné, retour arrière. */
const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const NOM = "20270101080000_seo_rank_check_depth";
const sqlOf = (m: string) => readFileSync(join(MIGRATIONS, m, "migration.sql"), "utf8");
let bdd: Database.Database;
afterEach(() => bdd?.close());

function baseAvant() {
  bdd = new Database(":memory:");
  const avant = readdirSync(MIGRATIONS, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name < NOM).map((d) => d.name).sort();
  for (const m of avant) bdd.exec(sqlOf(m));
  bdd.prepare(`INSERT INTO "SeoKeyword" ("id","siteId","siteDomain","query","status","updatedAt") VALUES ('k','s','a.com','mot','TRACKED','2026-10-01')`).run();
}
const serp = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => [i + 1, `c${i}.com`]));
const ajouter = (loc: number, week: string, results: string, position: number | null = null) =>
  bdd.prepare(`INSERT INTO "SeoRankCheck" ("keywordId","device","locationCode","languageCode","weekStart","position","results") VALUES ('k','desktop',?,'fr',?,?,?)`).run(loc, week, position, results);
const lignes = () => bdd.prepare(`SELECT * FROM "SeoRankCheck" ORDER BY "id"`).all() as Array<Record<string, unknown>>;

it("remplit le plus grand rang lu des deux dernières semaines, et rien d'autre", () => {
  baseAvant();
  ajouter(1, "2026-12-14", serp(20));
  ajouter(1, "2026-12-21", serp(97));
  ajouter(2, "2026-12-21", serp(18), 4);
  ajouter(3, "2026-12-21", "[]");
  ajouter(4, "2026-12-21", "pas du json");
  ajouter(5, "2026-12-21", '[[3,"a.com"],"x",7,["5","b.com"],[12,"c.com"]]');
  ajouter(1, "2026-12-28", serp(100));
  const avant = lignes();
  bdd.exec(sqlOf(NOM));
  const apres = lignes();
  expect(apres.map((l) => l.depthRead)).toEqual([null, 97, 18, null, null, 12, 100]);
  expect(apres.map(({ depthRead, ...l }) => (void depthRead, l))).toEqual(avant);
});

it("une semaine déjà réduite au top 20 par la rétention reste « inconnue », jamais « tronquée »", () => {
  baseAvant();
  ajouter(1, "2026-12-21", serp(20));
  ajouter(2, "2026-12-21", '[[1,"a.com"],[2,"b.com"],[88,"concurrent.com"]]');
  ajouter(1, "2026-12-28", serp(90));
  bdd.exec(sqlOf(NOM));
  expect(lignes().map((l) => l.depthRead)).toEqual([null, null, 90]);
});

it("le SQL de retour écrit dans les commentaires remet la base d'avant et libère la migration", () => {
  baseAvant();
  ajouter(1, "2026-12-21", serp(97));
  const avant = lignes();
  bdd.exec(`CREATE TABLE "_prisma_migrations" ("migration_name" TEXT)`);
  bdd.prepare(`INSERT INTO "_prisma_migrations" VALUES (?), ('autre')`).run(NOM);
  const sql = sqlOf(NOM);
  bdd.exec(sql);
  const retour = sql.split("\n").filter((l) => /^--\s{3}(ALTER|DELETE|DROP)/.test(l)).map((l) => l.replace(/^--\s+/, "")).join("\n");
  bdd.exec(retour);
  expect(lignes()).toEqual(avant);
  expect(bdd.prepare(`SELECT * FROM "_prisma_migrations"`).all()).toEqual([{ migration_name: "autre" }]);
});
