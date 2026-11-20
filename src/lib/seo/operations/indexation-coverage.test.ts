import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import {
  buildIndexationCoverage,
  type IndexationCoverageInput,
} from "./indexation-coverage";

const now = new Date("2026-11-20T12:00:00Z");
const at = new Date("2026-11-19T10:00:00Z");
const inspection = (url: string, verdict = "PASS", finishedAt = at) => ({
  finishedAt,
  result: JSON.stringify({
    version: "GOOGLE_INDEXED_SNAPSHOT",
    url,
    verdict,
    lastCrawlTime: "2026-11-18T10:00:00Z",
  }),
});
const robot = (path: string, count = 1, lastAt = at) => ({
  path,
  count,
  lastAt,
  bot: "GOOGLEBOT_VERIFIED",
});
const page = (
  url: string,
  robotsMeta: string | null = null,
  statusCode: number | null = 200,
) => ({ url, robotsMeta, statusCode, xRobotsTag: null });
const base = (
  extra: Partial<IndexationCoverageInput> = {},
): IndexationCoverageInput => ({
  domain: "site.example",
  now,
  inspections: [],
  robots: [],
  audit: null,
  ...extra,
});

describe("observed index, verified crawl and audit coverage", () => {
  it("joins the same site's path across URL variants and sums actual verified bot observations", () => {
    const result = buildIndexationCoverage(
      base({
        inspections: [
          inspection("https://www.site.example/article?utm_source=a"),
        ],
        robots: [robot("/article", 2), robot("/article", 3)],
        audit: { finishedAt: at, pages: [page("http://site.example/article")] },
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      path: "/article",
      indexedVerdict: "PASS",
      indexedCrawlAt: "2026-11-18T10:00:00.000Z",
      inspectionAt: at.toISOString(),
      botCount: 5,
      botLastAt: at.toISOString(),
      auditStatus: 200,
      auditNoindex: false,
    });
    expect(result[0].limitations.join(" ")).toContain("paramètres");
  });
  it("keeps the latest indexed snapshot per URL and identifies an observed crawl with an excluded snapshot", () => {
    const result = buildIndexationCoverage(
      base({
        inspections: [
          inspection("/article", "PASS", new Date("2026-11-18")),
          inspection("/article", "NEUTRAL", at),
        ],
        robots: [robot("/article")],
      }),
    );
    expect(result[0].indexedVerdict).toBe("NEUTRAL");
    expect(result[0].signals).toContain(
      "BOT_OBSERVED_WITH_NON_INDEXED_SNAPSHOT",
    );
    expect(result[0].limitations.join(" ")).toContain("cause");
  });
  it("does not infer missing crawl activity from missing transmitted logs", () => {
    const result = buildIndexationCoverage(
      base({ audit: { finishedAt: at, pages: [page("/article")] } }),
    );
    expect(result[0]).toMatchObject({
      indexedVerdict: null,
      botCount: 0,
      botLastAt: null,
    });
    expect(result[0].signals).toContain("INSPECTION_MISSING");
    expect(result[0].limitations.join(" ")).toContain(
      "ne prouve pas l’absence",
    );
  });
  it("exposes freshness without treating stale inspections as a current exclusion signal", () => {
    const old = new Date("2026-10-01");
    const result = buildIndexationCoverage(
      base({
        inspections: [inspection("/article", "FAIL", old)],
        robots: [robot("/article")],
        audit: { finishedAt: old, pages: [page("/article")] },
      }),
    );
    expect(result[0].signals).toContain("INSPECTION_STALE");
    expect(result[0].signals).toContain("AUDIT_STALE");
    expect(result[0].auditAt).toBe(old.toISOString());
    expect(result[0].signals).not.toContain(
      "BOT_OBSERVED_WITH_NON_INDEXED_SNAPSHOT",
    );
  });
  it("retains contradictions as dated observations, including noindex and HTTP errors", () => {
    const result = buildIndexationCoverage(
      base({
        inspections: [inspection("/article")],
        audit: { finishedAt: at, pages: [page("/article", "noindex", 503)] },
      }),
    );
    expect(result[0].auditNoindex).toBe(true);
    expect(result[0].signals).toEqual(
      expect.arrayContaining([
        "AUDIT_NOINDEX_OBSERVED",
        "AUDIT_HTTP_ERROR",
        "INDEXED_SNAPSHOT_AND_AUDIT_NOINDEX_DIFFER",
      ]),
    );
  });
  it("excludes foreign URLs, unverified robots and malformed snapshots and bounds the output", () => {
    const result = buildIndexationCoverage(
      base({
        inspections: [
          inspection("https://other.example/"),
          { result: "malformed", finishedAt: at },
          {
            result: JSON.stringify({
              version: "LIVE",
              url: "/live",
              verdict: "PASS",
            }),
            finishedAt: at,
          },
        ],
        robots: [
          robot("/old", 5, new Date("2026-09-01")),
          { ...robot("/spoof"), bot: "CLAIMED_GOOGLEBOT" },
        ],
        audit: {
          finishedAt: at,
          pages: Array.from({ length: 40 }, (_, index) =>
            page(`/page-${index}`),
          ),
        },
      }),
    );
    expect(result).toHaveLength(30);
    expect(
      result.some(
        (row) =>
          row.path === "/live" || row.path === "/spoof" || row.path === "/old",
      ),
    ).toBe(false);
  });
});
