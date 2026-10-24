import { describe, expect, it } from "vitest";
import { boundSchemaDoc, parseSchemaDoc, serializeSchemaDoc, shortSchemaType } from "./structured-doc";
import { SCHEMA_LIMITS } from "./structured-types";
import type { SchemaItem, SchemaNode } from "./structured-types";

const item = (node: SchemaNode, extra: Partial<SchemaItem> = {}): SchemaItem => ({ syntax: "jsonld", node, ...extra });
const node = (types: string[], props: SchemaNode["props"] = {}, id?: string): SchemaNode => (id ? { types, props, id } : { types, props });

describe("shortSchemaType", () => {
  it("réduit les formes longues", () => {
    expect(shortSchemaType("https://schema.org/Product")).toBe("Product");
    expect(shortSchemaType("http://schema.org/Product")).toBe("Product");
    expect(shortSchemaType("schema:Product")).toBe("Product");
    expect(shortSchemaType("  Product ")).toBe("Product");
    expect(shortSchemaType("https://schema.org/#Thing")).toBe("Thing");
    expect(shortSchemaType("")).toBe("");
  });
});

describe("boundSchemaDoc", () => {
  it("laisse intact un document conforme", () => {
    const doc = boundSchemaDoc([item(node(["Product"], { name: ["Chaise"], offers: [node(["Offer"], { price: [12.5] })] }), { context: "https://schema.org", block: 0 })]);
    expect(doc.truncated).toBe(false);
    expect(doc.items).toHaveLength(1);
    expect(doc.items[0].node.props.offers[0]).toEqual({ types: ["Offer"], props: { price: [12.5] } });
    expect(doc.items[0].context).toBe("https://schema.org");
    expect(doc.items[0].block).toBe(0);
  });

  it("borne le nombre d'éléments", () => {
    const many = Array.from({ length: 120 }, (_, i) => item(node(["Thing"], { name: [`n${i}`] })));
    const doc = boundSchemaDoc(many);
    expect(doc.items).toHaveLength(SCHEMA_LIMITS.maxItems);
    expect(doc.truncated).toBe(true);
  });

  it("borne la profondeur", () => {
    let n: SchemaNode = node(["Thing"], { name: ["feuille"] });
    for (let i = 0; i < 20; i++) n = node(["Thing"], { child: [n] });
    const doc = boundSchemaDoc([item(n)]);
    let depth = 0;
    let cur: SchemaNode | undefined = doc.items[0].node;
    while (cur) {
      depth++;
      const next: SchemaNode | undefined = (cur.props.child?.[0] as SchemaNode | undefined) ?? undefined;
      cur = next;
    }
    expect(depth).toBe(SCHEMA_LIMITS.maxDepth);
    expect(doc.truncated).toBe(true);
  });

  it("borne propriétés, valeurs et chaînes", () => {
    const props: SchemaNode["props"] = {};
    for (let i = 0; i < 100; i++) props[`p${i}`] = ["x"];
    props.longues = Array.from({ length: 50 }, () => "v");
    props.texte = ["a".repeat(1000)];
    props.vide = [];
    const doc = boundSchemaDoc([item(node(["Thing"], props))]);
    const out = doc.items[0].node.props;
    expect(Object.keys(out).length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxProps);
    expect(doc.truncated).toBe(true);
    const doc2 = boundSchemaDoc([item(node(["Thing"], { longues: props.longues, texte: props.texte, vide: [] }))]);
    expect(doc2.items[0].node.props.longues).toHaveLength(SCHEMA_LIMITS.maxValues);
    expect((doc2.items[0].node.props.texte[0] as string).length).toBe(SCHEMA_LIMITS.maxString);
    expect(doc2.items[0].node.props.vide).toBeUndefined();
  });

  it("borne le nombre total de nœuds", () => {
    const kids = Array.from({ length: 30 }, () => node(["Thing"], { name: ["x"] }));
    const items = Array.from({ length: 60 }, () => item(node(["Thing"], { child: kids })));
    const doc = boundSchemaDoc(items);
    let count = 0;
    const walk = (n: SchemaNode): void => {
      count++;
      for (const l of Object.values(n.props)) for (const v of l) if (typeof v === "object") walk(v);
    };
    for (const it of doc.items) walk(it.node);
    expect(count).toBeLessThanOrEqual(SCHEMA_LIMITS.maxNodes);
    expect(doc.truncated).toBe(true);
  });

  it("garde le JSON sous la taille maximale en retirant des éléments de la fin", () => {
    const big = Array.from({ length: 70 }, (_, i) => item(node(["Article"], { a: ["x".repeat(400)], b: ["y".repeat(400)], c: ["z".repeat(400)], d: [`${i}`] })));
    const doc = boundSchemaDoc(big);
    expect(serializeSchemaDoc(doc).length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxJsonChars);
    expect(doc.items.length).toBeLessThan(70);
    expect(doc.items.length).toBeGreaterThan(0);
    expect(doc.truncated).toBe(true);
    expect(doc.items[0].node.props.d).toEqual(["0"]);
  });

  it("propage truncatedAlready et ignore les éléments malformés", () => {
    const junk = [null, 3, { syntax: "xml", node: node(["A"]) }, { syntax: "jsonld", node: "x" }, item(node(["Ok"]))] as unknown as SchemaItem[];
    const doc = boundSchemaDoc(junk, true);
    expect(doc.items).toHaveLength(1);
    expect(doc.truncated).toBe(true);
    expect(boundSchemaDoc([]).truncated).toBe(false);
  });
});

