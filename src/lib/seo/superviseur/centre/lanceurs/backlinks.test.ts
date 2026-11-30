import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => {
  class CodedHttpError extends Error {
    constructor(
      public status: number,
      message: string,
      public code: string,
    ) {
      super(message);
    }
  }
  return {
    CodedHttpError,
    runSurveyForSite: vi.fn(),
    surveyQuoteOf: vi.fn(),
    loadKeywordSite: vi.fn(),
    clientOf: vi.fn(),
    defaultBacklinksDeps: vi.fn(() => ({ deps: true })),
  };
});
vi.mock("@/lib/seo/backlinks/service", () => ({ runSurveyForSite: m.runSurveyForSite, surveyQuoteOf: m.surveyQuoteOf }));
vi.mock("@/lib/seo/backlinks/deps", () => ({ clientOf: m.clientOf, defaultBacklinksDeps: m.defaultBacklinksDeps }));
vi.mock("@/lib/seo/keywords-research/route-helpers", () => ({ loadKeywordSite: m.loadKeywordSite, CodedHttpError: m.CodedHttpError }));

import { HttpError } from "@/lib/http";
import { lanceurBacklinks } from "./backlinks";
import { RefusLanceur } from "./types";

const site = { id: "s1", name: "S", domain: "ex.com", archivedAt: null };
const quote = (over: Record<string, unknown> = {}) => ({
  quote: { lines: [], payableUsd: 0.5, remainingUsd: 10, exceedsCap: false, allCached: false, ...over },
  spend: {},
});
const ctx = (maxCostUsd?: number) => ({ siteId: "s1", maxCostUsd, declencheur: "MANUEL" as const });
const resultat = { snapshot: { id: "snap1", totalBacklinks: 120, referringDomains: 30 }, costUsd: 0.45 };

beforeEach(() => {
  vi.clearAllMocks();
  m.defaultBacklinksDeps.mockReturnValue({ deps: true });
  m.loadKeywordSite.mockResolvedValue(site);
  m.clientOf.mockReturnValue({});
  m.surveyQuoteOf.mockResolvedValue(quote());
});

