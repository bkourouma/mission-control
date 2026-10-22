import { describe, expect, it } from "vitest";
import type { HighlightRange } from "./model";
import { findRangeAt, rangesOfTopic, toEditorRanges, topicColorIndex } from "./editor-ranges";

const ranges: HighlightRange[] = [
  { blockIndex: 0, from: 0, to: 10, start: 0, end: 10, topicId: "prix" },
  { blockIndex: 0, from: 11, to: 25, start: 11, end: 25, topicId: null },
  { blockIndex: 1, from: 0, to: 8, start: 26, end: 34, topicId: "garanties" },
];

describe("toEditorRanges", () => {
  it("décale chaque plage de la position du bloc + 1", () => {
    // Deux blocs dont les nœuds commencent aux positions 0 et 27 de l'éditeur.
    expect(toEditorRanges(ranges, [0, 27])).toEqual([
      { from: 1, to: 11, topicId: "prix" },
      { from: 12, to: 26, topicId: null },
      { from: 28, to: 36, topicId: "garanties" },
    ]);
  });

  it("ignore les plages dont le bloc a disparu", () => {
    expect(toEditorRanges(ranges, [0])).toHaveLength(2);
    expect(toEditorRanges(ranges, [])).toEqual([]);
  });

  it("ignore les plages vides", () => {
    expect(toEditorRanges([{ blockIndex: 0, from: 3, to: 3, start: 3, end: 3, topicId: null }], [0])).toEqual([]);
  });
});

describe("findRangeAt", () => {
  it("trouve la phrase qui contient une position du texte brut", () => {
    expect(findRangeAt(ranges, 0)?.topicId).toBe("prix");
    expect(findRangeAt(ranges, 9)?.topicId).toBe("prix");
    expect(findRangeAt(ranges, 12)?.topicId).toBeNull();
    expect(findRangeAt(ranges, 30)?.topicId).toBe("garanties");
  });

  it("renvoie null entre deux phrases et hors du texte", () => {
    expect(findRangeAt(ranges, 10)).toBeNull();
    expect(findRangeAt(ranges, 34)).toBeNull();
    expect(findRangeAt(ranges, -1)).toBeNull();
    expect(findRangeAt([], 3)).toBeNull();
  });
});

describe("rangesOfTopic et couleurs", () => {
  it("filtre par sujet, y compris les phrases sans sujet", () => {
    expect(rangesOfTopic(ranges, "prix")).toHaveLength(1);
    expect(rangesOfTopic(ranges, null)).toHaveLength(1);
    expect(rangesOfTopic(ranges, "autre")).toHaveLength(0);
  });

  it("attribue une couleur stable par rang du sujet", () => {
    const ids = ["prix", "garanties", "delais"];
    expect(topicColorIndex(ids, "prix")).toBe(0);
    expect(topicColorIndex(ids, "delais")).toBe(2);
    expect(topicColorIndex(ids, "delais", 2)).toBe(0);
    expect(topicColorIndex(ids, "inconnu")).toBe(-1);
    expect(topicColorIndex(ids, null)).toBe(-1);
  });
});
