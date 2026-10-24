import { describe, expect, it } from "vitest";
import { buildSources } from "./sources";

describe("buildSources", () => {
  it("nettoie l'adresse : identifiants, fragment, suivi, www", () => {
    const r = buildSources({
      citations: [{ url: "https://user:pass@www.Exemple.com/page?utm_source=x&id=3&gclid=a&fbclid=b&ref=c&srsltid=d#haut", title: "Titre" }],
    });
    expect(r).toEqual([{ url: "https://www.exemple.com/page?id=3", host: "exemple.com", title: "Titre", rank: 1 }]);
  });

  it("rejette les protocoles non http(s) et les adresses illisibles", () => {
    const r = buildSources({
      citations: [
        { url: "javascript:alert(1)" },
        { url: "data:text/html,<script>1</script>" },
        { url: "file:///etc/passwd" },
        { url: "ftp://exemple.com/a" },
        { url: "pas une url" },
        { url: "" },
        { url: "https://ok.com/a" },
      ],
    });
    expect(r.map((s) => s.url)).toEqual(["https://ok.com/a"]);
    expect(r[0].rank).toBe(1);
  });

  it("nettoie le titre : balises, espaces, longueur, vide", () => {
    const r = buildSources({
      citations: [
        { url: "https://a.com/1", title: "<b>Gras</b>  et\n <script>alert(1)</script> texte" },
        { url: "https://a.com/2", title: "   " },
        { url: "https://a.com/3", title: "x".repeat(500) },
        { url: "https://a.com/4" },
      ],
    });
    expect(r[0].title).toBe("Gras et alert(1) texte");
    expect(r[0].title).not.toContain("<");
    expect(r[1].title).toBeNull();
    expect(r[2].title!.length).toBeLessThanOrEqual(160);
    expect(r[3].title).toBeNull();
  });

  it("refuse une adresse de plus de 500 caractères", () => {
    const r = buildSources({ citations: [{ url: `https://a.com/${"x".repeat(600)}` }, { url: "https://b.com" }] });
    expect(r.map((s) => s.host)).toEqual(["b.com"]);
  });

  it("dédoublonne en gardant la première, conserve l'ordre, rang sur la liste finale", () => {
    const r = buildSources({
      citations: [
        { url: "javascript:x" },
        { url: "https://a.com/p/?utm_medium=z", title: "A" },
        { url: "https://b.com" },
        { url: "https://www.a.com/p#frag", title: "A bis" },
      ],
    });
    expect(r.map((s) => [s.host, s.rank, s.title])).toEqual([
      ["a.com", 1, "A"],
      ["b.com", 2, null],
    ]);
  });

  it("limite à 12 sources", () => {
    const citations = Array.from({ length: 30 }, (_, i) => ({ url: `https://s${i}.com/` }));
    const r = buildSources({ citations });
    expect(r).toHaveLength(12);
    expect(r[11].rank).toBe(12);
  });

  it("repli sur le texte quand il n'y a pas de citation", () => {
    const text =
      "Voir [Guide SEO](https://guide.com/seo?utm_source=a). Aussi https://autre.org/page, et (https://tiers.net/x). Piège [x](javascript:alert(1)) ; https://autre.org/page.";
    const r = buildSources({ citations: [], text });
    expect(r.map((s) => s.url)).toEqual(["https://guide.com/seo", "https://autre.org/page", "https://tiers.net/x"]);
    expect(r[0].title).toBe("Guide SEO");
  });

  it("n'utilise pas le texte si des citations existent", () => {
    const r = buildSources({ citations: [{ url: "https://a.com" }], text: "https://b.com" });
    expect(r.map((s) => s.host)).toEqual(["a.com"]);
  });

  it("entrées vides ou invalides sans exception", () => {
    expect(buildSources({ citations: [] })).toEqual([]);
    expect(buildSources({ citations: [], text: "" })).toEqual([]);
    expect(buildSources({ citations: [null as never, { url: 5 as never }] })).toEqual([]);
  });

  it("gros texte sans lien : rapide", () => {
    const t0 = Date.now();
    expect(buildSources({ citations: [], text: "[".repeat(60_000) + "http".repeat(10_000) })).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
