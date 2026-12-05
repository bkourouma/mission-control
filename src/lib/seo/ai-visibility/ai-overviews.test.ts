import { describe, expect, it } from "vitest";
import { buildAiOverviews, windowStart, type OverviewCheck } from "./ai-overviews-logic";

const chk = (o: Partial<OverviewCheck> & { keywordId: string }): OverviewCheck => ({
  query: o.keywordId,
  device: "desktop",
  weekStart: "2026-11-30",
  features: ["ai_overview"],
  ownFeatures: [],
  featureHolders: {},
  ...o,
});
const base = { siteDomain: "exemple.com", competitorDomains: ["rival.com", "www.autre.org"] };

describe("buildAiOverviews", () => {
  it("vide : aucun relevé", () => {
    const r = buildAiOverviews({ checks: [], ...base });
    expect(r.summary).toEqual({ keywordsRead: 0, withOverview: 0, siteCited: 0, latestWeek: null });
    expect(r.keywords).toEqual([]);
    expect(r.series).toEqual([]);
  });

  it("relevés sans AI Overview : mots-clés relevés mais aucune ligne", () => {
    const r = buildAiOverviews({ checks: [chk({ keywordId: "a", features: ["featured_snippet"] })], ...base });
    expect(r.summary).toMatchObject({ keywordsRead: 1, withOverview: 0, siteCited: 0 });
    expect(r.series).toEqual([{ weekStart: "2026-11-30", keywords: 1, withOverview: 0, siteCited: 0 }]);
  });

  it("dernière semaine par mot-clé, appareils confondus, concurrents et autres domaines", () => {
    const r = buildAiOverviews({
      checks: [
        chk({ keywordId: "a", weekStart: "2026-11-23", features: [] }),
        chk({ keywordId: "a", device: "desktop", featureHolders: { ai_overview: ["rival.com", "x.com"] } }),
        chk({ keywordId: "a", device: "mobile", ownFeatures: ["ai_overview"], featureHolders: { ai_overview: ["blog.autre.org", "Y.com", "x.com"] } }),
        chk({ keywordId: "b", features: ["people_also_ask"] }),
      ],
      ...base,
    });
    expect(r.keywords).toHaveLength(1);
    expect(r.keywords[0]).toMatchObject({
      keywordId: "a",
      devices: ["desktop", "mobile"],
      weekStart: "2026-11-30",
      siteCited: true,
      competitors: ["rival.com", "autre.org"],
      competitorsKnown: true,
      otherDomains: ["x.com", "y.com"],
      otherCount: 2,
    });
    expect(r.summary).toEqual({ keywordsRead: 2, withOverview: 1, siteCited: 1, latestWeek: "2026-11-30" });
    expect(r.series).toEqual([
      { weekStart: "2026-11-23", keywords: 1, withOverview: 0, siteCited: 0 },
      { weekStart: "2026-11-30", keywords: 2, withOverview: 1, siteCited: 1 },
    ]);
  });

  it("site cité par le domaine dans les occupants (sous-domaine accepté, pas de faux positif)", () => {
    const r = buildAiOverviews({
      checks: [
        chk({ keywordId: "a", featureHolders: { ai_overview: ["blog.exemple.com"] } }),
        chk({ keywordId: "b", featureHolders: { ai_overview: ["autreexemple.com"] } }),
      ],
      ...base,
    });
    expect(r.keywords.find((k) => k.keywordId === "a")).toMatchObject({ siteCited: true, otherCount: 0 });
    expect(r.keywords.find((k) => k.keywordId === "b")).toMatchObject({ siteCited: false, otherDomains: ["autreexemple.com"] });
  });

  it("ancien format (occupants {}) : site cité par ownFeatures, concurrents inconnus", () => {
    const r = buildAiOverviews({ checks: [chk({ keywordId: "a", ownFeatures: ["ai_overview"] }), chk({ keywordId: "b" })], ...base });
    expect(r.keywords[0]).toMatchObject({ keywordId: "a", siteCited: true, competitors: [], competitorsKnown: false, otherCount: 0 });
    expect(r.keywords[1]).toMatchObject({ keywordId: "b", siteCited: false, competitorsKnown: false });
  });

  it("occupants connus mais aucun concurrent : « aucun » (connu)", () => {
    const r = buildAiOverviews({ checks: [chk({ keywordId: "a", featureHolders: { ai_overview: ["x.com"] } })], ...base });
    expect(r.keywords[0]).toMatchObject({ competitors: [], competitorsKnown: true });
  });

  it("borne les autres domaines à 5 et trie les mots-clés", () => {
    const many = ["a1.com", "a2.com", "a3.com", "a4.com", "a5.com", "a6.com", "a7.com"];
    const r = buildAiOverviews({ checks: [chk({ keywordId: "z", query: "zèbre", featureHolders: { ai_overview: many } }), chk({ keywordId: "y", query: "abeille" })], ...base });
    expect(r.keywords.map((k) => k.query)).toEqual(["abeille", "zèbre"]);
    expect(r.keywords[1]).toMatchObject({ otherDomains: many.slice(0, 5), otherCount: 7 });
  });

  it("ignore une semaine illisible et un appareil inconnu", () => {
    const r = buildAiOverviews({ checks: [chk({ keywordId: "a", weekStart: "bad" }), chk({ keywordId: "b", device: "tv" })], ...base });
    expect(r.summary.keywordsRead).toBe(1);
    expect(r.keywords[0]?.devices).toEqual([]);
  });
});

describe("windowStart", () => {
  it("26 semaines avant", () => {
    expect(windowStart(new Date("2026-12-05T10:00:00Z"))).toBe("2026-06-06");
  });
});
