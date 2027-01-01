import { describe, expect, it } from "vitest";
import { DATAFORSEO_LIVE_SERP_TIMEOUT_MS, DATAFORSEO_TIMEOUT_MS, estimateSerpTasksCost } from "./config";
import { toRankResults, type ParsedSerp } from "./serp-parse";
import { requestTimeoutMs } from "./transport";

describe("SERP : devis, délai et filtre d'URL", () => {
  it("la page de vérification ajoute une page de base par tâche", () => {
    expect(estimateSerpTasksCost(1, 10, { live: true })).toBe(0.004);
    expect(estimateSerpTasksCost(3, 10, { live: true })).toBe(0.012);
    expect(estimateSerpTasksCost(1, 100)).toBe(0.0066);
  });
  it("les SERP en direct ont un délai allongé", () => {
    expect(DATAFORSEO_LIVE_SERP_TIMEOUT_MS).toBe(90_000);
    expect(requestTimeoutMs("/serp/google/organic/live/advanced")).toBe(DATAFORSEO_LIVE_SERP_TIMEOUT_MS);
    expect(requestTimeoutMs("/serp/google/organic/task_post")).toBe(DATAFORSEO_TIMEOUT_MS);
    expect(requestTimeoutMs("/dataforseo_labs/google/keyword_overview/live")).toBe(DATAFORSEO_TIMEOUT_MS);
  });
  it("seules les redirections Google /goto et /url sont effacées", () => {
    const urls = [
      "https://sites.google.com/view/atelier",
      "https://www.google.com/goto?url=CAES",
      "https://www.google.ci/url?q=x",
      "https://support.google.com/websearch/answer/1",
    ];
    const parsed = { organic: urls.map((url, i) => ({ rank: i + 1, domain: "d.test", url })) } as unknown as ParsedSerp;
    expect(toRankResults(parsed).map((r) => r[2] ?? null)).toEqual([urls[0], null, null, urls[3]]);
  });
});
