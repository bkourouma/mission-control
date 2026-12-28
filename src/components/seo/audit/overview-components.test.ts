import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuditPicker } from "./audit-picker";
import { CompareHeader } from "./compare-table";
import { DistributionBars } from "./distribution-bars";
import { buildDepthDistribution, buildStatusDistribution } from "./distributions-logic";
import { FailedAuditState, NoAuditState, PurgedAuditState } from "./empty-states";
import {
  FIXTURE_AUDIT_CHOICES,
  FIXTURE_COMPARE,
  FIXTURE_DISTRIBUTION_EMPTY,
  FIXTURE_REPORTS,
  FIXTURE_REPORTS_CLEAN,
  FIXTURE_RESPONSE_TIME,
  FIXTURE_RUN_QUEUED,
  FIXTURE_RUN_RUNNING,
  FIXTURE_SCORE_POINTS,
} from "./fixtures-overview";
import { ReportCards } from "./report-cards";
import { RunProgress } from "./run-progress";
import { ScoreTrend } from "./score-trend";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

describe("DistributionBars", () => {
  it("titre, libellés, nombres et pourcentages", () => {
    const h = html(createElement(DistributionBars, { distribution: FIXTURE_RESPONSE_TIME }));
    expect(h).toContain("Temps de réponse");
    expect(h).toContain("0 à 0,5 s");
    expect(h).toContain("Plus de 3 s");
    expect(h).toMatch(/\d+ %/);
    expect(h).toContain('role="img"');
  });
  it("total 0 et listes vides : aucun plantage", () => {
    expect(html(createElement(DistributionBars, { distribution: FIXTURE_DISTRIBUTION_EMPTY }))).toContain("Aucune donnée");
    expect(html(createElement(DistributionBars, { distribution: buildDepthDistribution([]) }))).toContain("Aucune donnée");
    expect(html(createElement(DistributionBars, { distribution: buildStatusDistribution([]) }))).toContain("Aucune donnée");
  });
});

describe("ReportCards", () => {
  it("huit cartes avec libellés, pastilles et lien", () => {
    const h = html(createElement(ReportCards, { reports: FIXTURE_REPORTS, hrefFor: (id) => `/seo/audit/${id}` }));
    expect(FIXTURE_REPORTS).toHaveLength(8);
    expect(h).toContain("Maillage interne");
    expect(h).toContain("Erreurs");
    expect(h).toContain("Avertissements");
    expect(h).toContain("Remarques");
    expect(h).toContain('href="/seo/audit/exploration"');
    expect(h).toContain("Aucun problème"); // le rapport « international » n'a que des zéros
  });
  it("tout à zéro : « Aucun problème » partout ; sans hrefFor : pas de lien", () => {
    const h = html(createElement(ReportCards, { reports: FIXTURE_REPORTS_CLEAN }));
    expect(h.split("Aucun problème")).toHaveLength(9);
    expect(h).not.toContain("<a ");
  });
  it("sans contrôle actif : « Non vérifié », pas « Aucun problème » ; avec contrôles et zéro problème : « Aucun problème »", () => {
    const [sansControle, controle] = FIXTURE_REPORTS;
    const h = html(
      createElement(ReportCards, {
        reports: [
          { ...sansControle, errors: 0, warnings: 0, notices: 0, checksCount: 0 },
          { ...controle, errors: 0, warnings: 0, notices: 0, checksCount: 3 },
        ],
      }),
    );
    expect(h).toContain("Non vérifié");
    expect(h.split("Aucun problème")).toHaveLength(2);
  });
  it("contrôles avec problème : 0 veut dire « rien trouvé », jamais « Non vérifié » ni ligne de décompte", () => {
    const [a, b] = FIXTURE_REPORTS;
    const h = html(
      createElement(ReportCards, {
        checksMeaning: "avec-problemes",
        reports: [
          { ...a, errors: 0, warnings: 0, notices: 0, checksCount: 0 },
          { ...b, errors: 2, warnings: 0, notices: 0, checksCount: 2 },
        ],
      }),
    );
    expect(h).toContain("Aucun problème");
    expect(h).not.toContain("Non vérifié");
    expect(h).not.toContain("actif");
    expect(h).not.toContain("0 contrôle");
    expect(h).toContain("2 contrôles avec problème");
  });
  it("liste vide", () => {
    expect(html(createElement(ReportCards, { reports: [] }))).toContain("<ul");
  });
});

