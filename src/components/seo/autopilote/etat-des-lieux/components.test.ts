import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EtatDesLieuxView, HistoryList, PublishStatus, type EtatDesLieuxViewProps } from "./etat-des-lieux-view";
import { parseReportData } from "./logic";
import { MarkdownBlock } from "./markdown-block";
import { ReportBlocks } from "./report-view";
import type { PublishDto, ReportDetailDto } from "./types";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ").replace(/&#x27;/g, "'");

const data = {
  siteName: "Alpha",
  domain: "alpha.test",
  weekKey: "2026-W44",
  period: { from: "2026-09-28", to: "2026-10-25" },
  health: { score: 82, previous: 80, errors: 3, warnings: 12 },
  search: { clicks28d: 1200, clicksPrevious28d: 1000, impressions28d: 40000, averagePosition: 8.7 },
  ga4Sessions28d: 900,
  ga4SessionsPrevious28d: 800,
  positions: { tracked: 20, top3: 2, top10: 8, top100: 19, visibilityDelta: 1.5 },
  trackedKeywordMoves: { gains: [{ query: "<script>alert(1)</script>", from: 12, to: 6, delta: 6 }], losses: [] },
  recommendations: { PROPOSED: 4, "EXTERNAL_MANUAL:PROPOSED": 1 },
  actionsOfTheWeek: [{ at: "2026-10-27T10:00:00.000Z", type: "MERGED", message: "Fusionnée <b>gras</b>", prUrl: "https://github.com/o/r/pull/3" }],
  waitingForYou: [{ id: "r1", title: "À relire", reason: "PROTECTED_PATH", prUrl: "https://github.com/o/r/pull/4" }],
  manualActions: [{ id: "m1", title: "Créer un compte" }],
  openAlerts: { count: 1, items: [{ title: "Chute de trafic", severity: "critical" }] },
  spend: { aiUsd: 1.5, dataForSeoUsd: 0.25 },
  spendDetail: { aiWeekByMode: { API: 1.5 }, aiMonthUsd: 4, dataForSeoWeekUsd: 0.25, dataForSeoMonthUsd: 1 },
};

const publish = (over: Partial<PublishDto> = {}): PublishDto => ({ state: "NONE", prUrl: null, error: null, publishedAt: null, ...over });

const detail = (over: Partial<ReportDetailDto> = {}): ReportDetailDto => ({
  siteId: "s1",
  weekKey: "2026-W44",
  generatedAt: "2026-10-26T06:00:00.000Z",
  fileName: "2026-10-26-etat-des-lieux.md",
  publish: publish({ state: "PR_OPEN", prUrl: "https://github.com/o/r/pull/9" }),
  report: parseReportData(data),
  markdown: "# Titre\n\n<img src=x onerror=alert(1)> **gras**",
  ...over,
});

const view = (over: Partial<EtatDesLieuxViewProps> = {}) =>
  html(
    createElement(EtatDesLieuxView, {
      siteId: "s1",
      siteName: "Alpha",
      domain: "alpha.test",
      detail: detail(),
      history: [
        { weekKey: "2026-W44", generatedAt: "2026-10-26T06:00:00.000Z", fileName: "a.md", publish: publish({ state: "PR_OPEN" }) },
        { weekKey: "2026-W43", generatedAt: "2026-10-19T06:00:00.000Z", fileName: "b.md", publish: publish({ state: "MERGED" }) },
      ],
      emptyReason: "READY",
      ...over,
    }),
  );

