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
      expect(h).toContain("Un point est ajouté à chaque analyse d'un concurrent. Le relevé mensuel automatique est désactivé (il est payant : 1 $ au plus par passage).");
      expect(h).not.toContain("une fois par mois automatiquement");
    }
    expect(AUTO_OFF_NOTE).toContain("désactivé");
  });
  it("activé : texte actuel, sans la mention de désactivation", () => {
    const h = html(true);
    expect(h).toContain("et une fois par mois automatiquement");
    expect(h).not.toContain("est désactivé");
  });
});
