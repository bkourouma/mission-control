import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { htmlToText } from "@/lib/seo/writing/types";
import { collectTextBlocks } from "../editor-logic";
import { originalityEditorRanges, originalityRangeOf } from "./highlight-logic";
import { createOriginalityHighlightPlugin, originalityHighlightPluginKey } from "./originality-highlight-extension";

/* Schéma minimal (ProseMirror fonctionne sous node, sans navigateur). */
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    text: { group: "inline" },
  },
  marks: { strong: {} },
});

const p = (...parts: (string | { b: string })[]) =>
  schema.node(
    "paragraph",
    null,
    parts.flatMap((part) =>
      typeof part === "string" ? (part ? [schema.text(part)] : []) : [schema.text(part.b, [schema.marks.strong.create()])],
    ),
  );
const docOf = (...blocks: ProseMirrorNode[]) => schema.node("doc", null, blocks);
const blocksOf = (doc: ProseMirrorNode) => collectTextBlocks(doc);
const textOf = (doc: ProseMirrorNode) => htmlToText(doc.textBetween(0, doc.content.size, "\n", ""));
const slice = (doc: ProseMirrorNode, r: { from: number; to: number }) => doc.textBetween(r.from, r.to, "\n", "");

describe("originalityEditorRanges", () => {
  const doc = docOf(p("Le chat dort sur le canapé."), p("Un autre paragraphe, ", { b: "avec du gras" }, " ici."));
  const expectedText = "Le chat dort sur le canapé.\nUn autre paragraphe, avec du gras ici.";

  it("le texte reconstitué correspond à htmlToText", () => {
    expect(htmlToText("<p>Le chat dort sur le canapé.</p><p>Un autre paragraphe, <strong>avec du gras</strong> ici.</p>")).toBe(expectedText);
  });

  it("texte identique : plage convertie en positions", () => {
    const start = expectedText.indexOf("chat dort");
    const ranges = originalityEditorRanges({ passages: [{ start, end: start + 9 }], expectedText }, blocksOf(doc));
    expect(ranges).toHaveLength(1);
    expect(slice(doc, ranges[0])).toBe("chat dort");
  });

  it("texte modifié depuis le relevé : aucune plage", () => {
    const changed = docOf(p("Le chien dort sur le canapé."), p("Un autre paragraphe, ", { b: "avec du gras" }, " ici."));
    expect(originalityEditorRanges({ passages: [{ start: 3, end: 7 }], expectedText }, blocksOf(changed))).toEqual([]);
  });

  it("source nulle ou sans passage : aucune plage", () => {
    expect(originalityEditorRanges(null, blocksOf(doc))).toEqual([]);
    expect(originalityEditorRanges({ passages: [], expectedText }, blocksOf(doc))).toEqual([]);
  });

  it("passage sur plusieurs blocs : une seule plage", () => {
    const start = expectedText.indexOf("canapé");
    const end = expectedText.indexOf("autre") + 5;
    const ranges = originalityEditorRanges({ passages: [{ start, end }], expectedText }, blocksOf(doc));
    expect(ranges).toHaveLength(1);
    expect(slice(doc, ranges[0])).toBe("canapé.\nUn autre");
  });

  it("passage qui commence ou finit sur un saut de ligne : le saut est ignoré", () => {
    const nl = expectedText.indexOf("\n");
    const ranges = originalityEditorRanges({ passages: [{ start: nl, end: nl + 3 }], expectedText }, blocksOf(doc));
    expect(slice(doc, ranges[0])).toBe("Un");
  });

  it("espaces multiples : les positions suivent le texte brut réduit", () => {
    const spaced = docOf(p("  Deux   mots  "), p("Suite"));
    const text = "Deux mots\nSuite";
    expect(textOf(spaced)).toBe(text);
    const ranges = originalityEditorRanges({ passages: [{ start: 5, end: 9 }], expectedText: text }, blocksOf(spaced));
    expect(slice(spaced, ranges[0])).toBe("mots");
  });

  it("accents et emoji (paires de substituts)", () => {
    const d = docOf(p("Été 😀 à Paris"));
    const text = "Été 😀 à Paris";
    const start = text.indexOf("😀");
    const ranges = originalityEditorRanges({ passages: [{ start, end: start + 2 }], expectedText: text }, blocksOf(d));
    expect(slice(d, ranges[0])).toBe("😀");
    const accent = originalityEditorRanges({ passages: [{ start: 0, end: 3 }], expectedText: text }, blocksOf(d));
    expect(slice(d, accent[0])).toBe("Été");
  });

  it("plages invalides ignorées (vide, inversée, hors texte, non entière)", () => {
    const passages = [
      { start: 4, end: 4 },
      { start: 9, end: 2 },
      { start: 500, end: 600 },
      { start: 1.5, end: 4 },
      { start: Number.NaN, end: 4 },
      { start: 3, end: 7 },
    ];
    const ranges = originalityEditorRanges({ passages, expectedText }, blocksOf(doc));
    expect(ranges).toHaveLength(1);
    expect(slice(doc, ranges[0])).toBe("chat");
  });

  it("plage dépassant la fin : bornée au texte", () => {
    const ranges = originalityEditorRanges({ passages: [{ start: expectedText.length - 4, end: expectedText.length + 50 }], expectedText }, blocksOf(doc));
    expect(slice(doc, ranges[0])).toBe("ici.");
  });

  it("chevauchements et plages contiguës fusionnés, résultat trié", () => {
    const passages = [
      { start: 10, end: 20 },
      { start: 0, end: 5 },
      { start: 15, end: 25 },
      { start: 25, end: 28 },
    ];
    const ranges = originalityEditorRanges({ passages, expectedText }, blocksOf(doc));
    expect(ranges).toHaveLength(2);
    expect(ranges[0].from).toBeLessThan(ranges[1].from);
    expect(slice(doc, ranges[0])).toBe("Le ch");
    expect(slice(doc, ranges[1])).toBe(expectedText.slice(10, 27));
  });

  it("ne modifie pas la source", () => {
    const passages = [{ start: 10, end: 20 }, { start: 15, end: 25 }];
    originalityEditorRanges({ passages, expectedText }, blocksOf(doc));
    expect(passages).toEqual([{ start: 10, end: 20 }, { start: 15, end: 25 }]);
  });
});

