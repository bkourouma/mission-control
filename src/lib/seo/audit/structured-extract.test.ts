import { describe, expect, it } from "vitest";
import { createStructuredCollector } from "./structured-extract";
import { serializeSchemaDoc } from "./structured-doc";
import { SCHEMA_LIMITS } from "./structured-types";
import type { SchemaNode } from "./structured-types";

const VOID = new Set(["meta", "link", "img", "br", "input", "source", "area", "embed", "track"]);

/** Rejoue un petit balisage sous forme d'événements : [nom, attributs, texte?] ou chaînes de texte. */
type Ev = ["open", string, Record<string, string>] | ["text", string] | ["close", string];
function play(events: Ev[], onType?: (t: string) => void) {
  const c = createStructuredCollector({ onType });
  for (const e of events) {
    if (e[0] === "open") {
      c.openTag(e[1], e[2]);
      if (VOID.has(e[1])) c.closeTag(e[1]);
    } else if (e[0] === "text") c.text(e[1]);
    else c.closeTag(e[1]);
  }
  return c;
}
const o = (n: string, a: Record<string, string> = {}): Ev => ["open", n, a];
const t = (s: string): Ev => ["text", s];
const x = (n: string): Ev => ["close", n];

describe("JSON-LD", () => {
  it("lit un objet simple, ses types courts et ses valeurs", () => {
    const c = createStructuredCollector();
    c.addJsonLd({
      "@context": "https://schema.org",
      "@type": ["Product", "https://schema.org/Thing"],
      "@id": "#p",
      "schema:name": "Chaise",
      sku: 12,
      inStock: true,
      vide: null,
      "@ignore": "x",
      image: [{ "@value": "a.png" }, "b.png"],
      keywords: { "@list": ["a", "b"] },
      offers: { "@type": "Offer", price: "10", seller: { "@id": "#org" } },
    });
    const doc = c.finish();
    expect(doc.truncated).toBe(false);
    expect(doc.items).toHaveLength(1);
    const it = doc.items[0];
    expect(it.syntax).toBe("jsonld");
    expect(it.block).toBe(0);
    expect(it.context).toBe("https://schema.org");
    expect(it.node.types).toEqual(["Product", "Thing"]);
    expect(it.node.id).toBe("#p");
    expect(it.node.props).toMatchObject({
      name: ["Chaise"],
      sku: [12],
      inStock: [true],
      image: ["a.png", "b.png"],
      keywords: ["a", "b"],
    });
    expect(it.node.props.vide).toBeUndefined();
    expect(it.node.props["@ignore"]).toBeUndefined();
    const offer = it.node.props.offers[0] as SchemaNode;
    expect(offer.types).toEqual(["Offer"]);
    expect(offer.props.seller[0]).toEqual({ types: [], props: {}, id: "#org" });
  });

  it("éclate @graph et un tableau, avec le rang du bloc et le contexte", () => {
    const c = createStructuredCollector();
    c.addJsonLd({ "@context": ["https://schema.org", { "@vocab": "http://v.example/" }], "@graph": [{ "@type": "WebSite", name: "S" }, { "@type": "Organization", "@id": "#o", "@context": "http://autre" }] });
    c.addJsonLd([{ "@type": "A" }, 3, "x", { "@type": "B", "@context": { "@vocab": "https://schema.org/" } }]);
    c.addJsonLd({ "@type": "C", "@context": { autre: "x" } });
    c.addJsonLd({ "@type": "D", "@context": 5 });
    c.addJsonLd({ "@type": "E" });
    const doc = c.finish();
    expect(doc.items.map((i) => i.node.types[0])).toEqual(["WebSite", "Organization", "A", "B", "C", "D", "E"]);
    expect(doc.items.map((i) => i.block)).toEqual([0, 0, 1, 1, 2, 3, 4]);
    expect(doc.items.map((i) => i.context)).toEqual(["https://schema.org http://v.example/", "http://autre", null, "https://schema.org/", "", "", null]);
  });

  it("n'émet pas la racine d'un @graph vide de données propres", () => {
    const c = createStructuredCollector();
    c.addJsonLd({ "@context": "https://schema.org", "@graph": [] });
    c.addJsonLd({ "@graph": { "@type": "Solo" } });
    const doc = c.finish();
    expect(doc.items.map((i) => i.node.types[0])).toEqual(["Solo"]);
  });

  it("supporte un JSON très profond sans exception ni débordement", () => {
    let deep: unknown = { "@type": "Leaf", name: "f" };
    for (let i = 0; i < 50_000; i++) deep = { "@type": "N", child: deep };
    const c = createStructuredCollector();
    expect(() => c.addJsonLd(deep)).not.toThrow();
    let arr: unknown = "x";
    for (let i = 0; i < 50_000; i++) arr = [arr];
    expect(() => c.addJsonLd({ "@type": "A", p: arr })).not.toThrow();
    const doc = c.finish();
    expect(doc.truncated).toBe(true);
    expect(serializeSchemaDoc(doc).length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxJsonChars);
  });

  it("borne un JSON très gros", () => {
    const graph = Array.from({ length: 5000 }, (_, i) => ({ "@type": "Thing", name: "n".repeat(2000), i, extra: Array.from({ length: 500 }, (_, j) => `v${j}`) }));
    const c = createStructuredCollector();
    c.addJsonLd({ "@graph": graph });
    const doc = c.finish();
    expect(doc.items.length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxItems);
    expect(doc.truncated).toBe(true);
    expect(serializeSchemaDoc(doc).length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxJsonChars);
  });

  it("ignore les valeurs non objets sans lever", () => {
    const c = createStructuredCollector();
    for (const v of [null, undefined, 1, "s", true, [], [null], {}]) expect(() => c.addJsonLd(v)).not.toThrow();
    expect(c.finish().items).toEqual([{ syntax: "jsonld", node: { types: [], props: {} }, context: null, block: 7 }]);
  });
});

