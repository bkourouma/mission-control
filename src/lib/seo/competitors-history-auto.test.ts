import { afterEach, describe, expect, it, vi } from "vitest";
import { isCompetitorHistoryAutoEnabled } from "./competitors-history";

afterEach(() => vi.unstubAllEnvs());

describe("isCompetitorHistoryAutoEnabled", () => {
  it("désactivé si la variable est absente", () => {
    vi.stubEnv("SEO_COMPETITOR_HISTORY_AUTO", undefined as unknown as string);
    delete process.env.SEO_COMPETITOR_HISTORY_AUTO;
    expect(isCompetitorHistoryAutoEnabled()).toBe(false);
  });
  it.each(["0", "true", "", "yes"])("désactivé pour « %s »", (v) => {
    vi.stubEnv("SEO_COMPETITOR_HISTORY_AUTO", v);
    expect(isCompetitorHistoryAutoEnabled()).toBe(false);
  });
  it("activé seulement pour « 1 », relu à chaque appel", () => {
    vi.stubEnv("SEO_COMPETITOR_HISTORY_AUTO", "1");
    expect(isCompetitorHistoryAutoEnabled()).toBe(true);
    vi.stubEnv("SEO_COMPETITOR_HISTORY_AUTO", "0");
    expect(isCompetitorHistoryAutoEnabled()).toBe(false);
  });
});
