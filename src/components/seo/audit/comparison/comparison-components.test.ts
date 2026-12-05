import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AuditChoiceView } from "../types";
import { CompareHeader } from "../compare-table";
import { FIXTURE_AUDIT_CHOICES } from "../fixtures-overview";
import { ChangedPages, ChecksComparison, ComparedUrlsBody, HistoryTable } from "./comparison-containers";
import { ComparisonScreen } from "./comparison-screen";
import { FIXTURE_CHECK_ROWS, FIXTURE_HISTORY, FIXTURE_LOAD_EMPTY, FIXTURE_LOAD_PURGED, FIXTURE_LOAD_READY, FIXTURE_LOAD_SINGLE } from "./fixtures-comparison";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

describe("ComparisonScreen", () => {
  it("aucun audit : état vide", () => {
    const h = html(createElement(ComparisonScreen, { siteId: "site-1", load: FIXTURE_LOAD_EMPTY }));
    expect(h).toContain("Aucun audit");
  });

  it("un seul audit : message clair, pas de tableau de comparaison", () => {
    const h = html(createElement(ComparisonScreen, { siteId: "site-1", load: FIXTURE_LOAD_SINGLE }));
    expect(h).toContain("Lancez au moins deux audits pour comparer.");
    expect(h).not.toContain("Problèmes par contrôle");
  });

  it("deux audits : en-tête, contrôles, pages, courbe et historique", () => {
    const h = html(createElement(ComparisonScreen, { siteId: "site-1", load: FIXTURE_LOAD_READY }));
    for (const t of ["Audit de départ", "Audit comparé", "Problèmes par contrôle", "Évolution du score", "Historique des audits", "14 pages ajoutées", "1 page disparue"]) {
      expect(h).toContain(t);
    }
    expect(h).toContain("5 nouveaux");
    expect(h).toContain("7 corrigés");
    expect(h).toContain("Détails purgés"); // le plus ancien audit de l'historique
    expect(h).toContain("Comparé");
    expect(h).toContain("Départ");
    expect(h).not.toContain("<a href=\"https://"); // aucune liste dépliée au départ
  });

  it("audit purgé : message du serveur tel quel, historique toujours là", () => {
    const h = html(createElement(ComparisonScreen, { siteId: "site-1", load: FIXTURE_LOAD_PURGED }));
    expect(h).toContain("n&#x27;est plus conservé");
    expect(h).not.toContain("Problèmes par contrôle");
    expect(h).toContain("Historique des audits");
  });

  it("site introuvable et échec de lecture", () => {
    expect(html(createElement(ComparisonScreen, { siteId: "x", load: { kind: "not-found" } }))).toContain("Ce site est introuvable.");
    const h = html(createElement(ComparisonScreen, { siteId: "x", load: { kind: "failed" } }));
    expect(h).toContain('role="alert"');
    expect(h).toContain("Réessayez");
  });

  it("avis de sélection affiché", () => {
    const h = html(createElement(ComparisonScreen, { siteId: "site-1", load: { ...FIXTURE_LOAD_READY, notice: "Avis de test." } as typeof FIXTURE_LOAD_READY }));
    expect(h).toContain("Avis de test.");
  });
});

describe("ChecksComparison", () => {
  it("libellés du catalogue, niveau en pastille, boutons de dépliant", () => {
    const h = html(createElement(ChecksComparison, { siteId: "site-1", fromId: "a", toId: "b", rows: FIXTURE_CHECK_ROWS }));
    expect(h).toContain("Pages en erreur 4xx");
    expect(h).toContain("Erreur");
    expect(h).toContain("Personnalisé");
    expect(h).toContain("Pages sans prix");
    expect(h).toMatch(/<button[^>]*aria-expanded="false"[^>]*>\s*5 nouveaux/);
    expect(h).toContain("2 corrigés");
  });
  it("contrôle de site : compteur sans dépliant", () => {
    const h = html(createElement(ChecksComparison, { siteId: "site-1", fromId: "a", toId: "b", rows: [FIXTURE_CHECK_ROWS[4]] }));
    expect(h).toContain("1 nouveau (site entier)");
    expect(h).not.toContain("<button");
  });
  it("aucune ligne : message", () => {
    expect(html(createElement(ChecksComparison, { siteId: "s", fromId: "a", toId: "b", rows: [] }))).toContain("Aucun problème");
  });
});

