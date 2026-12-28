import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createPageOriginalityApi } from "./api-source";
import { HistoryList } from "./history-list";
import { OriginalityIssuesPanel } from "./issues-panel";
import { LaunchPanel } from "./launch-panel";
import { PageOriginalityScreen } from "./originality-screen";
import { ProgressPanel } from "./progress-panel";
import { ResultsTable } from "./results-table";
import { advice, figures, ScanSummary } from "./scan-summary";
import { ITEMS, item, response, scan } from "./fixtures";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");
const api = createPageOriginalityApi("s1", async () => new Response("{}"));
const screen = (initial?: ReturnType<typeof response>) => html(createElement(PageOriginalityScreen, { siteId: "s1", api, initial }));

describe("PageOriginalityScreen", () => {
  it("chargement initial : état occupé accessible", () => {
    const h = screen();
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Chargement des analyses");
  });

  it("aucun scan : invitation à lancer, bouton d'analyse", () => {
    const h = screen(response({ scan: null, items: [], total: 0, history: [] }));
    expect(h).toContain("Aucune analyse pour le moment");
    expect(h).toContain("Analyser les pages publiées");
    expect(h).toContain("gratuite");
    expect(h).toContain("jusqu&#x27;à 100 pages");
    expect(h).not.toContain("<table");
  });

  it("en cours : barre de progression, annulation, pas de bouton de lancement", () => {
    const running = scan({ status: "RUNNING", pagesPlanned: 40, pagesRead: 12, pagesScored: 0, finishedAt: null });
    const h = screen(response({ scan: running, items: [], total: 0, history: [running] }));
    expect(h).toContain('role="progressbar"');
    expect(h).toContain('aria-valuenow="15"');
    expect(h).toContain("12 pages lues sur 40");
    expect(h).toContain("Annuler l&#x27;analyse");
    expect(h).not.toContain("Analyser les pages publiées");
    expect(h).toContain('aria-live="polite"');
    expect(h).toContain("Les notes apparaîtront ici");
  });

  it("terminé : résumé, tableau trié par note croissante, doublons repliés, historique", () => {
    const h = screen(response());
    expect(h).toContain("3 pages analysées, 1 avec des doublons importants, 1 illisible");
    expect(h).toContain("<table");
    expect(h).toContain('<caption class="sr-only">');
    expect(h).toContain('scope="col"');
    expect(h.indexOf(">Page très reprise</p>")).toBeLessThan(h.indexOf(">Page moyenne</p>"));
    expect(h.indexOf(">Page moyenne</p>")).toBeLessThan(h.indexOf(">Page bonne</p>"));
    expect(h).toContain("Relancer l&#x27;analyse");
    expect(h).toContain("Analyses récentes");
    expect(h).toContain("Voir");
  });

  it("échec : message d'erreur du scan affiché", () => {
    const failed = scan({ status: "FAILED", error: "Le site ne répond pas.", finishedAt: "2026-10-24T10:01:00.000Z" });
    const h = screen(response({ scan: failed, items: [], total: 0, history: [failed] }));
    expect(h).toContain("L&#x27;analyse a échoué : Le site ne répond pas.");
    expect(h).toContain('role="alert"');
  });

  it("annulé : message dédié et notes conservées", () => {
    const canceled = scan({ status: "CANCELED" });
    const h = screen(response({ scan: canceled, history: [canceled] }));
    expect(h).toContain("L&#x27;analyse a été annulée");
    expect(h).toContain("<table");
  });

  it("consultation d'une ancienne analyse : retour possible vers la dernière", () => {
    const old = scan({ id: "old" });
    const h = screen(response({ scan: old, history: [scan({ id: "new" }), old] }));
    expect(h).toContain("Vous consultez une analyse plus ancienne");
    expect(h).toContain("Revenir à la dernière analyse");
  });
});

