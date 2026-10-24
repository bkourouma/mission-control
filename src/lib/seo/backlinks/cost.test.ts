import { describe, expect, it } from "vitest";
import { estimateBacklinksCost, roundUsd } from "@/lib/dataforseo/config";
import { backlinksTarget, buildDomainsQuote, buildSurveyQuote, formatUsd, surveyPlan } from "./cost";
import { HISTORY_MONTHS, SURVEY_CALL_IDS, SURVEY_CALL_LABELS, SURVEY_LIMITS } from "./types";

describe("surveyPlan", () => {
  it("suit l'ordre des appels et les limites", () => {
    expect(surveyPlan()).toEqual([
      { id: "summary", rows: 0 },
      { id: "domains", rows: SURVEY_LIMITS.domains },
      { id: "links", rows: SURVEY_LIMITS.links },
      { id: "anchors", rows: SURVEY_LIMITS.anchors },
      { id: "history", rows: 24 },
    ]);
    expect(surveyPlan().map((p) => p.id)).toEqual([...SURVEY_CALL_IDS]);
  });
});

describe("backlinksTarget", () => {
  it("normalise le domaine et ajoute les paramètres", () => {
    expect(backlinksTarget("summary", "https://WWW.Exemple.com/page")).toBe("exemple.com");
    expect(backlinksTarget("domains", "exemple.com")).toBe(`exemple.com|limit=${SURVEY_LIMITS.domains}`);
    expect(backlinksTarget("links", "exemple.com")).toBe(`exemple.com|limit=${SURVEY_LIMITS.links}`);
    expect(backlinksTarget("anchors", "exemple.com", { domains: 1, links: 2, anchors: 3 })).toBe("exemple.com|limit=3");
    expect(backlinksTarget("history", "exemple.com")).toBe(`exemple.com|months=${HISTORY_MONTHS}`);
  });
});

describe("buildSurveyQuote", () => {
  const total = roundUsd(surveyPlan().reduce((s, p) => s + estimateBacklinksCost(p.rows), 0));

  it("sans cache : tout est payable", () => {
    const q = buildSurveyQuote({ cachedAt: {}, remainingUsd: 50 });
    expect(q.lines).toHaveLength(5);
    expect(q.lines[0]).toMatchObject({ id: "summary", label: SURVEY_CALL_LABELS.summary, rows: 0, cached: false, cachedAt: null });
    expect(q.payableUsd).toBe(total);
    expect(q.allCached).toBe(false);
    expect(q.exceedsCap).toBe(false);
  });

  it("cache partiel : seules les lignes non servies sont comptées", () => {
    const at = new Date("2026-10-20T10:00:00Z");
    const q = buildSurveyQuote({ cachedAt: { summary: at, links: at, anchors: null }, remainingUsd: 50 });
    expect(q.lines.map((l) => l.cached)).toEqual([true, false, true, false, false]);
    expect(q.lines[0].cachedAt).toBe(at.toISOString());
    expect(q.payableUsd).toBe(roundUsd(estimateBacklinksCost(500) + estimateBacklinksCost(200) + estimateBacklinksCost(24)));
  });

  it("refresh : le cache est ignoré, la date reste indiquée", () => {
    const at = new Date("2026-10-20T10:00:00Z");
    const q = buildSurveyQuote({ cachedAt: { summary: at }, remainingUsd: 50, refresh: true });
    expect(q.lines[0].cached).toBe(false);
    expect(q.lines[0].cachedAt).toBe(at.toISOString());
    expect(q.payableUsd).toBe(total);
  });

  it("plafond dépassé", () => {
    const q = buildSurveyQuote({ cachedAt: {}, remainingUsd: total - 0.01 });
    expect(q.exceedsCap).toBe(true);
    expect(buildSurveyQuote({ cachedAt: {}, remainingUsd: total }).exceedsCap).toBe(false);
  });

  it("tout en cache : rien à payer", () => {
    const at = new Date();
    const q = buildSurveyQuote({
      cachedAt: { summary: at, domains: at, links: at, anchors: at, history: at },
      remainingUsd: 0,
    });
    expect(q.allCached).toBe(true);
    expect(q.payableUsd).toBe(0);
    expect(q.exceedsCap).toBe(false);
  });
});

describe("buildDomainsQuote", () => {
  it("une ligne par domaine", () => {
    const at = new Date("2026-10-20T00:00:00Z");
    const q = buildDomainsQuote({ domains: ["a.com", "b.com"], cachedAt: { "a.com": at, "b.com": null }, remainingUsd: 1 });
    expect(q.lines.map((l) => [l.id, l.label, l.rows, l.cached])).toEqual([
      ["a.com", "Résumé de a.com", 0, true],
      ["b.com", "Résumé de b.com", 0, false],
    ]);
    expect(q.payableUsd).toBe(estimateBacklinksCost(0));
    expect(q.allCached).toBe(false);
  });

  it("refresh et plafond", () => {
    const at = new Date();
    const q = buildDomainsQuote({ domains: ["a.com"], cachedAt: { "a.com": at }, remainingUsd: 0, refresh: true });
    expect(q.lines[0].cached).toBe(false);
    expect(q.exceedsCap).toBe(true);
  });
});

describe("formatUsd", () => {
  it("format français sans exposant", () => {
    expect(formatUsd(0.15)).toBe("0,15 $");
    expect(formatUsd(0)).toBe("0,00 $");
    expect(formatUsd(50)).toBe("50,00 $");
    expect(formatUsd(0.0125)).toBe("0,0125 $");
    expect(formatUsd(0.123)).toBe("0,123 $");
    expect(formatUsd(0.00000001)).toBe("0,00 $");
    expect(formatUsd(1e-7)).not.toMatch(/e/i);
  });
});