describe("serializeSchemaDoc / parseSchemaDoc", () => {
  it("fait l'aller-retour", () => {
    const doc = boundSchemaDoc([
      item(node(["Product", "Thing"], { name: ["Chaise"], n: [3], ok: [true], offers: [node(["Offer"], { price: [10] }, "#o")] }, "#p"), { context: null, block: 1 }),
      { syntax: "microdata", node: node(["Person"], { name: ["Awa"] }) },
      { syntax: "rdfa", node: node(["Organization"], {}) },
    ]);
    expect(parseSchemaDoc(serializeSchemaDoc(doc))).toEqual(doc);
  });

  it("renvoie null pour une entrée vide, illisible ou d'une autre version", () => {
    expect(parseSchemaDoc(null)).toBeNull();
    expect(parseSchemaDoc(undefined)).toBeNull();
    expect(parseSchemaDoc("")).toBeNull();
    expect(parseSchemaDoc("{pas du json")).toBeNull();
    expect(parseSchemaDoc("[]")).toBeNull();
    expect(parseSchemaDoc("null")).toBeNull();
    expect(parseSchemaDoc('{"v":2,"items":[],"truncated":false}')).toBeNull();
    expect(parseSchemaDoc('{"v":1,"items":"x"}')).toBeNull();
    expect(parseSchemaDoc("x".repeat(600_000))).toBeNull();
  });

  it("nettoie les éléments malformés au lieu de planter", () => {
    const raw = JSON.stringify({
      v: 1,
      truncated: true,
      items: [
        null,
        { syntax: "jsonld", node: { types: "x", props: { a: "pas une liste", b: [1, null, { types: ["T"], props: { c: ["d"] } }, [1]] } } },
        { syntax: "autre", node: { types: [], props: {} } },
        { syntax: "microdata", node: { types: ["Ok"], props: {} }, block: -1, context: 5 },
      ],
    });
    const doc = parseSchemaDoc(raw);
    expect(doc).not.toBeNull();
    expect(doc?.truncated).toBe(true);
    expect(doc?.items).toHaveLength(2);
    expect(doc?.items[0].node.props).toEqual({ b: [1, { types: ["T"], props: { c: ["d"] } }] });
    expect(doc?.items[1].block).toBeUndefined();
    expect(doc?.items[1].context).toBeUndefined();
  });

  it("reborne un document trop gros", () => {
    const items = Array.from({ length: 200 }, () => ({ syntax: "jsonld", node: { types: ["T"], props: { a: ["x".repeat(900)] } } }));
    const doc = parseSchemaDoc(JSON.stringify({ v: 1, items, truncated: false }));
    expect(doc?.items.length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxItems);
    expect(serializeSchemaDoc(doc as NonNullable<typeof doc>).length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxJsonChars);
    expect(doc?.truncated).toBe(true);
  });
});

describe("boundSchemaDoc : élément unique trop gros", () => {
  it("écarte l'élément géant mais garde les autres et marque truncated", () => {
    const big = { syntax: "jsonld", node: { types: ["Article"], props: Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`p${i}`, Array.from({ length: 30 }, () => "x".repeat(400))])) } };
    const small = { syntax: "jsonld", node: { types: ["Organization"], props: { name: ["A"] } } };
    // @ts-expect-error forme volontairement large pour le test
    const doc = boundSchemaDoc([small, big, small]);
    expect(doc.truncated).toBe(true);
    expect(doc.items.map((i) => i.node.types[0])).toEqual(["Organization", "Organization"]);
    expect(serializeSchemaDoc(doc).length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxJsonChars);
  });
});
