import { describe, expect, it } from "vitest";
import { extractWebCitations } from "./web-citations";

const annot = (url: unknown, title?: unknown) => ({ type: "url_citation", url_citation: { url, title, content: "TIERS", start_index: 0, end_index: 3 } });

describe("extractWebCitations", () => {
  it("lit les annotations url_citation sans garder le contenu tiers", () => {
    const out = extractWebCitations({ choices: [{ message: { annotations: [annot("https://a.example/x", "A")] } }] });
    expect(out).toEqual([{ url: "https://a.example/x", title: "A" }]);
    expect(JSON.stringify(out)).not.toContain("TIERS");
  });

  it("lit citations (racine et message) puis search_results, annotations d'abord, sans doublon", () => {
    const out = extractWebCitations({
      citations: ["https://b.example", "https://a.example/x"],
      search_results: [
        { url: "https://c.example", title: "C" },
        { url: "https://b.example", title: "B" },
      ],
      choices: [{ message: { annotations: [annot("https://a.example/x", "A")], citations: ["https://d.example"] } }],
    });
    expect(out.map((c) => c.url)).toEqual(["https://a.example/x", "https://b.example", "https://d.example", "https://c.example"]);
    expect(out[0].title).toBe("A");
    expect(out[1].title).toBeNull();
  });

  it("ignore ce qui n'est pas http/https, trop long, ou mal formé", () => {
    const out = extractWebCitations({
      citations: ["javascript:alert(1)", "ftp://x.example", 42, null, {}, "https://" + "a".repeat(500), "https://ok.example"],
      choices: [{ message: { annotations: [null, 3, { type: "autre" }, { type: "url_citation", url_citation: null }, annot(undefined)] } }],
    });
    expect(out).toEqual([{ url: "https://ok.example", title: null }]);
  });

  it("borne à 50 citations et 300 caractères de titre", () => {
    const many = Array.from({ length: 80 }, (_, i) => `https://s.example/${i}`);
    expect(extractWebCitations({ citations: many })).toHaveLength(50);
    const out = extractWebCitations({ choices: [{ message: { annotations: [annot("https://t.example", "T".repeat(400))] } }] });
    expect(out[0].title).toHaveLength(300);
  });

  it("ne lève jamais d'exception sur une forme inattendue", () => {
    for (const v of [null, undefined, 7, "x", [], { choices: null }, { choices: [null] }, { choices: [{ message: 5 }] }, { citations: "x" }]) {
      expect(extractWebCitations(v)).toEqual([]);
    }
  });
});
