import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { InternalLinksResponse } from "./api-types";
import { InternalLinksPanel, type InternalLinksPanelProps } from "./internal-links-panel";
import type { LinksState } from "./internal-links-logic";
import { createDemoWritingApi } from "./writing-demo";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function render(initialState?: LinksState, overrides: Partial<InternalLinksPanelProps> = {}): string {
  const props: InternalLinksPanelProps = {
    api: createDemoWritingApi({ latencyMs: 0 }),
    documentId: "demo-doc-1",
    siteId: "s 1",
    title: "Titre",
    getHtml: () => "<p>Texte</p>",
    onApplyHtml: vi.fn(),
    onShowPassage: vi.fn(),
    initialState,
    ...overrides,
  };
  return norm(renderToStaticMarkup(createElement(InternalLinksPanel, props)));
}

const OK: InternalLinksResponse = {
  status: "ok",
  auditFinishedAt: "2026-11-12T09:30:00.000Z",
  pageCount: 248,
  truncated: false,
  outgoing: [
    { url: "https://exemple.fr/blog/backlinks", title: "Backlinks : le guide", score: 71, anchor: "backlinks", passage: "Les backlinks restent un signal fort.", blockIndex: 2, blockOffset: 4, passageOffset: 0, anchorOffset: 4, fromTrackedKeyword: true },
  ],
  incoming: [
    { url: "https://exemple.fr/services", title: "Nos services", score: 55, inlinks: 3, anchor: "audit seo", anchorAlternatives: ["audit seo", "audit de site"], reasonCode: "keyword", reason: "Cette page parle déjà d'audit." },
  ],
  knownUrls: [],
  alreadyLinkedUrls: [],
};

describe("InternalLinksPanel (rendu statique)", () => {
  it("avant l'analyse : explication et bouton « Analyser les liens »", () => {
    const h = render();
    expect(h).toContain("Analyser les liens");
    expect(h).toContain("sans IA et sans rien modifier");
    expect(h).not.toContain('role="alert"');
  });
  it("chargement : squelette annoncé, bouton désactivé", () => {
    const h = render({ phase: "loading" });
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Analyse des liens internes en cours");
    expect(h).toMatch(/<button[^>]*disabled[^>]*>[^]*Analyser les liens/);
  });
  it("erreur : message et bouton « Réessayer »", () => {
    const h = render({ phase: "error", error: new Error("Le serveur est occupé.") });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Le serveur est occupé.");
    expect(h).toContain("Réessayer");
  });
  it("erreur sans message lisible : message générique", () => {
    expect(render({ phase: "error", error: new Error("Erreur 500") })).toContain("Impossible de calculer les liens internes");
  });
  it("pas d'audit : message demandé et lien vers la page d'audit du site", () => {
    const h = render({ phase: "done", result: { ...OK, status: "no_audit", auditFinishedAt: null, pageCount: 0, outgoing: [], incoming: [] } });
    expect(h).toContain("Ce site n&#x27;a pas encore d&#x27;audit terminé : lancez un audit pour connaître ses pages et recevoir des propositions de liens.");
    expect(h).toContain('href="/seo/s%201/audit"');
  });
  it("réponse : audit utilisé, passage avec ancre en évidence, boutons d'insertion et de repérage", () => {
    const h = render({ phase: "done", result: OK });
    expect(h).toContain("Dernier audit utilisé : 12 novembre 2026");
    expect(h).toContain("248 pages");
    expect(h).toContain("Liens à ajouter dans ce texte");
    expect(h).toContain("Backlinks : le guide");
    expect(h).toContain("exemple.fr/blog/backlinks");
    expect(h).toContain("<mark");
    expect(h).toContain(">backlinks</mark>");
    expect(h).toContain("Pertinence 71 sur 100");
    expect(h).toContain("Insérer le lien");
    expect(h).toContain("Voir le passage");
    expect(h).toContain("Actualiser");
  });
  it("pages entrantes : raison, ancre à copier, note sur l'adresse de l'article", () => {
    const h = render({ phase: "done", result: OK });
    expect(h).toContain("Pages qui devraient pointer vers cet article");
    expect(h).toContain("Cette page parle déjà d&#x27;audit.");
    expect(h).toContain("Copier");
    expect(h).toContain("audit de site");
    expect(h).toContain("pas modifiés automatiquement");
    expect(h).toContain("n&#x27;est connue qu&#x27;une fois");
  });
  it("aucune proposition : état vide explicite", () => {
    const h = render({ phase: "done", result: { ...OK, outgoing: [], incoming: [] } });
    expect(h).toContain("Aucune proposition pour le moment");
  });
});
