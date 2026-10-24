import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AiVisibilitySettingsView, describeFullRunCost } from "./ai-visibility-settings-section";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");
const models = ["perplexity/sonar", "openai/gpt-4o-mini-search-preview"];

describe("AiVisibilitySettingsView", () => {
  it("clé présente : modèles, libellés, variable, invites, coût et lien", () => {
    const h = html(createElement(AiVisibilitySettingsView, { siteId: "s1", models, ai: { configured: true, message: null }, activePrompts: 4 }));
    for (const t of ["Visibilité IA", "jamais lancé automatiquement", "Perplexity Sonar", "perplexity/sonar", "SEO_AI_VISIBILITY_MODELS", "Clé OpenRouter présente", "4</strong> invites actives", "au plus", 'href="/seo/s1/visibilite-ia"']) {
      expect(h).toContain(t);
    }
  });
  it("clé absente : message affiché", () => {
    const h = html(createElement(AiVisibilitySettingsView, { siteId: "s1", models, ai: { configured: false, message: "Pas de clé." }, activePrompts: 0 }));
    expect(h).toContain("Clé OpenRouter absente");
    expect(h).toContain("Pas de clé.");
    expect(h).toContain("Aucune invite active");
  });
  it("coût : pluriels", () => {
    expect(describeFullRunCost(1, ["perplexity/sonar"])).toContain("1 invite × 1 modèle, soit 1 appel");
  });
});

import { createDemoVisibilityApi, demoOverview } from "./demo";
import { RunPanel } from "./run-panel";

describe("RunPanel lien Paramètres", () => {
  it("IA non configurée : lien vers Paramètres › IA", () => {
    const o = demoOverview({ ai: { configured: false, message: null } });
    const h = html(createElement(RunPanel, { overview: o, api: createDemoVisibilityApi(), onRunFinished: () => {} }));
    expect(h).toContain(`/seo/${o.site.id}/parametres#ia`);
  });
});
