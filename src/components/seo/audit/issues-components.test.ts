import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CheckExplainer, CheckExplainerCompact } from "./check-explainer";
import { FIXTURE_COUNTS, FIXTURE_COUNTS_CLEAN, FIXTURE_ISSUES, FIXTURE_ISSUES_IMPACT, FIXTURE_SCORES } from "./fixtures-issues";
import { HealthGauge } from "./health-gauge";
import { IssuesTable } from "./issues-table";
import { SeverityBadge } from "./severity-badge";
import { SeverityCounters } from "./severity-counters";
import { TopIssues } from "./top-issues";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));

const norm = (s: string) => s.replace(/[  ]/g, " ");
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("HealthGauge", () => {
  it("score : rôle img, texte alternatif, valeur, tranche en toutes lettres", () => {
    const html = norm(renderToStaticMarkup(createElement(HealthGauge, { score: FIXTURE_SCORES.current, previousScore: FIXTURE_SCORES.previous })));
    expect(html).toContain('role="img"');
    expect(html).toContain("Score de santé : 72,4 sur 100, niveau bon.");
    expect(html).toContain(">72,4<");
    expect(html).toContain("Bon");
    expect(html).toContain("stroke-info");
    expect(html).toContain("+4,4 pts");
  });
  it("score nul : état neutre et tiret", () => {
    const html = renderToStaticMarkup(createElement(HealthGauge, { score: null }));
    expect(html).toContain("indisponible");
    expect(html).toContain(">—<");
    expect(html).not.toContain("stroke-info");
  });
  it("entier sans décimale ; pas de variation si previousScore absent", () => {
    const html = renderToStaticMarkup(createElement(HealthGauge, { score: 96 }));
    expect(html).toContain(">96<");
    expect(html).toContain("Excellent");
    expect(html).not.toContain("vs audit préc.");
  });
});

describe("SeverityBadge", () => {
  it("libellé + icône pour chaque niveau", () => {
    expect(renderToStaticMarkup(createElement(SeverityBadge, { severity: "ERROR" }))).toContain("Erreur");
    expect(renderToStaticMarkup(createElement(SeverityBadge, { severity: "WARNING" }))).toContain("Avertissement");
    const notice = renderToStaticMarkup(createElement(SeverityBadge, { severity: "NOTICE" }));
    expect(notice).toContain("Remarque");
    expect(notice).toContain("<svg");
  });
});

describe("SeverityCounters", () => {
  it("trois compteurs avec libellés et variations", () => {
    const html = norm(renderToStaticMarkup(createElement(SeverityCounters, { counts: FIXTURE_COUNTS })));
    expect(html).toContain("Erreurs");
    expect(html).toContain("Avertissements");
    expect(html).toContain("Remarques");
    expect(html).toContain("vs audit préc.");
  });
  it("hrefFor : un lien par niveau", () => {
    const html = renderToStaticMarkup(createElement(SeverityCounters, { counts: FIXTURE_COUNTS, hrefFor: (s) => `/problemes?niveau=${s}` }));
    expect(html).toContain('href="/problemes?niveau=ERROR"');
    expect(html).toContain('href="/problemes?niveau=NOTICE"');
  });
  it("zéro problème : libellés au singulier", () => {
    const html = renderToStaticMarkup(createElement(SeverityCounters, { counts: FIXTURE_COUNTS_CLEAN }));
    expect(html).toContain("Erreur");
    expect(html).not.toContain("Erreurs");
  });
});

