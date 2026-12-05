import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FIXTURE_COUNTS, FIXTURE_ISSUES, FIXTURE_SCORES } from "../fixtures-issues";
import { FIXTURE_REPORTS, FIXTURE_RESPONSE_TIME } from "../fixtures-overview";
import { PrintButton } from "./print-button";
import { PRINT_CSS, PrintStyles } from "./print-styles";
import { SyntheseDocument } from "./synthese-document";
import type { SyntheseView } from "./synthese-logic";
import { SyntheseSheet } from "./synthese-sheet";

const norm = (s: string) => s.replace(/[  ]/g, " ");

const VIEW: SyntheseView = {
  siteName: "Exemple SA",
  domain: "exemple.com",
  auditDate: "2026-10-20T01:30:00.000Z",
  generatedAt: "2026-10-21T08:00:00.000Z",
  score: FIXTURE_SCORES.current,
  previousScore: FIXTURE_SCORES.previous,
  optimizationScore: 58.3,
  previousOptimizationScore: 52,
  counts: FIXTURE_COUNTS,
  pagesCrawled: 1500,
  previousPagesCrawled: 1000,
  topIssues: FIXTURE_ISSUES,
  reports: FIXTURE_REPORTS,
  responseTime: FIXTURE_RESPONSE_TIME,
  speed: [{ device: "Mobile", measuredPages: 12, goodShare: 0.75, averageLabScore: 81.5 }],
  linksTruncated: false,
  partialAudit: null,
};

describe("SyntheseSheet : audit partiel", () => {
  const render = (view: SyntheseView) => norm(renderToStaticMarkup(createElement(SyntheseSheet, { view })));
  it("absent si l'audit est complet", () => {
    expect(render(VIEW)).not.toContain("Audit partiel");
  });
  it("présent, avec bordure pour l'impression", () => {
    const h = render({ ...VIEW, partialAudit: { stoppedByTimeBudget: true, pagesNotCrawled: 5, crawlDelayIncompatible: null } });
    expect(h).toContain("Audit partiel : exploration arrêtée après 3 h ; 5 pages connues n&#x27;ont pas été explorées");
    expect(h).toMatch(/role="status" class="[^"]*\bborder\b/);
  });
});

describe("SyntheseSheet", () => {
  const html = norm(renderToStaticMarkup(createElement(SyntheseSheet, { view: VIEW })));

  it("en-tête : domaine, date de l'audit, mention « Généré le »", () => {
    expect(html).toContain("exemple.com");
    expect(html).toContain("Exemple SA");
    expect(html).toContain("Audit du 20 octobre 2026");
    expect(html).toContain("Généré le 21 octobre 2026 à 08:00");
  });
  it("score, pages explorées et variation", () => {
    expect(html).toContain("Score de santé : 72,4 sur 100.");
    expect(html).toContain("1 500");
    expect(html).toContain("+500 pages par rapport à l&#x27;audit précédent.");
  });
  it("compteurs par niveau", () => {
    expect(html).toContain("Problèmes par niveau");
    expect(html).toContain("Avertissements");
  });
  it("10 principaux problèmes au plus, numérotés, avec niveau et pages", () => {
    const section = html.slice(html.indexOf("Principaux problèmes"), html.indexOf("Rapports thématiques"));
    expect((section.match(/<li /g) ?? []).length).toBe(10);
    expect(section).toContain("Erreur");
    expect(section).toMatch(/pages?/);
    expect(section).toContain("Nouveaux : ");
  });
  it("les 8 rapports et la répartition du temps de réponse", () => {
    const section = html.slice(html.indexOf("Rapports thématiques"), html.indexOf('aria-label="Temps de réponse"'));
    expect((section.match(/<h3 /g) ?? []).length).toBe(8);
    expect(html).toContain("Temps de réponse");
  });
  it("section vitesse présente avec ses chiffres", () => {
    expect(html).toContain("Vitesse de chargement");
    expect(html).toContain("Mobile");
    expect(html).toContain("75 %");
    expect(html).toContain("81,5 / 100");
  });
  it("pas de section vitesse sans mesure", () => {
    const out = renderToStaticMarkup(createElement(SyntheseSheet, { view: { ...VIEW, speed: [] } }));
    expect(out).not.toContain("Vitesse de chargement");
  });
  it("feuille lisible sur papier : fond clair, blocs insécables, aucune interaction", () => {
    expect(html).toContain("print:bg-white");
    expect(html).toContain("print:text-black");
    expect(html).toContain("break-inside-avoid");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Créer une tâche");
  });
  it("score absent : « — » et explication, jamais 0", () => {
    const out = norm(renderToStaticMarkup(createElement(SyntheseSheet, { view: { ...VIEW, score: null, previousScore: null, previousPagesCrawled: null } })));
    expect(out).toContain("Aucune page n&#x27;a été explorée");
    expect(out).toContain(">—<");
    expect(out).toContain("Pas d&#x27;audit précédent pour comparer.");
  });
  it("deux scores côte à côte avec la phrase d'explication, sans infobulle sur le document imprimé", () => {
    const out = norm(renderToStaticMarkup(createElement(SyntheseSheet, { view: VIEW })));
    expect(out).toContain("Score de santé : 72,4 sur 100.");
    expect(out).toContain("Score d&#x27;optimisation : 58,3 sur 100.");
    expect(out).toContain("Le score de santé ne compte que les pages en erreur.");
    expect(out).toContain("compte aussi les avertissements et les remarques");
    expect(out).not.toContain('role="tooltip"');
  });
  it("audit antérieur : score d'optimisation en « — » avec sa mention, score de santé intact", () => {
    const out = norm(renderToStaticMarkup(createElement(SyntheseSheet, { view: { ...VIEW, optimizationScore: null, previousOptimizationScore: null } })));
    expect(out).toContain("Score calculé à partir du prochain audit.");
    expect(out).toContain("Score de santé : 72,4 sur 100.");
  });
  it("aucun problème : message positif", () => {
    const out = renderToStaticMarkup(createElement(SyntheseSheet, { view: { ...VIEW, topIssues: [] } }));
    expect(out).toContain("Aucun problème détecté");
  });
  it("liens plafonnés : avertissement de prudence", () => {
    expect(html).not.toContain("à lire avec prudence");
    expect(renderToStaticMarkup(createElement(SyntheseSheet, { view: { ...VIEW, linksTruncated: true } }))).toContain("à lire avec prudence");
  });
});