describe("PublishStatus", () => {
  it("libellés français et état exposé", () => {
    const labels: Record<PublishDto["state"], string> = {
      NONE: "Pas encore versé",
      PR_OPEN: "Proposition de modification (PR) ouverte",
      MERGED: "Versé dans le dépôt",
      FAILED: "Échec du versement",
      SKIPPED: "Pas de dépôt relié",
    };
    for (const [state, label] of Object.entries(labels)) {
      const h = html(createElement(PublishStatus, { publish: publish({ state: state as PublishDto["state"] }) }));
      expect(h).toContain(label);
      expect(h).toContain(`data-publish-state="${state}"`);
    }
  });
  it("lien de PR dans un nouvel onglet sans opener ; message d'échec seulement en échec", () => {
    const h = html(createElement(PublishStatus, { publish: publish({ state: "PR_OPEN", prUrl: "https://github.com/o/r/pull/9", error: "ignoré" }) }));
    expect(h).toMatch(/<a href="https:\/\/github.com\/o\/r\/pull\/9" target="_blank" rel="noopener noreferrer"/);
    expect(h).not.toContain("ignoré");
    const f = html(createElement(PublishStatus, { publish: publish({ state: "FAILED", error: "Droits insuffisants" }) }));
    expect(f).toContain("Droits insuffisants");
  });
});

describe("EtatDesLieuxView", () => {
  it("titre, liens vers le journal et le superviseur, semaine, date UTC, versement", () => {
    const h = view();
    expect(h).toContain("<h1");
    expect(h).toContain("État des lieux");
    expect(h).toContain('href="/seo/autopilote?site=s1"');
    expect(h).toContain('href="/seo/superviseur?site=s1&amp;etape=tout"');
    expect(h).toContain("Semaine 2026-W44");
    expect(h).toContain("26 oct. 2026 à 06:00 UTC");
    expect(h).toContain("Proposition de modification (PR) ouverte");
    expect(h).toContain("Fichier versé au dépôt");
  });

  it("blocs : santé, trafic, positions, recommandations, actions, validation, manuel, alertes, dépenses", () => {
    const h = view();
    for (const t of ["Santé de l'audit", "Search Console et GA4", "Positions suivies", "Recommandations par statut", "Actions de la semaine", "À valider par vous", "Actions manuelles à faire", "Alertes ouvertes", "Dépenses"]) expect(h).toContain(t);
    expect(h).toContain("82,0 / 100");
    expect(h).toContain("Clics (28 jours)");
    expect(h).toContain("Sessions GA4 (28 jours)");
    expect(h).toContain("Plus fortes hausses");
    expect(h).toContain("fichier protégé");
    expect(h).toContain("Créer un compte");
    expect(h).toContain("Chute de trafic");
    expect(h).toContain("Critique");
    expect(h).toContain("1,50 $");
  });

  it("GA4 absent : « Non disponible »", () => {
    const { ga4Sessions28d, ga4SessionsPrevious28d, ...rest } = data;
    void ga4Sessions28d; void ga4SessionsPrevious28d;
    const h = html(createElement(ReportBlocks, { report: parseReportData(rest) }));
    expect(h).toContain("Non disponible");
    expect(h).toContain("GA4 non relié ou sans donnée");
  });

  it("rapport vide : chaque bloc a son message, aucune exception", () => {
    const h = html(createElement(ReportBlocks, { report: parseReportData("{pas du json") }));
    expect(h).toContain("Aucun audit réussi");
    expect(h).toContain("Aucun mot-clé suivi");
    expect(h).toContain("Rien n'attend votre validation");
    expect(h).toContain("Aucune alerte ouverte");
    expect(h).toContain("Non disponible");
  });

  it("grilles sans colonnes fixes (pas de débordement) et « Non disponible » en petit texte", () => {
    const h = html(createElement(ReportBlocks, { report: parseReportData("{pas du json") }));
    expect(h).not.toMatch(/lg:grid-cols-[345]/);
    expect(h).toContain("repeat(auto-fit,minmax(min(100%,11rem),1fr))");
    expect(h).toContain("[&amp;&gt;p:first-of-type]:text-base");
  });

  it("textes externes échappés (jamais du HTML) et liens de PR sûrs", () => {
    const h = view();
    expect(h).not.toContain("<script>");
    expect(h).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(h).toContain("Fusionnée &lt;b&gt;gras&lt;/b&gt;");
    expect(h).toMatch(/href="https:\/\/github.com\/o\/r\/pull\/3" target="_blank" rel="noopener noreferrer"/);
  });

  it("Markdown dans un <details> replié, texte brut dans <pre>, bouton Copier", () => {
    const h = html(createElement(MarkdownBlock, { fileName: "f.md", markdown: detail().markdown }));
    expect(h).toContain("<details");
    expect(h).not.toContain("<details open");
    expect(h).toContain("<pre");
    expect(h).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(h).not.toContain("<img");
    expect(h).toContain("Copier");
    expect(h).toContain("f.md");
  });

  it("historique : liens ?semaine=, semaine courante marquée", () => {
    const h = html(createElement(HistoryList, { siteId: "s1", items: [{ weekKey: "2026-W44", generatedAt: "2026-10-26T06:00:00.000Z", fileName: "a", publish: publish() }, { weekKey: "2026-W43", generatedAt: "2026-10-19T06:00:00.000Z", fileName: "b", publish: publish({ state: "MERGED" }) }], currentWeek: "2026-W43" }));
    expect(h).toContain('href="/seo/s1/autopilote?semaine=2026-W44"');
    expect(h).toContain('href="/seo/s1/autopilote?semaine=2026-W43"');
    expect(h.match(/aria-current="page"/g)).toHaveLength(1);
    expect(h).toMatch(/aria-current="page"[^>]*>[^]*Semaine 2026-W43/);
  });

  it("état vide : lundi, autopilote désactivé, site inactif", () => {
    expect(view({ detail: null, history: [] })).toContain("Le premier état des lieux sera produit lundi.");
    expect(view({ detail: null, history: [], emptyReason: "ENV_DISABLED" })).toContain("L'autopilote est désactivé");
    expect(view({ detail: null, history: [], emptyReason: "SITE_INACTIVE" })).toContain("n'est pas actif pour ce site");
    expect(view({ detail: null, history: [] })).not.toContain("Fichier versé au dépôt");
  });

  it("semaine introuvable : avertissement", () => {
    expect(view({ missingWeek: "2026-W01" })).toContain("Aucun état des lieux pour la semaine « 2026-W01 »");
  });

  it("pas de largeur fixe qui force un défilement horizontal", () => {
    const h = view();
    expect(h).not.toMatch(/\bw-\[\d{3,}px\]/);
    expect(h).toContain("min-w-0");
  });
});

