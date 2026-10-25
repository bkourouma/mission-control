import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { makeReport, makeRun } from "../fixtures";
import { PassageRewriteButton } from "./passage-rewrite-button";
import { RewriteProvider } from "./rewrite-provider";
import { RewriteQuoteCard, RewriteReview, RewriteRunning, RewriteSection } from "./rewrite-section";
import { toReviewItems, type ReviewItem } from "./rewrite-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const noop = () => undefined;

const api = {
  quoteRewrite: async () => ({ passages: 2, estimatedCostUsd: 0.02 }),
  runRewrite: async () => ({ proposals: [], costUsd: 0 }),
};

function provider(over: Partial<ComponentProps<typeof RewriteProvider>>, ...children: Parameters<typeof createElement>[2][]) {
  return createElement(
    RewriteProvider,
    { api, documentId: "doc-1", run: makeRun(), stale: false, getLiveText: () => "", requestBlockedReason: null, applyDisabled: false, onApply: () => true, ...over },
    ...children,
  );
}

describe("RewriteQuoteCard", () => {
  it("devis : phrase complète, coût sur le bouton, annuler", () => {
    const h = html(createElement(RewriteQuoteCard, { quote: { passages: 3, estimatedCostUsd: 0.02 }, loading: false, onConfirm: noop, onCancel: noop }));
    expect(h).toContain("Réécriture de 3 passages par l&#x27;IA. Coût maximal estimé : 0,02 $.");
    expect(h).toContain("Claude propose, vous décidez : rien n&#x27;est modifié sans votre accord.");
    expect(h).toContain("Lancer la réécriture (coût max. : 0,02 $)");
    expect(h).toContain("Annuler");
  });

  it("calcul : statut ; avis de changement de devis", () => {
    const h = html(createElement(RewriteQuoteCard, { quote: null, notice: "Le coût estimé a changé", loading: true, onConfirm: noop, onCancel: noop }));
    expect(h).toContain('role="status"');
    expect(h).toContain("Calcul du devis…");
    expect(h).toContain("Le coût estimé a changé");
  });
});

describe("RewriteRunning", () => {
  it("aria-live polite", () => {
    const h = html(createElement(RewriteRunning, { count: 2 }));
    expect(h).toContain('aria-live="polite"');
    expect(h).toContain("Réécriture en cours…");
  });
});

