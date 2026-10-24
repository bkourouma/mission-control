import { beforeEach, describe, expect, it, vi } from "vitest";

const validate = vi.fn();
vi.mock("./structured-validate", () => ({ validateStructuredData: (input: unknown) => validate(input) }));

import { buildEffectiveChecks, registryCoverage } from "./checks-logic-registry";
import { STRUCTURED_PAGE_CHECKS, structuredFindingsForPage, structuredRowsFor } from "./checks-logic-structured";
import { makeEnv, makePage } from "./checks-logic-testkit";
import { STRUCTURED_KIND_CHECK, STRUCTURED_ROW_LIMITS, type StructuredFinding, type StructuredKind } from "./structured-types";

const finding = (kind: StructuredKind, over: Partial<StructuredFinding> = {}): StructuredFinding => ({
  kind, code: `${kind}:Product.name`, type: "Product", property: "name", syntax: "jsonld", message: "Message.", value: null, ...over,
});
const KINDS: StructuredKind[] = ["required-missing", "recommended-missing", "invalid-value", "context-invalid", "duplicate", "inconsistent"];
const run = (id: string, page = makePage()) => STRUCTURED_PAGE_CHECKS[id](page, makeEnv(), {});

beforeEach(() => {
  validate.mockReset().mockReturnValue([]);
});

describe("contrôles de données structurées", () => {
  it("couvre exactement les six contrôles, sans écart avec le catalogue", () => {
    expect(Object.keys(STRUCTURED_PAGE_CHECKS).sort()).toEqual(KINDS.map((k) => STRUCTURED_KIND_CHECK[k]).sort());
    expect(registryCoverage()).toEqual({ missing: [], extra: [] });
  });

  for (const kind of KINDS) {
    it(`${STRUCTURED_KIND_CHECK[kind]} : détail si constat, null sinon`, () => {
      const id = STRUCTURED_KIND_CHECK[kind];
      expect(run(id)).toBeNull();
      const other = KINDS.find((k) => k !== kind)!;
      validate.mockReturnValue([finding(other)]);
      expect(run(id, makePage())).toBeNull();
      validate.mockReturnValue([finding(kind), finding(kind, { type: "Offer", property: "price", message: "Prix." }), finding(kind, { type: "Offer", property: "currency" })]);
      expect(run(id, makePage())).toEqual({
        count: 3,
        types: ["Product", "Offer"],
        items: [
          { type: "Product", property: "name", message: "Message." },
          { type: "Offer", property: "price", message: "Prix." },
          { type: "Offer", property: "currency", message: "Message." },
        ],
      });
    });
  }

  it("borne le détail à 5 types et 5 éléments, messages tronqués à 200 caractères", () => {
    const many = Array.from({ length: 8 }, (_, i) => finding("required-missing", { type: `T${i}`, message: "x".repeat(300) }));
    validate.mockReturnValue(many);
    const d = run("schema-required-missing") as { count: number; types: string[]; items: { message: string }[] };
    expect(d.count).toBe(8);
    expect(d.types).toHaveLength(5);
    expect(d.items).toHaveLength(5);
    expect(d.items[0].message).toHaveLength(200);
  });

  it("ignore les pages non HTML ou en erreur", () => {
    validate.mockReturnValue([finding("required-missing")]);
    expect(structuredFindingsForPage(makePage({ contentType: "application/pdf" }))).toEqual([]);
    expect(structuredFindingsForPage(makePage({ statusCode: 404 }))).toEqual([]);
    expect(structuredFindingsForPage(makePage({ fetchError: "timeout" }))).toEqual([]);
    expect(validate).not.toHaveBeenCalled();
  });

  it("transmet le document et le nombre de blocs illisibles", () => {
    const doc = { v: 1 as const, items: [], truncated: false };
    structuredFindingsForPage(makePage({ schemaItems: doc, schemaInvalidCount: 2 }));
    expect(validate).toHaveBeenCalledWith({ doc, jsonInvalidCount: 2 });
    structuredFindingsForPage(makePage());
    expect(validate).toHaveBeenLastCalledWith({ doc: null, jsonInvalidCount: 0 });
  });

  it("mémoïse par objet page", () => {
    validate.mockReturnValue([finding("duplicate"), finding("inconsistent")]);
    const page = makePage();
    for (const id of Object.keys(STRUCTURED_PAGE_CHECKS)) run(id, page);
    structuredRowsFor(page, buildEffectiveChecks([]), 100);
    expect(validate).toHaveBeenCalledTimes(1);
    structuredFindingsForPage(makePage());
    expect(validate).toHaveBeenCalledTimes(2);
  });

  it("ne lève jamais si le validateur échoue", () => {
    validate.mockImplementation(() => {
      throw new Error("boum");
    });
    expect(structuredFindingsForPage(makePage())).toEqual([]);
    expect(run("schema-duplicate")).toBeNull();
  });
});

describe("structuredRowsFor", () => {
  it("reprend les champs du constat et attribue la gravité du niveau effectif", () => {
    validate.mockReturnValue([finding("required-missing", { value: "v" }), finding("recommended-missing")]);
    const rows = structuredRowsFor(makePage({ id: 7 }), buildEffectiveChecks([]), 100);
    expect(rows).toEqual([
      { pageId: 7, type: "Product", property: "name", severity: "error", code: "required-missing:Product.name", syntax: "jsonld", message: "Message.", value: "v" },
      { pageId: 7, type: "Product", property: "name", severity: "warning", code: "recommended-missing:Product.name", syntax: "jsonld", message: "Message.", value: null },
    ]);
  });

  it("suit les surcharges de niveau", () => {
    validate.mockReturnValue([finding("required-missing"), finding("recommended-missing")]);
    const checks = buildEffectiveChecks([
      { checkId: "schema-required-missing", enabled: true, severity: "WARNING" },
      { checkId: "schema-recommended-missing", enabled: true, severity: "ERROR" },
    ]);
    const rows = structuredRowsFor(makePage(), checks, 100);
    expect(rows.map((r) => r.severity)).toEqual(["error", "warning"]);
    expect(rows.map((r) => r.code.split(":")[0])).toEqual(["recommended-missing", "required-missing"]);
  });

  it("ignore les contrôles désactivés", () => {
    validate.mockReturnValue([finding("required-missing"), finding("duplicate")]);
    const checks = buildEffectiveChecks([{ checkId: "schema-required-missing", enabled: false, severity: null }]);
    expect(structuredRowsFor(makePage(), checks, 100).map((r) => r.code)).toEqual(["duplicate:Product.name"]);
  });

  it("conserve l'ordre d'origine à gravité égale, erreurs d'abord", () => {
    validate.mockReturnValue([
      finding("duplicate", { code: "a" }), finding("invalid-value", { code: "b" }), finding("inconsistent", { code: "c" }), finding("required-missing", { code: "d" }),
    ]);
    expect(structuredRowsFor(makePage(), buildEffectiveChecks([]), 100).map((r) => r.code)).toEqual(["b", "d", "a", "c"]);
  });

  it("respecte le plafond par page et le reste disponible", () => {
    validate.mockReturnValue(Array.from({ length: 100 }, (_, i) => finding("required-missing", { code: `c${i}` })));
    const checks = buildEffectiveChecks([]);
    expect(structuredRowsFor(makePage(), checks, 10_000)).toHaveLength(STRUCTURED_ROW_LIMITS.perPage);
    expect(structuredRowsFor(makePage(), checks, 3)).toHaveLength(3);
    expect(structuredRowsFor(makePage(), checks, 0)).toEqual([]);
  });
});