describe("lanceurBacklinks.devis", () => {
  it("renvoie le coût à payer", async () => {
    expect(await lanceurBacklinks.devis("s1")).toMatchObject({ coutUsd: 0.5, disponible: true });
  });
  it("0 $ si tout vient du cache", async () => {
    m.surveyQuoteOf.mockResolvedValue(quote({ payableUsd: 0, allCached: true }));
    expect(await lanceurBacklinks.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
  });
  it("indisponible : non configuré, archivé, plafond", async () => {
    m.clientOf.mockReturnValue(null);
    expect(await lanceurBacklinks.devis("s1")).toMatchObject({ disponible: false, raison: expect.stringMatching(/configuré/) });
    m.clientOf.mockReturnValue({});
    m.loadKeywordSite.mockResolvedValue({ ...site, archivedAt: new Date() });
    expect(await lanceurBacklinks.devis("s1")).toMatchObject({ disponible: false, raison: expect.stringMatching(/archivé/) });
    m.loadKeywordSite.mockResolvedValue(site);
    m.surveyQuoteOf.mockResolvedValue(quote({ exceedsCap: true }));
    expect(await lanceurBacklinks.devis("s1")).toMatchObject({ disponible: false, raison: expect.stringMatching(/plafond mensuel/) });
  });
});

describe("lanceurBacklinks.lancer", () => {
  it("DEVIS_REQUIS sans plafond, rien d'appelé", async () => {
    await expect(lanceurBacklinks.lancer(ctx())).rejects.toMatchObject({ code: "DEVIS_REQUIS" });
    expect(m.runSurveyForSite).not.toHaveBeenCalled();
  });
  it("PLAFOND si coût > max", async () => {
    await expect(lanceurBacklinks.lancer(ctx(0.1))).rejects.toMatchObject({ code: "PLAFOND", devis: { coutUsd: 0.5 } });
    expect(m.runSurveyForSite).not.toHaveBeenCalled();
  });
  it("PLAFOND si le devis dépasse le plafond mensuel", async () => {
    m.surveyQuoteOf.mockResolvedValue(quote({ exceedsCap: true }));
    await expect(lanceurBacklinks.lancer(ctx(5))).rejects.toMatchObject({ code: "PLAFOND" });
    expect(m.runSurveyForSite).not.toHaveBeenCalled();
  });
  it("INDISPONIBLE : site archivé, non configuré", async () => {
    m.loadKeywordSite.mockResolvedValue({ ...site, archivedAt: new Date() });
    await expect(lanceurBacklinks.lancer(ctx(5))).rejects.toMatchObject({ code: "INDISPONIBLE" });
    m.loadKeywordSite.mockResolvedValue(site);
    m.clientOf.mockReturnValue(null);
    await expect(lanceurBacklinks.lancer(ctx(5))).rejects.toMatchObject({ code: "INDISPONIBLE" });
    expect(m.runSurveyForSite).not.toHaveBeenCalled();
  });
  it("lance en fond et résout avec le résumé", async () => {
    m.runSurveyForSite.mockResolvedValue(resultat);
    const out = await lanceurBacklinks.lancer(ctx(1));
    expect(m.runSurveyForSite).toHaveBeenCalledWith({ deps: true }, site, { maxCostUsd: 1, actualiser: false });
    expect(out.statut).toBe("EN_COURS");
    expect(await out.enFond).toEqual({ message: "Relevé terminé : 120 liens, 30 domaines référents", costUsd: 0.45, refId: "snap1" });
  });
  it.each([
    ["subscription_missing", 403],
    ["cap_reached", 402],
    ["cost_changed", 409],
  ])("erreur de fond %s : enFond rejeté avec le message du service", async (code, status) => {
    m.runSurveyForSite.mockRejectedValue(new m.CodedHttpError(status, `msg ${code}`, code));
    const out = await lanceurBacklinks.lancer(ctx(1));
    await expect(out.enFond).rejects.toThrow(`msg ${code}`);
  });
  it("refus connu de fond : l'erreur d'origine (RefusLanceur ou HttpError) est relancée, pas une Error simple", async () => {
    m.runSurveyForSite.mockRejectedValueOnce(new m.CodedHttpError(402, "Plafond mensuel atteint", "cap_reached"));
    const plafond = await (await lanceurBacklinks.lancer(ctx(1))).enFond!.catch((e: unknown) => e);
    expect(plafond).toBeInstanceOf(RefusLanceur);
    expect(plafond).toMatchObject({ code: "PLAFOND", message: "Plafond mensuel atteint" });
    const http = new HttpError(409, "Conflit connu");
    m.runSurveyForSite.mockRejectedValueOnce(http);
    expect(await (await lanceurBacklinks.lancer(ctx(1))).enFond!.catch((e: unknown) => e)).toBe(http);
  });
  it("erreur inattendue de fond : message générique, jamais le détail technique", async () => {
    m.runSurveyForSite.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432 password=secret"));
    const out = await lanceurBacklinks.lancer(ctx(1));
    await expect(out.enFond).rejects.toThrow("Le relevé de backlinks a échoué.");
    await expect(out.enFond).rejects.not.toThrow(/ECONNREFUSED|secret/);
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY])("plafond invalide (%s) : PLAFOND, aucun relevé lancé", async (max) => {
    await expect(lanceurBacklinks.lancer(ctx(max))).rejects.toMatchObject({ code: "PLAFOND" });
    expect(m.runSurveyForSite).not.toHaveBeenCalled();
  });
  it("devis NaN : PLAFOND", async () => {
    m.surveyQuoteOf.mockResolvedValue(quote({ payableUsd: Number.NaN }));
    await expect(lanceurBacklinks.lancer(ctx(5))).rejects.toMatchObject({ code: "PLAFOND" });
    expect(m.runSurveyForSite).not.toHaveBeenCalled();
  });
});
