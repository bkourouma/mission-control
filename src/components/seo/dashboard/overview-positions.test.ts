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
    expect(html).toContain("Position moyenne");
    expect(html).toContain("28,4");
    expect(html).not.toContain("hors top 100");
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
