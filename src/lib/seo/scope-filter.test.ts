import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { canonicalPath, gscPageScopeSql, landingPathScopeSql, matchesGscPage, matchesLandingPath, pageScopeRule } from "@/lib/seo/scope-filter";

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

describe("casse : chemin sensible, hôte et schéma attendus en minuscules (comme Search Console)", () => {
  const CASED = [
    "https://exemple.com/blog/x",
    "https://exemple.com/Blog/x",
    "https://exemple.com/BLOG",
    "https://exemple.com/blog/X",
    "HTTPS://EXEMPLE.COM/blog/x",
    "https://Www.Exemple.com/blog",
    "https://exemple.com/blog?Utm=A",
    "https://autre.com/blog/x",
  ];
  const sql = (rule: NonNullable<ReturnType<typeof pageScopeRule>>) => sqlMatches(CASED, gscPageScopeSql(Prisma.sql`"page"`, rule)).sort();

  it("SUBFOLDER « exemple.com/blog » : /Blog/x et /BLOG sont refusés, en mémoire comme en SQL", () => {
    const rule = pageScopeRule("SUBFOLDER", "exemple.com/blog")!;
    const expected = CASED.filter((p) => matchesGscPage(p, rule));
    expect(expected).toEqual(["https://exemple.com/blog/x", "https://exemple.com/blog/X", "https://exemple.com/blog?Utm=A"]);
    // Hôte ou schéma en majuscules : hors portée (règle 2 de scope-filter.ts), identique en SQL.
    expect(matchesGscPage("HTTPS://EXEMPLE.COM/blog/x", rule)).toBe(false);
    expect(matchesGscPage("https://Www.Exemple.com/blog", rule)).toBe(false);
    expect(matchesGscPage("https://www.exemple.com/blog", rule)).toBe(true);
    expect(matchesGscPage("https://exemple.com/Blog/x", rule)).toBe(false);
    expect(sql(rule)).toEqual([...expected].sort());
  });
  it("la casse saisie dans le filtre compte aussi : « exemple.com/Blog » ne prend pas /blog", () => {
    const rule = pageScopeRule("SUBFOLDER", "Exemple.com/Blog")!;
    expect(rule.hosts).toEqual(["exemple.com", "www.exemple.com"]);
    const expected = CASED.filter((p) => matchesGscPage(p, rule));
    expect(expected).toEqual(["https://exemple.com/Blog/x"]);
    expect(sql(rule)).toEqual(expected);
  });
  it("URL : chemin et paramètres sensibles à la casse", () => {
    const rule = pageScopeRule("URL", "https://exemple.com/blog?Utm=A")!;
    const expected = CASED.filter((p) => matchesGscPage(p, rule));
    expect(expected).toEqual(["https://exemple.com/blog?Utm=A"]);
    expect(sql(rule)).toEqual(expected);
  });
  it("GA4 : /Blog/x refusé, en mémoire comme en SQL", () => {
    const LANDINGS = ["/blog/x", "/Blog/x", "/BLOG", "/blog/X", "/blog?Utm=A"];
    const rule = pageScopeRule("SUBFOLDER", "exemple.com/blog")!;
    const expected = LANDINGS.filter((l) => matchesLandingPath(l, rule));
    expect(expected).toEqual(["/blog/x", "/blog/X", "/blog?Utm=A"]);
    expect(sqlMatches(LANDINGS, landingPathScopeSql(Prisma.sql`"landingPage"`, rule), "landingPage").sort()).toEqual([...expected].sort());
  });
});

describe("jokers GLOB et LIKE dans la portée", () => {
  it("« * », « [ », « % » et « _ » du filtre sont des caractères ordinaires (« [ » est encodé « %5B » comme dans Search Console ; « ? » commence les paramètres)", () => {
    const pages = ["https://exemple.com/a*b/x", "https://exemple.com/axb/x", "https://exemple.com/a%5Bb/x", "https://exemple.com/a[b/x", "https://exemple.com/a%25b/x", "https://exemple.com/a_b/x", "https://exemple.com/aab/x"];
    for (const value of ["a*b", "a[b", "a%25b", "a_b"]) {
      const rule = pageScopeRule("SUBFOLDER", `exemple.com/${value}`)!;
      const expected = pages.filter((p) => matchesGscPage(p, rule));
      expect(expected, value).toHaveLength(1);
      expect(sqlMatches(pages, gscPageScopeSql(Prisma.sql`"page"`, rule)), value).toEqual(expected);
    }
  });
});

