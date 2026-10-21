import { describe, expect, it } from "vitest";
import { AUDIT_PAGE_COLUMNS, DEFAULT_PAGE_COLUMNS, filterToWhere, pageQueryInputSchema } from "./page-query";
import { AUDIT_PAGE_FIELD_KEYS, type FilterGroup } from "./types-filter";

const and = (...children: FilterGroup["children"]): FilterGroup => ({ combinator: "and", children });
const or = (...children: FilterGroup["children"]): FilterGroup => ({ combinator: "or", children });

describe("filterToWhere (structure)", () => {
  it("traduit ET / OU imbriqués", () => {
    const w = filterToWhere(and({ field: "statusCode", op: "gte", value: 400 }, or({ field: "title", op: "isEmpty" }, { field: "indexable", op: "eq", value: false })));
    expect(w).toEqual({
      AND: [
        { statusCode: { gte: 400 } },
        { OR: [{ OR: [{ title: null }, { title: "" }] }, { indexable: { equals: false } }] },
      ],
    });
  });

  it("neq et notContains incluent les valeurs nulles (champ nullable)", () => {
    expect(filterToWhere(and({ field: "title", op: "neq", value: "x" }))).toEqual({ AND: [{ OR: [{ title: null }, { title: { not: "x" } }] }] });
    expect(filterToWhere(and({ field: "title", op: "notContains", value: "x" }))).toEqual({ AND: [{ OR: [{ title: null }, { NOT: { title: { contains: "x" } } }] }] });
  });

  it("un champ non nullable n'est jamais comparé à NULL", () => {
    expect(filterToWhere(and({ field: "url", op: "neq", value: "x" }))).toEqual({ AND: [{ url: { not: "x" } }] });
  });

  it("liste : la valeur est échappée comme dans une chaîne JSON", () => {
    expect(filterToWhere(and({ field: "redirectChain", op: "contains", value: 'a"b\\c' }))).toEqual({ AND: [{ redirectChain: { contains: 'a\\"b\\\\c' } }] });
  });

  it("liste : isEmpty vaut « [] » ou vide", () => {
    expect(filterToWhere(and({ field: "hreflang", op: "isEmpty" }))).toEqual({ AND: [{ OR: [{ hreflang: "[]" }, { hreflang: "" }] }] });
  });

  it("champ inconnu : Error", () => {
    const f = and({ field: "password" as never, op: "eq", value: "x" });
    expect(() => filterToWhere(f)).toThrow(/Champ inconnu/);
  });

  it("opérateur non permis ou valeur mal typée : Error", () => {
    expect(() => filterToWhere(and({ field: "indexable", op: "contains", value: "x" }))).toThrow(/non permis/);
    expect(() => filterToWhere(and({ field: "depth", op: "gt", value: "3" }))).toThrow(/nombre/);
    expect(() => filterToWhere(and({ field: "title", op: "eq", value: 3 }))).toThrow(/texte/);
  });

  it.each(["%", "_"])("jokers LIKE « %s » refusés en sous-chaîne, acceptés en égalité", (c) => {
    expect(() => filterToWhere(and({ field: "title", op: "contains", value: `a${c}b` }))).toThrow(/ne sont pas permis/);
    expect(() => filterToWhere(and({ field: "hreflang", op: "contains", value: `a${c}b` }))).toThrow(/ne sont pas permis/);
    expect(filterToWhere(and({ field: "title", op: "eq", value: `a${c}b` }))).toEqual({ AND: [{ title: { equals: `a${c}b` } }] });
  });
});

describe("colonnes", () => {
  it("toutes les colonnes de la liste blanche, défauts valides", () => {
    expect([...AUDIT_PAGE_COLUMNS]).toEqual(AUDIT_PAGE_FIELD_KEYS);
    expect(DEFAULT_PAGE_COLUMNS).toEqual(["url", "statusCode", "title", "depth", "responseMs", "inlinks", "indexable"]);
    for (const c of DEFAULT_PAGE_COLUMNS) expect(AUDIT_PAGE_COLUMNS).toContain(c);
    expect(AUDIT_PAGE_COLUMNS).not.toContain("crawledAt");
  });
});

describe("taille du filtre", () => {
  const huge = { combinator: "and", children: [{ field: "title", op: "eq", value: "x".repeat(20_001) }] };
  it("refuse en français un filtre de plus de 20 000 caractères (objet ou texte), avant toute validation", () => {
    for (const filter of [huge, JSON.stringify(huge)]) {
      const r = pageQueryInputSchema.safeParse({ filter });
      expect(r.success).toBe(false);
      expect(r.error?.issues[0]?.message).toMatch(/trop volumineux/);
    }
  });
  it("accepte un filtre de taille raisonnable", () => {
    expect(pageQueryInputSchema.safeParse({ filter: { combinator: "and", children: [{ field: "title", op: "eq", value: "x".repeat(200) }] } }).success).toBe(true);
  });
});

describe("pageQueryInputSchema", () => {
  it("accepte une requête vide et une requête complète", () => {
    expect(pageQueryInputSchema.safeParse({}).success).toBe(true);
    const r = pageQueryInputSchema.safeParse({
      filter: { combinator: "and", children: [{ field: "depth", op: "gt", value: 3 }] },
      columns: ["url", "depth"],
      sort: { field: "depth", dir: "desc" },
      page: 2,
      pageSize: 100,
    });
    expect(r.success).toBe(true);
  });

  it.each([
    [{ filter: { combinator: "and", children: [] } }, /groupe de filtres/],
    [{ filter: { combinator: "and", children: [{ field: "zzz", op: "eq", value: "x" }] } }, /Champ inconnu/],
    [{ filter: { combinator: "and", children: [{ field: "title", op: "contains", value: "50%" }] } }, /ne sont pas permis/],
    [{ columns: ["url", "crawledAt"] }, /Colonne inconnue/],
    [{ sort: { field: "hreflang", dir: "asc" } }, /Tri impossible/],
    [{ sort: { field: "url", dir: "up" } }, /sens de tri/],
    [{ page: 0 }, /commence à 1/],
    [{ pageSize: 201 }, /200 au plus/],
    [{ pageSize: 0 }, /1 au moins/],
  ])("refuse %j avec un message français", (input, re) => {
    const r = pageQueryInputSchema.safeParse(input);
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toMatch(re);
  });
});
