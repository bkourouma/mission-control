import { Schema, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it, vi } from "vitest";
import { htmlToText } from "@/lib/seo/writing/types";
import { collectTextBlocks } from "../../editor-logic";
import { originalityRangeOf } from "../highlight-logic";
import { applyRewriteChange, type RewriteEditorHandle } from "./apply-rewrite";
import { decideAccept, toReviewItems, type ReviewItem } from "./rewrite-logic";

/* Vrai modèle de document ProseMirror (sans navigateur) enveloppé dans la poignée d'éditeur utilisée par l'application. */
const schema = new Schema({
  nodes: { doc: { content: "block+" }, paragraph: { group: "block", content: "inline*" }, text: { group: "inline" } },
  marks: { strong: {} },
});
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function fakeEditor(paragraphs: string[]) {
  let state = EditorState.create({
    doc: schema.node("doc", null, paragraphs.map((t) => schema.node("paragraph", null, t ? [schema.text(t)] : []))),
  });
  const calls = { select: 0, replace: 0 };
  const getHTML = () => {
    const parts: string[] = [];
    state.doc.forEach((node: ProseMirrorNode) => parts.push(`<p>${esc(node.textContent)}</p>`));
    return parts.join("");
  };
  const handle: RewriteEditorHandle = {
    getHTML,
    selectOriginalityRange(range) {
      calls.select += 1;
      const found = originalityRangeOf(range, collectTextBlocks(state.doc));
      if (!found) return false;
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, found.from, found.to)));
      return true;
    },
    replaceSelection(text) {
      calls.replace += 1;
      const { from, to } = state.selection;
      state = state.apply(state.tr.insertText(text, from, to));
    },
  };
  return { handle, calls, text: () => htmlToText(getHTML()), state: () => state };
}

const P1 = "L'été dernier, nous avons visité la côte avec « Zoé » et ses amis.";
const P2 = "Ceci est un passage repris mot pour mot depuis une source concurrente très connue.";
const P3 = "Dernier bloc : œuvre, café, naïveté.";

function change(editor: ReturnType<typeof fakeEditor>, passage: string, replacement: string) {
  const start = editor.text().indexOf(passage);
  return { start, end: start + passage.length, expectedText: passage, replacement };
}

describe("applyRewriteChange", () => {
  it("texte complet de l'éditeur (plusieurs blocs, accents) : le passage est remplacé", () => {
    const e = fakeEditor([P1, P2, P3]);
    expect(applyRewriteChange(e.handle, change(e, P2, "Reformulation libre et différente."))).toBe(true);
    expect(e.text()).toBe([P1, "Reformulation libre et différente.", P3].join("\n"));
  });

  it("passage dans le premier et le dernier bloc, avec accents et ligature", () => {
    const e = fakeEditor([P1, P2, P3]);
    expect(applyRewriteChange(e.handle, change(e, "visité la côte", "parcouru le littoral"))).toBe(true);
    expect(applyRewriteChange(e.handle, change(e, "œuvre, café", "travail, boisson"))).toBe(true);
    expect(e.text()).toContain("parcouru le littoral");
    expect(e.text()).toContain("Dernier bloc : travail, boisson, naïveté.");
  });

  it("le piège : passer au moteur de sélection le seul texte du passage échoue toujours", () => {
    const e = fakeEditor([P1, P2, P3]);
    const c = change(e, P2, "x");
    expect(originalityRangeOf({ start: c.start, end: c.end, expectedText: c.expectedText }, collectTextBlocks(e.state().doc))).toBeNull();
    expect(originalityRangeOf({ start: c.start, end: c.end, expectedText: e.text() }, collectTextBlocks(e.state().doc))).not.toBeNull();
  });

  it("le texte a changé à cet endroit : faux, rien n'est sélectionné ni modifié", () => {
    const e = fakeEditor([P1, P2, P3]);
    const c = change(e, P2, "Nouveau");
    const before = e.text();
    expect(applyRewriteChange(e.handle, { ...c, expectedText: `${P2} (modifié)` })).toBe(false);
    expect(applyRewriteChange(e.handle, { ...c, start: c.start + 3, end: c.end + 3 })).toBe(false);
    expect(e.calls).toEqual({ select: 0, replace: 0 });
    expect(e.text()).toBe(before);
  });

  it("plage introuvable pour l'éditeur : faux sans remplacement", () => {
    const e = fakeEditor([P1, P2]);
    const select = vi.spyOn(e.handle, "selectOriginalityRange").mockReturnValue(false);
    expect(applyRewriteChange(e.handle, change(e, P2, "Nouveau"))).toBe(false);
    expect(select).toHaveBeenCalledOnce();
    expect(e.calls.replace).toBe(0);
  });

  it("deux propositions de suite : positions recalculées sur le texte vivant après la première", () => {
    const e = fakeEditor([P1, P2, P3]);
    const p2 = { passageIndex: 0, start: e.text().indexOf(P2), end: e.text().indexOf(P2) + P2.length, original: P2, rewritten: "Court.", stillCopied: false, note: null };
    const p3 = { passageIndex: 1, start: e.text().indexOf(P3), end: e.text().indexOf(P3) + P3.length, original: P3, rewritten: "Fin de texte réécrite, plus longue que prévu.", stillCopied: false, note: null };
    const items: ReviewItem[] = toReviewItems([p2, p3]);
    const deps = { getLiveText: () => e.text(), onApply: (c: Parameters<typeof applyRewriteChange>[1]) => applyRewriteChange(e.handle, c) };
    expect(decideAccept(items, 0, deps)).toEqual({ type: "accept", passageIndex: 0 });
    const afterFirst = items.map((it) => (it.proposal.passageIndex === 0 ? { ...it, status: "accepted" as const } : it));
    expect(decideAccept(afterFirst, 1, deps)).toEqual({ type: "accept", passageIndex: 1 });
    expect(e.text()).toBe([P1, "Court.", "Fin de texte réécrite, plus longue que prévu."].join("\n"));
  });

  it("texte retouché par l'utilisateur entre-temps : échec d'application signalé, texte intact", () => {
    const e = fakeEditor([P1, P2]);
    const original = e.text();
    const p = { passageIndex: 0, start: original.indexOf(P2), end: original.indexOf(P2) + P2.length, original: P2, rewritten: "Autre.", stillCopied: false, note: null };
    const items = toReviewItems([p]);
    const live = original.replace("passage repris", "extrait copié");
    const decision = decideAccept(items, 0, { getLiveText: () => live, onApply: () => true });
    expect(decision).toMatchObject({ type: "applyFailed", passageIndex: 0 });
    expect(e.text()).toBe(original);
  });
});
