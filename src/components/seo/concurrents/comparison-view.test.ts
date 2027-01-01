import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ComparisonReport, ComparisonRow, CompetitorsContext, DomainMetrics } from "@/lib/seo/competitors-types";
import { RANKED_AVERAGE_DEFINITION } from "@/lib/seo/rank-metrics-average";
import { ComparisonView } from "./comparison-view";

const norm = (s: string) => s.replace(/[  ]/g, " ");

const metrics = (o: Partial<DomainMetrics> = {}): DomainMetrics => ({ visibilityPct: 8.2, averagePosition: 7.2, estimatedTraffic: 120, top3: 1, top10: 3, ranked: 3, keywords: 5, ...o });
const row = (current: DomainMetrics | null, previous: DomainMetrics | null): ComparisonRow => ({ domain: "site.com", name: null, isSite: true, current, previous, occupiedFeatures: 0 });
const report = (r: ComparisonRow): ComparisonReport => ({
  device: "mobile", weeks: ["2026-11-09", "2026-11-16"], latestWeek: "2026-11-16", previousWeek: "2026-11-09", keywordCount: 5, volumeWeighted: true,
  keywordsWithVolume: 5, rows: [r], series: [], serpFeatures: [],
});
const context = { site: { id: "s", domain: "site.com" }, competitors: [{ domain: "x.com" }] } as unknown as CompetitorsContext;
const html = (r: ComparisonRow) => norm(renderToStaticMarkup(createElement(ComparisonView, { siteId: "s", context, report: report(r) })));

describe("ComparisonView : périmètre des indicateurs", () => {
  it("dit le périmètre et renvoie vers Positions", () => {
    const h = html(row(metrics(), metrics()));
    expect(h).toContain("Ces chiffres portent sur tous les lieux suivis et sur le volume de recherche seul");
    expect(h).toContain("Search Console");
    expect(h).toContain('href="/seo/s/positions/vue-ensemble"');
  });
});

describe("ComparisonView : pas de la courbe de visibilité", () => {
  it("points hebdomadaires : « par semaine », jamais « par jour »", () => {
    const base = report(row(metrics(), metrics()));
    const withSeries = {
      ...base,
      series: [{ domain: "site.com", isSite: true, points: [{ week: "2026-11-09", value: 8 }, { week: "2026-11-16", value: 9 }] }],
    } as unknown as ComparisonReport;
    const h = norm(renderToStaticMarkup(createElement(ComparisonView, { siteId: "s", context, report: withSeries })));
    expect(h).toContain("par semaine");
    expect(h).not.toContain("par jour");
  });
});

describe("ComparisonView : position moyenne", () => {
  it("définition unique (classés seulement) et base « N classés sur M » ; plus de « compte pour 100 »", () => {
    const h = html(row(metrics(), metrics({ averagePosition: 8 })));
    expect(h).toContain("3 classés sur 5");
    expect(h).toContain("Moyenne des positions des seuls mots-clés classés");
    expect(h).not.toContain("compte pour 100");
    expect(RANKED_AVERAGE_DEFINITION).toContain("Hors top 100");
  });
  it("amélioration (7,2 contre 8,0) : +0,8 place gagnée, « en hausse », jamais « en baisse »", () => {
    const h = html(row(metrics(), metrics({ averagePosition: 8 })));
    expect(h).toContain("+0,8 place");
    expect(h).toContain("en hausse de 0,8 place");
    expect(h).not.toContain("en baisse de 0,8");
  });
  it("dégradation (9,0 contre 8,0) : −1,0 place, « en baisse »", () => {
    const h = html(row(metrics({ averagePosition: 9 }), metrics({ averagePosition: 8 })));
    expect(h).toContain("−1,0 place");
    expect(h).toContain("en baisse de 1,0 place");
  });
  it("aucun mot-clé classé : « — » et « aucun classé sur 5 », jamais 100", () => {
    const h = html(row(metrics({ averagePosition: null, ranked: 0 }), metrics({ averagePosition: 8 })));
    expect(h).toContain("aucun classé sur 5");
    expect(h).not.toContain("100,0");
    expect(h).toContain(`tabular-nums">—</p>`);
  });
});

describe("ComparisonView : semaine entièrement non mesurée", () => {
  it("pas de note sur d'anciens relevés", () => {
    const competitor = { ...row(null, null), domain: "x.com", isSite: false, occupiedFeatures: null };
    const base = report(row(null, null));
    const h = norm(renderToStaticMarkup(createElement(ComparisonView, { siteId: "s", context, report: { ...base, keywordCount: 0, excludedCount: 2, rows: [...base.rows, competitor] } })));
    expect(h).toContain("aucun mot-clé mesuré cette semaine");
    expect(h).not.toContain("avant l&#x27;enregistrement des occupants");
    expect(h).not.toContain("avant l'enregistrement des occupants");
  });
});