describe("TopIssues", () => {
  it("libellés réels, pages, limite de 10 par défaut", () => {
    const html = norm(renderToStaticMarkup(createElement(TopIssues, { issues: FIXTURE_ISSUES })));
    expect(html).toContain("Principaux problèmes");
    expect(html).toContain("Titres absents");
    expect(html).toContain("2 pages");
    expect(count(html, /<li /g)).toBe(10);
  });
  it("Site entier, Personnalisé et nouveaux (— si inconnu)", () => {
    const html = norm(renderToStaticMarkup(createElement(TopIssues, { issues: FIXTURE_ISSUES, limit: FIXTURE_ISSUES.length })));
    expect(html).toContain("Site entier");
    expect(html).toContain("Personnalisé");
    expect(html).toContain("2 nouveaux");
    expect(html).toContain("1 nouveau<");
    expect(html).toContain("0 nouveau");
    expect(html).toContain(">—<");
  });
  it("limit personnalisé", () => {
    const html = renderToStaticMarkup(createElement(TopIssues, { issues: FIXTURE_ISSUES, limit: 3 }));
    expect(count(html, /<li /g)).toBe(3);
  });
  it("sans siteId : bouton Créer une tâche désactivé, avec infobulle", () => {
    const html = renderToStaticMarkup(createElement(TopIssues, { issues: FIXTURE_ISSUES_IMPACT, limit: 1 }));
    const button = /<button[^>]*aria-label="Créer une tâche[^>]*>/.exec(html)?.[0] ?? "";
    expect(button).toContain('disabled=""');
    expect(button).toContain('aria-disabled="true"');
    expect(html).toContain("Créer une tâche");
    expect(html).toContain("aucune occurrence n&#x27;est disponible");
  });
  it("avec siteId et occurrence : bouton actif, sans infobulle d'indisponibilité", () => {
    const html = renderToStaticMarkup(createElement(TopIssues, { issues: FIXTURE_ISSUES_IMPACT, limit: 1, siteId: "s1" }));
    const button = /<button[^>]*aria-label="Créer une tâche[^>]*>/.exec(html)?.[0] ?? "";
    expect(button).not.toContain('disabled=""');
    expect(html).not.toContain("aucune occurrence");
  });
  it("audit ancien (sans sampleIssueId) : bouton désactivé même avec siteId", () => {
    const html = renderToStaticMarkup(createElement(TopIssues, { issues: FIXTURE_ISSUES, limit: 1, siteId: "s1" }));
    expect(/<button[^>]*aria-label="Créer une tâche[^>]*>/.exec(html)?.[0] ?? "").toContain('disabled=""');
  });
  it("hrefFor : liens vers l'explication", () => {
    const html = renderToStaticMarkup(createElement(TopIssues, { issues: FIXTURE_ISSUES, limit: 1, hrefFor: (id) => `/controle/${id}` }));
    expect(html).toMatch(/href="\/controle\/[a-z0-9:-]+"/);
  });
  it("état vide positif", () => {
    const html = renderToStaticMarkup(createElement(TopIssues, { issues: [] }));
    expect(html).toContain("Aucun problème détecté");
    expect(html).not.toContain("Créer une tâche");
  });
});

describe("IssuesTable", () => {
  it("colonnes, filtres niveau et rapport (8 rapports), lignes", () => {
    const html = renderToStaticMarkup(createElement(IssuesTable, { issues: FIXTURE_ISSUES, hrefTemplate: "/c/{checkId}" }));
    for (const h of ["Contrôle", "Rapport", "Niveau", "Pages", "Occurrences", "Nouveaux"]) expect(html).toContain(h);
    for (const r of ["Exploration", "Robots.txt", "HTTPS", "International", "Performance", "Maillage interne", "Contenu et balises", "Balisage"]) {
      expect(html).toContain(`>${r}</option>`);
    }
    expect(html).toContain(">Avertissement</option>");
    expect(html).toContain('href="/c/title-missing"');
  });
  it("lignes : Site entier, Personnalisé, tiret pour les nouveaux inconnus", () => {
    const html = norm(renderToStaticMarkup(createElement(IssuesTable, { issues: FIXTURE_ISSUES, hrefTemplate: "/c/{checkId}" })));
    expect(html).toContain("Site entier");
    expect(html).toContain("Personnalisé");
    expect(html).toContain("Mention légale absente du pied de page");
    expect(html).toContain('href="/c/custom%3Amentions-legales"');
    expect(html).not.toContain("Variation");
  });
  it("colonnes d'impact absentes par défaut, présentes avec showImpact (tiret si absent)", () => {
    const sans = renderToStaticMarkup(createElement(IssuesTable, { issues: FIXTURE_ISSUES_IMPACT, hrefTemplate: "/c/{checkId}" }));
    expect(sans).not.toContain("Impressions concernées");
    const avec = norm(renderToStaticMarkup(createElement(IssuesTable, { issues: FIXTURE_ISSUES_IMPACT, hrefTemplate: "/c/{checkId}", showImpact: true, sortMode: "impact" })));
    expect(avec).toContain("Impressions concernées");
    expect(avec).toContain("Clics concernés");
    expect(avec).toContain("12 000");
    expect(avec).toContain(">—<");
  });
  it("tri par impact : la page la plus vue en premier ; tri par gravité sinon", () => {
    const first = (mode: "impact" | "severity") => {
      const html = renderToStaticMarkup(createElement(IssuesTable, { issues: FIXTURE_ISSUES_IMPACT, hrefTemplate: "/c/{checkId}", showImpact: true, sortMode: mode }));
      return /href="\/c\/([^"]+)"/.exec(html)?.[1];
    };
    expect(first("impact")).toBe("url-uppercase");
    expect(first("severity")).not.toBe("url-uppercase");
  });
  it("audit ancien sans champs d'impact avec showImpact : tirets, pas de plantage", () => {
    const html = norm(renderToStaticMarkup(createElement(IssuesTable, { issues: FIXTURE_ISSUES, hrefTemplate: "/c/{checkId}", showImpact: true, sortMode: "impact" })));
    expect(html).toContain("Impressions concernées");
  });
  it("ligne sélectionnée et colonne d'actions", () => {
    const html = renderToStaticMarkup(
      createElement(IssuesTable, {
        issues: FIXTURE_ISSUES,
        hrefTemplate: "/c/{checkId}",
        selectedCheckId: "title-missing",
        rowAction: (r) => createElement("span", { "data-action": r.checkId }, "Voir"),
      }),
    );
    expect(count(html, /aria-current="true"/g)).toBe(1);
    expect(html).toContain("(sélectionné)");
    expect(html).toContain('data-action="title-missing"');
    expect(html).toContain("Actions");
  });
});

