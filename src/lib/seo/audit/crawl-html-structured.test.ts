import { describe, expect, it } from "vitest";
import { extractHtml } from "./crawl-html";
import type { ExtractedHtml } from "./crawl-html";
import { serializeSchemaDoc } from "./structured-doc";
import { SCHEMA_LIMITS } from "./structured-types";
import type { SchemaNode } from "./structured-types";

const normalize = (raw: string, base?: string): string | null => {
  try {
    const u = new URL(raw, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
};
const inScope = (url: string): boolean => {
  try {
    return new URL(url).hostname === "example.com";
  } catch {
    return false;
  }
};
function run(html: string): ExtractedHtml {
  return extractHtml({ html, pageUrl: "https://example.com/p", headers: {}, normalize, inScope });
}
const ld = (o: unknown): string => `<script type="application/ld+json">${typeof o === "string" ? o : JSON.stringify(o)}</script>`;

describe("extractHtml : données structurées", () => {
  it("page sans donnée : document vide", () => {
    const r = run("<html><body><p>Bonjour</p></body></html>");
    expect(r.schemaItems).toEqual({ v: 1, items: [], truncated: false });
    expect(r.schemaTypes).toEqual([]);
    expect(r.schemaInvalidCount).toBe(0);
  });

  it("document vide ou inutilisable : jamais d'exception", () => {
    expect(run("").schemaItems).toEqual({ v: 1, items: [], truncated: false });
    expect(run("\u0000<<<>>>").schemaItems.items).toEqual([]);
  });

  it("plusieurs blocs JSON-LD, @graph, tableau, @id référencé, bloc illisible compté", () => {
    const html = `<html><head>
${ld({ "@context": "https://schema.org", "@type": "Organization", "@id": "https://example.com/#org", name: "Alliance" })}
${ld({ "@context": "https://schema.org", "@graph": [{ "@type": "WebSite", name: "Site", publisher: { "@id": "https://example.com/#org" } }, { "@type": "WebPage", "@id": "#wp" }] })}
${ld([{ "@context": "https://schema.org", "@type": "BreadcrumbList" }, { "@type": "FAQPage" }])}
${ld("{ pas du json")}
</head><body></body></html>`;
    const r = run(html);
    expect(r.schemaInvalidCount).toBe(1);
    expect(r.schemaTypes).toEqual(["Organization", "WebSite", "WebPage", "BreadcrumbList", "FAQPage"]);
    const items = r.schemaItems.items;
    expect(items.map((i) => i.node.types[0])).toEqual(["Organization", "WebSite", "WebPage", "BreadcrumbList", "FAQPage"]);
    expect(items.map((i) => i.block)).toEqual([0, 1, 1, 2, 2]);
    expect(items[1].context).toBe("https://schema.org");
    expect(items[4].context).toBeNull();
    expect((items[1].node.props.publisher[0] as SchemaNode)).toEqual({ types: [], props: {}, id: "https://example.com/#org" });
    expect(r.schemaItems.truncated).toBe(false);
  });

  it("microdata Product avec Offer imbriqué, types ajoutés une seule fois", () => {
    const html = `<html><body>
<div itemscope itemtype="https://schema.org/Product">
  <span itemprop="name">Chaise</span>
  <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
    <meta itemprop="priceCurrency" content="XOF"><span itemprop="price">1500</span>
  </div>
</div></body></html>`;
    const r = run(html);
    expect(r.schemaTypes).toEqual(["Product", "Offer"]);
    expect(r.schemaItems.items).toHaveLength(1);
    const p = r.schemaItems.items[0];
    expect(p.syntax).toBe("microdata");
    expect(p.node.props.name).toEqual(["Chaise"]);
    expect(p.node.props.offers[0]).toEqual({ types: ["Offer"], props: { priceCurrency: ["XOF"], price: ["1500"] } });
  });

  it("RDFa simple : types ajoutés à schemaTypes, données lues", () => {
    const html = `<html><body><div vocab="https://schema.org/" typeof="Person"><span property="name">Awa</span><a property="url" href="/awa">x</a></div></body></html>`;
    const r = run(html);
    expect(r.schemaTypes).toEqual(["Person"]);
    expect(r.schemaItems.items[0].syntax).toBe("rdfa");
    expect(r.schemaItems.items[0].node.props).toEqual({ name: ["Awa"], url: ["/awa"] });
  });

  it("mélange des trois syntaxes : l'ordre de schemaTypes suit le document", () => {
    const html = `<html><body>
<div itemscope itemtype="http://schema.org/Product"></div>
${ld({ "@type": ["Offer", "Product"] })}
<div vocab="http://schema.org/" typeof="Person Product"></div></body></html>`;
    const r = run(html);
    expect(r.schemaTypes).toEqual(["Product", "Offer", "Person"]);
    expect(r.schemaItems.items.map((i) => i.syntax)).toEqual(["microdata", "jsonld", "rdfa"]);
  });

  it("structure HTML cassée : pas d'exception, données récupérées", () => {
    const html = `<div itemscope itemtype="https://schema.org/Product"><p itemprop="name">Cassé<b><i>x</div></span></p><div itemprop="x">`;
    const r = run(html);
    expect(r.schemaItems.items).toHaveLength(1);
    expect(r.schemaItems.items[0].node.props.name).toBeDefined();
    expect(r.schemaTypes).toEqual(["Product"]);
  });

  it("JSON-LD très profond ou très gros : borné, sans exception", () => {
    const deep = "[".repeat(100_000) + "1" + "]".repeat(100_000);
    const nested = '{"@type":"N","c":'.repeat(20_000) + "1" + "}".repeat(20_000);
    const graph = Array.from({ length: 3000 }, (_, i) => ({ "@type": "Thing", name: "n".repeat(1000), i }));
    const html = `<html><head>${ld(deep)}${ld(nested)}${ld({ "@graph": graph })}</head></html>`;
    let r!: ExtractedHtml;
    expect(() => {
      r = run(html);
    }).not.toThrow();
    expect(r.schemaItems.truncated).toBe(true);
    expect(r.schemaItems.items.length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxItems);
    expect(serializeSchemaDoc(r.schemaItems).length).toBeLessThanOrEqual(SCHEMA_LIMITS.maxJsonChars);
  });

  it("le reste de l'extraction n'est pas modifié", () => {
    const r = run(`<html lang="fr"><head><title>T</title></head><body><h1>Un</h1><a href="/x">lien</a>${ld({ "@type": "Thing" })}<p>Mot mot</p></body></html>`);
    expect(r.title).toBe("T");
    expect(r.h1).toBe("Un");
    expect(r.internalLinksOut).toBe(1);
    expect(r.schemaTypes).toEqual(["Thing"]);
    expect(r.wordCount).toBe(4);
  });
});
