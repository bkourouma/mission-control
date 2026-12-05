import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CompetitorHistory } from "@/lib/seo/competitors-history";
import { AUTO_OFF_NOTE, CompetitorHistoryView } from "./history-view";

const empty: CompetitorHistory = { site: { id: "s", domain: "site.com" }, domains: [], hasAny: false };
const html = (autoRefresh?: boolean) =>
  renderToStaticMarkup(createElement(CompetitorHistoryView, { siteId: "s", history: empty, ...(autoRefresh === undefined ? {} : { autoRefresh }) })).replace(/&#x27;/g, "'");

describe("CompetitorHistoryView : relevé mensuel automatique", () => {
  it("désactivé (par défaut) : ne promet plus de relevé mensuel automatique et le dit", () => {
    for (const h of [html(), html(false)]) {
      expect(h).toContain("Un point est ajouté à chaque consultation de la vue d'un domaine (votre site ou un concurrent). Le relevé mensuel automatique, qui couvrirait votre site et ses concurrents, est désactivé (il est payant : 1 $ au plus par passage).");
      expect(h).not.toContain("une fois par mois automatiquement");
    }
    expect(AUTO_OFF_NOTE).toContain("désactivé");
  });
  it("activé : texte actuel, sans la mention de désactivation", () => {
    const h = html(true);
    expect(h).toContain("et une fois par mois automatiquement");
    expect(h).not.toContain("est désactivé");
  });
  it("domaine sans relevé : annonce le relevé mensuel (site compris) seulement s'il est activé", () => {
    const withEmpty = (auto: boolean) =>
      renderToStaticMarkup(
        createElement(CompetitorHistoryView, {
          siteId: "s",
          autoRefresh: auto,
          history: { site: { id: "s", domain: "site.com" }, hasAny: true, domains: [{ domain: "site.com", isSite: true, points: [], hasTrend: false }] } as unknown as CompetitorHistory,
        }),
      ).replace(/&#x27;/g, "'");
    expect(withEmpty(true)).toContain("prochain relevé mensuel, qui couvre votre site et ses concurrents");
    expect(withEmpty(false)).not.toContain("relevé mensuel, qui couvre");
  });
});

describe("CompetitorHistoryView : courbes mensuelles", () => {
  it("les courbes disent « par mois », jamais « par jour » (un relevé par mois)", () => {
    const pt = (month: string, v: number) => ({ month, organicTraffic: v, keywordsCount: v, top3: 1, top10: 2, authority: 20, referringDomains: 5 });
    const points = [pt("2026-10", 100), pt("2026-11", 120)];
    const history = { site: { id: "s", domain: "site.com" }, hasAny: true, domains: [{ domain: "site.com", isSite: true, points, hasTrend: true }] } as unknown as CompetitorHistory;
    const h = renderToStaticMarkup(createElement(CompetitorHistoryView, { siteId: "s", history }));
    expect(h).toContain("par mois");
    expect(h).not.toContain("par jour");
  });
});