describe("CheckExplainer", () => {
  it("contrôle du catalogue : libellé, rapport, niveau, explication et correction", () => {
    const html = renderToStaticMarkup(createElement(CheckExplainer, { checkId: "title-missing" }));
    expect(html).toContain("Titres absents");
    expect(html).toContain("Contenu et balises");
    expect(html).toContain("Erreur");
    expect(html).toContain("Pourquoi c&#x27;est un problème");
    expect(html).toContain("Comment corriger");
  });
  it("custom:* et inconnu : texte neutre, sans plantage", () => {
    expect(renderToStaticMarkup(createElement(CheckExplainer, { checkId: "custom:abc" }))).toContain("Contrôle personnalisé");
    expect(renderToStaticMarkup(createElement(CheckExplainer, { checkId: "n-existe-pas" }))).toContain("Contrôle inconnu");
    expect(renderToStaticMarkup(createElement(CheckExplainer, { checkId: "" }))).toContain("Contrôle inconnu");
  });
  it("variante compacte : details repliable", () => {
    const html = renderToStaticMarkup(createElement(CheckExplainerCompact, { checkId: "title-missing" }));
    expect(html).toContain("<details");
    expect(html).toContain("<summary");
    expect(html).not.toContain("<details open");
    expect(renderToStaticMarkup(createElement(CheckExplainerCompact, { checkId: "zzz" }))).toContain("Contrôle inconnu");
  });
});
