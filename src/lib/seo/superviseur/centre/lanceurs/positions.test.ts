import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  requestOnDemandRanks: vi.fn(),
  getRankClient: vi.fn(() => ({}) as unknown),
  site: { findUnique: vi.fn() },
  seoKeyword: { findMany: vi.fn() },
  seoRankCheck: { groupBy: vi.fn() },
  dataForSeoSpend: { findMany: vi.fn() },
}));
vi.mock("@/lib/seo/rank-on-demand", () => ({ requestOnDemandRanks: m.requestOnDemandRanks }));
vi.mock("@/lib/seo/rank-client", () => ({ getRankClient: m.getRankClient }));
vi.mock("@/lib/db", () => ({ prisma: { site: m.site, seoKeyword: m.seoKeyword, seoRankCheck: m.seoRankCheck, dataForSeoSpend: m.dataForSeoSpend } }));

import { HttpError } from "@/lib/http";
import { selectKeywordsToRelease } from "@/lib/seo/rank-releve-selection";
import { lanceurPositions } from "./positions";
import { RefusLanceur } from "./types";

const d = (s: string) => new Date(s);
const reponse = (over: Record<string, unknown> = {}) => ({
  dryRun: true,
  launched: false,
  runId: null,
  unitCostUsd: 0.006,
  estimatedUsd: 0.012,
  accepted: [
    { keywordId: "k1", query: "a" },
    { keywordId: "k2", query: "b" },
  ],
  refused: [],
  message: "ok",
  ...over,
});
const ctx = (maxCostUsd?: number) => ({ siteId: "s1", maxCostUsd, declencheur: "MANUEL" as const });

beforeEach(() => {
  vi.clearAllMocks();
  m.getRankClient.mockReturnValue({});
  m.site.findUnique.mockResolvedValue({ id: "s1", country: "CI", language: "fr" });
  m.seoKeyword.findMany.mockResolvedValue([
    { id: "k1", createdAt: d("2026-01-01"), locationCode: 2384, languageCode: "fr" },
    { id: "k2", createdAt: d("2026-01-02"), locationCode: 2384, languageCode: "fr" },
  ]);
  m.seoRankCheck.groupBy.mockResolvedValue([]);
  m.dataForSeoSpend.findMany.mockResolvedValue([]);
});

describe("sélection des mots-clés (positions)", () => {
  const kw = (id: string, created: string, last: string | null, hasPlace = true) => ({
    id,
    createdAt: d(created),
    hasPlace,
    lastCheckedAt: last ? d(last) : null,
  });

  it("jamais relevés d'abord, puis les plus anciennement relevés, exclusion sans lieu", () => {
    const ids = selectKeywordsToRelease([
      kw("recent", "2026-01-01", "2026-03-10"),
      kw("ancien", "2026-01-02", "2026-02-01"),
      kw("jamais-b", "2026-01-05", null),
      kw("jamais-a", "2026-01-03", null),
      kw("sans-lieu", "2026-01-01", null, false),
    ]);
    expect(ids).toEqual(["jamais-a", "jamais-b", "ancien", "recent"]);
  });

  it("départage par date de création puis identifiant, limite 10", () => {
    expect(selectKeywordsToRelease([kw("b", "2026-01-01", null), kw("a", "2026-01-01", null)])).toEqual(["a", "b"]);
    const many = Array.from({ length: 15 }, (_, i) => kw(`k${String(i).padStart(2, "0")}`, "2026-01-01", null));
    expect(selectKeywordsToRelease(many)).toHaveLength(10);
  });

  it("lit en groupé et applique la règle avec prisma simulé", async () => {
    m.seoKeyword.findMany.mockResolvedValue([
      { id: "k1", createdAt: d("2026-01-01"), locationCode: 2384, languageCode: "fr" },
      { id: "k2", createdAt: d("2026-01-02"), locationCode: 2384, languageCode: "fr" },
      { id: "k3", createdAt: d("2026-01-03"), locationCode: null, languageCode: null },
    ]);
    m.site.findUnique.mockResolvedValue({ id: "s1", country: "ZZ", language: "fr" });
    m.seoRankCheck.groupBy.mockResolvedValue([{ keywordId: "k1", _max: { checkedAt: d("2026-03-01") } }]);
    m.requestOnDemandRanks.mockResolvedValue(reponse());
    await lanceurPositions.devis("s1");
    expect(m.seoKeyword.findMany).toHaveBeenCalledTimes(1);
    expect(m.seoRankCheck.groupBy).toHaveBeenCalledTimes(1);
    expect(m.requestOnDemandRanks.mock.calls[0]![0].keywordIds).toEqual(["k2", "k1"]);
  });
});

