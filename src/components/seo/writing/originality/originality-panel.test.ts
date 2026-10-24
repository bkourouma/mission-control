import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDemoWritingApi } from "../writing-demo";
import { OriginalityPanel } from "./originality-panel";

describe("OriginalityPanel", () => {
  it("affiche l'onglet dans une région nommée, avec l'état de chargement du dernier relevé", () => {
    const api = createDemoWritingApi({ latencyMs: 0 });
    const html = renderToStaticMarkup(createElement(OriginalityPanel, { api, documentId: "d1" }));
    expect(html).toContain('aria-label="Originalité du texte"');
    expect(html).toContain("Chargement du dernier relevé");
  });
});
