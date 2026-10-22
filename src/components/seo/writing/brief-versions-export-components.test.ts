import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { emptyBrief, type ContentBrief } from "@/lib/seo/writing/types";
import { BriefPanel } from "./brief-panel";
import { ExportMenu } from "./export-menu";
import { createDemoWritingApi, DEMO_BRIEF, DEMO_DOCUMENT_IDS } from "./writing-demo";
import { VersionsPanel } from "./versions-panel";

const norm = (s: string) => s.replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const noop = () => {};

function renderBrief(brief: ContentBrief, extra: Partial<Parameters<typeof BriefPanel>[0]> = {}) {
  return html(
    createElement(BriefPanel, { brief, onChange: noop, onBuild: noop, building: false, validated: false, onValidate: noop, siteId: "site-1", ...extra }),
  );
}

describe("BriefPanel", () => {
  it("brief vide : état vide explicatif, validation désactivée, avertissement de coût", () => {
    const h = renderBrief(emptyBrief("audit seo"));
    expect(h).toContain("Le brief est vide.");
    expect(h).toContain("Construire le brief");
    expect(h).toContain("lit les 10 premiers résultats de Google et utilise l'IA : un coût s'applique");
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Valider le brief/);
    expect(h).not.toContain("Brief validé");
    expect(h).toContain("Termes à employer");
  });

  it("brief complet : sections, termes triés par poids, ton, sources et liens sûrs", () => {
    const brief: ContentBrief = {
      ...DEMO_BRIEF,
      terms: [
        { term: "balise title", weight: 0.4, occurrences: 2 },
        { term: "référencement", weight: 0.9, occurrences: 6 },
      ],
      sources: [
        { url: "https://exemple.fr/guide", title: "Guide complet", wordCount: 2400, readAt: "2026-10-20T09:00:00Z" },
        { url: "javascript:alert(1)", title: "Page piégée", wordCount: 1, readAt: "2026-10-20T09:00:00Z" },
      ],
    };
    const h = renderBrief(brief);
    for (const title of ["Longueur", "Termes à employer", "Questions à traiter", "Plan de l'article", "Sujets du top 10", "Ton visé", "Pages lues"]) {
      expect(h).toContain(title);
    }
    expect(h.indexOf("référencement")).toBeLessThan(h.indexOf("balise title"));
    expect(h).toContain("90 %");
    expect(h).toContain("Passer en H");
    expect(h).toContain("Très familier");
    expect(h).toContain('type="radio"');
    expect(h).toContain('href="https://exemple.fr/guide"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain('rel="noopener noreferrer"');
    expect(h).not.toContain("javascript:alert");
    expect(h).toContain("Page piégée");
    expect(h).toContain("Adresse indisponible");
    expect(h).toContain("2 400 mots");
    expect(h).not.toContain("Le brief est vide.");
  });

  it("brief validé : mention et plus de bouton de validation", () => {
    const h = renderBrief(DEMO_BRIEF, { validated: true });
    expect(h).toContain("Brief validé");
    expect(h).not.toContain("Valider le brief");
  });

  it("construction en cours : état annoncé et bouton désactivé", () => {
    const h = renderBrief(DEMO_BRIEF, { building: true });
    expect(h).toContain("Lecture du top 10 en cours…");
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*aria-busy="true"|<button[^>]*aria-busy="true"[^>]*disabled=""/);
  });

  it("erreur 402 : encart de plafond atteint", () => {
    const h = renderBrief(DEMO_BRIEF, { buildError: new ApiError(402, "Plafond atteint") });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Plafond de dépense IA atteint");
  });

  it("une annulation volontaire n'affiche rien", () => {
    const abort = new Error("annulé");
    abort.name = "AbortError";
    expect(renderBrief(DEMO_BRIEF, { buildError: abort })).not.toContain("Plafond");
    expect(renderBrief(DEMO_BRIEF, { buildError: abort })).not.toContain("annulé");
  });
});

describe("VersionsPanel", () => {
  it("état initial : chargement annoncé, rien d'autre", () => {
    const api = createDemoWritingApi({ latencyMs: 0 });
    const h = html(createElement(VersionsPanel, { api, documentId: DEMO_DOCUMENT_IDS.article, refreshKey: 0, onRestored: noop }));
    expect(h).toContain("Chargement des versions…");
    expect(h).toContain('role="status"');
    expect(h).not.toContain("Restaurer cette version");
  });
});

describe("ExportMenu", () => {
  const api = createDemoWritingApi({ latencyMs: 0 });
  it("actif : deux boutons d'export", () => {
    const h = html(createElement(ExportMenu, { api, documentId: DEMO_DOCUMENT_IDS.article }));
    expect(h).toContain("Exporter en Word (.docx)");
    expect(h).toContain("Exporter en HTML");
    expect(h).not.toMatch(/\sdisabled=""/);
    expect(h).not.toContain('role="alert"');
  });
  it("désactivé : les deux boutons le sont", () => {
    const h = html(createElement(ExportMenu, { api, documentId: DEMO_DOCUMENT_IDS.article, disabled: true }));
    expect((h.match(/\sdisabled=""/g) ?? []).length).toBe(2);
  });
});
