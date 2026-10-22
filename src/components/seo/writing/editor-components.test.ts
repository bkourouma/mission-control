import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditorToolbar } from "./editor-toolbar";
import { EditorScreen, EditorSkeleton } from "./editor-screen";
import { createDemoWritingApi } from "./writing-demo";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

describe("EditorToolbar", () => {
  it("sans éditeur : tous les boutons sont présents et désactivés", () => {
    const h = html(createElement(EditorToolbar, { editor: null }));
    expect(h).toContain('role="toolbar"');
    for (const label of ["Gras", "Italique", "Titre de niveau 2", "Titre de niveau 3", "Liste à puces", "Liste numérotée", "Lien", "Retirer le lien", "Annuler", "Rétablir"]) {
      expect(h).toContain(`aria-label="${label}"`);
    }
    const buttons = h.match(/<button[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(10);
    expect(buttons.every((b) => b.includes("disabled"))).toBe(true);
  });
});

describe("EditorScreen", () => {
  it("chargement : squelette annoncé, aucune erreur", () => {
    const h = html(createElement(EditorScreen, { context: { siteId: "s1", siteDomain: "exemple.fr" }, documentId: "demo-doc-1", api: createDemoWritingApi() }));
    expect(h).toContain("Chargement du document");
    expect(h).toContain('aria-busy="true"');
    expect(h).not.toContain('role="alert"');
  });
  it("le squelette est un composant autonome", () => {
    expect(html(createElement(EditorSkeleton))).toContain('role="status"');
  });
});
