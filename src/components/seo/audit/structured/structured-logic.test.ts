import { describe, expect, it } from "vitest";
import type { SchemaDoc, SchemaNode } from "@/lib/seo/audit/structured-types";
import {
  STRUCTURED_CSV_HEADERS,
  STRUCTURED_OLD_AUDIT_MESSAGE,
  buildTypeSummary,
  describeSchemaDoc,
  parseStructuredQuery,
  severityLabel,
  severityTone,
  structuredCsvRows,
  syntaxLabel,
  totalsOf,
  type StructuredIssueView,
} from "./structured-logic";

const q = (s: string) => parseStructuredQuery(new URLSearchParams(s));

describe("parseStructuredQuery", () => {
  it("applique les valeurs par défaut", () => {
    expect(q("")).toEqual({ ok: true, query: { type: null, severity: null, syntax: null, page: null, pageNumber: 1, pageSize: 50 } });
  });
  it("lit tous les paramètres", () => {
    const r = q("type=Product&gravite=error&syntaxe=jsonld&page=%20/Blog%20&numero=3&taille=200");
    expect(r).toEqual({ ok: true, query: { type: "Product", severity: "error", syntax: "jsonld", page: "/blog", pageNumber: 3, pageSize: 200 } });
  });
  it("ignore les valeurs vides", () => {
    expect(q("type=&gravite=%20&numero=").ok).toBe(true);
  });
  it("refuse les valeurs invalides", () => {
    expect(q("gravite=info")).toEqual({ ok: false, error: "Gravité inconnue." });
    expect(q("syntaxe=xml")).toEqual({ ok: false, error: "Syntaxe inconnue." });
    expect(q(`type=${"a".repeat(81)}`).ok).toBe(false);
    expect(q(`type=${"a".repeat(80)}`).ok).toBe(true);
    expect(q("numero=0").ok).toBe(false);
    expect(q("numero=abc").ok).toBe(false);
    expect(q("numero=1.5").ok).toBe(false);
    expect(q("taille=0").ok).toBe(false);
    expect(q("taille=201").ok).toBe(false);
    expect(q("taille=-3").ok).toBe(false);
  });
  it("tronque la recherche d'adresse à 200 caractères", () => {
    const r = q(`page=${"A".repeat(300)}`);
    expect(r.ok && r.query.page).toBe("a".repeat(200));
  });
});

describe("buildTypeSummary / totalsOf", () => {
  it("renvoie une liste vide sans données", () => {
    expect(buildTypeSummary([], [])).toEqual([]);
    expect(totalsOf([])).toEqual({ errors: 0, warnings: 0 });
  });
  it("compte une page si annoncée ou fautive, sans doublon", () => {
    const res = buildTypeSummary(
      [{ pageId: 1, types: ["Product", "Offer"] }, { pageId: 2, types: ["Product"] }],
      [
        { pageId: 1, type: "Product", severity: "error" },
        { pageId: 3, type: "Product", severity: "warning" },
        { pageId: 3, type: "Product", severity: "warning" },
      ],
    );
    expect(res.find((r) => r.type === "Product")).toEqual({ type: "Product", pages: 3, errors: 1, warnings: 2 });
    expect(res.find((r) => r.type === "Offer")).toEqual({ type: "Offer", pages: 1, errors: 0, warnings: 0 });
  });
  it("trie erreurs, avertissements, pages puis nom, et exclut « general »", () => {
    const res = buildTypeSummary(
      [{ pageId: 1, types: ["B", "A", "C", "general"] }, { pageId: 2, types: ["C"] }],
      [
        { pageId: 1, type: "general", severity: "error" },
        { pageId: 1, type: "D", severity: "warning" },
        { pageId: 1, type: "E", severity: "error" },
      ],
    );
    expect(res.map((r) => r.type)).toEqual(["E", "D", "C", "A", "B"]);
    expect(totalsOf([{ severity: "error" }, { severity: "error" }, { severity: "warning" }])).toEqual({ errors: 2, warnings: 1 });
  });
});

describe("libellés", () => {
  it("traduit gravités et syntaxes", () => {
    expect(severityLabel("error")).toBe("Erreur");
    expect(severityLabel("warning")).toBe("Avertissement");
    expect(severityTone("error")).toBe("critical");
    expect(severityTone("warning")).toBe("warning");
    expect(syntaxLabel("jsonld")).toBe("JSON-LD");
    expect(syntaxLabel("microdata")).toBe("Microdonnées");
    expect(syntaxLabel(null)).toBe("");
  });
  it("garde le message d'audit ancien", () => {
    expect(STRUCTURED_OLD_AUDIT_MESSAGE).toBe("Cet audit ne contient pas le détail des données structurées : relancez l'audit pour l'obtenir.");
  });
});

