import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OriginalityTab } from "./originality-tab";
import type { OriginalityApi } from "./overview";
import { QUOTE, makeRun } from "./fixtures";

const api: OriginalityApi = {
  getOriginality: async () => ({ latest: makeRun(), history: [{ id: "run-1", createdAt: "2026-10-24T14:05:00.000Z", score: 72, level: "watch" as const, stale: false }] }),
  quoteOriginality: async () => QUOTE,
  runOriginality: async () => makeRun(),
};

describe("OriginalityTab (rendu serveur)", () => {
  it("affiche l'état de chargement avec une région nommée et l'explication de la méthode", () => {
    const html = renderToStaticMarkup(
      createElement(OriginalityTab, {
        api,
        documentId: "doc-1",
        siteId: "site-1",
        content: "<p>Bonjour tout le monde</p>",
        dirty: false,
        disabled: false,
        active: true,
        onHighlightsChange: () => undefined,
        onSelectRange: () => false,
      }),
    );
    expect(html).toContain('aria-label="Originalité du texte"');
    expect(html).toContain("Chargement du dernier relevé");
    expect(html).toContain("paraphrase");
  });
});