describe("microdata", () => {
  it("lit un Product avec Offer imbriqué et valeurs selon l'élément", () => {
    const seen: string[] = [];
    const c = play(
      [
        o("div", { itemscope: "", itemtype: "https://schema.org/Product", itemid: "#p1" }),
        o("h1", { itemprop: "name" }),
        t("  Chaise   en\n bois "),
        x("h1"),
        o("img", { itemprop: "image", src: "/c.png" }),
        o("meta", { itemprop: "sku", content: "A-1" }),
        o("a", { itemprop: "url", href: "/c" }),
        t("lien"),
        x("a"),
        o("time", { itemprop: "releaseDate", datetime: "2024-01-02" }),
        t("2 janvier"),
        x("time"),
        o("div", { itemprop: "offers", itemscope: "", itemtype: "https://schema.org/Offer" }),
        o("span", { itemprop: "price" }),
        t("12"),
        x("span"),
        o("meta", { itemprop: "priceCurrency", content: "XOF" }),
        x("div"),
        o("span", { itemprop: "brand other" }),
        t("Marque"),
        x("span"),
        x("div"),
      ],
      (ty) => seen.push(ty),
    );
    const doc = c.finish();
    expect(seen).toEqual(["Product", "Offer"]);
    expect(doc.items).toHaveLength(1);
    const p = doc.items[0].node;
    expect(doc.items[0].syntax).toBe("microdata");
    expect(p.id).toBe("#p1");
    expect(p.props).toMatchObject({ name: ["Chaise en bois"], image: ["/c.png"], sku: ["A-1"], url: ["/c"], releaseDate: ["2024-01-02"], brand: ["Marque"], other: ["Marque"] });
    const offer = p.props.offers[0] as SchemaNode;
    expect(offer).toEqual({ types: ["Offer"], props: { price: ["12"], priceCurrency: ["XOF"] } });
  });

  it("un itemscope sans itemprop dans un autre scope est un élément de premier niveau", () => {
    const c = play([o("div", { itemscope: "", itemtype: "https://schema.org/A" }), o("div", { itemscope: "", itemtype: "schema:B" }), x("div"), x("div")]);
    expect(c.finish().items.map((i) => i.node.types)).toEqual([["A"], ["B"]]);
  });

  it("ignore un itemprop sans scope et les valeurs vides", () => {
    const c = play([o("span", { itemprop: "name" }), t("seul"), x("span"), o("div", { itemscope: "" }), o("span", { itemprop: "vide" }), t("   "), x("span"), x("div")]);
    const doc = c.finish();
    expect(doc.items).toHaveLength(1);
    expect(doc.items[0].node).toEqual({ types: [], props: {} });
  });

  it("borne un texte énorme au fil de l'eau", () => {
    const c = play([o("div", { itemscope: "" }), o("p", { itemprop: "description" })]);
    for (let i = 0; i < 2000; i++) c.text("mot ".repeat(500));
    c.closeTag("p");
    c.closeTag("div");
    const doc = c.finish();
    expect((doc.items[0].node.props.description[0] as string).length).toBe(SCHEMA_LIMITS.maxString);
    expect(doc.truncated).toBe(true);
  });

  it("finalise un texte laissé ouvert à la fin (document tronqué)", () => {
    const c = play([o("div", { itemscope: "" }), o("p", { itemprop: "name" }), t("Ouvert")]);
    expect(c.finish().items[0].node.props.name).toEqual(["Ouvert"]);
  });
});

