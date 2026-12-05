import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("./ideas-actions", () => ({ IdeasActionBar: () => null, ActionFeedback: () => null }));
import type { KeywordsApi } from "./api-types";
import { PAA_EMPTY_MESSAGE, PaaPanel } from "./paa-panel";
import { createDemoKeywordsApi } from "./keywords-demo";

const context = { siteId: "s1", locationCode: 2384, languageCode: "fr" };
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");

describe("PaaPanel", () => {
  it("accès sans lecture des questions (démonstration) : rien n'est affiché", () => {
    const api = createDemoKeywordsApi({ latencyMs: 0 });
    expect(html(createElement(PaaPanel, { api, context }))).toBe("");
  });

  it("premier affichage : titre, mention de gratuité et état de chargement", () => {
    const api = { ...createDemoKeywordsApi({ latencyMs: 0 }), listQuestions: async () => ({ questions: [], truncated: false }) } as KeywordsApi;
    const out = html(createElement(PaaPanel, { api, context }));
    expect(out).toContain("Questions vues dans Google");
    expect(out).toContain("Gratuit, issu de vos relevés de positions");
    expect(out).toContain("Chargement des questions");
    expect(out).toContain('aria-busy="true"');
  });

  it("message d'état vide", () => {
    expect(PAA_EMPTY_MESSAGE).toBe("Aucune question relevée pour l’instant. Elles apparaîtront après le prochain relevé de positions.");
  });
});
