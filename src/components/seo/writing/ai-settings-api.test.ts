import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { AiSpendStatus } from "@/lib/seo/ai/types";
import { saveAiMonthlyCap, unwrapSpendStatus } from "./ai-settings-api";

const SPEND: AiSpendStatus = { month: "2026-10", spentUsd: 5, capUsd: 40, remainingUsd: 35, level: "ok", callCount: 3, byUsage: {} };

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

describe("saveAiMonthlyCap", () => {
  it("envoie un PATCH avec le plafond en dollars", async () => {
    const fn = stubFetch(200, { spend: SPEND });
    await saveAiMonthlyCap(40);
    const [url, init] = fn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/seo/ia/reglages");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ monthlyCapUsd: 40 });
  });
  it("déballe { spend }, { status } et un état nu", async () => {
    stubFetch(200, { spend: SPEND });
    expect(await saveAiMonthlyCap(40)).toEqual(SPEND);
    stubFetch(200, { status: SPEND });
    expect(await saveAiMonthlyCap(40)).toEqual(SPEND);
    stubFetch(200, SPEND);
    expect(await saveAiMonthlyCap(40)).toEqual(SPEND);
  });
  it("refuse une réponse inattendue", async () => {
    stubFetch(200, { ok: true });
    await expect(saveAiMonthlyCap(40)).rejects.toThrow("Réponse inattendue du serveur.");
    expect(() => unwrapSpendStatus(null)).toThrow("Réponse inattendue du serveur.");
  });
  it("propage le message d'erreur du serveur", async () => {
    stubFetch(400, { error: "Plafond invalide." });
    const err = await saveAiMonthlyCap(40).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).message).toBe("Plafond invalide.");
    expect((err as ApiError).status).toBe(400);
  });
});
