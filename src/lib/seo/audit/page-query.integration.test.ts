import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, seedAudit, seedPages, seedSite, resetAuditTables, type TestDb } from "./checks-logic-dbkit";
import type { PageRow } from "./checks-logic-types";
import type { FilterCondition, FilterGroup, FilterNode } from "./types-filter";

/** Explorateur de pages (filterToWhere + queryAuditPages) contre une VRAIE base SQLite temporaire (migrations réelles). */

let t: TestDb;
let pq: typeof import("./page-query");
let auditId: string;
let otherAuditId: string;

beforeAll(async () => {
  t = await openTestDb("mc-page-query-");
  pq = await import("./page-query");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const and = (...children: FilterNode[]): FilterGroup => ({ combinator: "and", children });
const or = (...children: FilterNode[]): FilterGroup => ({ combinator: "or", children });
const c = (field: FilterCondition["field"], op: FilterCondition["op"], value?: FilterCondition["value"]): FilterCondition => (value === undefined ? { field, op } : { field, op, value });

const U = (s: string) => `https://exemple.com/${s}`;

/** Jeu de pages : un nom court par page, l'URL est https://exemple.com/<nom>. */
const PAGES: Partial<PageRow>[] = [
  { url: U("a"), title: "Alpha Page", statusCode: 200, depth: 1, responseMs: 100, inlinks: 5, indexable: true, h1: "Titre", redirectChain: [{ url: U("old"), status: 301 }], hreflang: [{ lang: "fr", url: U("a") }, { lang: "en-GB", url: U("a-en") }], schemaTypes: ["Article", "BreadcrumbList"], lang: "fr" },
  { url: U("b"), title: null, statusCode: 404, depth: null, responseMs: null, inlinks: 0, indexable: false, h1: null, lang: null, fetchError: null },
  { url: U("c"), title: "", statusCode: 301, depth: 2, responseMs: 500, inlinks: 2, indexable: true, schemaTypes: [] },
  { url: U("d"), title: "Beta page", statusCode: 200, depth: 2, responseMs: 500, inlinks: 2, indexable: true },
  { url: U("e"), title: "L'été \"citation\"; chemin a\\b", statusCode: 500, depth: 3, responseMs: 900, inlinks: 1, indexable: false },
  { url: U("f"), title: "50% off", statusCode: 200, depth: 3, responseMs: 0, inlinks: 1, indexable: true },
  { url: U("g"), title: "snake_case", statusCode: 200, depth: 4, responseMs: 40, inlinks: 1, indexable: true },
  { url: U("h"), title: "x' OR 1=1 --", statusCode: 200, depth: 5, responseMs: 40, inlinks: 1, indexable: true, fetchError: "timeout" },
];

async function urls(filter: FilterGroup): Promise<string[]> {
  const r = await pq.queryAuditPages({ auditId, filter, columns: ["url"], pageSize: 200 });
  return r.rows.map((x) => String(x.url).replace("https://exemple.com/", ""));
}

beforeEach(async () => {
  await resetAuditTables(t);
  const site = await seedSite(t);
  const a = await seedAudit(t, site.id);
  const b = await seedAudit(t, site.id);
  auditId = a.id;
  otherAuditId = b.id;
  await seedPages(t, auditId, PAGES);
  // Un autre audit avec des pages qui correspondraient à tout : ne doit jamais apparaître.
  await seedPages(t, otherAuditId, [{ url: U("zz1"), title: "Alpha Page" }, { url: U("zz2"), title: null }]);
});

describe("texte", () => {
  it("eq : égalité exacte, sensible à la casse", async () => {
    expect(await urls(and(c("title", "eq", "Alpha Page")))).toEqual(["a"]);
    expect(await urls(and(c("title", "eq", "alpha page")))).toEqual([]);
  });
  it("neq : inclut les valeurs nulles", async () => {
    const r = await urls(and(c("title", "neq", "Alpha Page")));
    expect(r).toEqual(["b", "c", "d", "e", "f", "g", "h"]);
  });
  it("contains / startsWith / endsWith : sous-chaîne, insensible à la casse ASCII", async () => {
    expect(await urls(and(c("title", "contains", "page")))).toEqual(["a", "d"]);
    expect(await urls(and(c("title", "startsWith", "ALPHA")))).toEqual(["a"]);
    expect(await urls(and(c("title", "endsWith", "PAGE")))).toEqual(["a", "d"]);
    expect(await urls(and(c("title", "startsWith", "page")))).toEqual([]);
  });
  it("notContains : inclut les valeurs nulles", async () => {
    expect(await urls(and(c("title", "notContains", "page")))).toEqual(["b", "c", "e", "f", "g", "h"]);
  });
  it("isEmpty : nul ou chaîne vide ; isNotEmpty : le contraire", async () => {
    expect(await urls(and(c("title", "isEmpty")))).toEqual(["b", "c"]);
    expect(await urls(and(c("title", "isNotEmpty")))).toEqual(["a", "d", "e", "f", "g", "h"]);
  });
});

describe("caractères spéciaux dans les valeurs", () => {
  it("apostrophe, guillemets, point-virgule, antislash : littéraux", async () => {
    expect(await urls(and(c("title", "contains", "L'été")))).toEqual(["e"]);
    expect(await urls(and(c("title", "contains", '"citation"')))).toEqual(["e"]);
    expect(await urls(and(c("title", "contains", "; chemin")))).toEqual(["e"]);
    expect(await urls(and(c("title", "contains", "a\\b")))).toEqual(["e"]);
    expect(await urls(and(c("title", "eq", "L'été \"citation\"; chemin a\\b")))).toEqual(["e"]);
  });
  it("% et _ : égalité exacte acceptée, sous-chaîne refusée (jamais de joker)", async () => {
    expect(await urls(and(c("title", "eq", "50% off")))).toEqual(["f"]);
    expect(await urls(and(c("title", "eq", "snake_case")))).toEqual(["g"]);
    expect(await urls(and(c("title", "eq", "snake%case")))).toEqual([]);
    expect(await urls(and(c("title", "neq", "snake_case")))).toHaveLength(7);
    expect(() => pq.filterToWhere(and(c("title", "contains", "%")))).toThrow();
    expect(() => pq.filterToWhere(and(c("title", "startsWith", "s_ake")))).toThrow();
    expect(() => pq.filterToWhere(and(c("title", "notContains", "5%")))).toThrow();
  });
  it("tentative d'injection : traitée comme un texte, rien d'anormal", async () => {
    expect(await urls(and(c("title", "eq", "x' OR 1=1 --")))).toEqual(["h"]);
    expect(await urls(and(c("title", "contains", "x' OR 1=1 --")))).toEqual(["h"]);
    expect(await urls(and(c("title", "eq", "' OR '1'='1")))).toEqual([]);
    expect(await urls(and(c("title", "contains", "'; DROP TABLE AuditPage; --")))).toEqual([]);
    expect(await t.db.prisma.auditPage.count()).toBe(PAGES.length + 2);
  });
});

describe("nombre", () => {
  it("eq / neq (neq inclut les nulles)", async () => {
    expect(await urls(and(c("depth", "eq", 2)))).toEqual(["c", "d"]);
    expect(await urls(and(c("depth", "neq", 2)))).toEqual(["a", "b", "e", "f", "g", "h"]);
  });
  it("gt / gte / lt / lte : une valeur nulle ne les satisfait jamais", async () => {
    expect(await urls(and(c("depth", "gt", 2)))).toEqual(["e", "f", "g", "h"]);
    expect(await urls(and(c("depth", "gte", 3)))).toEqual(["e", "f", "g", "h"]);
    expect(await urls(and(c("depth", "lt", 2)))).toEqual(["a"]);
    expect(await urls(and(c("depth", "lte", 2)))).toEqual(["a", "c", "d"]);
    expect(await urls(and(c("responseMs", "lt", 1)))).toEqual(["f"]);
  });
  it("isEmpty = nul (zéro n'est pas vide) ; isNotEmpty", async () => {
    expect(await urls(and(c("responseMs", "isEmpty")))).toEqual(["b"]);
    expect(await urls(and(c("responseMs", "isNotEmpty")))).toHaveLength(7);
  });
  it("champ numérique non nul : isEmpty ne renvoie rien, isNotEmpty tout", async () => {
    expect(await urls(and(c("inlinks", "isEmpty")))).toEqual([]);
    expect(await urls(and(c("inlinks", "isNotEmpty")))).toHaveLength(PAGES.length);
    expect(await urls(and(c("inlinks", "neq", 1)))).toEqual(["a", "b", "c", "d"]);
  });
});

describe("booléen", () => {
  it("eq", async () => {
    expect(await urls(and(c("indexable", "eq", false)))).toEqual(["b", "e"]);
    expect(await urls(and(c("indexable", "eq", true)))).toHaveLength(6);
  });
});

describe("listes JSON", () => {
  it("contains : sous-chaîne du texte JSON", async () => {
    expect(await urls(and(c("schemaTypes", "contains", "BreadcrumbList")))).toEqual(["a"]);
    expect(await urls(and(c("redirectChain", "contains", "/old")))).toEqual(["a"]);
    expect(await urls(and(c("redirectChain", "contains", "301")))).toEqual(["a"]);
    expect(await urls(and(c("hreflang", "contains", "en-GB")))).toEqual(["a"]);
  });
  it("contains : guillemet et antislash échappés comme en JSON", async () => {
    const site = await t.db.prisma.site.findFirstOrThrow();
    const audit = await seedAudit(t, site.id);
    await seedPages(t, audit.id, [{ url: U("j1"), schemaTypes: ['Rare"Type', "Back\\slash"] }, { url: U("j2"), schemaTypes: ["Autre"] }]);
    const run = async (v: string) => (await pq.queryAuditPages({ auditId: audit.id, filter: and(c("schemaTypes", "contains", v)), columns: ["url"] })).rows.map((r) => r.url);
    expect(await run('Rare"Type')).toEqual([U("j1")]);
    expect(await run("Back\\slash")).toEqual([U("j1")]);
    expect(await run("Autre")).toEqual([U("j2")]);
  });
  it("notContains = négation ; isEmpty = « [] » ; isNotEmpty = le contraire", async () => {
    expect(await urls(and(c("schemaTypes", "notContains", "BreadcrumbList")))).toHaveLength(PAGES.length - 1);
    expect(await urls(and(c("redirectChain", "isNotEmpty")))).toEqual(["a"]);
    expect(await urls(and(c("redirectChain", "isEmpty")))).toHaveLength(PAGES.length - 1);
    expect(await urls(and(c("schemaTypes", "isEmpty")))).toContain("c");
    expect(await urls(and(c("hreflang", "isNotEmpty")))).toEqual(["a"]);
  });
  it("limite documentée : un nom de clé technique court peut correspondre", async () => {
    expect(await urls(and(c("hreflang", "contains", "lang")))).toEqual(["a"]);
  });
});

describe("ET / OU imbriqués", () => {
  it("et", async () => {
    expect(await urls(and(c("indexable", "eq", true), c("depth", "gte", 2), c("statusCode", "eq", 200)))).toEqual(["d", "f", "g", "h"]);
  });
  it("ou", async () => {
    expect(await urls(or(c("statusCode", "eq", 404), c("statusCode", "eq", 500)))).toEqual(["b", "e"]);
  });
  it("groupes imbriqués", async () => {
    const f = and(c("indexable", "eq", true), or(c("depth", "gte", 4), and(c("title", "isEmpty"), c("statusCode", "eq", 301))));
    expect(await urls(f)).toEqual(["c", "g", "h"]);
  });
});

describe("queryAuditPages", () => {
  it("colonnes par défaut, id toujours présent, listes décodées, crawledAt absent", async () => {
    const r = await pq.queryAuditPages({ auditId });
    expect(r.columns).toEqual([...pq.DEFAULT_PAGE_COLUMNS]);
    expect(Object.keys(r.rows[0]).sort()).toEqual(["depth", "id", "indexable", "inlinks", "responseMs", "statusCode", "title", "url"]);
    const l = await pq.queryAuditPages({ auditId, columns: ["url", "redirectChain", "hreflang", "schemaTypes"], filter: and(c("url", "eq", U("a"))) });
    expect(l.rows[0].redirectChain).toEqual([{ url: U("old"), status: 301 }]);
    expect(l.rows[0].schemaTypes).toEqual(["Article", "BreadcrumbList"]);
    expect(Array.isArray(l.rows[0].hreflang)).toBe(true);
    expect(Object.keys(l.rows[0])).not.toContain("crawledAt");
  });
  it("colonne inconnue, tri inconnu, tri sur une liste : Error", async () => {
    await expect(pq.queryAuditPages({ auditId, columns: ["url", "crawledAt"] })).rejects.toThrow(/Colonne inconnue/);
    await expect(pq.queryAuditPages({ auditId, sort: { field: "password", dir: "asc" } })).rejects.toThrow(/champ inconnu/);
    await expect(pq.queryAuditPages({ auditId, sort: { field: "hreflang", dir: "asc" } })).rejects.toThrow(/liste/);
  });
  it("champ inconnu dans le filtre : Error, aucune requête", async () => {
    await expect(pq.queryAuditPages({ auditId, filter: and(c("auditId" as never, "eq", otherAuditId)) })).rejects.toThrow(/Champ inconnu/);
  });
  it("tri par défaut url croissant ; tri décroissant ; départage stable par id", async () => {
    const def = await pq.queryAuditPages({ auditId, columns: ["url"] });
    expect(def.rows.map((r) => r.url)).toEqual(PAGES.map((p) => p.url).sort());
    const desc = await pq.queryAuditPages({ auditId, columns: ["url", "depth"], sort: { field: "depth", dir: "desc" } });
    expect(desc.rows.map((r) => r.depth)).toEqual([5, 4, 3, 3, 2, 2, 1, null]);
    // Départage : à profondeur égale, l'ordre d'insertion (id croissant).
    expect(desc.rows.filter((r) => r.depth === 3).map((r) => r.url)).toEqual([U("e"), U("f")]);
    expect(desc.rows.filter((r) => r.depth === 2).map((r) => r.url)).toEqual([U("c"), U("d")]);
    const asc = await pq.queryAuditPages({ auditId, columns: ["url", "responseMs"], sort: { field: "responseMs", dir: "asc" } });
    expect(asc.rows.filter((r) => r.responseMs === 40).map((r) => r.url)).toEqual([U("g"), U("h")]);
  });
  it("tri sur un booléen", async () => {
    const r = await pq.queryAuditPages({ auditId, columns: ["url", "indexable"], sort: { field: "indexable", dir: "asc" } });
    expect(r.rows.slice(0, 2).map((x) => x.indexable)).toEqual([false, false]);
  });
  it("pagination : total indépendant de la page, bornes de pageSize", async () => {
    const p1 = await pq.queryAuditPages({ auditId, columns: ["url"], pageSize: 3, page: 1 });
    const p2 = await pq.queryAuditPages({ auditId, columns: ["url"], pageSize: 3, page: 2 });
    const p3 = await pq.queryAuditPages({ auditId, columns: ["url"], pageSize: 3, page: 3 });
    const p4 = await pq.queryAuditPages({ auditId, columns: ["url"], pageSize: 3, page: 4 });
    expect([p1.total, p2.total, p3.total, p4.total]).toEqual([8, 8, 8, 8]);
    expect([p1.rows.length, p2.rows.length, p3.rows.length, p4.rows.length]).toEqual([3, 3, 2, 0]);
    expect([...p1.rows, ...p2.rows, ...p3.rows].map((r) => r.url)).toEqual(PAGES.map((p) => p.url).sort());
    expect((await pq.queryAuditPages({ auditId, page: 0, pageSize: 0 })).page).toBe(1);
    expect((await pq.queryAuditPages({ auditId, page: 0, pageSize: 0 })).pageSize).toBe(1);
    expect((await pq.queryAuditPages({ auditId })).pageSize).toBe(50);
    expect((await pq.queryAuditPages({ auditId, pageSize: 5000 })).pageSize).toBe(200);
  });
  it("total = nombre de pages qui correspondent au filtre", async () => {
    const r = await pq.queryAuditPages({ auditId, filter: and(c("indexable", "eq", false)), pageSize: 1 });
    expect(r.total).toBe(2);
    expect(r.rows).toHaveLength(1);
  });
  it("isolation entre audits", async () => {
    const r = await pq.queryAuditPages({ auditId, filter: or(c("title", "isEmpty"), c("title", "eq", "Alpha Page")), columns: ["url"] });
    expect(r.rows.map((x) => x.url)).toEqual([U("a"), U("b"), U("c")]);
    const o = await pq.queryAuditPages({ auditId: otherAuditId, columns: ["url"] });
    expect(o.total).toBe(2);
    expect(o.rows.map((x) => x.url)).toEqual([U("zz1"), U("zz2")]);
  });
});
