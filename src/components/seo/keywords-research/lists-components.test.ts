import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDemoKeywordsApi } from "./keywords-demo";
import { ListDetail } from "./list-detail";
import { ListsScreen } from "./lists-screen";
import { TagEditor } from "./tag-editor";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const api = createDemoKeywordsApi({ latencyMs: 0 });
const context = { siteId: "site-1", locationCode: 2250, languageCode: "fr" };

describe("ListsScreen", () => {
  it("chargement initial : titre, bandeau de démonstration, création et squelette", () => {
    const h = html(createElement(ListsScreen, { context, api }));
    expect(api.demo).toBe(true);
    expect(h).toContain("Listes de mots-clés");
    expect(h).toContain("Données de démonstration");
    expect(h).toContain("Nouvelle liste");
    expect(h).toContain("Nom de la liste");
    expect(h).toContain("Créer la liste");
    expect(h).toContain("Chargement des listes");
    expect(h).toContain('aria-busy="true"');
    expect(h).not.toContain("Supprimer");
  });

  it("le nom est relié à son étiquette", () => {
    const h = html(createElement(ListsScreen, { context, api }));
    expect(h).toMatch(/<label[^>]*for="([^"]+)-name"/);
  });
});

describe("TagEditor", () => {
  it("vide : champ étiqueté, compteur, zone d'annonce", () => {
    const h = html(createElement(TagEditor, { tags: [], onChange: () => undefined, label: "Étiquettes" }));
    expect(h).toContain("Étiquettes");
    expect(h).toContain("0 / 20");
    expect(h).toContain('aria-live="polite"');
    expect(h).toContain("Entrée ou virgule pour ajouter");
    expect(h).not.toContain("Retirer l’étiquette");
    expect(h).toMatch(/<label[^>]*for="([^"]+)-input"/);
  });

  it("avec étiquettes : une puce et une croix nommée par étiquette", () => {
    const h = html(createElement(TagEditor, { tags: ["blog", "priorité"], onChange: () => undefined, label: "Étiquettes" }));
    expect(h).toContain("blog");
    expect(h).toContain('aria-label="Retirer l’étiquette blog"');
    expect(h).toContain('aria-label="Retirer l’étiquette priorité"');
    expect(h).toContain("2 / 20");
  });

  it("limite personnalisée et erreur reliée au champ", () => {
    const h = html(createElement(TagEditor, { tags: ["a"], onChange: () => undefined, label: "Étiquettes", max: 3, error: "Au plus 3 étiquettes." }));
    expect(h).toContain("1 / 3");
    expect(h).toContain('role="alert"');
    expect(h).toContain("Au plus 3 étiquettes.");
    expect(h).toContain('aria-invalid="true"');
  });

  it("désactivé : champ et croix inactifs", () => {
    const h = html(createElement(TagEditor, { tags: ["a"], onChange: () => undefined, label: "É", disabled: true }));
    expect((h.match(/disabled=""/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});

describe("ListDetail", () => {
  it("chargement : état annoncé, aucun mot-clé affiché", () => {
    const h = html(createElement(ListDetail, { api, context, listId: "demo-list-1", onClose: () => undefined }));
    expect(h).toContain("Chargement de la liste");
    expect(h).toContain('role="status"');
    expect(h).toContain('aria-busy="true"');
    expect(h).not.toContain("audit seo");
  });
});