describe("RDFa simple", () => {
  it("lit vocab/typeof/property avec nœud imbriqué et valeurs", () => {
    const seen: string[] = [];
    const c = play(
      [
        o("div", { vocab: "https://schema.org/", typeof: "Product", resource: "#p" }),
        o("span", { property: "name" }),
        t("Table"),
        x("span"),
        o("meta", { property: "sku", content: "T-9" }),
        o("a", { property: "url", href: "/t" }),
        x("a"),
        o("time", { property: "dateCreated", datetime: "2024-05-05" }),
        x("time"),
        o("div", { property: "offers", typeof: "Offer" }),
        o("span", { property: "price" }),
        t("30"),
        x("span"),
        x("div"),
        x("div"),
      ],
      (ty) => seen.push(ty),
    );
    const doc = c.finish();
    expect(seen).toEqual(["Product", "Offer"]);
    const n = doc.items[0].node;
    expect(doc.items[0].syntax).toBe("rdfa");
    expect(n.id).toBe("#p");
    expect(n.props).toMatchObject({ name: ["Table"], sku: ["T-9"], url: ["/t"], dateCreated: ["2024-05-05"] });
    expect(n.props.offers[0]).toEqual({ types: ["Offer"], props: { price: ["30"] } });
  });

  it("accepte les jetons préfixés schema: sans vocab, refuse le reste", () => {
    const c = play([
      o("div", { typeof: "schema:Person" }),
      o("span", { property: "schema:name" }),
      t("Awa"),
      x("span"),
      o("span", { property: "foaf:nick" }),
      t("a"),
      x("span"),
      o("span", { property: "age" }),
      t("3"),
      x("span"),
      x("div"),
      o("div", { typeof: "Libre" }),
      x("div"),
      o("div", { vocab: "http://autre.example/", typeof: "Autre" }),
      x("div"),
    ]);
    const doc = c.finish();
    expect(doc.items).toHaveLength(1);
    expect(doc.items[0].node).toEqual({ types: ["Person"], props: { name: ["Awa"] } });
  });

  it("le vocab ne déborde pas hors de son élément", () => {
    const c = play([o("div", { vocab: "https://schema.org/" }), o("div", { typeof: "A" }), x("div"), x("div"), o("div", { typeof: "B" }), x("div")]);
    expect(c.finish().items.map((i) => i.node.types[0])).toEqual(["A"]);
  });
});

describe("robustesse", () => {
  it("reste équilibré avec des fermetures en trop et sans plantage", () => {
    const c = play([x("p"), x("div"), o("div", { itemscope: "" }), o("span", { itemprop: "a" }), t("v"), x("span"), x("div"), x("div"), x("div"), o("div", { itemscope: "" }), x("div")]);
    const doc = c.finish();
    expect(doc.items).toHaveLength(2);
    expect(doc.items[0].node.props.a).toEqual(["v"]);
  });

  it("n'accumule pas de nœuds au-delà des plafonds", () => {
    const ev: Ev[] = [];
    for (let i = 0; i < 5000; i++) ev.push(o("div", { itemscope: "", itemtype: "https://schema.org/T" }), x("div"));
    const doc = play(ev).finish();
    expect(doc.items.length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxItems);
    expect(doc.truncated).toBe(true);
  });
});

describe("@context objet à préfixes", () => {
  it("reconnaît un préfixe déclaré vers schema.org", () => {
    const c = createStructuredCollector();
    c.addJsonLd({ "@context": { schema: "https://schema.org/" }, "@type": "schema:Product", "schema:name": "X" });
    const doc = c.finish();
    expect(doc.items[0].context).toContain("https://schema.org/");
    expect(doc.items[0].node.types).toEqual(["Product"]);
    expect(doc.items[0].node.props.name).toEqual(["X"]);
  });
});
