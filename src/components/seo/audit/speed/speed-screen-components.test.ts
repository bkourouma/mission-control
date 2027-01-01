import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SUMMARY_FIXTURE, SUMMARY_HOME_ERROR, historyPoint } from "./fixtures-screen";
import { READING_ERROR, READING_GOOD, READING_POOR } from "./fixtures-speed";
import { MissingKeyNotice } from "./missing-key-notice";
import { SpeedDetail } from "./speed-detail";
import { SpeedHistoryChart } from "./speed-history-chart";
import { SpeedEmptyState, SpeedOverview } from "./speed-overview";
import { SPEED_PAGE_COLUMNS, SpeedPagesTable } from "./speed-pages-table";
import { toCsv } from "@/components/seo/ui/data-table-logic";
import { buildSpeedRows, readingsForDevice } from "./speed-screen-logic";

// Le composant de nouvelle mesure (client) appelle le routeur : on le remplace par un marqueur.
vi.mock("./page-remeasure", () => ({
  PageRemeasure: (p: { durableFailure: boolean }) => createElement("div", { "data-remeasure": String(p.durableFailure) }),
}));

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ");

describe("états de l'écran", () => {
  it("état vide : explique les mesures de nuit", () => {
    const out = html(createElement(SpeedEmptyState));
    expect(out).toContain("Aucune mesure de vitesse pour l&#x27;instant");
    expect(out).toContain("chaque nuit");
    expect(out).toContain("Mesurer maintenant");
  });
  it("clé absente : message visible", () => {
    expect(html(createElement(MissingKeyNotice))).toContain("La clé PageSpeed Insights n&#x27;est pas configurée");
  });
});

describe("SpeedOverview", () => {
  const props = (summary: typeof SUMMARY_FIXTURE) => ({
    device: "MOBILE" as const,
    home: summary.overview.home.mobile,
    stats: summary.devices.MOBILE,
    readings: readingsForDevice(summary, "MOBILE"),
  });
  it("accueil, part de bonnes pages et répartition", () => {
    const out = html(createElement(SpeedOverview, props(SUMMARY_FIXTURE)));
    expect(out).toContain("Page d&#x27;accueil");
    expect(out).toContain("Portée : Page");
    expect(out).toContain("33 %");
    expect(out).toContain("66,3 / 100");
    expect(out).toContain("Répartition des pages");
  });
  it("erreur de mesure de l'accueil affichée clairement", () => {
    const out = html(createElement(SpeedOverview, props(SUMMARY_HOME_ERROR)));
    expect(out).toContain("La mesure de la page d&#x27;accueil a échoué");
    expect(out).toContain("n&#x27;a pas répondu à temps");
  });
});

describe("SpeedPagesTable", () => {
  it("en-tête de l'export CSV : intitulés et ordre figés", () => {
    expect(toCsv(SPEED_PAGE_COLUMNS, []).trim()).toBe("Page;Note;Note labo;Portée;Échec");
  });
  it("rend les pages avec lien de détail et note", () => {
    const out = html(createElement(SpeedPagesTable, { rows: buildSpeedRows(SUMMARY_FIXTURE, "MOBILE"), deviceLabel: "mobile" }));
    expect(out).toContain("Accueil");
    expect(out).toContain("/blog/article-lourd?page=2");
    expect(out).toContain("Visiteurs réels");
    expect(out).toContain("Mauvais");
    expect(out).toContain("page=");
  });
});

describe("SpeedDetail", () => {
  const base = { siteId: "site-1", url: READING_POOR.url, device: "MOBILE" as const, backHref: "/seo/site-1/audit/vitesse?appareil=mobile", running: false };
  it("sans recommandations", () => {
    const out = html(createElement(SpeedDetail, { ...base, detail: READING_GOOD, history: [], durableFailure: false }));
    expect(out).toContain("Aucune recommandation");
    expect(out).toContain("Pas encore assez de mesures pour tracer une courbe");
    expect(out).toContain("Retour à toutes les pages");
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('data-remeasure="false"');
  });
  it("date de mesure au format français long", () => {
    const out = html(createElement(SpeedDetail, { ...base, detail: { ...READING_GOOD, date: "2026-10-21" }, history: [], durableFailure: false }));
    expect(out).toContain("Mesure sur mobile du 21 octobre 2026.");
  });
  it("avec échec durable", () => {
    const out = html(
      createElement(SpeedDetail, {
        ...base,
        detail: READING_ERROR,
        history: [historyPoint("2026-10-18", { error: "x", labScore: null })],
        durableFailure: true,
      }),
    );
    expect(out).toContain("La dernière mesure de cette page a échoué");
    expect(out).toContain('data-remeasure="true"');
  });
  it("adresse non http : pas de lien externe", () => {
    const out = html(createElement(SpeedDetail, { ...base, url: "javascript:alert(1)", detail: null, history: [], durableFailure: false }));
    expect(out).not.toContain("Ouvrir la page");
    expect(out).toContain("Aucune mesure n&#x27;est disponible");
  });
});

describe("SpeedHistoryChart", () => {
  it("moins de deux points : message", () => {
    expect(html(createElement(SpeedHistoryChart, { points: [historyPoint("2026-10-01")] }))).toContain("Pas encore assez de mesures");
  });
  it("deux points : courbes sans message", () => {
    const out = html(createElement(SpeedHistoryChart, { points: [historyPoint("2026-10-01"), historyPoint("2026-10-02")] }));
    expect(out).not.toContain("Pas encore assez de mesures");
    expect(out).toContain("Temps d&#x27;affichage (LCP), jour après jour");
    expect(out).toContain("par mesure");
    expect(out).not.toContain("par jour");
  });
});
