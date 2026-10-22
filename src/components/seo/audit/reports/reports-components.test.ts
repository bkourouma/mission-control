import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Le panneau de pages est écrit à part (appels réseau) : un substitut suffit pour le rendu statique.
vi.mock("../problems/issue-pages-panel", () => ({ IssuePagesPanel: () => null }));

import {
  FIXTURE_DATA_BALISAGE,
  FIXTURE_DATA_CLEAN,
  FIXTURE_DATA_ERROR,
  FIXTURE_DATA_EXPLORATION,
  FIXTURE_DATA_GRID,
  FIXTURE_DATA_GRID_TRUNCATED,
  FIXTURE_DATA_MAILLAGE,
  FIXTURE_DATA_NONE,
  FIXTURE_DATA_PERFORMANCE,
  FIXTURE_DATA_PURGED,
} from "./fixtures-reports";
import { ReportsScreen } from "./reports-screen";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const render = (data: Parameters<typeof ReportsScreen>[0]["data"], report: Parameters<typeof ReportsScreen>[0]["report"]) =>
  norm(renderToStaticMarkup(createElement(ReportsScreen, { siteId: "s1", data, report })));

describe("ReportsScreen : grille", () => {
  const h = render(FIXTURE_DATA_GRID, null);
  it("huit cartes avec un lien ?rapport=<id>", () => {
    for (const id of ["exploration", "robots", "https", "international", "performance", "maillage", "contenu", "balisage"]) {
      expect(h).toContain(`href="/seo/s1/audit/rapports?rapport=${id}"`);
    }
    expect(h).toContain("Aucun problème");
  });
  it("mise en garde des liens seulement si plafonnés", () => {
    expect(h).not.toContain("à lire avec prudence");
    expect(render(FIXTURE_DATA_GRID_TRUNCATED, null)).toContain("à lire avec prudence");
  });
  it("un rapport demandé mais sans détail retombe sur la grille", () => {
    expect(render(FIXTURE_DATA_GRID, "robots")).toContain("?rapport=robots");
  });
});

describe("ReportsScreen : un rapport avec problèmes", () => {
  const h = render(FIXTURE_DATA_MAILLAGE, "maillage");
  it("en-tête, pastilles, fil et sélecteur", () => {
    expect(h).toContain("Maillage interne");
    expect(h).toContain("Liens entrants et sortants");
    expect(h).toContain("Erreurs");
    expect(h).toContain("Avertissements");
    expect(h).toContain("Remarques");
    expect(h).toContain("Tous les rapports");
    expect(h).toContain('aria-current="page"');
    expect(h).toContain('href="/seo/s1/audit/rapports?rapport=robots"');
  });
  it("contrôles en problème : niveau, pages, nouveaux, explication, liens et bouton", () => {
    expect(h).toContain("Liens internes cassés");
    expect(h).toContain("12 pages");
    expect(h).toContain("Pourquoi et comment corriger");
    expect(h).toContain('href="/seo/s1/audit/problemes?controle=page-orphan"');
    expect(h).toContain("Voir les pages");
    expect(h).toContain("Erreur");
  });
  it("contrôles sains et désactivés marqués", () => {
    expect(h).toContain("Aucun problème");
    expect(h).toContain("Désactivé");
  });
  it("liens plafonnés expliqués", () => {
    expect(h).toContain("Le robot n&#x27;a conservé qu&#x27;une partie des liens de certaines pages");
  });
  it("aucune répartition dans ce rapport", () => {
    expect(h).not.toContain("Répartitions du rapport");
  });
});

describe("ReportsScreen : rapport sans problème", () => {
  const h = render(FIXTURE_DATA_CLEAN, "international");
  it("tout est sain ou désactivé, aucun bouton de pages", () => {
    expect(h).toContain("Aucun problème");
    expect(h).toContain("Désactivé");
    expect(h).not.toContain("Voir les pages");
    expect(h).not.toContain("à lire avec prudence");
  });
});

describe("ReportsScreen : répartitions", () => {
  it("Performance : temps de réponse", () => {
    const h = render(FIXTURE_DATA_PERFORMANCE, "performance");
    expect(h).toContain("Temps de réponse");
    expect(h).toContain("Rapide (moins de 0,5 s)");
    expect(h).toContain('role="img"');
  });
  it("Exploration : profondeur et codes HTTP", () => {
    const h = render(FIXTURE_DATA_EXPLORATION, "exploration");
    expect(h).toContain("Profondeur des pages");
    expect(h).toContain("Codes de réponse HTTP");
    expect(h).toContain("Niveau 5 et plus");
  });
  it("Balisage : types de données structurées", () => {
    const h = render(FIXTURE_DATA_BALISAGE, "balisage");
    expect(h).toContain("Types de données structurées détectés");
    expect(h).toContain("BreadcrumbList");
  });
});

describe("ReportsScreen : états", () => {
  it("aucun audit", () => {
    expect(render(FIXTURE_DATA_NONE, null)).toContain("Aucun audit");
  });
  it("audit purgé", () => {
    expect(render(FIXTURE_DATA_PURGED, null)).toContain("Audit purgé");
  });
  it("erreur : message tel quel", () => {
    const h = render(FIXTURE_DATA_ERROR, "robots");
    expect(h).toContain("Le détail de cet audit n&#x27;est plus conservé");
    expect(h).toContain('role="alert"');
    expect(h).toContain("Lecture impossible");
    expect(h).not.toContain("Audit en échec");
  });
  it("échec technique de lecture : cadre d'erreur de lecture, jamais « Audit en échec »", () => {
    const h = render({ status: "error", message: "Les rapports n'ont pas pu être lus pour le moment. Réessayez dans un instant." }, null);
    expect(h).toContain('role="alert"');
    expect(h).toContain("Les rapports n&#x27;ont pas pu être lus pour le moment. Réessayez dans un instant.");
    expect(h).not.toContain("Audit en échec");
  });
});
