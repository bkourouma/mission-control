import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GenerationPanel } from "./generation-panel";
import { SelectionCommandBar } from "./selection-command-bar";
import { createDemoWritingApi } from "./writing-demo";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const api = createDemoWritingApi({ latencyMs: 0 });
const noop = () => undefined;
const SEL = { text: "a".repeat(128), context: "contexte" };

function bar(selection: typeof SEL | null, initialCommand?: "ask") {
  return html(createElement(SelectionCommandBar, { api, documentId: "demo-doc-1", siteId: "site-1", selection, onAccept: noop, initialCommand }));
}

describe("SelectionCommandBar", () => {
  it("sans sélection : message et boutons désactivés par aria-disabled", () => {
    const h = bar(null);
    expect(h).toContain("Sélectionnez un passage du texte pour utiliser l&#x27;IA");
    expect(h).toContain('aria-disabled="true"');
    for (const label of ["Reformuler", "Développer", "Résumer", "Rédiger la suite", "Poser une question"]) expect(h).toContain(label);
    expect(h).not.toContain("Votre question");
    expect(h).toContain("L&#x27;IA peut se tromper");
  });
  it("replié par défaut : bouton d'en-tête, ligne d'aide, contenu monté mais caché, même avec une sélection", () => {
    for (const h of [bar(null), bar(SEL)]) {
      expect(h).toMatch(/<button[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Assistant IA/s);
      expect(h).toMatch(/<div id="[^"]+" hidden="">/);
      expect(h).toContain("Consigne");
    }
    expect(bar(null)).toContain("Sélectionnez un passage pour le reformuler, le développer ou poser une question");
  });
  it("avec sélection : longueur, consigne facultative, pas de champ question", () => {
    const h = bar(SEL);
    expect(h).toContain("Passage sélectionné : 128 caractères");
    expect(h).toContain("Consigne");
    expect(h).toContain("facultatif");
    expect(h).toContain("plus court, plus direct");
    expect(h).not.toContain("Votre question");
    expect(h).toContain("Reformuler la sélection");
    expect(h).not.toContain("Arrêter");
  });
  it("commande question : champ « Votre question » et bouton dédié", () => {
    const h = bar(SEL, "ask");
    expect(h).toContain("Votre question");
    expect(h).toContain("Poser la question");
    expect(h).toContain("Saisissez votre question.");
  });
});

describe("GenerationPanel", () => {
  function panel(props: { hasContent: boolean; briefReady: boolean }) {
    return html(createElement(GenerationPanel, { api, documentId: "demo-doc-1", siteId: "site-1", onStart: noop, onProgress: noop, onFinish: noop, ...props }));
  }
  it("brief non prêt : explication et bouton désactivé", () => {
    const h = panel({ hasContent: false, briefReady: false });
    expect(h).toContain("Générer l&#x27;article");
    expect(h).toContain("Validez d&#x27;abord le brief");
    expect(h).toContain('aria-disabled="true"');
  });
  it("avec contenu : bouton « Régénérer l'article », pas encore de confirmation", () => {
    const h = panel({ hasContent: true, briefReady: true });
    expect(h).toContain("Régénérer l&#x27;article");
    expect(h).not.toContain("alertdialog");
    expect(h).not.toContain('aria-disabled="true"');
  });
  it("cas par défaut : bouton actif, zone d'état annoncée", () => {
    const h = panel({ hasContent: false, briefReady: true });
    expect(h).toContain("Générer l&#x27;article");
    expect(h).not.toContain("Validez d&#x27;abord le brief");
    expect(h).toContain('role="status"');
    expect(h).not.toContain("Arrêter");
  });
});
