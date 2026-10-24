import { describe, expect, it } from "vitest";
import type { ComputeOriginality } from "@/lib/seo/originality/ports";
import type { OriginalityReport } from "@/lib/seo/originality/types";
import { scorePage } from "./scoring";
import type { TextEntry } from "./ports";

function gen(prefix: string, n: number): string {
  return Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
}
function entry(id: string, text: string, over: Partial<TextEntry> = {}): TextEntry {
  return { id, kind: "PAGE", label: `Label ${id}`, url: `https://exemple.net/${id}`, documentId: null, text, ...over };
}

describe("scorePage avec le vrai moteur", () => {
  it("texte original : 100, good, aucun doublon", () => {
    const r = scorePage(entry("p1", gen("orig", 120)), [entry("p2", gen("autre", 120))], []);
    expect(r).toEqual({ score: 100, level: "good", duplicates: [] });
  });

  it("page qui recopie un long passage d'une autre page", () => {
    const shared = gen("commun", 60);
    const target = entry("p1", `${gen("debut", 40)} ${shared} ${gen("fin", 40)}`);
    const source = entry("p2", `${gen("pre", 30)} ${shared} ${gen("post", 30)}`);
    const r = scorePage(target, [source], []);
    expect(r.score).toBeLessThan(100);
    expect(r.duplicates).toHaveLength(1);
    expect(r.duplicates[0]).toMatchObject({ kind: "PAGE", url: "https://exemple.net/p2", label: "Label p2" });
    expect(r.duplicates[0].sharedWordCount).toBeGreaterThan(0);
    expect(r.duplicates[0].ratio).toBeGreaterThan(0);
    expect(r.duplicates[0].ratio).toBeLessThanOrEqual(1);
  });

  it("texte de l'éditeur : kind DOCUMENT", () => {
    const shared = gen("commun", 50);
    const doc = entry("d1", `${gen("x", 10)} ${shared}`, { kind: "DOCUMENT", url: null, documentId: "doc-9", label: "Mon article" });
    const r = scorePage(entry("p1", `${shared} ${gen("y", 20)}`), [doc], []);
    expect(r.duplicates[0]).toMatchObject({ kind: "DOCUMENT", documentId: "doc-9", url: null, label: "Mon article" });
  });

  it("jumelles : ratio 1 et note basse", () => {
    const r = scorePage(
      entry("p1", gen("mot", 150)),
      [],
      [
        { url: "https://exemple.net/copie", title: "Copie" },
        { url: "https://exemple.net/autre", title: null },
      ],
    );
    expect(r.score).toBeLessThan(60);
    expect(r.level).toBe("low");
    expect(r.duplicates).toHaveLength(2);
    expect(r.duplicates.every((d) => d.kind === "PAGE" && d.ratio === 1 && d.documentId === null)).toBe(true);
    expect(r.duplicates.map((d) => d.label).sort()).toEqual(["Copie", "https://exemple.net/autre"]);
    expect(r.duplicates[0].sharedWordCount).toBe(150);
  });

  it("ne modifie pas les entrées", () => {
    const target = entry("p1", gen("a", 50));
    const sources = [entry("p2", gen("a", 50))];
    const copy = JSON.stringify({ target, sources });
    scorePage(target, sources, [{ url: "https://exemple.net/t", title: null }]);
    expect(JSON.stringify({ target, sources })).toBe(copy);
  });
});

describe("scorePage avec un moteur simulé", () => {
  function report(over: Partial<OriginalityReport>): OriginalityReport {
    return { score: 72, level: "watch", wordCount: 200, passages: [], repeats: [], failures: [], ...over } as OriginalityReport;
  }
  const passage = (sourceId: string, wordCount: number) => ({ start: 0, end: 10, wordCount, sourceId, excerpt: "x" });

  it("regroupe par source, calcule le ratio, trie et transmet les sources", () => {
    let received: Parameters<ComputeOriginality>[0] | null = null;
    const compute: ComputeOriginality = (input) => {
      received = input;
      return report({ passages: [passage("p2", 10), passage("d1", 30), passage("p2", 20), passage("twin", 99)] });
    };
    const r = scorePage(
      entry("p1", "texte"),
      [entry("p2", "a"), entry("d1", "b", { kind: "DOCUMENT", documentId: "D", url: null, label: "Doc" })],
      [{ url: "https://exemple.net/j", title: "Jumelle" }],
      compute,
    );
    expect(r.score).toBe(72);
    expect(r.level).toBe("watch");
    expect(received!.sources.map((s) => [s.id, s.kind, s.position])).toEqual([
      ["p2", "COMPETITOR", null],
      ["d1", "SITE_DOCUMENT", null],
      ["twin", "COMPETITOR", null],
    ]);
    expect(received!.sources[2]).toMatchObject({ label: "Jumelle", url: "https://exemple.net/j", text: "texte" });
    // jumelle 200 mots (ratio 1), puis p2 30 mots et d1 30 mots (0.15) départagés par le libellé
    expect(r.duplicates.map((d) => [d.label, d.sharedWordCount, d.ratio])).toEqual([
      ["Jumelle", 200, 1],
      ["Doc", 30, 0.15],
      ["Label p2", 30, 0.15],
    ]);
  });

  it("ratio à 0 si le texte n'a aucun mot, plafonné à 1, arrondi à 3 décimales", () => {
    const zero = scorePage(entry("p1", ""), [entry("p2", "a")], [], () => report({ wordCount: 0, passages: [passage("p2", 5)] }));
    expect(zero.duplicates[0].ratio).toBe(0);
    const over = scorePage(entry("p1", "t"), [entry("p2", "a")], [], () => report({ wordCount: 10, passages: [passage("p2", 50)] }));
    expect(over.duplicates[0].ratio).toBe(1);
    const round = scorePage(entry("p1", "t"), [entry("p2", "a")], [], () => report({ wordCount: 3, passages: [passage("p2", 1)] }));
    expect(round.duplicates[0].ratio).toBe(0.333);
  });

  it("limite à 20 doublons", () => {
    const sources = Array.from({ length: 30 }, (_, i) => entry(`p${i + 2}`, "a"));
    const r = scorePage(entry("p1", "t"), sources, [], () => report({ passages: sources.map((s, i) => passage(s.id, i + 1)) }));
    expect(r.duplicates).toHaveLength(20);
    expect(r.duplicates[0].sharedWordCount).toBe(30);
  });
});
