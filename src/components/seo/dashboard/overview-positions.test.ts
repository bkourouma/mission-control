import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { overviewLinks } from "@/lib/seo/dashboard-overview";
import type { VisibilityBlock } from "@/lib/seo/dashboard-types";
import { OverviewPositions } from "./overview-positions";

const links = overviewLinks("site-1");
const nowIso = "2026-10-21T12:00:00.000Z";

describe("OverviewPositions - Rendu du panneau des positions", () => {
  it("affiche la position moyenne observée et le nombre de hors top 100", () => {
    const block: VisibilityBlock = {
      state: "OK",
      tracked: 10,
      checked: 10,
      visibility: 22.4,
      change: 1.5,
      top3: 2,
      top10: 5,
      averagePosition: 91.5,
      observedAveragePosition: 14.8,
      unrankedCount: 8,
      estimatedTraffic: 350,
      sparkline: [18, 20, 22.4],
      device: "desktop",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(OverviewPositions, { block, links, nowIso }));
    expect(html).toContain("Positions");
    expect(html).toContain("22,4 %");
    expect(html).toContain("Pos. observée (moy.)");
    expect(html).toContain("14,8");
    expect(html).toContain("8 hors top 100");
    expect(html).toContain("350");
    expect(html).toContain("visites / mois");
    expect(html).toContain("2 / 5");
  });

  it("sans position observée distincte : affiche Position moyenne standard", () => {
    const block: VisibilityBlock = {
      state: "OK",
      tracked: 5,
      checked: 5,
      visibility: 15.0,
      change: null,
      top3: 1,
      top10: 2,
      averagePosition: 28.4,
      observedAveragePosition: null,
      unrankedCount: 0,
      estimatedTraffic: 100,
      sparkline: [15],
      device: "mobile",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(OverviewPositions, { block, links, nowIso }));
    expect(html).toContain("Position moyenne (pénalisée)");
    expect(html).toContain("28,4");
    expect(html).not.toContain("hors top 100");
  });

  it("tous mots-clés non classés : n'affiche JAMAIS 100 mais « Aucune position observée »", () => {
    const block: VisibilityBlock = {
      state: "OK",
      tracked: 5,
      checked: 5,
      visibility: 0,
      change: null,
      top3: 0,
      top10: 0,
      averagePosition: 100, // Moyenne pénalisée historique
      observedAveragePosition: null, // Aucune position observée
      unrankedCount: 5,
      estimatedTraffic: 0,
      sparkline: [0],
      device: "desktop",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(OverviewPositions, { block, links, nowIso }));
    expect(html).toContain("Aucune position observée");
    expect(html).toContain("5 hors top 100");
    // Ne doit pas afficher "100,0" comme position observée
    expect(html).not.toContain("100,0");
  });

  it("un mot-clé réellement classé à 100 : affiche bien 100,0 en position observée sans non-classé", () => {
    const block: VisibilityBlock = {
      state: "OK",
      tracked: 1,
      checked: 1,
      visibility: 0.1,
      change: null,
      top3: 0,
      top10: 0,
      averagePosition: 100,
      observedAveragePosition: 100.0,
      unrankedCount: 0,
      estimatedTraffic: 1,
      sparkline: [0.1],
      device: "desktop",
      lastCheckAt: "2026-10-19T00:00:00.000Z",
    };

    const html = renderToStaticMarkup(createElement(OverviewPositions, { block, links, nowIso }));
    expect(html).toContain("100,0");
    expect(html).not.toContain("hors top 100");
    expect(html).not.toContain("Aucune position observée");
  });

  it("NO_KEYWORDS : invite à ajouter des mots-clés", () => {
    const block: VisibilityBlock = { state: "NO_KEYWORDS" };
    const html = renderToStaticMarkup(createElement(OverviewPositions, { block, links, nowIso }));
    expect(html).toContain("Aucun mot-clé suivi");
    expect(html).toContain("Ajouter des mots-clés");
  });

  it("NO_CHECK : informe du premier relevé à venir", () => {
    const block: VisibilityBlock = { state: "NO_CHECK", tracked: 4 };
    const html = renderToStaticMarkup(createElement(OverviewPositions, { block, links, nowIso }));
    expect(html).toContain("Premier relevé à venir");
    expect(html).toContain("4 mots-clés sont suivis");
  });
});
