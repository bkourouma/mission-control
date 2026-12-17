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

/** Accès au devis du panneau : jamais appelé au rendu (le devis n'est lu qu'au clic). */
const quoteApi = { demo: false, quoteBrief: () => Promise.reject(new Error("non appelé au rendu")) };

function renderBrief(brief: ContentBrief, extra: Partial<Parameters<typeof BriefPanel>[0]> = {}) {
  return html(
    createElement(BriefPanel, {
      brief,
      onChange: noop,
      onBuild: noop,
      building: false,
      validated: false,
      onValidate: noop,
      siteId: "site-1",
      api: quoteApi,
      documentId: "doc-1",
      ...extra,
    }),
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

  it("échec à l'étape IA : message « brief précédent conservé » et bilan de lecture de la tentative", () => {
    const reading = {
      results: 2,
      fragile: true,
      prudentWordCount: true,
      pages: [
        { url: "https://lue.ci/bulletin", position: 1, status: "read" },
        { url: "https://refus.ci/", position: 2, status: "failed", issue: "refused", reason: "La page répond avec une erreur (statut 403)." },
      ],
    };
    const message = "La réponse de l'IA a été tronquée (limite de longueur atteinte) et n'est pas exploitable : réduisez la demande ou réessayez. Le brief précédent est conservé tel quel : il n'a pas été remplacé.";
    const error = new ApiError(502, message, "brief_ai_failed", { error: message, code: "brief_ai_failed", reading });
    const h = renderBrief(DEMO_BRIEF, { buildError: error, validated: true });
    expect(h).toContain("Le brief précédent est conservé tel quel");
    expect(h).toContain("Pages lues lors de cette tentative");
    expect(h).toContain("1 page lue sur 2 : 1 refusée par le site.");
    expect(h).toContain("https://refus.ci/");
    // Sans bilan joint : rien de plus que le message.
    expect(renderBrief(DEMO_BRIEF, { buildError: new ApiError(502, "Erreur.") })).not.toContain("Pages lues lors de cette tentative");
  });

  it("une annulation volontaire n'affiche rien", () => {
    const abort = new Error("annulé");
    abort.name = "AbortError";
    expect(renderBrief(DEMO_BRIEF, { buildError: abort })).not.toContain("Plafond");
    expect(renderBrief(DEMO_BRIEF, { buildError: abort })).not.toContain("annulé");
  });
});

describe("BriefPanel : bilan de lecture et devis", () => {
  const reading = {
    results: 9,
    fragile: true,
    prudentWordCount: true,
    pages: [
      { url: "https://www.notesplus.ci/bulletin", position: 1, status: "read" as const },
      ...[2, 3, 4, 5, 6].map((n) => ({ url: `https://refus${n}.ci/`, position: n, status: "failed" as const, issue: "refused" as const, reason: "La page répond avec une erreur (statut 403)." })),
      ...[7, 8].map((n) => ({ url: `https://lent${n}.ci/`, position: n, status: "failed" as const, issue: "timeout" as const, reason: "Délai dépassé : la page n'a pas répondu à temps." })),
      { url: "https://www.abicours.com/soutien", position: 9, status: "off_topic" as const, issue: "off_topic" as const, reason: "Page écartée : elle ne traite pas « bulletin scolaire en ligne »." },
    ],
  };
  const fragile: ContentBrief = {
    ...DEMO_BRIEF,
    sources: [{ url: "https://www.notesplus.ci/bulletin", title: "Bulletin en ligne", wordCount: 2110, readAt: "2026-12-05T08:00:00Z" }],
    reading,
  };

  it("brief fragile : avertissement visible, état de chaque adresse, fourchette prudente annoncée", () => {
    const h = renderBrief(fragile);
    expect(h).toContain("Brief fragile : une seule page retenue (1 page lue sur 9 : 5 refusées par le site, 2 hors délai, 1 lue mais écartée (hors sujet)).");
    expect(h).toContain("Adresses non retenues");
    expect(h).toContain("Refusée par le site");
    expect(h).toContain("Hors délai");
    expect(h).toContain("Hors sujet");
    expect(h).toContain("https://www.abicours.com/soutien");
    expect(h).toContain("Page écartée : elle ne traite pas « bulletin scolaire en ligne ».");
    expect(h).toContain("Fourchette prudente");
  });

  it("brief de l'ancien format (sans bilan) : ni avertissement ni liste d'adresses", () => {
    const h = renderBrief(DEMO_BRIEF);
    expect(h).not.toContain("Brief fragile");
    expect(h).not.toContain("Adresses non retenues");
    expect(h).not.toContain("Fourchette prudente");
  });

  const quote = {
    keyword: "bulletin scolaire en ligne",
    serp: { cached: false, collectedAt: null, usd: 0.002 },
    ai: { model: "m", perCallUsd: 0.0119, usd: 0.0238 },
    totalUsd: 0.04,
    remainingAiUsd: 24.5,
    block: null,
  };

  it("devis affiché avant le lancement : détail et bouton « Confirmer et lancer (0,04 $ au plus) », même arrondi partout", () => {
    const h = renderBrief(emptyBrief("bulletin scolaire en ligne"), { initialQuoteState: { kind: "ready", quote } });
    expect(h).toContain("Devis du brief");
    expect(h).toContain("Confirmer et lancer (0,04 $ au plus)");
    expect(h).toContain("nouveau relevé : 0,01 $ au plus");
    expect(h).toContain("0,03 $ au plus (nouvelle tentative comprise)");
    expect(h).toContain("Annuler");
    // Tant que le devis est ouvert, « Construire le brief » ne relance rien.
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Construire le brief/);
  });

  it("devis bloqué : raison affichée et confirmation impossible", () => {
    const blocked = { ...quote, block: { code: "cap_reached" as const, message: "Le plafond mensuel d'IA ne permet pas ce brief." } };
    const h = renderBrief(emptyBrief("x"), { initialQuoteState: { kind: "ready", quote: blocked } });
    expect(h).toContain("Le plafond mensuel d'IA ne permet pas ce brief.");
    expect(h).toMatch(/<button[^>]*disabled=""[^>]*>Confirmer et lancer/);
  });

  it("calcul du devis en cours : annoncé", () => {
    expect(renderBrief(emptyBrief("x"), { initialQuoteState: { kind: "loading" } })).toContain("Calcul du devis…");
  });

  it("devis rechargé après un 409 cost_changed : message « Le coût estimé a changé : … » et nouveau montant", () => {
    const notice = "Le coût estimé a changé : 0,05 $ au plus au lieu de 0,03 $. Rien n'a été lancé ni facturé : relisez le devis puis confirmez à nouveau.";
    const h = renderBrief(emptyBrief("x"), { initialQuoteState: { kind: "ready", quote: { ...quote, totalUsd: 0.05 }, notice } });
    expect(h).toContain('role="alert"');
    expect(h).toContain(notice);
    expect(h).toContain("Confirmer et lancer (0,05 $ au plus)");
  });

  it("démonstration : confirmation sans montant, « aucun appel payant »", () => {
    const h = renderBrief(emptyBrief("x"), { api: createDemoWritingApi({ latencyMs: 0 }), initialQuoteState: { kind: "demo" } });
    expect(h).toContain("Devis du brief");
    expect(h).toContain("Démonstration : aucun appel payant.");
    expect(h).toContain(">Confirmer et lancer<");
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
  it("désactivé : les quatre boutons de format le sont", () => {
    const h = html(createElement(ExportMenu, { api, documentId: DEMO_DOCUMENT_IDS.article, disabled: true }));
    expect((h.match(/\sdisabled=""/g) ?? []).length).toBe(4);
  });
});
