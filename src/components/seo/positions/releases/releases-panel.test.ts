import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CORRELATION_NOTICE } from "@/lib/seo/annotations/types";
import type { ReleaseCheckupView, ReleaseHorizonView, ReleasePoint } from "@/lib/seo/releases/types";
import { ReleasesPanel } from "./index";
import { RefreshQuoteView } from "./refresh-keywords";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

const point = (position: number | null, suspect = false): ReleasePoint => ({ checkedAt: "2026-11-02T09:00:00.000Z", position, url: null, suspect });
const horizon = (days: 7 | 28, over: Partial<ReleaseHorizonView> = {}): ReleaseHorizonView => ({ days, status: "PENDING", dueAt: "2999-01-08T00:00:00.000Z", evaluatedAt: null, gsc: null, ...over });
const release = (over: Partial<ReleaseCheckupView> = {}): ReleaseCheckupView => ({
  id: "r1",
  title: "Nouvelle page tarifs",
  repo: "o/site",
  prNumber: 4,
  prUrl: "https://github.com/o/site/pull/4",
  pages: ["/tarifs"],
  releasedAt: "2026-11-03T10:00:00.000Z",
  horizons: { 7: horizon(7), 28: horizon(28) },
  rows: [{ keywordId: "k1", query: "logiciel syndic", device: "desktop", before: point(8), after: { 7: null, 28: null }, removed: false }],
  refreshableKeywordIds: ["k1"],
  cancelled: false,
  ...over,
});
const render = (releases: ReleaseCheckupView[], readOnly = false) => renderToStaticMarkup(createElement(ReleasesPanel, { siteId: "s1", releases, readOnly }));

describe("ReleasesPanel", () => {
  it("état vide avec la mention non causale", () => {
    const html = render([]);
    expect(html).toContain("Aucune mise en ligne suivie pour l&#x27;instant");
    expect(html).toContain(CORRELATION_NOTICE);
  });
  it("en attente : date d'échéance, lien PR sûr et bouton payant", () => {
    const html = render([release()]);
    expect(html).toContain("en attente (à partir du");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Actualiser ces mots-clés (payant)");
    // Téléphone : lignes en blocs, colonnes nommées dans les cellules, défilement seulement à partir de sm.
    expect(html).toContain("grid-cols-3");
    expect(html).toContain("sm:hidden");
    expect(html).toContain("sm:overflow-x-auto");
    expect(html).not.toContain(" overflow-x-auto");
    expect(html).toContain("Ce qui a marché");
    expect(html).not.toContain("Confirmer la dépense");
  });
  it("mise en ligne annulée : dite annulée, sans état d'échéance", () => {
    const html = render([release({ cancelled: true, refreshableKeywordIds: [] })]);
    expect(html).toContain("Mise en ligne annulée");
    expect(html).not.toContain("en attente (à partir du");
    expect(html).not.toContain("Actualiser ces mots-clés");
  });
  it("données insuffisantes : le motif « sans référence » n'est dit que si aucune ligne n'en a", () => {
    const insufficient = { 7: horizon(7, { status: "INSUFFICIENT" }), 28: horizon(28) };
    const row = release().rows[0]!;
    const motif = "aucune position de référence avant la mise en ligne";
    expect(render([release({ horizons: insufficient })])).not.toContain(motif);
    expect(render([release({ horizons: insufficient, rows: [{ ...row, before: null }] })])).toContain(motif);
  });
  it("données insuffisantes", () => {
    const html = render([release({ horizons: { 7: horizon(7, { status: "INSUFFICIENT" }), 28: horizon(28) } })]);
    expect(html).toContain("données insuffisantes");
  });
  it("avant / après par appareil, hors top 100, à confirmer, retiré, Search Console partielle", () => {
    const window = { from: "2026-10-27", to: "2026-11-02", daysWithData: 5, clicks: 3, impressions: 120, position: 11.4 };
    const html = render([
      release({
        horizons: { 7: horizon(7, { status: "DONE", gsc: { before: window, after: { ...window, daysWithData: 7 } } }), 28: horizon(28) },
        rows: [
          { keywordId: "k1", query: "logiciel syndic", device: "desktop", before: point(8), after: { 7: point(5), 28: null }, removed: false },
          { keywordId: "k1", query: "logiciel syndic", device: "mobile", before: point(null), after: { 7: point(40, true), 28: null }, removed: true },
        ],
      }),
    ]);
    for (const text of ["Ordinateur", "Mobile", "+3 places", "hors top 100", "(à confirmer)", "retiré du suivi", "données partielles", "5 jours avec données sur 7", CORRELATION_NOTICE]) expect(html).toContain(text);
  });
  it("lecture seule ou aucun mot-clé actualisable : pas de bouton", () => {
    expect(render([release()], true)).not.toContain("(payant)");
    expect(render([release({ refreshableKeywordIds: [] })])).not.toContain("(payant)");
  });
  it("replie au-delà de trois mises en ligne", () => {
    const html = render([1, 2, 3, 4, 5].map((n) => release({ id: `r${n}` })));
    expect(html).toContain("Mises en ligne plus anciennes (2)");
  });
});

describe("RefreshQuoteView", () => {
  const budget = { month: "2026-11", spentUsd: 1, capUsd: 50, remainingUsd: 49, paused: false };
  const response = { dryRun: true, launched: false, runId: null, unitCostUsd: 0.007, estimatedUsd: 0.007, budget, accepted: [{ keywordId: "k1", query: "a" }], refused: [], message: "" };
  const quote = { keywordIds: ["k1"], omitted: 2, devices: [{ device: "desktop" as const, response }], estimatedUsd: 0.007, remainingUsd: 49, accepted: 1, overBudget: false };
  const view = (q: typeof quote) => renderToStaticMarkup(createElement(RefreshQuoteView, { quote: q, sending: false, onConfirm: () => {}, onCancel: () => {} }));
  it("affiche coût, budget, limite et confirmation explicite", () => {
    const html = view(quote);
    for (const text of ["Confirmer la dépense (0,007", "budget restant 49,00", "2 restent de côté", "Annuler"]) expect(html).toContain(text);
  });
  it("rien d'accepté : pas de confirmation", () => {
    expect(view({ ...quote, accepted: 0, estimatedUsd: 0 })).not.toContain("Confirmer la dépense");
  });
});
