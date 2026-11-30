import { beforeEach, describe, expect, it, vi } from "vitest";

const loadActionsSite = vi.fn();
const refreshIdeas = vi.fn();
vi.mock("@/app/api/seo/[siteId]/actions/_route", () => ({ loadActionsSite: (...a: unknown[]) => loadActionsSite(...a) }));
vi.mock("@/lib/seo/actions/refresh", () => ({ refreshIdeas: (...a: unknown[]) => refreshIdeas(...a) }));

import { HttpError } from "@/lib/http";
import { lanceurIdees } from "./idees";

const ctx = { siteId: "s1", declencheur: "MANUEL" } as const;

beforeEach(() => vi.clearAllMocks());

describe("lanceurIdees", () => {
  it("devis gratuit et disponible", async () => {
    expect(await lanceurIdees.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
  });

  it("succès : OK avec un résumé lisible", async () => {
    loadActionsSite.mockResolvedValue({ id: "s1" });
    refreshIdeas.mockResolvedValue({ created: 3, updated: 2, removed: 1, failedGenerators: [], skipped: false });
    const sortie = await lanceurIdees.lancer(ctx);
    expect(sortie).toEqual({ statut: "OK", message: "3 idée(s) créée(s), 2 mise(s) à jour, 1 retirée(s)." });
    expect(loadActionsSite).toHaveBeenCalledWith("s1", { write: true });
    expect(refreshIdeas).toHaveBeenCalledWith("s1");
  });

  it("signale les sources en échec", async () => {
    loadActionsSite.mockResolvedValue({ id: "s1" });
    refreshIdeas.mockResolvedValue({ created: 0, updated: 0, removed: 0, failedGenerators: ["ux"], skipped: false });
    expect((await lanceurIdees.lancer(ctx)).message).toContain("Sources en échec : ux.");
  });

  it.each([
    [404, "Site introuvable."],
    [409, "Ce site est archivé."],
  ])("site refusé (%s) -> INDISPONIBLE sans actualiser", async (status, message) => {
    loadActionsSite.mockRejectedValue(new HttpError(status, message));
    await expect(lanceurIdees.lancer(ctx)).rejects.toMatchObject({ code: "INDISPONIBLE", message });
    expect(refreshIdeas).not.toHaveBeenCalled();
  });
});