describe("ResultsTable", () => {
  const h = html(createElement(ResultsTable, { siteId: "s1", items: ITEMS }));

  it("liens externes sûrs vers les pages", () => {
    expect(h).toContain('href="https://exemple.ci/copie"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain('rel="noopener noreferrer"');
  });

  it("badge de niveau en texte et note", () => {
    expect(h).toContain("Trop repris");
    expect(h).toContain("À surveiller");
    expect(h).toContain("Original");
    expect(h).toContain("20/100");
  });

  it("doublons repliables (details fermé) avec libellé, mots partagés, ratio et liens", () => {
    expect(h).toContain("<details");
    expect(h).not.toContain("<details open");
    expect(h).toContain("2 doublons");
    expect(h).toContain("Page bonne");
    expect(h).toContain("120 mots partagés");
    expect(h).toContain("40 % de la page");
    expect(h).toContain('href="/seo/s1/redaction/doc-9"');
    expect(h).toContain("Texte de l&#x27;éditeur");
    expect(h).toContain("Aucun doublon");
  });

  it("page illisible : message, pas de note", () => {
    expect(h).toContain("Page illisible : La page répond avec une erreur 404.");
    expect(h).toContain("Illisible");
  });

  it("filtres et recherche étiquetés", () => {
    for (const label of ["Rechercher une page", "Niveau", "Trier par", "Ordre", "Pages illisibles"]) expect(h).toContain(label);
    expect(h).toContain("4 pages affichées sur 4");
  });

  it("filtre initial sans résultat : message vide", () => {
    const e = html(createElement(ResultsTable, { siteId: "s1", items: ITEMS, initialView: { level: "all", query: "zzz", sort: "score", order: "asc" } }));
    expect(e).toContain("Aucune page ne correspond");
    expect(e).not.toContain("<table");
  });
});

describe("OriginalityIssuesPanel", () => {
  it("affiche le bandeau de triage, les onglets et les diagnostics IA pour les items à problème", () => {
    const h = html(createElement(OriginalityIssuesPanel, { siteId: "s1", items: ITEMS }));
    expect(h).toContain("Que corriger en premier");
    expect(h).toContain("écartés automatiquement");
    expect(h).toContain("À traiter");
    expect(h).toContain("Écartés automatiquement");
    expect(h).toContain("Ce qui se passe");
  });

  it("ne rend rien si aucune page n'a de problème", () => {
    const okItems = [
      {
        id: "p_ok",
        url: "https://exemple.ci/super",
        title: "Super",
        wordCount: 800,
        score: 95,
        level: "good" as const,
        duplicates: [],
        readError: null,
      },
    ];
    const h = html(createElement(OriginalityIssuesPanel, { siteId: "s1", items: okItems }));
    expect(h).toBe("");
  });
});

describe("panneaux", () => {
  it("LaunchPanel : explication complète", () => {
    const h = html(createElement(LaunchPanel, { canStart: true, starting: false, hasPreviousScan: false, onStart: () => {} }));
    for (const t of ["dernier audit", "sitemap", "textes de votre éditeur", "Sans concurrents", "gratuite", "quelques minutes", "Une seule analyse à la fois", "5 dernières analyses"]) expect(h).toContain(t);
  });
  it("LaunchPanel : désactivé quand impossible", () => {
    const h = html(createElement(LaunchPanel, { canStart: false, starting: false, hasPreviousScan: true, onStart: () => {} }));
    expect(h).toContain("disabled");
  });
  it("ProgressPanel : valeurs ARIA", () => {
    const h = html(createElement(ProgressPanel, { scan: scan({ status: "RUNNING", pagesPlanned: 40, pagesRead: 40, pagesScored: 20 }), cancelling: false, onCancel: () => {} }));
    expect(h).toContain('aria-valuemin="0"');
    expect(h).toContain('aria-valuemax="100"');
    expect(h).toContain('aria-valuenow="75"');
    expect(h).toContain("20 pages notées sur 40");
  });
  it("ScanSummary : origine, compteurs et durée", () => {
    const h = html(createElement(ScanSummary, { scan: scan({ origin: "sitemap" }), items: ITEMS }));
    expect(h).toContain("sitemap");
    expect(h).toContain("Terminée");
    expect(h).toContain("3 min 05 s");
  });
  it("HistoryList : bouton Voir sauf pour l'analyse affichée", () => {
    const h = html(createElement(HistoryList, { history: response().history, currentId: "sc1", loadingId: null, onView: () => {} }));
    expect(h).toContain("Affichée");
    expect(h.match(/>Voir</g)).toHaveLength(1);
    expect(html(createElement(HistoryList, { history: [], currentId: null, loadingId: null, onView: () => {} }))).toBe("");
  });
});

describe("résumé d'une analyse : compteurs et conseil", () => {
  const page = (over: Parameters<typeof item>[0]) => item(over);

  it("compte par niveau ; une page illisible n'est comptée dans aucun niveau", () => {
    const items = [page({ level: "low", score: 20 }), page({ level: "watch", score: 60 }), page({}), page({ level: null, score: null, readError: "404" })];
    expect(figures(items).map((f) => f.value)).toEqual([1, 1, 1, 1]);
  });

  it("conseille d'abord les pages trop reprises, puis celles à surveiller, sinon rien", () => {
    expect(advice([page({ level: "low", score: 20 }), page({ level: "watch", score: 60 })])).toContain("Trop repris");
    expect(advice([page({ level: "watch", score: 60 })])).toContain("À surveiller");
    expect(advice([page({})])).toBe("Aucune action nécessaire sur les pages lues.");
  });
});
