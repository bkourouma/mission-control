import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  class VisibilityHttpError extends Error {
    constructor(
      public status: number,
      message: string,
      public code: string,
    ) {
      super(message);
    }
  }
  return { getQuote: vi.fn(), startRun: vi.fn(), VisibilityHttpError };
});
vi.mock("@/lib/seo/ai-visibility/service", () => ({ getQuote: m.getQuote, startRun: m.startRun, VisibilityHttpError: m.VisibilityHttpError }));

import { lanceurVisibiliteIa } from "./visibilite-ia";

const dto = (total = 0.4, block: { code: string; message: string } | null = null) => ({
  quote: { prompts: 10, models: ["a", "b"], calls: 20, perCallUsd: {}, totalUsd: total, remainingUsd: 5, unknownModels: [] },
  block,
});
const ctx = (maxCostUsd?: number) => ({ siteId: "s1", maxCostUsd, declencheur: "MANUEL" as const });

beforeEach(() => {
  vi.clearAllMocks();
  m.getQuote.mockResolvedValue(dto());
});

describe("lanceurVisibiliteIa.devis", () => {
  it("renvoie le total du devis", async () => {
    expect(await lanceurVisibiliteIa.devis("s1")).toEqual({ coutUsd: 0.4, detail: "10 invites × 2 modèles (20 appels)", disponible: true });
  });
  it("indisponible si le devis est bloqué", async () => {
    m.getQuote.mockResolvedValue(dto(0.4, { code: "no_prompts", message: "Ajoutez au moins une invite active avant de lancer un relevé." }));
    expect(await lanceurVisibiliteIa.devis("s1")).toMatchObject({ disponible: false, raison: "Ajoutez au moins une invite active avant de lancer un relevé." });
  });
});

describe("lanceurVisibiliteIa.lancer", () => {
  it("DEVIS_REQUIS sans plafond", async () => {
    await expect(lanceurVisibiliteIa.lancer(ctx())).rejects.toMatchObject({ code: "DEVIS_REQUIS" });
    expect(m.startRun).not.toHaveBeenCalled();
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY])("plafond invalide (%s) : PLAFOND, sans startRun", async (max) => {
    await expect(lanceurVisibiliteIa.lancer(ctx(max))).rejects.toMatchObject({ code: "PLAFOND" });
    expect(m.startRun).not.toHaveBeenCalled();
  });
  it("devis NaN : PLAFOND, sans startRun", async () => {
    m.getQuote.mockResolvedValue(dto(Number.NaN));
    await expect(lanceurVisibiliteIa.lancer(ctx(5))).rejects.toMatchObject({ code: "PLAFOND" });
    expect(m.startRun).not.toHaveBeenCalled();
  });
  it("PLAFOND si coût > max, sans startRun", async () => {
    await expect(lanceurVisibiliteIa.lancer(ctx(0.1))).rejects.toMatchObject({ code: "PLAFOND", devis: { coutUsd: 0.4 } });
    expect(m.startRun).not.toHaveBeenCalled();
  });
  it("PLAFOND si le plafond mensuel est atteint, sans startRun", async () => {
    m.getQuote.mockResolvedValue(dto(0.4, { code: "cap_reached", message: "plafond" }));
    await expect(lanceurVisibiliteIa.lancer(ctx(1))).rejects.toMatchObject({ code: "PLAFOND", devis: { coutUsd: 0.4 } });
    expect(m.startRun).not.toHaveBeenCalled();
  });
  it("INDISPONIBLE si bloqué (pas d'invite), sans startRun", async () => {
    m.getQuote.mockResolvedValue(dto(0, { code: "no_prompts", message: "Ajoutez une invite." }));
    await expect(lanceurVisibiliteIa.lancer(ctx(1))).rejects.toMatchObject({ code: "INDISPONIBLE" });
    expect(m.startRun).not.toHaveBeenCalled();
  });
  it("lance avec le plafond et renvoie le run", async () => {
    m.startRun.mockResolvedValue({ id: "run1" });
    const out = await lanceurVisibiliteIa.lancer(ctx(1));
    expect(m.startRun).toHaveBeenCalledWith("s1", { maxCostUsd: 1 });
    expect(out).toMatchObject({ statut: "EN_COURS", refId: "run1", costUsd: 0.4 });
  });

  it.each([
    ["run_running", "DEJA_EN_COURS"],
    ["site_archived", "INDISPONIBLE"],
    ["not_configured", "INDISPONIBLE"],
    ["no_prompts", "INDISPONIBLE"],
    ["no_models", "INDISPONIBLE"],
    ["cap_reached", "PLAFOND"],
    ["cost_changed", "PLAFOND"],
  ])("refus %s -> %s", async (code, attendu) => {
    m.startRun.mockRejectedValue(new m.VisibilityHttpError(409, "message", code));
    const p = lanceurVisibiliteIa.lancer(ctx(1));
    await expect(p).rejects.toMatchObject({ code: attendu });
    if (attendu === "PLAFOND") await expect(p).rejects.toMatchObject({ devis: { coutUsd: 0.4 } });
  });

  it("autre erreur : renvoyée telle quelle", async () => {
    m.startRun.mockRejectedValue(new Error("boom"));
    await expect(lanceurVisibiliteIa.lancer(ctx(1))).rejects.toThrow("boom");
  });
});