describe("CompareHeader", () => {
  it("deux audits, score à une décimale et variation", () => {
    const from = { ...FIXTURE_COMPARE.from, score: 70.1 };
    const to = { ...FIXTURE_COMPARE.to, score: 79.2 };
    const h = html(createElement(CompareHeader, { from, to }));
    for (const t of ["Audit de départ", "Audit comparé", "Comparaison du", "Audits comparés"]) expect(h).toContain(t);
    expect(h).toContain("79,2");
    expect(h).toContain("70,1");
    expect(h).toContain("9,1");
  });
  it("scores inconnus : aucun plantage, pas de zéro", () => {
    const h = html(createElement(CompareHeader, { from: { ...FIXTURE_COMPARE.from, score: null }, to: { ...FIXTURE_COMPARE.to, score: null } }));
    expect(h).toContain("Score indisponible");
  });
});

describe("AuditPicker", () => {
  it("deux listes étiquetées, 10 options chacune", () => {
    const [a, b] = [FIXTURE_AUDIT_CHOICES[1].id, FIXTURE_AUDIT_CHOICES[0].id];
    const h = html(createElement(AuditPicker, { audits: FIXTURE_AUDIT_CHOICES, fromId: a, toId: b, onChange: () => {} }));
    expect(h).toContain("Audit de départ");
    expect(h).toContain("Audit comparé");
    expect(h.match(/<option/g)).toHaveLength(20);
  });
  it("moins de deux audits : message", () => {
    const h = html(createElement(AuditPicker, { audits: [], fromId: "", toId: "", onChange: () => {} }));
    expect(h).toContain("au moins deux audits");
  });
});

describe("ScoreTrend", () => {
  it("moins de deux points : message", () => {
    expect(html(createElement(ScoreTrend, { points: [] }))).toContain("Lancez au moins deux audits pour voir l'évolution.".replace("'", "&#x27;"));
    expect(html(createElement(ScoreTrend, { points: FIXTURE_SCORE_POINTS.slice(0, 1) }))).toContain("Lancez au moins deux audits");
  });
  it("avec des points : courbe et tableau pour lecteurs d'écran", () => {
    const h = html(createElement(ScoreTrend, { points: FIXTURE_SCORE_POINTS }));
    expect(h).toContain("Score de santé");
    expect(h).toContain("<table");
    expect(h).toContain("Score de santé par audit");
    expect(h).not.toContain("par jour");
  });
});

describe("RunProgress", () => {
  const now = Date.parse("2026-10-10T10:03:05.000Z");
  it("en cours : statut, texte, durée, annuler, accessibilité", () => {
    const h = html(createElement(RunProgress, { run: FIXTURE_RUN_RUNNING, now, onCancel: () => {} }));
    expect(h).toContain("En cours");
    expect(h).toContain("120 pages explorées sur environ 800");
    expect(h).toContain("3 min 05 s");
    expect(h).toContain("Annuler");
    expect(h).toContain('role="status"');
    expect(h).toContain('aria-live="polite"');
    expect(h).toContain('aria-valuenow="15"');
  });
  it("en attente, sans bouton Annuler sans onCancel ; désactivé pendant l'envoi", () => {
    const q = html(createElement(RunProgress, { run: FIXTURE_RUN_QUEUED, now }));
    expect(q).toContain("En attente");
    expect(q).not.toContain("Annuler");
    const c = html(createElement(RunProgress, { run: FIXTURE_RUN_RUNNING, now, onCancel: () => {}, canceling: true }));
    expect(c).toMatch(/<button[^>]*disabled/);
  });
});

describe("états vides", () => {
  it("aucun audit, avec action", () => {
    const h = html(createElement(NoAuditState, { action: createElement("button", null, "Lancer un audit") }));
    expect(h).toContain("Aucun audit");
    expect(h).toContain("Lancer un audit");
    expect(html(createElement(NoAuditState))).not.toContain("<button");
  });
  it("audit purgé", () => {
    const h = html(createElement(PurgedAuditState));
    expect(h).toContain("Audit purgé");
    expect(h).toContain("10 derniers audits");
    expect(h).toContain("score et les compteurs");
  });
  it("audit en échec : message reçu, ou texte par défaut", () => {
    expect(html(createElement(FailedAuditState, { message: "Le site n'a pas répondu." }))).toContain("Le site n&#x27;a pas répondu.");
    const d = html(createElement(FailedAuditState, { message: null }));
    expect(d).toContain("Audit en échec");
    expect(d).toContain('role="alert"');
  });
});
