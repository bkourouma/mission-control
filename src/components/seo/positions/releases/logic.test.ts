import { describe, expect, it, vi } from "vitest";
import { NOT_CONNECTED_MESSAGE } from "@/components/seo/rank/plain-message";
import { DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import type { OnDemandRequestBody, OnDemandResponse } from "@/lib/seo/rank-releve-types";
import type { ReleasePoint } from "@/lib/seo/releases/types";
import { confirmRefresh, horizonStatusLabel, outcomeNotice, quoteRefresh, refreshErrorMessage, variationLabel } from "./logic";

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

describe("messages du serveur affichés", () => {
  const raw = new DataForSeoNotConfiguredError().message;
  const mobile = `${RANK_DEVICE_LABELS.mobile} : `;

  it("ne cite aucun réglage (erreur ou réponse du serveur)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const body: OnDemandRequestBody = { keywordIds: ["k1"], device: "mobile" };
    const texts = [
      refreshErrorMessage(new Error(raw)),
      outcomeNotice({ device: "mobile", response: null, error: new Error(raw) }).text,
      outcomeNotice({ device: "mobile", response: { ...response(body, []), launched: false, message: raw }, error: null }).text,
    ];
    warn.mockRestore();
    expect(texts).toEqual([NOT_CONNECTED_MESSAGE, mobile + NOT_CONNECTED_MESSAGE, mobile + NOT_CONNECTED_MESSAGE]);
    for (const text of texts) expect(text).not.toMatch(/DATAFORSEO|DataForSEO|\.env/);
  });

  it("garde les textes de réussite et de repli", () => {
    const sent = response({ keywordIds: ["k1"], device: "mobile" }, ["k1"]);
    expect(outcomeNotice({ device: "mobile", response: sent, error: null })).toEqual({ ok: true, text: `${mobile}relevé lancé.` });
    expect(outcomeNotice({ device: "mobile", response: { ...sent, message: "Relevé lancé pour 1 mot-clé." }, error: null }).text).toBe(`${mobile}Relevé lancé pour 1 mot-clé.`);
    expect(outcomeNotice({ device: "mobile", response: { ...sent, launched: false }, error: null })).toEqual({ ok: false, text: `${mobile}aucun relevé n'a été lancé.` });
  });
});