describe("ChangedPages", () => {
  it("compteurs ajoutées et disparues", () => {
    const h = html(createElement(ChangedPages, { siteId: "s", fromId: "a", toId: "b", added: 14, removed: 3 }));
    expect(h).toContain("14 pages ajoutées");
    expect(h).toContain("3 pages disparues");
  });
  it("zéro : message sans bouton", () => {
    const h = html(createElement(ChangedPages, { siteId: "s", fromId: "a", toId: "b", added: 0, removed: 0 }));
    expect(h).toContain("Aucune page ajoutée.");
    expect(h).toContain("Aucune page disparue.");
    expect(h).not.toContain("<button");
  });
});

describe("ComparedUrlsBody", () => {
  const base = { title: "Pages ajoutées", emptyText: "Aucune page à afficher." };
  it("chargement, erreur avec nouvel essai, purgé", () => {
    expect(html(createElement(ComparedUrlsBody, { ...base, state: { status: "loading" } }))).toContain("Chargement de la liste");
    const e = html(createElement(ComparedUrlsBody, { ...base, state: { status: "error", message: "Oups." } }));
    expect(e).toContain("Oups.");
    expect(e).toContain("Réessayer");
    expect(html(createElement(ComparedUrlsBody, { ...base, state: { status: "purged", message: "Détail purgé." } }))).toContain("Détail purgé.");
  });
  it("liste paginée : adresses, indicateur et boutons", () => {
    const data = { total: 120, page: 2, pageSize: 50, urls: ["https://exemple.test/a", "https://exemple.test/b"] };
    const h = html(createElement(ComparedUrlsBody, { ...base, state: { status: "ready", data } }));
    expect(h).toContain("/a");
    expect(h).toContain("Page 2 sur 3");
    expect(h).toContain("Précédent");
    expect(h).toContain("Suivant");
  });
  it("liste vide et page unique : pas de pagination", () => {
    const vide = html(createElement(ComparedUrlsBody, { ...base, state: { status: "ready", data: { total: 0, page: 1, pageSize: 50, urls: [] } } }));
    expect(vide).toContain("Aucune page à afficher.");
    const une = html(createElement(ComparedUrlsBody, { ...base, state: { status: "ready", data: { total: 1, page: 1, pageSize: 50, urls: ["https://exemple.test/a"] } } }));
    expect(une).not.toContain("Pagination");
  });
});

describe("HistoryTable", () => {
  it("dix lignes, déclencheur, pages explorées, audit purgé signalé", () => {
    const h = html(createElement(HistoryTable, { siteId: "s", audits: FIXTURE_HISTORY, selection: { fromId: FIXTURE_HISTORY[1].id, toId: FIXTURE_HISTORY[0].id } }));
    expect(h.match(/<tr/g)).toHaveLength(11);
    expect(h).toMatch(/Planifié|Manuel/);
    expect(h).toContain("Détails purgés");
    expect(h).toContain('aria-current="true"');
  });
});

describe("CompareHeader : score d'optimisation", () => {
  const from = { ...FIXTURE_AUDIT_CHOICES[0], score: 70, optimizationScore: 50 };
  const to = { ...FIXTURE_AUDIT_CHOICES[1], score: 75, optimizationScore: 61.3 };
  const render = (f: AuditChoiceView, t: AuditChoiceView) => renderToStaticMarkup(createElement(CompareHeader, { from: f, to: t })).replace(/[  ]/g, " ");

  it("écart affiché à côté du score de santé, avec la valeur de chaque audit", () => {
    const h = render(from, to);
    expect(h).toContain("Score de santé");
    expect(h).toContain("Score d&#x27;optimisation");
    expect(h).toContain("61,3");
    expect(h).toContain("+11,3");
  });
  it("audit antérieur (null) : « — », aucune erreur", () => {
    const h = render({ ...from, optimizationScore: null }, to);
    expect(h).toContain("Score d&#x27;optimisation");
    expect(h).not.toContain("+11,3");
    expect(h).toContain("—");
  });
});
