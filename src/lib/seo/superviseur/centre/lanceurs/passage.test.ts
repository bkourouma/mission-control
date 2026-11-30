import { beforeEach, describe, expect, it, vi } from "vitest";

const startSupervisorPass = vi.fn();

vi.mock("../../passage", () => {
  class PassageDejaEnCours extends Error {
    constructor(readonly passId: string | null) {
      super("Un passage est déjà en cours.");
    }
  }
  return { PassageDejaEnCours, startSupervisorPass: (...a: unknown[]) => startSupervisorPass(...a) };
});

import { PassageDejaEnCours } from "../../passage";
import { lanceurPassage } from "./passage";
import { RefusLanceur } from "./types";

beforeEach(() => vi.clearAllMocks());

describe("lanceurPassage", () => {
  it("devis gratuit et disponible", async () => {
    expect(await lanceurPassage.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
  });

  it("lance le passage limité au site (MANUEL -> MANUAL) sans attendre la fin", async () => {
    startSupervisorPass.mockResolvedValue({ passId: "p1", done: new Promise(() => undefined) });
    const sortie = await lanceurPassage.lancer({ siteId: "s1", declencheur: "MANUEL" });
    expect(sortie).toMatchObject({ statut: "EN_COURS", refId: "p1" });
    expect(startSupervisorPass).toHaveBeenCalledWith({ trigger: "MANUAL", siteIds: ["s1"] });
  });

  it("AUTO -> AUTO, RELANCE -> MANUAL", async () => {
    startSupervisorPass.mockResolvedValue({ passId: "p1", done: Promise.resolve({}) });
    await lanceurPassage.lancer({ siteId: "s1", declencheur: "AUTO" });
    expect(startSupervisorPass).toHaveBeenLastCalledWith({ trigger: "AUTO", siteIds: ["s1"] });
    await lanceurPassage.lancer({ siteId: "s1", declencheur: "RELANCE" });
    expect(startSupervisorPass).toHaveBeenLastCalledWith({ trigger: "MANUAL", siteIds: ["s1"] });
  });

  it("ne laisse aucun rejet non géré si le passage échoue en fond", async () => {
    const done = Promise.reject(new Error("boum"));
    startSupervisorPass.mockResolvedValue({ passId: "p1", done });
    await expect(lanceurPassage.lancer({ siteId: "s1", declencheur: "MANUEL" })).resolves.toMatchObject({ refId: "p1" });
    await new Promise((r) => setTimeout(r, 0));
  });

  it("passage déjà en cours -> DEJA_EN_COURS", async () => {
    startSupervisorPass.mockRejectedValue(new PassageDejaEnCours("p0"));
    const err = await lanceurPassage.lancer({ siteId: "s1", declencheur: "MANUEL" }).catch((e) => e);
    expect(err).toBeInstanceOf(RefusLanceur);
    expect(err).toMatchObject({ code: "DEJA_EN_COURS" });
  });

  it("laisse passer une autre erreur", async () => {
    startSupervisorPass.mockRejectedValue(new Error("base"));
    await expect(lanceurPassage.lancer({ siteId: "s1", declencheur: "MANUEL" })).rejects.toThrow("base");
  });
});
