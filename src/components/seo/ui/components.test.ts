import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeltaBadge } from "./delta-badge";
import { KpiCard } from "./kpi-card";
import { Sparkline } from "./sparkline";

const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("DeltaBadge", () => {
  it("mode absolu : une décimale par défaut, `decimals` ajuste", () => {
    expect(norm(renderToStaticMarkup(createElement(DeltaBadge, { change: null, mode: "absolute", absolute: -1.234 })))).toContain("\u22121,2");
    const two = norm(renderToStaticMarkup(createElement(DeltaBadge, { change: null, mode: "absolute", absolute: -1.234, decimals: 2 })));
    expect(two).toContain("\u22121,23");
    const zero = norm(renderToStaticMarkup(createElement(DeltaBadge, { change: null, mode: "absolute", absolute: 3.4, decimals: 0 })));
    expect(zero).toContain("+3");
    expect(zero).not.toContain("3,4");
  });
});

describe("KpiCard", () => {
  const base = { label: "Clics", value: "12", change: 0.1 };
  it("libellé de comparaison par défaut puis personnalisé", () => {
    expect(renderToStaticMarkup(createElement(KpiCard, base))).toContain("vs période préc.");
    const custom = renderToStaticMarkup(createElement(KpiCard, { ...base, comparisonLabel: "vs mois dernier" }));
    expect(custom).toContain("vs mois dernier");
    expect(custom).not.toContain("vs période préc.");
  });
  it("help : bouton focalisable relié à une infobulle role=tooltip", () => {
    const html = renderToStaticMarkup(createElement(KpiCard, { ...base, help: "Explication du calcul." }));
    expect(html).toContain('role="tooltip"');
    expect(html).toContain("Explication du calcul.");
    expect(html).toContain('aria-label="Aide : Clics"');
    expect(html).toMatch(/aria-describedby="([^"]+)"[\s\S]*role="tooltip"/);
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`id="${id}"`);
    expect(html).toContain("hidden");
  });
  it("sans help : aucun bouton d'aide", () => {
    expect(renderToStaticMarkup(createElement(KpiCard, base))).not.toContain("tooltip");
  });
  it("deltaDecimals est relayé au badge", () => {
    const html = norm(renderToStaticMarkup(createElement(KpiCard, { label: "Position", value: "7", deltaMode: "absolute", deltaAbsolute: -1.234, deltaDecimals: 2 })));
    expect(html).toContain("\u22121,23");
  });
});

describe("Sparkline", () => {
  it("couleur par défaut issue de la palette du kit et variables posées sur le SVG", () => {
    const html = renderToStaticMarkup(createElement(Sparkline, { values: [1, 2, 3] }));
    expect(html).toContain("var(--seo-chart-1)");
    expect(html).toContain("--seo-chart-1:oklch");
  });
});