describe("describeSchemaDoc", () => {
  it("renvoie [] pour null ou document vide", () => {
    expect(describeSchemaDoc(null)).toEqual([]);
    expect(describeSchemaDoc({ v: 1, items: [], truncated: false })).toEqual([]);
  });
  it("décrit scalaires et nœuds imbriqués", () => {
    const doc: SchemaDoc = {
      v: 1,
      truncated: false,
      items: [
        {
          syntax: "jsonld",
          context: "https://schema.org",
          node: {
            types: ["Product"],
            id: "#p",
            props: {
              name: ["Vélo"],
              price: [12.5],
              inStock: [true],
              offers: [{ types: ["Offer"], props: { price: [10], priceCurrency: ["EUR"] } }],
              brand: [{ types: [], id: "#b", props: {} }],
            },
          },
        },
        { syntax: "microdata", node: { types: ["Thing"], props: {} } },
      ],
    };
    const r = describeSchemaDoc(doc);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ syntax: "jsonld", syntaxLabel: "JSON-LD", types: ["Product"], id: "#p", context: "https://schema.org" });
    const props = Object.fromEntries(r[0].properties.map((p) => [p.name, p.values]));
    expect(props.name).toEqual(["Vélo"]);
    expect(props.price).toEqual(["12.5"]);
    expect(props.inStock).toEqual(["true"]);
    expect(props.offers).toEqual(["Offer (price=10, priceCurrency=EUR)"]);
    expect(props.brand).toEqual(["Référence (id=#b)"]);
    expect(r[1]).toMatchObject({ id: null, context: undefined, properties: [] });
  });
  it("borne chaînes, valeurs et propriétés", () => {
    const props: Record<string, string[]> = { long: ["x".repeat(500)], many: Array.from({ length: 30 }, (_, i) => `v${i}`) };
    for (let i = 0; i < 60; i++) props[`p${i}`] = ["a"];
    const r = describeSchemaDoc({ v: 1, truncated: false, items: [{ syntax: "rdfa", node: { types: ["T"], props } }] });
    expect(r[0].properties).toHaveLength(40);
    expect(r[0].properties[0].values[0]).toHaveLength(160);
    expect(r[0].properties[0].values[0].endsWith("…")).toBe(true);
    expect(r[0].properties[1].values).toHaveLength(12);
  });
  it("résume sur une ligne et reste sûr sur un cycle", () => {
    const a: SchemaNode = { types: ["A"], props: {} };
    const b: SchemaNode = { types: ["B"], props: { back: [a], text: ["multi\nligne"] } };
    a.props.child = [b];
    const r = describeSchemaDoc({ v: 1, truncated: false, items: [{ syntax: "jsonld", node: a }] });
    const line = r[0].properties[0].values[0];
    expect(line).not.toContain("\n");
    expect(line.length).toBeLessThanOrEqual(160);
    expect(line.startsWith("B (")).toBe(true);
  });
  it("résiste à une imbrication profonde", () => {
    let node: SchemaNode = { types: ["Leaf"], props: {} };
    for (let i = 0; i < 5000; i++) node = { types: ["N"], props: { c: [node] } };
    const r = describeSchemaDoc({ v: 1, truncated: false, items: [{ syntax: "jsonld", node }] });
    expect(r[0].properties[0].values[0].length).toBeLessThanOrEqual(160);
  });
  it("tolère des données mal formées", () => {
    const bad = { v: 1, truncated: false, items: [null, { syntax: "jsonld", node: { types: ["T"], props: { x: "pas une liste", y: [null] } } }] } as unknown as SchemaDoc;
    const r = describeSchemaDoc(bad);
    expect(r).toHaveLength(1);
    expect(r[0].properties).toEqual([{ name: "x", values: [] }, { name: "y", values: [] }]);
  });
});

describe("export CSV", () => {
  it("expose les en-têtes et des lignes en français", () => {
    expect(STRUCTURED_CSV_HEADERS).toEqual(["Page", "Type", "Propriété", "Gravité", "Syntaxe", "Problème", "Valeur"]);
    expect(structuredCsvRows([])).toEqual([]);
    const issue: StructuredIssueView = {
      id: 1, pageId: 2, pageUrl: "https://a.fr/x", type: "Product", property: "name", severity: "error",
      code: "required-missing:Product.name", syntax: "jsonld", message: "Nom absent.", value: null,
    };
    expect(structuredCsvRows([issue, { ...issue, property: null, severity: "warning", syntax: null, value: "=1+1" }])).toEqual([
      ["https://a.fr/x", "Product", "name", "Erreur", "JSON-LD", "Nom absent.", ""],
      ["https://a.fr/x", "Product", "", "Avertissement", "", "Nom absent.", "=1+1"],
    ]);
  });
});
