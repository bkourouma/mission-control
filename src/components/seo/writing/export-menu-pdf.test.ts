import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WritingApi } from "./api-types";
import { ExportMenu } from "./export-menu";

// Rendu serveur : les effets ne tournent pas, on voit l'état initial (relevé en cours de recherche).
const api = {} as WritingApi;
const reader = { getOriginality: async () => ({ latest: null, history: [] }) };

describe("ExportMenu : entrée « Rapport d'originalité (PDF) »", () => {
  it("absente sans siteId", () => {
    expect(renderToStaticMarkup(createElement(ExportMenu, { api, documentId: "d" }))).not.toContain("Rapport d&#x27;originalité (PDF)");
  });

  it("présente avec siteId, à côté de Word et HTML", () => {
    const html = renderToStaticMarkup(createElement(ExportMenu, { api, documentId: "d", siteId: "s" }));
    expect(html).toContain("Rapport d&#x27;originalité (PDF)");
    expect(html).toContain("Exporter en Word");
    expect(html).toContain("Exporter en HTML");
    // Sans API d'originalité on ne sait pas s'il y a un relevé : utilisable.
    expect(html).not.toContain("aria-disabled");
  });

  it("avec l'API d'originalité : inactive (aria-disabled) avec raison visible tant que le relevé n'est pas connu, sans désactiver les autres boutons", () => {
    const html = renderToStaticMarkup(createElement(ExportMenu, { api, documentId: "d", siteId: "s", originalityApi: reader }));
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain("Recherche du dernier relevé d&#x27;originalité");
    expect(html).toContain('role="status"');
    expect(html).not.toMatch(/<button[^>]*? disabled=""/);
  });
});
