import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  FIXTURE_BODY_DATA,
  FIXTURE_BODY_ERROR,
  FIXTURE_BODY_FAILED,
  FIXTURE_BODY_NONE,
  FIXTURE_BODY_PURGED,
  FIXTURE_OVERVIEW_FIRST,
  FIXTURE_OVERVIEW_NO_SCORE,
  FIXTURE_OVERVIEW_OLD_AUDIT,
  FIXTURE_OVERVIEW_PARTIAL,
  FIXTURE_OVERVIEW_TRUNCATED,
} from "./fixtures-overview-screen";
import { LINKS_TRUNCATED_NOTE, type OverviewBody } from "./overview-logic";
import { OCCURRENCES_NOTE, OverviewScreen } from "./overview-screen";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const render = (body: OverviewBody) => norm(renderToStaticMarkup(createElement(OverviewScreen, { siteId: "site-1", body })));

describe("OverviewScreen : états", () => {
  it("aucun audit", () => {
    const h = render(FIXTURE_BODY_NONE);
    expect(h).toContain("Aucun audit");
    expect(h).not.toContain("Santé du site");
  });
  it("audit purgé", () => {
    const h = render(FIXTURE_BODY_PURGED);
    expect(h).toContain("Audit purgé");
    expect(h).not.toContain("Principaux problèmes");
  });
  it("audit en échec : message du serveur affiché", () => {
    const h = render(FIXTURE_BODY_FAILED);
    expect(h).toContain("Audit en échec");
    expect(h).toContain("Le site n&#x27;a pas répondu pendant l&#x27;exploration.");
  });
  it("erreur de lecture : message français en alerte, aucune donnée", () => {
    const h = render(FIXTURE_BODY_ERROR);
    expect(h).toContain('role="alert"');
    expect(h).toContain("n&#x27;ont pas pu être lues");
    expect(h).not.toContain("Principaux problèmes");
  });
});

describe("OverviewScreen : données", () => {
  const h = render(FIXTURE_BODY_DATA);

  it("jauge, compteurs et résumé", () => {
    expect(h).toContain("Santé du site");
    expect(h).toContain("Score de santé : 79 sur 100");
    for (const t of ["Erreurs", "Avertissements", "Remarques", "Pages explorées", "Date de l&#x27;audit", "18 octobre 2026 à 02 h 05", "4 min 12 s", "236"]) expect(h).toContain(t);
  });
  it("variation vs audit précédent présente", () => {
    expect(h).toContain("vs audit préc.");
  });
  it("principaux problèmes avec liens vers le contrôle", () => {
    expect(h).toContain("Principaux problèmes");
    expect(h).toMatch(/href="\/seo\/site-1\/audit\/problemes\?controle=[^"]+"/);
  });
  it("évolution, répartitions et huit rapports avec liens", () => {
    expect(h).toContain("Évolution du score");
    for (const t of ["Temps de réponse", "Profondeur des pages", "Codes de réponse HTTP"]) expect(h).toContain(t);
    expect(h.match(/audit\/rapports\?rapport=/g)).toHaveLength(8);
  });
  it("liens d'export dans l'en-tête, sans encadré de liens tronqués", () => {
    expect(h).toContain("audit/export/problemes");
    expect(h).toContain("audit/synthese");
    expect(h).not.toContain("conservé qu&#x27;une partie des liens");
  });
});

