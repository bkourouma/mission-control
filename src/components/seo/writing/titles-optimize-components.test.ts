import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildProposal } from "@/lib/seo/writing/types";
import type { PageSuggestion } from "@/lib/seo/writing/types";
import type { WritingApi } from "./api-types";
import { OptimizeScreen, SuggestionsList } from "./optimize-screen";
import { ProposalCard, TitlesPanel } from "./titles-panel";
import { createDemoWritingApi } from "./writing-demo";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const norm = (s: string) => s.replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const api: WritingApi = { ...createDemoWritingApi({ latencyMs: 0 }), demo: true };
const context = { siteId: "site-1", siteDomain: "exemple.fr" };

describe("TitlesPanel (rendu statique)", () => {
  const base = { api, documentId: "demo-doc-1", siteId: "site-1", title: "", content: "<p>Texte</p>" };
  it("état initial avec avertissement de coût et bouton", () => {
    const h = html(createElement(TitlesPanel, { ...base, keyword: "audit seo" }));
    expect(h).toContain("Proposer des titres et descriptions");
    expect(h).toContain("facturée");
    expect(h).not.toContain('aria-disabled="true"');
    expect(h).not.toContain("Utiliser ce titre");
  });
  it("désactivé et expliqué sans mot-clé ni contenu", () => {
    const h = html(createElement(TitlesPanel, { ...base, keyword: "", content: "" }));
    expect(h).toContain('aria-disabled="true"');
    expect(h).toContain("Indiquez un mot-clé ou écrivez un peu de contenu");
  });
});

describe("ProposalCard (rendu statique)", () => {
  const noop = () => undefined;
  it("titre : compteur, statut en texte, jauge et bouton d'application", () => {
    const text = buildProposal("title", "a".repeat(72)).text;
    const h = html(createElement(ProposalCard, { kind: "title", index: 0, value: text, onChange: noop, onCopy: noop, onApply: noop }));
    expect(h).toContain("72 caractères : trop long, risque d'être coupé dans Google");
    expect(h).toContain("Utiliser ce titre");
    expect(h).toContain("Copier");
    expect(h).toContain('role="meter"');
    expect(h).toContain("width:100%");
  });
  it("description : pas de bouton « Utiliser ce titre »", () => {
    const h = html(createElement(ProposalCard, { kind: "description", index: 1, value: "a".repeat(140), onChange: noop, onCopy: noop }));
    expect(h).toContain("140 caractères : longueur idéale");
    expect(h).not.toContain("Utiliser ce titre");
    expect(h).toContain("Description 2");
  });
});

describe("OptimizeScreen (rendu statique)", () => {
  it("état initial : formulaire, avertissement de coût, bandeau de démonstration", () => {
    const h = html(createElement(OptimizeScreen, { context, api }));
    expect(h).toContain("Optimiser une page");
    expect(h).toContain("Adresse de la page");
    expect(h).toContain("Mot-clé visé (facultatif)");
    expect(h).toContain("Analyser la page");
    expect(h).toContain("un coût s'applique");
    expect(h).toContain("exemple.fr");
    expect(h).toContain("Données de démonstration");
    expect(h).not.toContain("Annuler");
  });
  it("pas de bandeau hors démonstration", () => {
    expect(html(createElement(OptimizeScreen, { context, api: { ...api, demo: false } }))).not.toContain("Données de démonstration");
  });
});

describe("SuggestionsList (rendu statique)", () => {
  const s = (id: string, kind: PageSuggestion["kind"]): PageSuggestion => ({ id, kind, target: `passage ${id}`, proposal: `proposition ${id}`, reason: `raison ${id}` });
  it("groupe par type avec compteur, passage, problème et proposition", () => {
    const h = html(createElement(SuggestionsList, { suggestions: [s("1", "content"), s("2", "title"), s("3", "content")], onCopy: () => undefined }));
    expect(h).toContain("1 correction");
    expect(h).toContain("2 corrections");
    expect(h).toContain("passage 1");
    expect(h).toContain("raison 2");
    expect(h).toContain("proposition 3");
    expect(h.match(/>Copier</g)).toHaveLength(3);
    expect(h.indexOf(">Titre<")).toBeLessThan(h.indexOf(">Contenu<"));
  });
  it("liste vide", () => {
    expect(html(createElement(SuggestionsList, { suggestions: [] }))).toContain("Aucune correction proposée");
  });
});