describe("RewriteReview", () => {
  const report = makeReport(); // brut : [120-260, 10-90] -> passage 1 = n° 1, passage 0 = n° 2
  const items: ReviewItem[] = toReviewItems([
    { passageIndex: 1, start: 10, end: 90, original: "Texte <script>alert(1)</script> d'origine", rewritten: "Version <b>retravaillée</b>", stillCopied: true, note: "Le mot-clé a été conservé." },
    { passageIndex: 0, start: 120, end: 260, original: "Autre original", rewritten: "Autre nouveauté", stillCopied: false, note: null },
  ]);
  const base = { report, costUsd: 0.003, requestedCount: 3, applyDisabled: false, onAccept: noop, onReject: noop, onClose: noop };

  it("avant / après, numéros, boutons, avertissement, coût et manque", () => {
    const h = html(createElement(RewriteReview, { ...base, items }));
    expect(h).toContain("Passage n° 1");
    expect(h).toContain("Passage n° 2");
    expect(h).toContain(">Avant<");
    expect(h).toContain(">Après<");
    expect(h).toContain("Le mot-clé a été conservé.");
    expect(h).toContain("Cette proposition reprend encore au moins 8 mots consécutifs de la source");
    expect(h.match(/reprend encore au moins 8 mots/g)).toHaveLength(1);
    expect(h).toContain('aria-label="Accepter la proposition du passage n° 1"');
    expect(h).toContain('aria-label="Refuser la proposition du passage n° 2"');
    expect(h).toContain("0 acceptée, 0 refusée, 2 à examiner");
    expect(h).toContain("Coût de la réécriture : 0,003 $");
    expect(h).toContain("1 passage n&#x27;a pas reçu de proposition.");
    expect(h).toContain("Fermer");
  });

  it("échappe le texte tiers", () => {
    const h = html(createElement(RewriteReview, { ...base, items }));
    expect(h).not.toContain("<script>");
    expect(h).not.toContain("<b>retravaillée");
    expect(h).toContain("&lt;script&gt;");
  });

  it("après décision : état annoncé, boutons retirés ; échec affiché", () => {
    const decided: ReviewItem[] = [
      { ...items[0], status: "accepted" },
      { ...items[1], status: "pending", failure: "Le texte a changé autour de ce passage : x" },
    ];
    const h = html(createElement(RewriteReview, { ...base, items: decided, requestedCount: 2 }));
    expect(h).toContain("Appliquée au texte.");
    expect(h).not.toContain("Accepter la proposition du passage n° 1");
    expect(h).toContain("Le texte a changé autour de ce passage");
    expect(h).toContain('role="alert"');
    expect(h).toContain("1 acceptée, 0 refusée, 1 à examiner");
    expect(h).not.toContain("pas reçu de proposition");
    const refused = html(createElement(RewriteReview, { ...base, items: [{ ...items[0], status: "rejected" }], requestedCount: 1 }));
    expect(refused).toContain("Refusée.");
  });

  it("accepter désactivé pendant une génération", () => {
    const h = html(createElement(RewriteReview, { ...base, items, applyDisabled: true }));
    expect(h).toContain("Une génération est en cours");
    expect(h).toMatch(/disabled=""[^>]*aria-label="Accepter/);
  });
});

describe("sans fournisseur ou sans API : aucun rendu", () => {
  const passage = makeReport().passages[0];

  it("hors fournisseur", () => {
    expect(html(createElement(RewriteSection, {}))).toBe("");
    expect(html(createElement(PassageRewriteButton, { passage, number: 1 }))).toBe("");
  });

  it("API absente ou incomplète, relevé absent", () => {
    for (const over of [{ api: undefined }, { api: {} }, { api: { quoteRewrite: api.quoteRewrite } }, { run: null }]) {
      const h = html(provider(over, createElement(RewriteSection, {}), createElement(PassageRewriteButton, { passage, number: 1 }), "enfant"));
      expect(h).toBe("enfant");
    }
  });
});

describe("RewriteSection et PassageRewriteButton avec fournisseur", () => {
  const passage = makeReport().passages[0];

  it("bouton global actif", () => {
    const h = html(provider({}, createElement(RewriteSection, {})));
    expect(h).toContain("Réécrire tous les passages");
    expect(h).not.toMatch(/ disabled(=| |>)/);
  });

  it("bouton par passage actif", () => {
    const h = html(provider({}, createElement(PassageRewriteButton, { passage, number: 2 })));
    expect(h).toContain('aria-label="Réécrire le passage n° 2"');
    expect(h).toContain(">Réécrire<");
    expect(h).not.toMatch(/ disabled(=| |>)/);
  });

  it("relevé périmé : désactivé, raison reliée", () => {
    const h = html(provider({ stale: true }, createElement(PassageRewriteButton, { passage, number: 1 }), createElement(RewriteSection, {})));
    expect(h).toContain("Le relevé est périmé : relancez l&#x27;analyse.");
    expect(h).toMatch(/aria-describedby="[^"]+"/);
    expect(h).toContain('disabled=""');
  });

  it("raison fournie par l'onglet", () => {
    const h = html(provider({ requestBlockedReason: "Enregistrez vos modifications." }, createElement(PassageRewriteButton, { passage, number: 1 })));
    expect(h).toContain("Enregistrez vos modifications.");
    expect(h).toContain('disabled=""');
  });

  it("aucun passage : pas de bouton global", () => {
    const h = html(provider({ run: makeRun({}, { passages: [] }) }, createElement(RewriteSection, {})));
    expect(h).toBe("");
  });
});
