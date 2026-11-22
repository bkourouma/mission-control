import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeltaBadge } from "./delta-badge";
import { EmptyState } from "./empty-state";
import { KpiCard } from "./kpi-card";
import { SectionHeader } from "./section-header";
import { Sparkline } from "./sparkline";
import { TrendChart } from "./trend-chart";

const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("SectionHeader", () => {
  it("titre h1 par d\u00e9faut, h2 avec `as`, description sous le titre", () => {
    const h1 = renderToStaticMarkup(createElement(SectionHeader, { title: "Backlinks", description: "Desc" }));
    expect(h1).toMatch(/<h1[^>]*>Backlinks<\/h1>/);
    expect(h1).toMatch(/<p class="[^"]*\bmt-1\b[^"]*">Desc<\/p>/);
    expect(renderToStaticMarkup(createElement(SectionHeader, { as: "h2", title: "Section" }))).toMatch(/<h2[^>]*>Section<\/h2>/);
  });
  it("sans titre : aucune balise de titre, description et actions conserv\u00e9es", () => {
    const h = renderToStaticMarkup(createElement(SectionHeader, { description: "Question du domaine", actions: createElement("button", null, "Exporter") }));
    expect(h).not.toMatch(/<h[1-6]/);
    expect(h).toContain("Question du domaine");
    expect(h).not.toContain("mt-1");
    expect(h).toContain("<button>Exporter</button>");
  });
});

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

describe("TrendChart : repères de réalisation", () => {
  const series = [{ id: "c", label: "Clics", points: ["2026-03-01", "2026-03-02", "2026-03-03"].map((date, i) => ({ date, value: i + 1 })) }];
  const render = (markers?: Array<{ date: string; label: string }>) => renderToStaticMarkup(createElement(TrendChart, { series, markers }));
  const strokes = (html: string) => (html.match(/stroke-dasharray="2 3"/g) ?? []).length;
  it("sans repère : aucune colonne ni trait", () => {
    for (const html of [render(), render([])]) {
      expect(html).not.toContain("Réalisations");
      expect(strokes(html)).toBe(0);
    }
  });
  it("avec repères dans la fenêtre : colonne, libellés échappés, un trait par point", () => {
    const html = render([{ date: "2026-03-02", label: "Page <b>A</b>" }, { date: "2026-03-02", label: "Page B" }, { date: "2026-03-03", label: "C" }]);
    expect(html).toContain('<th scope="col">Réalisations</th>');
    expect(html).toContain("Page &lt;b&gt;A&lt;/b&gt; ; Page B");
    expect(strokes(html)).toBe(2);
  });
  it("repère hors fenêtre : rien n'est ajouté", () => {
    const html = render([{ date: "2026-04-01", label: "Loin" }]);
    expect(html).not.toContain("Réalisations");
    expect(strokes(html)).toBe(0);
  });
});

describe("EmptyState", () => {
  it("neutre : titre, aide et action, sans role=alert", () => {
    const html = renderToStaticMarkup(createElement(EmptyState, { title: "Aucun mot-clé", description: "Ajoutez-en un.", action: createElement("a", { href: "/x" }, "Ajouter") }));
    expect(html).toContain("Aucun mot-clé");
    expect(html).toContain("Ajoutez-en un.");
    expect(html).toContain(">Ajouter<");
    expect(html).not.toContain('role="alert"');
  });
  it("erreur : annoncé aux lecteurs d'écran", () => {
    expect(renderToStaticMarkup(createElement(EmptyState, { title: "Échec", tone: "error" }))).toContain('role="alert"');
  });
});
