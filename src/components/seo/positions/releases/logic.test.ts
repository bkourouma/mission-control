import { describe, expect, it, vi } from "vitest";
import type { OnDemandRequestBody, OnDemandResponse } from "@/lib/seo/rank-releve-types";
import type { ReleasePoint } from "@/lib/seo/releases/types";
import { confirmRefresh, horizonStatusLabel, quoteRefresh, variationLabel } from "./logic";

const point = (position: number | null, suspect = false): ReleasePoint => ({ checkedAt: "2026-11-02T09:00:00.000Z", position, url: null, suspect });

describe("variationLabel", () => {
  it("formule l'écart sans jugement", () => {
    expect(variationLabel(point(8), point(5))).toBe("+3 places");
    expect(variationLabel(point(5), point(6))).toBe("-1 place");
    expect(variationLabel(point(5), point(5))).toBe("stable");
    expect(variationLabel(point(null), point(40))).toBe("entrée dans le top 100");
    expect(variationLabel(point(40), point(null))).toBe("sortie du top 100");
    expect(variationLabel(point(null), point(null))).toBe("toujours hors top 100");
  });
  it("aucun écart sans référence ou avec un relevé à confirmer", () => {
    expect(variationLabel(null, point(5))).toBeNull();
    expect(variationLabel(point(5), null)).toBeNull();
    expect(variationLabel(point(5), point(2, true))).toBeNull();
  });
});

describe("horizonStatusLabel", () => {
  const now = new Date("2026-11-10T00:00:00Z");
  it("libelle chaque état", () => {
    expect(horizonStatusLabel({ status: "DONE", dueAt: "2026-11-09T00:00:00Z" }, now)).toBe("terminé");
    expect(horizonStatusLabel({ status: "INSUFFICIENT", dueAt: "2026-11-09T00:00:00Z" }, now)).toBe("données insuffisantes");
    expect(horizonStatusLabel({ status: "PENDING", dueAt: "2026-11-12T00:00:00Z" }, now)).toContain("en attente (à partir du jeudi 12 novembre 2026)");
    expect(horizonStatusLabel({ status: "PENDING", dueAt: "2026-11-09T00:00:00Z" }, now)).toContain("attendu depuis le");
  });
});

const response = (body: OnDemandRequestBody, acceptedIds: string[], remainingUsd = 49): OnDemandResponse => ({
  dryRun: !!body.dryRun,
  launched: !body.dryRun,
  runId: null,
  unitCostUsd: 0.007,
  estimatedUsd: acceptedIds.length * 0.007,
  budget: { month: "2026-11", spentUsd: 1, capUsd: 50, remainingUsd, paused: false },
  accepted: acceptedIds.map((keywordId) => ({ keywordId, query: keywordId })),
  refused: [],
  message: "",
});
const ids = Array.from({ length: 12 }, (_, i) => `k${i}`);

describe("devis puis confirmation", () => {
  it("le devis n'envoie que des dryRun, 10 mots-clés au plus, et additionne les coûts", async () => {
    const request = vi.fn(async (_s: string, body: OnDemandRequestBody) => response(body, body.keywordIds));
    const quote = await quoteRefresh("s1", ids, request);
    expect(request.mock.calls.map(([, b]) => [b.device, b.dryRun, b.keywordIds.length])).toEqual([
      ["desktop", true, 10],
      ["mobile", true, 10],
    ]);
    expect(quote.omitted).toBe(2);
    expect(quote.estimatedUsd).toBeCloseTo(0.14);
    expect(quote.overBudget).toBe(false);
  });
  it("signale un total supérieur au budget restant", async () => {
    const quote = await quoteRefresh("s1", ["k1"], async (_s, body) => response(body, ["k1"], 0.01));
    expect(quote.overBudget).toBe(true);
  });
  it("la confirmation n'envoie que les appareils et mots-clés acceptés", async () => {
    const request = vi.fn(async (_s: string, body: OnDemandRequestBody) => response(body, body.device === "mobile" ? ["k1"] : []));
    const quote = await quoteRefresh("s1", ["k1", "k2"], request);
    request.mockClear();
    await confirmRefresh("s1", quote, request);
    expect(request.mock.calls).toEqual([["s1", { keywordIds: ["k1"], device: "mobile", acceptedUsd: quote.devices[1]!.response.estimatedUsd }]]);
  });
  it("s'arrête à la première erreur", async () => {
    const quote = await quoteRefresh("s1", ["k1"], async (_s, body) => response(body, ["k1"]));
    const request = vi.fn(async () => {
      throw new Error("réseau");
    });
    const outcomes = await confirmRefresh("s1", quote, request);
    expect(request).toHaveBeenCalledTimes(1);
    expect(outcomes).toHaveLength(1);
  });
});
