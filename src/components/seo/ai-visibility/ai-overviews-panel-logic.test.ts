import { describe, expect, it } from "vitest";
import type { OverviewKeywordRow } from "@/lib/seo/ai-visibility/ai-overviews-logic";
import { competitorsLabel, devicesLabel, filterRows, otherDomainsLabel, summarySentence, weeksToSeries } from "./ai-overviews-panel-logic";

const row = (o: Partial<OverviewKeywordRow>): OverviewKeywordRow => ({
  keywordId: "a", query: "a", devices: ["desktop"], weekStart: "2026-11-30", siteCited: false, competitors: [], competitorsKnown: true, otherDomains: [], otherCount: 0, ...o,
});

describe("panneau AI Overviews", () => {
  it("filtre", () => {
    const rows = [row({ keywordId: "1", siteCited: true }), row({ keywordId: "2" })];
    expect(filterRows(rows, "all")).toHaveLength(2);
    expect(filterRows(rows, "cited").map((r) => r.keywordId)).toEqual(["1"]);
    expect(filterRows(rows, "not_cited").map((r) => r.keywordId)).toEqual(["2"]);
  });
  it("libellés", () => {
    expect(devicesLabel(["desktop", "mobile"])).toBe("Ordinateur et Mobile");
    expect(competitorsLabel(row({ competitorsKnown: false }))).toBe("Inconnu (relevé ancien)");
    expect(competitorsLabel(row({}))).toBe("Aucun");
    expect(competitorsLabel(row({ competitors: ["a.com", "b.com"] }))).toBe("a.com, b.com");
    expect(otherDomainsLabel(row({ otherDomains: ["x.com"], otherCount: 3 }))).toBe("x.com et 2 autres");
  });
  it("phrase et courbes", () => {
    expect(summarySentence({ keywordsRead: 0, withOverview: 0, siteCited: 0, latestWeek: null })).toMatch(/Aucun mot-clé relevé/);
    expect(summarySentence({ keywordsRead: 4, withOverview: 2, siteCited: 0, latestWeek: "x" })).toContain("2 mots-clés sur 4");
    const s = weeksToSeries([{ weekStart: "2026-11-23", keywords: 3, withOverview: 2, siteCited: 1 }]);
    expect(s[1]?.points).toEqual([{ date: "2026-11-23", value: 1 }]);
  });
});
