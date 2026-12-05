import { describe, expect, it } from "vitest";
import { jsonLdScriptTag, normalizeJsonLd, stripTrailingJsonLd } from "./json-ld";

describe("normalizeJsonLd", () => {
  it("re-sérialise un objet ou un tableau d'objets", () => {
    expect(normalizeJsonLd('{ "@context": "https://schema.org",\n "@type": "Article" }')).toBe('{"@context":"https://schema.org","@type":"Article"}');
    expect(normalizeJsonLd('[ {"@type":"Article"}, {"@type":"FAQPage"} ]')).toBe('[{"@type":"Article"},{"@type":"FAQPage"}]');
  });
  it("refuse tout ce qui n'est pas un JSON-LD exploitable", () => {
    for (const bad of [null, undefined, "", "  ", "pas du json", "{", "42", '"texte"', "null", "[]", "[1,2]", '[{"a":1}, 3]']) {
      expect(normalizeJsonLd(bad)).toBeNull();
    }
  });
  it("refuse un bloc trop volumineux", () => {
    expect(normalizeJsonLd(JSON.stringify({ a: "x".repeat(200_000) }))).toBeNull();
  });
  it("échappe « < » : le bloc ne peut ni fermer la balise ni ouvrir un commentaire", () => {
    const out = normalizeJsonLd('{"headline":"</script><script>alert(1)</script><!-- x -->"}')!;
    expect(out).not.toContain("<");
    expect(out).not.toContain("</");
    expect(JSON.parse(out).headline).toBe("</script><script>alert(1)</script><!-- x -->");
  });
});

describe("jsonLdScriptTag", () => {
  it("donne une seule balise script ld+json, ou rien", () => {
    const tag = jsonLdScriptTag('{"@type":"Article","name":"</script>"}')!;
    expect(tag.startsWith('<script type="application/ld+json">')).toBe(true);
    expect(tag.endsWith("</script>")).toBe(true);
    expect(tag.match(/<\/script>/g)).toHaveLength(1);
    expect(jsonLdScriptTag("pas du json")).toBeNull();
  });
});

describe("stripTrailingJsonLd", () => {
  const ld = '{"@context":"https://schema.org","@type":"Article"}';
  const tag = jsonLdScriptTag(ld)!;
  it("retire le bloc final exact (\\n + balise)", () => {
    expect(stripTrailingJsonLd(`<p>Texte</p>\n${tag}`, ld)).toBe("<p>Texte</p>");
    // JSON non normalisé en base : la comparaison se fait sur la forme sérialisée envoyée.
    expect(stripTrailingJsonLd(`<p>Texte</p>\n${tag}`, '{ "@context": "https://schema.org", "@type": "Article" }')).toBe("<p>Texte</p>");
  });
  it("contenu inchangé : bloc différent, absent, au milieu, sans saut de ligne, données nulles ou invalides", () => {
    const other = jsonLdScriptTag('{"@type":"FAQPage"}')!;
    for (const c of [`<p>T</p>\n${other}`, "<p>T</p>", `<p>T</p>\n${tag}\n<p>suite</p>`, `<p>T</p>${tag}`, `<p>T</p>\n${tag}\n`]) {
      expect(stripTrailingJsonLd(c, ld)).toBe(c);
    }
    const withBlock = `<p>T</p>\n${tag}`;
    for (const bad of [null, undefined, "", "pas du json", "[]"]) expect(stripTrailingJsonLd(withBlock, bad)).toBe(withBlock);
  });
});
