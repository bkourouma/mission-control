import { describe, expect, it } from "vitest";
import { computeOriginality } from "./index";
import { makeWords, mkSource } from "./test-utils";

/** Volume maximal visé : 500 000 caractères de texte × 35 sources de 60 000 caractères. */
describe("computeOriginality — volume", () => {
  it("500 000 caractères × 35 sources de 60 000 caractères en moins de 3 s", () => {
    // Texte déterministe d'environ 500 000 caractères.
    const textWords: string[] = [];
    let longueur = 0;
    for (let chunk = 0; longueur < 500_000; chunk++) {
      for (const w of makeWords(1000 + chunk, 5000)) {
        textWords.push(w);
        longueur += w.length + 1;
      }
    }
    const text = textWords.join(" ");

    const COPY = 150;
    const sources = Array.from({ length: 35 }, (_, i) => {
      const from = 500 + i * 1800; // tronçons du texte disjoints
      const copy = textWords.slice(from, from + COPY);
      const words: string[] = [];
      let len = 0;
      const own = makeWords(5000 + i, 20_000);
      let k = 0;
      // ~30 000 caractères propres, la copie, puis ~30 000 caractères propres
      while (len < 30_000) {
        words.push(own[k]);
        len += own[k++].length + 1;
      }
      words.push(...copy);
      len += copy.reduce((n, w) => n + w.length + 1, 0);
      const cible = 60_000;
      while (len < cible) {
        words.push(own[k]);
        len += own[k++].length + 1;
      }
      return mkSource(`s${i}`, words.join(" "));
    });

    const t0 = performance.now();
    const r = computeOriginality({ text, sources });
    const duree = performance.now() - t0;

    expect(text.length).toBeGreaterThanOrEqual(500_000);
    expect(duree).toBeLessThan(3000);
    expect(r.sourcesCompared).toBe(35);
    expect(r.sources).toHaveLength(35);
    expect(r.passages).toHaveLength(35);
    expect(r.copiedWordCount).toBe(35 * COPY);
    expect(r.passages.every((p) => p.wordCount === COPY)).toBe(true);
    for (let i = 1; i < r.passages.length; i++) expect(r.passages[i].start).toBeGreaterThanOrEqual(r.passages[i - 1].end);
    for (const p of r.passages) expect(text.slice(p.start, p.end).split(" ")).toHaveLength(COPY);
    expect(r.wordCount).toBe(textWords.length);
    expect(r.repeats).toEqual([]);
  }, 30_000);
});
