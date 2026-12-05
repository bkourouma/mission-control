import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { BRAND_FOLD_MAP, BRAND_FOLD_STRIPPED, foldBrandText, isBrandQuery } from "./gsc-brand";
import { brandFilterSql, brandSqlCondition } from "./gsc-brand-sql";

/** Le classement SQL doit être EXACTEMENT celui de isBrandQuery, contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");

const QUERIES = [
  "IMMOTOPIA", "immotopia", "immo-topia", "immo topia avis", "immotópia", "Immo–Topia", "immo_topia", "immo.topia", "l'immotopia", "ImmoTopia’s",
  "location abidjan", "agence immobilière", "100% immotopia", "taux_ 100%", "50%", "a_b", "x%y", "café olympique", "CAFÉ OLYMPIQUE", "cafe olympique",
  "Œuvre d'art", "oeuvre d art", "ÆON", "aeon", "naïve", "NAÏVE", "ñandú", "garçon", "GARÇON", "ÀÂÄ", "ÉÈÊË", "ÎÏ", "ÔÖ", "ÙÛÜ", "ŸÿÇ", "", "ab", "immo\ttopia", "alliance consultants", "Alliance-Consultants Abidjan", "un autre sujet",
  // Caractères où l'ancien pli SQL et le pli JS divergeaient : Latin étendu A, ø, espaces insécables, majuscules hors ASCII, grec, cyrillique.
  "immotōpia", "IMMOTŌPIA", "ęcole", "ĘCOLE", "bjørn", "BJØRN", "immo topia", "immo topia", "immo topia", "ĀĂĄ café", "ÉCLAT", "écłat", "ŒUVRE", "œuvre",
  "Σοφία", "σοφία", "Привет мир", "привет мир", "ΑΒΓ", "ŁÓDŹ", "łódź", "żółć", "école", "ecole", "ŠŽČ", "škola", "ŐŰ", "őű", "ß", "İstanbul", "istanbul",
];
const TERM_SETS: string[][] = [
  ["immotopia"], ["immo topia", "alliance consultants"], ["café"], ["œuvre", "aeon"], ["100%"], ["a_b", "%"], ["ab"], ["l'immo"], ["garçon", "naïve", "ñandu"], [], ["ÉCLAT"], ["abidjan"],
  ["immotōpia"], ["ecole"], ["bjorn"], ["immo topia"], ["ŒUVRE"], ["Σοφία"], ["привет"], ["ΑΒΓ"], ["łodz", "zolc"], ["škola"], ["őű"], ["ß"], ["istanbul"],
  ["immotopia", "alliance", "cafe", "oeuvre", "abidjan", "naive", "garcon", "ecole", "eclat", "olympique"],
];

const CHARS = [...BRAND_FOLD_MAP.map(([c]) => c), ...BRAND_FOLD_STRIPPED, ..."ABCXYZabcxyz", "Ā", "Ø", "É", "Œ", "Ж", "Σ", "ß", "İ"];
const CHAR_PROBES = [...new Set(CHARS)].map((c) => `zz${c}zz`);

/** « agg » : requêtes dans GscQueryDay ET GscRow ; « row » : GscRow seule (repli sans agrégat) ; « chars » : une requête par caractère. */
async function seed() {
  for (const id of ["agg", "row", "other", "chars"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.test`, scopeValue: "" } });
  const unique = [...new Set(QUERIES)];
  const day = (siteId: string, query: string) => ({ siteId, date: "2026-12-01", query, clicks: 1, impressions: 2, positionSum: 3 });
  const row = (siteId: string, query: string) => ({ siteId, date: "2026-12-01", query, page: `https://${siteId}.test/`, country: "civ", device: "MOBILE", clicks: 1, impressions: 2, ctr: 0.5, position: 1 });
  await db.prisma.gscQueryDay.createMany({ data: unique.map((q) => day("agg", q)) });
  await db.prisma.gscRow.createMany({ data: unique.map((q) => row("agg", q)) });
  await db.prisma.gscRow.createMany({ data: unique.map((q) => row("row", q)) });
  await db.prisma.gscQueryDay.createMany({ data: CHAR_PROBES.map((q) => day("chars", q)) });
  // Un autre site : ses requêtes ne doivent jamais entrer dans le classement d'un site.
  await db.prisma.gscQueryDay.createMany({ data: [day("other", "requete-autre-site-immotopia")] });
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-brand-sql-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  await seed();
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function sqlSelect(terms: string[], mode: "brand" | "nonbrand", siteId = "agg"): Promise<Set<string>> {
  const cond = brandSqlCondition(Prisma.sql`"query"`, terms, mode, siteId);
  const table = siteId === "row" ? Prisma.sql`"GscRow"` : Prisma.sql`"GscQueryDay"`;
  const rows = await db.prisma.$queryRaw<Array<{ query: string }>>(Prisma.sql`SELECT DISTINCT "query" FROM ${table} WHERE "siteId" = ${siteId} AND ${cond}`);
  return new Set(rows.map((r) => r.query));
}

describe("brandSqlCondition équivalente à isBrandQuery", () => {
  for (const terms of TERM_SETS) {
    it(`termes ${JSON.stringify(terms)}`, async () => {
      const expectedBrand = new Set(QUERIES.filter((q) => isBrandQuery(q, terms)));
      const expectedNon = new Set(QUERIES.filter((q) => !isBrandQuery(q, terms)));
      for (const site of ["agg", "row"]) {
        expect(await sqlSelect(terms, "brand", site)).toEqual(expectedBrand);
        expect(await sqlSelect(terms, "nonbrand", site)).toEqual(expectedNon);
      }
    });
  }

  it("le pli SQL est exactement foldBrandText, caractère par caractère (table, caractères supprimés, majuscules)", async () => {
    for (const c of CHARS) {
      const term = foldBrandText(`zz${c}zz`);
      const expected = new Set(CHAR_PROBES.filter((q) => isBrandQuery(q, [term])));
      expect(expected.size).toBeGreaterThan(0);
      expect(await sqlSelect([term], "brand", "chars")).toEqual(expected);
    }
  });

  it("% et _ sont des caractères ordinaires (pas des jokers)", async () => {
    expect([...(await sqlSelect(["x%y"], "brand"))]).toEqual(["x%y"]); // « % » n'est pas un joker
    expect((await sqlSelect(["%%%"], "brand")).size).toBe(0);
    expect((await sqlSelect(["___"], "brand")).size).toBe(0); // « _ » est supprimé : terme vide, ignoré
  });

  it("requêtes d'un autre site ignorées ; fonctionne sur la table GscQueryDay", async () => {
    expect((await sqlSelect(["immotopia"], "brand", "other")).size).toBe(1);
    expect([...(await sqlSelect(["immotopia"], "brand", "agg"))].some((r) => r.includes("autre-site"))).toBe(false);
    expect((await sqlSelect(["immotopia"], "nonbrand", "other")).size).toBe(0);
  });

  it("plage de dates : seules les requêtes vues sur la plage sont pliées, le classement reste exact", async () => {
    await db.prisma.gscQueryDay.createMany({ data: [{ siteId: "other", date: "2026-11-01", query: "vieille requete immotopia", clicks: 1, impressions: 2, positionSum: 3 }] });
    const inRange = async (from: string, to: string) => {
      const cond = brandSqlCondition(Prisma.sql`"query"`, ["immotopia"], "brand", "other", { from, to });
      const rows = await db.prisma.$queryRaw<Array<{ query: string }>>(Prisma.sql`SELECT DISTINCT "query" FROM "GscQueryDay" WHERE "siteId" = ${"other"} AND ${cond}`);
      return rows.map((r) => r.query).sort();
    };
    expect(await inRange("2026-11-01", "2026-11-30")).toEqual(["vieille requete immotopia"]);
    expect(await inRange("2026-12-01", "2026-12-31")).toEqual(["requete-autre-site-immotopia"]);
    expect(await inRange("2026-11-01", "2026-12-31")).toHaveLength(2);
    expect(await inRange("2025-01-01", "2025-01-31")).toEqual([]);
  });

  it("sans terme : marque = toujours faux, hors marque = toujours vrai", async () => {
    expect((await sqlSelect([], "brand")).size).toBe(0);
    expect((await sqlSelect([], "nonbrand")).size).toBe(new Set(QUERIES).size);
    expect((await sqlSelect(["ab"], "brand")).size).toBe(0); // terme trop court : ignoré
  });

  it("brandFilterSql : null pour « all » ou filtre absent", () => {
    expect(brandFilterSql(Prisma.sql`v`, null, "s")).toBeNull();
    expect(brandFilterSql(Prisma.sql`v`, undefined, "s")).toBeNull();
    expect(brandFilterSql(Prisma.sql`v`, { mode: "all", terms: ["x"] }, "s")).toBeNull();
    expect(brandFilterSql(Prisma.sql`v`, { mode: "brand", terms: ["abc"] }, "s")).not.toBeNull();
  });
});
