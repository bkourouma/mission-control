import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CORRELATION_NOTICE } from "@/lib/seo/annotations/types";
import { axisMargin } from "./chart-math";
import { DataTable } from "./data-table";
import { TrendChart } from "./trend-chart";

const series = [{ id: "a", label: "Position", points: [{ date: "2026-09-07", value: 10 }, { date: "2026-09-14", value: 8 }] }];
const markers = [{ date: "2026-09-18", label: "Page réécrite" }]; // 4 jours après le dernier point

describe("TrendChart : rattachement des repères", () => {
  it("sans markerSnapDays, un repère après le dernier point est ignoré", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series, markers }))).not.toContain("Page réécrite");
  });
  it("avec markerSnapDays=6, il est rattaché au dernier point", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series, markers, markerSnapDays: 6 }))).toContain("Page réécrite");
  });
});

describe("TrendChart : mention de corrélation", () => {
  it("affichée dès qu'un repère est placé", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series, markers, markerSnapDays: 6 }))).toContain(CORRELATION_NOTICE);
  });
  it("absente sans repère", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series }))).not.toContain(CORRELATION_NOTICE);
  });
  it("absente quand le repère tombe hors de la fenêtre affichée", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series, markers }))).not.toContain(CORRELATION_NOTICE);
  });
  it("absente sans donnée", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series: [{ id: "a", label: "Position", points: [] }], markers: [{ date: "2026-09-07", label: "Page" }] }))).not.toContain(CORRELATION_NOTICE);
  });
});

describe("TrendChart : pas des points", () => {
  it("« par jour » par défaut, « par mois » sur demande", () => {
    expect(renderToStaticMarkup(createElement(TrendChart, { series }))).toContain("Position par jour");
    const monthly = renderToStaticMarkup(createElement(TrendChart, { series, stepLabel: "par mois" }));
    expect(monthly).toContain("Position par mois");
    expect(monthly).not.toContain("par jour");
  });
});

describe("axisMargin : graduations jamais coupées", () => {
  it("garde 44 px pour les libellés courts ou absents", () => {
    expect(axisMargin([])).toBe(44);
    expect(axisMargin(["0", "50", "100"])).toBe(44);
  });
  it("s'élargit avec le libellé le plus large", () => {
    const margin = axisMargin(["0 $", "12 500,00 $"]);
    expect(margin).toBeGreaterThan(70);
    expect(axisMargin(["0 $", "1 250 000,00 $"])).toBeGreaterThan(margin);
  });
});

describe("DataTable : pagination", () => {
  const columns = [{ key: "n", header: "Nom", accessor: (r: { n: number }) => r.n }];
  const table = (count: number) =>
    renderToStaticMarkup(createElement(DataTable<{ n: number }>, { columns, rows: Array.from({ length: count }, (_, n) => ({ n })), getRowId: (r) => String(r.n), pageSize: 10 }));
  it("masquée quand tout tient sur une page (le décompte reste)", () => {
    expect(table(10)).not.toContain("Page suivante");
    expect(table(10)).toContain("1–10 sur 10");
    expect(table(11)).toContain("Page suivante");
  });
});
