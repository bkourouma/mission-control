import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { choisirSortie, preparer } from "./preparer-base.mjs";

const RACINE = fileURLToPath(new URL("../..", import.meta.url));
const dossier = mkdtempSync(join(tmpdir(), "mc-recette-test-"));
afterAll(() => rmSync(dossier, { recursive: true, force: true }));

describe("choisirSortie", () => {
  it("refuse un fichier dans le dépôt, la base réelle et un mauvais suffixe", () => {
    expect(() => choisirSortie(["--sortie", join(RACINE, "data", "x.db")])).toThrow(/HORS du dépôt/);
    expect(() => choisirSortie(["--sortie", join(dossier, "mission-control.db")])).toThrow(/base réelle/);
    expect(() => choisirSortie(["--sortie", join(dossier, "x.txt")])).toThrow(/\.db/);
    expect(() => choisirSortie(["--sortie"])).toThrow();
  });
  it("accepte un fichier hors dépôt", () => {
    expect(choisirSortie(["--sortie", join(dossier, "ok.db")])).toBe(join(dossier, "ok.db"));
  });
});

describe("preparer", () => {
  it("crée une base migrée avec 2 sites, des mots-clés, tâches, cartes et le réglage du chat ; refuse d'écraser sans --ecraser", () => {
    const fichier = join(dossier, "recette.db");
    const r = preparer(["--sortie", fichier]);
    expect(r.databaseUrl).toBe(`file:${fichier.split("\\").join("/")}`);
    expect(r.sites.map((s) => s.id)).toEqual(["recette-site-a", "recette-site-b"]);
    const Database = createRequire(join(RACINE, "package.json"))("better-sqlite3");
    const db = new Database(fichier, { readonly: true });
    const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    expect([n("Site"), n("SeoKeyword"), n("SeoTask"), n("Project"), n("Milestone")]).toEqual([2, 9, 4, 1, 3]);
    expect(db.prepare("SELECT chatMonthlyCapUsd AS c FROM SeoAiSettings").get().c).toBe(5);
    expect(db.prepare("SELECT COUNT(*) AS n FROM _prisma_migrations").get().n).toBeGreaterThan(10);
    db.close();
    expect(() => preparer(["--sortie", fichier])).toThrow(/existe déjà/);
    expect(preparer(["--sortie", fichier, "--ecraser"]).taches).toHaveLength(4);
  }, 120_000);
});
