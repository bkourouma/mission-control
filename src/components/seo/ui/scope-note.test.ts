import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SCOPE_NOTE_TEXT, ScopeNote, scopeNoteText } from "./scope-note";

describe("ScopeNote", () => {
  it("texte seulement quand la portée est restreinte", () => {
    expect(scopeNoteText(true)).toBe(SCOPE_NOTE_TEXT);
    expect(scopeNoteText(false)).toBeNull();
    expect(scopeNoteText(undefined)).toBeNull();
  });
  it("rend la mention visible (pas d'infobulle) ou rien", () => {
    const html = renderToStaticMarkup(createElement(ScopeNote, { scopeRestricted: true }));
    expect(html).toContain("hors requêtes anonymisées par Google");
    expect(html).not.toContain("tooltip");
    expect(renderToStaticMarkup(createElement(ScopeNote, { scopeRestricted: false }))).toBe("");
  });
});