describe("forme encodée des chemins (Search Console renvoie « %C3%A9 »)", () => {
  it("canonicalPath : UTF-8, espaces, majuscules, octets non réservés décodés, réservés gardés", () => {
    expect(canonicalPath("/café")).toBe("/caf%C3%A9");
    expect(canonicalPath("/caf%c3%a9")).toBe("/caf%C3%A9");
    expect(canonicalPath("/mon dossier")).toBe("/mon%20dossier");
    expect(canonicalPath("/%41bc%7e")).toBe("/Abc~");
    expect(canonicalPath("/a%2fb")).toBe("/a%2Fb");
    expect(canonicalPath("/100%")).toBe("/100%25");
    for (const p of ["/café", "/a%2fb", "/x y", "/%zz", "/日本"]) expect(canonicalPath(canonicalPath(p))).toBe(canonicalPath(p));
  });

  const ENC = [
    "https://exemple.com/caf%C3%A9",
    "https://exemple.com/caf%C3%A9/menu",
    "https://exemple.com/café/menu", // donnée non canonique : jamais retenue, ni en mémoire ni en SQL
    "https://exemple.com/mon%20dossier/page",
    "https://exemple.com/mon dossier/page",
    "https://exemple.com/a%2Fb/x",
    "https://exemple.com/a/b/x",
    "https://exemple.com/Abc/x",
  ];
  const both = (rule: NonNullable<ReturnType<typeof pageScopeRule>>) => {
    const expected = ENC.filter((p) => matchesGscPage(p, rule));
    expect(sqlMatches(ENC, gscPageScopeSql(Prisma.sql`"page"`, rule)).sort()).toEqual([...expected].sort());
    return expected;
  };

  it("SUBFOLDER : « café », « caf%C3%A9 » et « caf%c3%a9 » donnent la même portée", () => {
    const forms = ["exemple.com/café", "exemple.com/caf%C3%A9", "exemple.com/caf%c3%a9"].map((v) => pageScopeRule("SUBFOLDER", v)!);
    expect(forms[1]).toEqual(forms[0]);
    expect(forms[2]).toEqual(forms[0]);
    expect(both(forms[0])).toEqual(["https://exemple.com/caf%C3%A9", "https://exemple.com/caf%C3%A9/menu"]);
  });
  it("SUBFOLDER : espace et %20", () => {
    expect(pageScopeRule("SUBFOLDER", "exemple.com/mon dossier")).toEqual(pageScopeRule("SUBFOLDER", "exemple.com/mon%20dossier"));
    expect(both(pageScopeRule("SUBFOLDER", "exemple.com/mon dossier")!)).toEqual(["https://exemple.com/mon%20dossier/page"]);
  });
  it("SUBFOLDER : %2F reste un caractère du nom, pas une barre de dossier", () => {
    expect(both(pageScopeRule("SUBFOLDER", "exemple.com/a%2fb")!)).toEqual(["https://exemple.com/a%2Fb/x"]);
    expect(both(pageScopeRule("SUBFOLDER", "exemple.com/a")!)).toEqual(["https://exemple.com/a/b/x"]);
  });
  it("SUBFOLDER : %41 est « A » (octet non réservé)", () => {
    expect(both(pageScopeRule("SUBFOLDER", "exemple.com/%41bc")!)).toEqual(["https://exemple.com/Abc/x"]);
  });
  it("URL : une URL saisie avec « é » ou déjà encodée désigne la même page", () => {
    const decoded = pageScopeRule("URL", "https://exemple.com/café")!;
    expect(decoded).toEqual(pageScopeRule("URL", "https://exemple.com/caf%C3%A9"));
    expect(decoded.path).toBe("/caf%C3%A9");
    expect(both(decoded)).toEqual(["https://exemple.com/caf%C3%A9"]);
    expect(both(pageScopeRule("URL", "https://exemple.com/mon dossier/page")!)).toEqual(["https://exemple.com/mon%20dossier/page"]);
  });
  it("GA4 : mêmes règles sur les chemins d'arrivée", () => {
    const LANDINGS = ["/caf%C3%A9", "/caf%C3%A9/menu", "/café/menu", "/a%2Fb/x", "/a/b/x"];
    for (const [value, want] of [["exemple.com/café", ["/caf%C3%A9", "/caf%C3%A9/menu"]], ["exemple.com/a%2fb", ["/a%2Fb/x"]]] as const) {
      const rule = pageScopeRule("SUBFOLDER", value)!;
      const expected = LANDINGS.filter((l) => matchesLandingPath(l, rule));
      expect(expected).toEqual(want);
      expect(sqlMatches(LANDINGS, landingPathScopeSql(Prisma.sql`"landingPage"`, rule), "landingPage").sort()).toEqual([...expected].sort());
    }
  });
});