describe("OverviewScreen : variantes", () => {
  it("sans audit précédent : pas de variation de score, compteurs sans variation", () => {
    const h = render({ kind: "data", data: FIXTURE_OVERVIEW_FIRST });
    expect(h).toContain("Score de santé : 79 sur 100");
    expect(h).toContain("Santé du site");
  });
  it("score absent : tiret, explication, jamais 0", () => {
    const h = render({ kind: "data", data: FIXTURE_OVERVIEW_NO_SCORE });
    expect(h).toContain("Score de santé indisponible");
    expect(h).toContain("Aucune page n&#x27;a pu être explorée");
    expect(h).toContain("Score indisponible");
    expect(h).not.toContain("Score de santé : 0 sur 100");
    expect(h).toContain("Aucun problème détecté");
  });
  it("liens tronqués : encadré explicatif", () => {
    const h = render({ kind: "data", data: FIXTURE_OVERVIEW_TRUNCATED });
    expect(h).toContain(LINKS_TRUNCATED_NOTE.replace(/'/g, "&#x27;"));
    expect(h).toContain('role="note"');
  });
});

describe("OverviewScreen : audit partiel", () => {
  it("audit complet : aucun bandeau", () => {
    expect(render(FIXTURE_BODY_DATA)).not.toContain("Audit partiel");
  });
  it("audit partiel : bandeau avec les deux messages", () => {
    const h = render({ kind: "data", data: FIXTURE_OVERVIEW_PARTIAL }).replace(/[  ]/g, " ");
    expect(h).toContain("Audit partiel : exploration arrêtée après 3 h ; 1 234 pages connues n&#x27;ont pas été explorées");
    expect(h).toContain("Le Crawl-delay de robots.txt (30 s)");
    expect(h).toContain('role="status"');
  });
});

describe("OverviewScreen : occurrences et nouveaux problèmes", () => {
  it("la note sur les occurrences est affichée sous les compteurs", () => {
    expect(OCCURRENCES_NOTE).toBe("Les compteurs comptent les occurrences : une même page peut être touchée plusieurs fois par un contrôle.");
    const h = render(FIXTURE_BODY_DATA);
    expect(h).toContain(OCCURRENCES_NOTE);
    expect(h.indexOf("Problèmes par niveau")).toBeLessThan(h.indexOf(OCCURRENCES_NOTE));
  });
  it("newCount nul : « — » dans la liste des principaux problèmes", () => {
    if (FIXTURE_BODY_DATA.kind !== "data") throw new Error("fixture attendue");
    const data = { ...FIXTURE_BODY_DATA.data, issues: FIXTURE_BODY_DATA.data.issues.slice(0, 1).map((i) => ({ ...i, newCount: null })) };
    expect(render({ kind: "data", data })).toMatch(/audit précédent">—<\/span>/);
  });
});

describe("OverviewScreen : score d'optimisation", () => {
  it("deux scores côte à côte avec la phrase d'explication et l'infobulle de formule", () => {
    const h = render(FIXTURE_BODY_DATA);
    expect(h).toContain("Score de santé : 79 sur 100");
    expect(h).toContain("Score d&#x27;optimisation : 61,3 sur 100");
    expect(h).toContain("Le score de santé ne compte que les pages en erreur.");
    expect(h).toContain("un site peut être en bonne santé et avoir encore des optimisations à faire");
    expect(h).toContain('role="tooltip"');
    expect(h).toContain("Seul un site sans aucun problème obtient 100");
  });
  it("variation du score d'optimisation vs audit précédent", () => {
    const h = render(FIXTURE_BODY_DATA);
    const first = render({ kind: "data", data: FIXTURE_OVERVIEW_FIRST });
    // Deux variations de score (santé et optimisation) de plus qu'avec un premier audit.
    expect((h.match(/vs audit préc\./g) ?? []).length - (first.match(/vs audit préc\./g) ?? []).length).toBe(2);
  });
  it("audit antérieur : « — » et mention, aucune erreur, score de santé intact", () => {
    const h = render({ kind: "data", data: FIXTURE_OVERVIEW_OLD_AUDIT });
    expect(h).toContain("Score d&#x27;optimisation indisponible");
    expect(h).toContain("Score calculé à partir du prochain audit.");
    expect(h).toContain("Score de santé : 79 sur 100");
    // Une seule variation de score de moins que l'audit complet : celle de l'optimisation.
    expect((render(FIXTURE_BODY_DATA).match(/vs audit préc\./g) ?? []).length - (h.match(/vs audit préc\./g) ?? []).length).toBe(1);
  });
  it("aucune page explorée : pas de mention « prochain audit » (le score de santé manque aussi)", () => {
    const h = render({ kind: "data", data: FIXTURE_OVERVIEW_NO_SCORE });
    expect(h).not.toContain("Score calculé à partir du prochain audit.");
  });
});
