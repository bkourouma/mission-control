import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createDemoWritingApi } from "../writing-demo";
import { OriginalityPanel } from "./originality-panel";

describe("OriginalityPanel (coquille)", () => {
  it("affiche le message « Analyse à venir » dans une région nommée", () => {
    const api = createDemoWritingApi({ latencyMs: 0 });
    const html = renderToStaticMarkup(createElement(OriginalityPanel, { api, documentId: "d1" }));
    expect(html).toContain("Analyse à venir");
    expect(html).toContain('aria-label="Originalité du texte"');
  });
});
