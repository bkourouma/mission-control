import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { gscPageScopeSql, landingPathScopeSql, matchesGscPage, matchesLandingPath, pageScopeRule } from "@/lib/seo/scope-filter";

const PAGES = [
  "https://exemple.com/blog",
  "https://exemple.com/blog/",
  "https://www.exemple.com/blog/article-1",
  "http://exemple.com/blog?utm=x",
  "https://exemple.com/blogger",
  "https://exemple.com/blog_x",
  "https://exemple.com/autre/blog/article",
  "https://autre.com/blog/article",
  "https://exemple.com/",
  "https://exemple.com/offre",
  "https://www.exemple.com/offre/",
  "https://exemple.com/offre?x=1",
  "https://exemple.com/offre/detail",
  "https://exemple.com/offres",
];

function sqlMatches(pages: string[], where: Prisma.Sql, column = "page"): string[] {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE t (${column} TEXT)`);
  const insert = db.prepare(`INSERT INTO t VALUES (?)`);
  for (const p of pages) insert.run(p);
  const query = Prisma.sql`SELECT ${Prisma.raw(`"${column}"`)} AS v FROM t WHERE ${where}`;
  const rows = db.prepare(query.sql).all(...query.values) as Array<{ v: string }>;
  db.close();
  return rows.map((r) => r.v);
}

describe("pageScopeRule", () => {
  it("ne filtre pas DOMAIN ni SUBDOMAIN", () => {
    expect(pageScopeRule("DOMAIN", "exemple.com")).toBeNull();
    expect(pageScopeRule("SUBDOMAIN", "blog.exemple.com")).toBeNull();
  });
  it("lit SUBFOLDER « hôte/chemin »", () => {
    expect(pageScopeRule("SUBFOLDER", "exemple.com/blog")).toEqual({ kind: "SUBFOLDER", hosts: ["exemple.com", "www.exemple.com"], path: "/blog", query: "" });
  });
  it("lit URL complète", () => {
    expect(pageScopeRule("URL", "https://www.exemple.com/offre/")).toMatchObject({ kind: "URL", path: "/offre", query: "" });
    expect(pageScopeRule("URL", "https://exemple.com/")).toMatchObject({ kind: "URL", path: "" });
  });
  it("renvoie null pour une valeur inexploitable", () => {
    expect(pageScopeRule("SUBFOLDER", "exemple.com")).toBeNull();
    expect(pageScopeRule("URL", "pas une url")).toBeNull();
  });
});

describe("filtre de pages Search Console", () => {
  it("SUBFOLDER : le dossier et ce qu'il contient, pas /blogger ni les jokers LIKE", () => {
    const rule = pageScopeRule("SUBFOLDER", "exemple.com/blog")!;
    const expected = PAGES.filter((p) => matchesGscPage(p, rule));
    expect(expected).toEqual([
      "https://exemple.com/blog",
      "https://exemple.com/blog/",
      "https://www.exemple.com/blog/article-1",
      "http://exemple.com/blog?utm=x",
    ]);
    expect(sqlMatches(PAGES, gscPageScopeSql(Prisma.sql`"page"`, rule)).sort()).toEqual([...expected].sort());
  });
  it("URL : cette page seule, avec ses variantes", () => {
    const rule = pageScopeRule("URL", "https://exemple.com/offre")!;
    const expected = PAGES.filter((p) => matchesGscPage(p, rule));
    expect(expected).toEqual(["https://exemple.com/offre", "https://www.exemple.com/offre/", "https://exemple.com/offre?x=1"]);
    expect(sqlMatches(PAGES, gscPageScopeSql(Prisma.sql`"page"`, rule)).sort()).toEqual([...expected].sort());
  });
  it("URL racine", () => {
    const rule = pageScopeRule("URL", "https://exemple.com/")!;
    expect(PAGES.filter((p) => matchesGscPage(p, rule))).toEqual(["https://exemple.com/"]);
    expect(sqlMatches(PAGES, gscPageScopeSql(Prisma.sql`"page"`, rule))).toEqual(["https://exemple.com/"]);
  });
  it("URL avec paramètres : exactement ces paramètres", () => {
    const rule = pageScopeRule("URL", "https://exemple.com/offre?x=1")!;
    expect(PAGES.filter((p) => matchesGscPage(p, rule))).toEqual(["https://exemple.com/offre?x=1"]);
    expect(sqlMatches(PAGES, gscPageScopeSql(Prisma.sql`"page"`, rule))).toEqual(["https://exemple.com/offre?x=1"]);
  });
});

describe("filtre de chemins GA4", () => {
  const LANDINGS = ["/blog", "/blog/", "/blog/article", "/blog?x=1", "/blogger", "/offre", "/offre/", "/offre?x=1", "/offre/detail", "/", "(not set)"];
  it("SUBFOLDER", () => {
    const rule = pageScopeRule("SUBFOLDER", "exemple.com/blog")!;
    const expected = LANDINGS.filter((l) => matchesLandingPath(l, rule));
    expect(expected).toEqual(["/blog", "/blog/", "/blog/article", "/blog?x=1"]);
    expect(sqlMatches(LANDINGS, landingPathScopeSql(Prisma.sql`"landingPage"`, rule), "landingPage").sort()).toEqual([...expected].sort());
  });
  it("URL", () => {
    const rule = pageScopeRule("URL", "https://exemple.com/offre")!;
    const expected = LANDINGS.filter((l) => matchesLandingPath(l, rule));
    expect(expected).toEqual(["/offre", "/offre/", "/offre?x=1"]);
    expect(sqlMatches(LANDINGS, landingPathScopeSql(Prisma.sql`"landingPage"`, rule), "landingPage").sort()).toEqual([...expected].sort());
  });
});