describe("lanceurPositions.devis", () => {
  it("renvoie le coût estimé en simulation, sans lancer", async () => {
    m.requestOnDemandRanks.mockResolvedValue(reponse());
    const dv = await lanceurPositions.devis("s1");
    expect(dv).toEqual({ coutUsd: 0.012, detail: "2 mots-clés, ordinateur", disponible: true });
    expect(m.requestOnDemandRanks.mock.calls[0]![0]).toMatchObject({ dryRun: true, device: "desktop" });
  });

  it("indisponible sans mot-clé suivi, sans appel au service", async () => {
    m.seoKeyword.findMany.mockResolvedValue([]);
    const dv = await lanceurPositions.devis("s1");
    expect(dv.disponible).toBe(false);
    expect(dv.raison).toMatch(/Aucun mot-clé suivi/);
    expect(m.requestOnDemandRanks).not.toHaveBeenCalled();
  });

  it("indisponible quand tout est refusé (raisons du service)", async () => {
    m.requestOnDemandRanks.mockResolvedValue(
      reponse({
        accepted: [],
        estimatedUsd: 0,
        refused: [{ keywordId: "k1", query: "a", reason: "recent", message: "Ce mot-clé a déjà été relevé il y a moins d'une heure." }],
      }),
    );
    expect(await lanceurPositions.devis("s1")).toMatchObject({ disponible: false, raison: "Ce mot-clé a déjà été relevé il y a moins d'une heure." });
  });

  it("déjà en cours / relevé récent : `dejaEnCours` est posé, pas pour les autres refus", async () => {
    const refus = (reason: string) =>
      reponse({ accepted: [], estimatedUsd: 0, refused: [{ keywordId: "k1", query: "a", reason, message: "refus" }] });
    m.requestOnDemandRanks.mockResolvedValue(refus("already_pending"));
    expect(await lanceurPositions.devis("s1")).toMatchObject({ disponible: false, dejaEnCours: true });
    m.requestOnDemandRanks.mockResolvedValue(refus("recent"));
    expect(await lanceurPositions.devis("s1")).toMatchObject({ disponible: false, dejaEnCours: true });
    m.requestOnDemandRanks.mockResolvedValue(refus("cap"));
    expect((await lanceurPositions.devis("s1")).dejaEnCours).toBeUndefined();
  });

  it("indisponible si DataForSEO n'est pas configuré (503)", async () => {
    m.requestOnDemandRanks.mockRejectedValue(new HttpError(503, "non configuré"));
    const dv = await lanceurPositions.devis("s1");
    expect(dv.disponible).toBe(false);
    expect(dv.raison).toMatch(/DataForSEO/);
  });

  it("site inconnu : refus", async () => {
    m.site.findUnique.mockResolvedValue(null);
    await expect(lanceurPositions.devis("x")).rejects.toBeInstanceOf(RefusLanceur);
  });
});