describe("originalityRangeOf", () => {
  const doc = docOf(p("Alpha beta gamma"), p("Delta"));
  const expectedText = "Alpha beta gamma\nDelta";

  it("texte identique : plage du passage", () => {
    const range = originalityRangeOf({ start: 6, end: 10, expectedText }, blocksOf(doc));
    expect(range && slice(doc, range)).toBe("beta");
  });
  it("texte modifié : null", () => {
    expect(originalityRangeOf({ start: 6, end: 10, expectedText: "autre" }, blocksOf(doc))).toBeNull();
  });
  it("plage invalide : null", () => {
    expect(originalityRangeOf({ start: 5, end: 5, expectedText }, blocksOf(doc))).toBeNull();
    expect(originalityRangeOf({ start: 100, end: 120, expectedText }, blocksOf(doc))).toBeNull();
  });
});

describe("plugin de décorations (sans navigateur)", () => {
  const doc = docOf(p("Le chat dort."), p("Fin."));
  const expectedText = "Le chat dort.\nFin.";

  function stateWith(source: Parameters<typeof originalityEditorRanges>[0]) {
    const state = EditorState.create({ doc, plugins: [createOriginalityHighlightPlugin()] });
    return state.apply(state.tr.setMeta(originalityHighlightPluginKey, { source }).setMeta("addToHistory", false));
  }
  const found = (state: EditorState) =>
    originalityHighlightPluginKey.getState(state)!.decorations.find().map((d) => ({ from: d.from, to: d.to, attrs: (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs }));

  it("pose les décorations avec la classe et l'attribut attendus, sans toucher au contenu", () => {
    const state = stateWith({ passages: [{ start: 3, end: 7 }], expectedText });
    const decorations = found(state);
    expect(decorations).toHaveLength(1);
    expect(slice(state.doc, decorations[0])).toBe("chat");
    expect(decorations[0].attrs.class).toBe("originality-highlight");
    expect(decorations[0].attrs["data-originality"]).toBe("1");
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("texte différent : aucune décoration", () => {
    expect(found(stateWith({ passages: [{ start: 3, end: 7 }], expectedText: "autre" }))).toEqual([]);
  });

  it("les décorations suivent une insertion en amont", () => {
    const state = stateWith({ passages: [{ start: 3, end: 7 }], expectedText });
    const next = state.apply(state.tr.insertText("XX", 1));
    const decorations = found(next);
    expect(decorations).toHaveLength(1);
    expect(slice(next.doc, decorations[0])).toBe("chat");
  });

  it("source nulle : décorations retirées", () => {
    const state = stateWith({ passages: [{ start: 3, end: 7 }], expectedText });
    const cleared = state.apply(state.tr.setMeta(originalityHighlightPluginKey, { source: null }));
    expect(found(cleared)).toEqual([]);
  });
});
