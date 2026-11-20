import { describe, expect, it } from "vitest";
import { diagnoseSources, type CompetitionSignal } from "./diagnostic-sources";
import type { IndexationCoverageRow } from "./indexation-coverage";
const now = new Date("2026-11-20T12:00:00Z");
const before = {
  clicks: 100,
  impressions: 1000,
  ctr: 0.1,
  position: 5,
  sessions: 100,
  conversions: 10,
};
const stable = { ...before, impressions: 500, clicks: 50 };
const healthy: IndexationCoverageRow = {
  url: "https://example.com/",
  path: "/",
  indexedVerdict: "PASS",
  indexedCrawlAt: "2026-11-18T00:00:00Z",
  inspectionAt: "2026-11-19T00:00:00Z",
  botLastAt: "2026-11-19T01:00:00Z",
  botCount: 2,
  auditStatus: 200,
  auditAt: "2026-11-19T02:00:00Z",
  auditNoindex: false,
  signals: [],
  limitations: [],
};
const serp: CompetitionSignal = {
  ref: "1:2",
  observedAt: new Date("2026-11-19"),
  previousAt: new Date("2026-11-12"),
  ownBefore: 5,
  ownAfter: 5,
  overtakingDomains: [],
  serpChanged: false,
};
describe("multi-source diagnosis", () => {
  it("uses a fresh excluded indexed snapshot to distinguish an indexation hypothesis", () => {
    const result = diagnoseSources({
      before,
      after: stable,
      coverage: [{ ...healthy, indexedVerdict: "FAIL" }],
      competition: [serp],
      now,
      pagePath: "/",
    });
    expect(result.hypotheses).toEqual(["INDEXATION"]);
    expect(result.causalAttribution).toBe(false);
    expect(
      result.evidence.some((e) => e.source === "VERIFIED_GOOGLEBOT" && e.fresh),
    ).toBe(true);
  });
  it("does not call absent or stale indexation data a confirmed demand drop", () => {
    const result = diagnoseSources({
      before,
      after: stable,
      coverage: [
        {
          ...healthy,
          inspectionAt: "2026-10-01",
          auditAt: null,
          botLastAt: null,
        },
      ],
      competition: [],
      now,
      pagePath: "/",
    });
    expect(result.hypotheses).toEqual(["DEMAND_OR_INDEXATION"]);
    expect(result.missing).toContain("FRESH_INDEXED_SNAPSHOT");
  });
  it("separates demand from indexation only with current corroborating signals", () => {
    expect(
      diagnoseSources({
        before,
        after: stable,
        coverage: [healthy],
        competition: [serp],
        now,
        pagePath: "/",
      }).hypotheses,
    ).toEqual(["DEMAND"]);
  });
  it("distinguishes competition, CTR layout and conversion, retaining multiple hypotheses", () => {
    const result = diagnoseSources({
      before,
      after: { ...before, position: 9, ctr: 0.04, conversions: 2 },
      coverage: [healthy],
      competition: [
        { ...serp, ownAfter: 9, overtakingDomains: ["competitor.example"] },
      ],
      now,
      pagePath: "/",
    });
    expect(result.hypotheses).toEqual(["COMPETITION", "CTR", "CONVERSION"]);
    expect(result.status).toBe("MULTIPLE_HYPOTHESES");
    expect(
      diagnoseSources({
        before,
        after: { ...before, ctr: 0.04 },
        coverage: [healthy],
        competition: [{ ...serp, serpChanged: true }],
        now,
        pagePath: "/",
      }).hypotheses,
    ).toEqual(["CTR_SERP_LAYOUT"]);
  });
  it("does not use an inspection for a different page and reports unknown without a change", () => {
    const result = diagnoseSources({
      before,
      after: before,
      coverage: [healthy],
      competition: [],
      now,
      pagePath: "/new",
    });
    expect(result.status).toBe("UNKNOWN");
    expect(result.evidence).toEqual([]);
    expect(result.confidence).toBe(0);
  });
});
