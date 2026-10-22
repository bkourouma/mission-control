import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createDemoWritingApi } from "./writing-demo";
import { DocumentsScreen } from "./documents-screen";
import { ProfileForm } from "./profile-form";
import type { WritingApi } from "./api-types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const norm = (s: string) => s.replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const context = { siteId: "site-1", siteDomain: "exemple.fr" };
const api: WritingApi = { ...createDemoWritingApi({ latencyMs: 0 }), demo: true };

describe("DocumentsScreen (rendu statique)", () => {
  it("affiche l'en-tête, les actions, le bandeau de démonstration et l'état de chargement", () => {
    const h = html(createElement(DocumentsScreen, { context, api }));
    expect(h).toContain("Documents de rédaction");
    expect(h).toContain("Nouveau document");
    expect(h).toContain("Optimiser une page existante");
    expect(h).toContain("/seo/site-1/redaction/optimiser");
    expect(h).toContain("Données de démonstration");
    expect(h).toContain("Chargement des documents");
    expect(h).toContain("/seo/site-1/redaction/fiche-site");
    expect(h).toContain("Rechercher");
    expect(h).toContain("Tous les statuts");
  });
  it("pas de bandeau hors démonstration", () => {
    const h = html(createElement(DocumentsScreen, { context, api: { ...api, demo: false } }));
    expect(h).not.toContain("Données de démonstration");
  });
});

describe("ProfileForm (rendu statique)", () => {
  it("affiche l'en-tête, l'aide et le chargement", () => {
    const h = html(createElement(ProfileForm, { context, api }));
    expect(h).toContain("Fiche du site");
    expect(h).toContain("envoyée à l'IA avec chaque demande");
    expect(h).toContain("Chargement de la fiche");
    expect(h).toContain("Données de démonstration");
  });
});