describe("lanceurPositions.lancer", () => {
  it("DEVIS_REQUIS sans plafond, rien d'appelé", async () => {
    await expect(lanceurPositions.lancer(ctx())).rejects.toMatchObject({ code: "DEVIS_REQUIS" });
    expect(m.requestOnDemandRanks).not.toHaveBeenCalled();
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])("plafond invalide (%s) : PLAFOND, aucun lancement réel", async (max) => {
    m.requestOnDemandRanks.mockResolvedValue(reponse());
    await expect(lanceurPositions.lancer(ctx(max))).rejects.toMatchObject({ code: "PLAFOND" });
    expect(m.requestOnDemandRanks.mock.calls.every((c) => c[0].dryRun === true)).toBe(true);
  });

  it("PLAFOND si le coût dépasse le maximum, sans lancement réel", async () => {
    m.requestOnDemandRanks.mockResolvedValue(reponse());
    await expect(lanceurPositions.lancer(ctx(0.005))).rejects.toMatchObject({ code: "PLAFOND", devis: { coutUsd: 0.012 } });
    expect(m.requestOnDemandRanks).toHaveBeenCalledTimes(1);
    expect(m.requestOnDemandRanks.mock.calls[0]![0].dryRun).toBe(true);
  });

  it("lance réellement avec les seuls mots-clés acceptés", async () => {
    m.requestOnDemandRanks
      .mockResolvedValueOnce(reponse({ accepted: [{ keywordId: "k2", query: "b" }], estimatedUsd: 0.006 }))
      .mockResolvedValueOnce(reponse({ dryRun: false, launched: true, runId: "42", estimatedUsd: 0.006, message: "1 relevé(s) lancé(s)" }));
    const out = await lanceurPositions.lancer(ctx(0.01));
    expect(out).toEqual({ statut: "EN_COURS", refId: "42", costUsd: 0.006, message: "1 relevé(s) lancé(s)" });
    expect(m.requestOnDemandRanks.mock.calls[1]![0]).toMatchObject({ dryRun: false, keywordIds: ["k2"] });
  });

  it("sans runId : pas de refId", async () => {
    m.requestOnDemandRanks.mockResolvedValueOnce(reponse()).mockResolvedValueOnce(reponse({ dryRun: false, launched: true, runId: null }));
    expect(await lanceurPositions.lancer(ctx(1))).not.toHaveProperty("refId");
  });

  it("DEJA_EN_COURS si tout est déjà en cours (simulation)", async () => {
    m.requestOnDemandRanks.mockResolvedValue(
      reponse({ accepted: [], refused: [{ keywordId: "k1", query: "a", reason: "already_pending", message: "Un relevé est déjà en cours pour ce mot-clé." }] }),
    );
    await expect(lanceurPositions.lancer(ctx(1))).rejects.toMatchObject({ code: "DEJA_EN_COURS" });
    expect(m.requestOnDemandRanks).toHaveBeenCalledTimes(1);
  });

  it("INDISPONIBLE si budget insuffisant", async () => {
    m.requestOnDemandRanks.mockResolvedValue(
      reponse({ accepted: [], refused: [{ keywordId: "k1", query: "a", reason: "cap", message: "Plafond mensuel DataForSEO : budget restant insuffisant." }] }),
    );
    await expect(lanceurPositions.lancer(ctx(1))).rejects.toMatchObject({ code: "INDISPONIBLE" });
  });

  it("lancement réel refusé : DEJA_EN_COURS si raison dominante déjà en cours", async () => {
    m.requestOnDemandRanks.mockResolvedValueOnce(reponse()).mockResolvedValueOnce(
      reponse({
        dryRun: false,
        launched: false,
        refused: [{ keywordId: "k1", query: "a", reason: "already_pending", message: "Un relevé est déjà en cours pour ce mot-clé." }],
      }),
    );
    await expect(lanceurPositions.lancer(ctx(1))).rejects.toMatchObject({ code: "DEJA_EN_COURS", message: "Un relevé est déjà en cours pour ce mot-clé." });
  });

  it("lancement réel refusé pour une autre raison : INDISPONIBLE", async () => {
    m.requestOnDemandRanks.mockResolvedValueOnce(reponse()).mockResolvedValueOnce(
      reponse({ dryRun: false, launched: false, refused: [{ keywordId: "k1", query: "a", reason: "send_error", message: "Envoi impossible." }] }),
    );
    await expect(lanceurPositions.lancer(ctx(1))).rejects.toMatchObject({ code: "INDISPONIBLE" });
  });

  it("503 : INDISPONIBLE", async () => {
    m.requestOnDemandRanks.mockRejectedValue(new HttpError(503, "x"));
    await expect(lanceurPositions.lancer(ctx(1))).rejects.toMatchObject({ code: "INDISPONIBLE" });
  });
});
