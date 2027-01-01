import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import type { ReleveRun } from "@/lib/seo/rank-releve-types";
import { KeyFigures } from "./overview-screen";
import { RunView } from "./releve-now";

const week = (w: string, over: Partial<WeeklyIndicators> = {}) => ({ week: w, visibilityPct: 12.5, estimatedTraffic: 300, observedAveragePosition: 7.4, ...over }) as WeeklyIndicators;
const figures = (series: WeeklyIndicators[]) =>
  renderToStaticMarkup(createElement(KeyFigures, { view: { series, previousSeries: [], shareOfVoice: { available: false } as never } }));

describe("KeyFigures : chaque chiffre est daté", () => {
  it("semaine du dernier point connu", () => {
    const html = figures([week("2026-10-05"), week("2026-10-12")]);
    expect(html.split("Semaine du 12 oct.").length - 1).toBe(3);
  });
  it("dernière semaine non mesurée : la valeur garde la date de sa propre semaine", () => {
    const html = figures([week("2026-10-05"), week("2026-10-12", { visibilityPct: null as never, estimatedTraffic: null as never, observedAveragePosition: null })]);
    expect(html.split("Semaine du 5 oct.").length - 1).toBe(3);
    expect(html).not.toContain("12 oct.");
    expect(html).not.toContain("Dernière semaine");
  });
  it("aucune valeur : tiret sans date", () => {
    expect(figures([])).not.toContain("Semaine du");
  });
});

describe("RunView : message d'un relevé terminé", () => {
  it("le message est affiché, sans nom de fournisseur", () => {
    const run = {
      id: "r1", device: "mobile", status: "running", requestedAt: "2026-11-18T13:30:00Z", finishedAt: null, message: null,
      items: [{ keywordId: "k1", query: "agence web", state: "done", checkedAt: "2026-11-18T13:32:00Z", message: "Le relevé n'a pas pu être envoyé à DataForSEO." }],
    } as unknown as ReleveRun;
    const html = renderToStaticMarkup(createElement(RunView, { run }));
    expect(html).toContain("terminé le 18 nov. à 14:32 · Le relevé n&#x27;a pas pu être envoyé au service de relevé.");
    expect(html).not.toContain("DataForSEO");
  });
});
