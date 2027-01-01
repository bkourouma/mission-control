import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DiscoveryReport, VariationsReport } from "@/lib/seo/competitors-types";
import { RANK_METHOD_WARNING } from "@/lib/seo/rank-method";
import { DiscoveryView } from "./discovery-view";
import { parseConcurrentsParams } from "./params";
import { VariationsView } from "./variations-view";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/&#x27;/g, "'");

const discovery = (referenceWeek: string, latestWeek: string, excludedCount?: number): DiscoveryReport => ({
  device: "mobile", latestWeek, referenceWeek, windowDays: 7, depth: 100, keywordCount: 5, ...(excludedCount ? { excludedCount } : {}),
  mostPresent: [], newcomers: [], risers: [], hiddenGeneric: 0, trackedCount: 0, maxTracked: 5,
});
const variations = (referenceWeek: string, latestWeek: string, excludedCount?: number): VariationsReport => ({
  domain: "site.com", isSite: true, device: "mobile", latestWeek, referenceWeek, windowDays: 7, depth: 100,
  counts: { gained: 0, lost: 0, up: 0, down: 0, same: 0 }, comparedKeywords: 5, ...(excludedCount ? { excludedCount } : {}), rows: [],
});

const screens = {
  "Découverte": (ref: string, last: string, excluded?: number) =>
    html(createElement(DiscoveryView, { siteId: "s", state: parseConcurrentsParams({}), report: discovery(ref, last, excluded) })),
  Variations: (ref: string, last: string, excluded?: number) => html(createElement(VariationsView, { report: variations(ref, last, excluded) })),
};

describe.each(Object.entries(screens))("onglet %s", (_, screen) => {
  it("comparaison à cheval sur le 28/12 : note de rupture de méthode", () => {
    expect(screen("2026-12-21", "2026-12-28")).toContain(RANK_METHOD_WARNING);
  });

  it("deux semaines du même côté : pas de note", () => {
    expect(screen("2026-12-14", "2026-12-21")).not.toContain(RANK_METHOD_WARNING);
    expect(screen("2026-12-28", "2027-01-04")).not.toContain(RANK_METHOD_WARNING);
  });

  it("annonce le nombre de mots-clés non mesurés", () => {
    expect(screen("2026-12-21", "2026-12-28", 3)).toContain("3 non mesurés, exclus du calcul");
    expect(screen("2026-12-21", "2026-12-28")).not.toContain("non mesuré");
  });
});

describe("semaine entièrement non mesurée", () => {
  it("Découverte : dit pourquoi, sans « aucun domaine »", () => {
    const h = html(createElement(DiscoveryView, { siteId: "s", state: parseConcurrentsParams({}), report: { ...discovery("2026-12-21", "2026-12-28", 2), keywordCount: 0 } }));
    expect(h).toContain("Aucune position mesurée cette semaine");
    expect(h).not.toContain("Les plus présents");
  });

  it("Variations : dit pourquoi, sans compteurs à zéro", () => {
    const h = html(createElement(VariationsView, { report: { ...variations("2026-12-21", "2026-12-28", 2), comparedKeywords: 0 } }));
    expect(h).toContain("Aucun mot-clé mesuré aux deux dates");
    expect(h).not.toContain("Gagnés");
  });
});