describe("SyntheseDocument", () => {
  it("synthèse : racine d'impression, barre d'outils masquée à l'impression, bouton d'impression", () => {
    const html = renderToStaticMarkup(createElement(SyntheseDocument, { siteId: "s1", state: { kind: "ok", view: VIEW } }));
    expect(html).toContain("data-synthese-root");
    expect(html).toContain("@media print");
    expect(html).toContain("print:hidden");
    expect(html).toContain("Imprimer ou enregistrer en PDF");
    expect(html).toContain('href="/seo/s1/audit"');
    expect(html).toContain("Retour à l&#x27;audit");
  });
  it("aucun audit : état simple, sans bouton d'impression", () => {
    const html = renderToStaticMarkup(createElement(SyntheseDocument, { siteId: "s1", state: { kind: "empty" } }));
    expect(html).toContain("Aucun audit");
    expect(html).not.toContain("Imprimer ou enregistrer");
  });
  it("message du moteur affiché tel quel (audit purgé)", () => {
    const text = "Le détail de cet audit n'est plus conservé (seuls son score et ses compteurs le sont).";
    const html = renderToStaticMarkup(createElement(SyntheseDocument, { siteId: "s1", state: { kind: "message", text } }));
    expect(html).toContain("Le détail de cet audit n&#x27;est plus conservé");
    expect(html).toContain('role="alert"');
  });
});

describe("impression", () => {
  it("la feuille de style masque tout sauf la racine, en thème clair, format A4", () => {
    expect(PRINT_CSS).toContain("@page { size: A4");
    expect(PRINT_CSS).toContain("body * { visibility: hidden");
    expect(PRINT_CSS).toContain("print-color-adjust: exact");
    expect(PRINT_CSS).toContain("-webkit-print-color-adjust: exact");
    expect(PRINT_CSS).toContain("display: none");
    expect(PRINT_CSS).toContain("@supports selector(:has(*))");
    expect(PRINT_CSS).toContain("[data-synthese-root] *");
    expect(PRINT_CSS).toContain("--background: oklch(1 0 0)");
    expect(renderToStaticMarkup(createElement(PrintStyles))).toContain("<style>");
  });
  it("le bouton est un vrai bouton, cible tactile agrandie", () => {
    const html = renderToStaticMarkup(createElement(PrintButton));
    expect(html).toContain('type="button"');
    expect(html).toContain("pointer-coarse:h-10");
    expect(html).toContain("print:hidden");
  });
});