describe("ReportBlocks : fin des données Search Console", () => {
  it("ancien rapport sans le champ et rapport à jour : rendu IDENTIQUE", () => {
    const before = html(createElement(ReportBlocks, { report: parseReportData(data) }));
    const upToDate = html(createElement(ReportBlocks, { report: parseReportData({ ...data, searchDataEnd: { latest: "2026-10-25", shiftedDays: 0, stale: false } }) }));
    expect(upToDate).toBe(before);
    expect(before).toContain("comparée aux 28 jours d'avant.");
  });

  it("retard normal : la phrase de fin des données s'affiche sous la période", () => {
    const h = html(createElement(ReportBlocks, { report: parseReportData({ ...data, searchDataEnd: { latest: "2026-10-25", shiftedDays: 1, stale: false } }) }));
    expect(h).toContain("Google livre ses chiffres avec quelques jours de retard");
  });

  it("collecte arrêtée : phrase « aucune donnée plus récente », aucune comparaison des clics", () => {
    const stale = { ...data, search: { ...data.search, clicksPrevious28d: null }, searchDataEnd: { latest: "2026-10-15", shiftedDays: 0, stale: true } };
    const h = html(createElement(ReportBlocks, { report: parseReportData(stale) }));
    expect(h).toContain("aucune donnée plus récente n'a été importée");
    expect(h).toContain("Les clics ne sont pas comparés aux 28 jours d'avant.");
    expect(h).not.toContain("comparée aux 28 jours d'avant.");
    expect(h).not.toContain("Avant : ");
  });
});
