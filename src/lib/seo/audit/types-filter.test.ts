import { describe, expect, it } from "vitest";
import { AUDIT_PAGE_FIELDS, getPageField, MAX_FILTER_CONDITIONS, parsePageFilter, type FilterGroup } from "./types-filter";

const cond = (field: string, op: string, value?: unknown) => ({ field, op, ...(value === undefined ? {} : { value }) });

describe("AUDIT_PAGE_FIELDS", () => {
  it("a des clés uniques, des libellés français et des opérateurs cohérents avec le type", () => {
    const cles = AUDIT_PAGE_FIELDS.map((f) => f.key);
    expect(new Set(cles).size).toBe(cles.length);
    for (const f of AUDIT_PAGE_FIELDS) {
      expect(f.label.length).toBeGreaterThan(0);
      expect(f.operators.length).toBeGreaterThan(0);
    }
    expect(getPageField("statusCode")?.type).toBe("number");
    expect(getPageField("inconnu")).toBeUndefined();
  });
});

describe("parsePageFilter", () => {
  it("accepte un filtre valide (texte JSON ou objet)", () => {
    const filtre: FilterGroup = {
      combinator: "and",
      children: [
        { field: "statusCode", op: "gte", value: 400 },
        { combinator: "or", children: [{ field: "title", op: "isEmpty" }, { field: "indexable", op: "eq", value: false }] },
      ],
    };
    expect(parsePageFilter(JSON.stringify(filtre))).toEqual({ ok: true, filter: filtre });
    expect(parsePageFilter(filtre)).toEqual({ ok: true, filter: filtre });
  });

  it("refuse un JSON illisible sans lever d'exception", () => {
    expect(parsePageFilter("{pas du json")).toMatchObject({ ok: false });
    expect(parsePageFilter(null)).toMatchObject({ ok: false });
    expect(parsePageFilter(42)).toMatchObject({ ok: false });
  });

  it("refuse un champ inconnu", () => {
    const r = parsePageFilter({ combinator: "and", children: [cond("motDePasse", "eq", "x")] });
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.error).toContain("Champ inconnu");
  });

  it("refuse un opérateur non permis, une valeur mal typée ou manquante", () => {
    expect(parsePageFilter({ combinator: "and", children: [cond("indexable", "contains", "x")] })).toMatchObject({ ok: false });
    expect(parsePageFilter({ combinator: "and", children: [cond("statusCode", "gt", "404")] })).toMatchObject({ ok: false });
    expect(parsePageFilter({ combinator: "and", children: [cond("title", "contains")] })).toMatchObject({ ok: false });
    expect(parsePageFilter({ combinator: "and", children: [cond("title", "isEmpty", "x")] })).toMatchObject({ ok: false });
    expect(parsePageFilter({ combinator: "et", children: [cond("title", "isEmpty")] })).toMatchObject({ ok: false });
  });

  it("refuse un groupe vide et les clés en trop", () => {
    expect(parsePageFilter({ combinator: "and", children: [] })).toMatchObject({ ok: false });
    expect(parsePageFilter({ combinator: "and", children: [{ ...cond("title", "isEmpty"), sql: "1=1" }] })).toMatchObject({ ok: false });
  });

  it("refuse une profondeur de plus de 3 groupes", () => {
    const feuille = cond("title", "isEmpty");
    const g = (c: unknown) => ({ combinator: "and", children: [c] });
    expect(parsePageFilter(g(g(g(feuille))))).toMatchObject({ ok: true });
    const r = parsePageFilter(g(g(g(g(feuille)))));
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.error).toContain("imbriqué");
  });

  it("refuse plus de 20 conditions", () => {
    const n = (k: number) => ({ combinator: "or", children: Array.from({ length: k }, () => cond("title", "isEmpty")) });
    expect(parsePageFilter(n(MAX_FILTER_CONDITIONS))).toMatchObject({ ok: true });
    const r = parsePageFilter(n(MAX_FILTER_CONDITIONS + 1));
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.error).toContain("trop de conditions");
  });

  it("ne descend pas dans une structure démesurée", () => {
    let v: unknown = cond("title", "isEmpty");
    for (let i = 0; i < 5000; i++) v = { combinator: "and", children: [v] };
    expect(parsePageFilter(v)).toMatchObject({ ok: false });
  });
});
