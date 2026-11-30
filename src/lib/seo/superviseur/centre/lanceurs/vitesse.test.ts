import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestSpeedMeasure = vi.fn();
const runSpeedSeries = vi.fn();
vi.mock("@/lib/seo/speed/measure", () => ({
  requestSpeedMeasure: (...a: unknown[]) => requestSpeedMeasure(...a),
  runSpeedSeries: (...a: unknown[]) => runSpeedSeries(...a),
}));

import { lanceurVitesse, MESSAGE_CLE_PAGESPEED_ABSENTE } from "./vitesse";

const ctx = { siteId: "s1", declencheur: "MANUEL" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("PAGESPEED_API_KEY", "cle-test");
});
afterEach(() => vi.unstubAllEnvs());

describe("lanceurVitesse", () => {
  it("devis gratuit et disponible avec la clé", async () => {
    expect(await lanceurVitesse.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
  });

  it("sans clé : devis indisponible et lancement refusé sans appeler le service", async () => {
    vi.stubEnv("PAGESPEED_API_KEY", "");
    expect(await lanceurVitesse.devis("s1")).toMatchObject({ disponible: false, raison: MESSAGE_CLE_PAGESPEED_ABSENTE });
    await expect(lanceurVitesse.lancer(ctx)).rejects.toMatchObject({ code: "INDISPONIBLE", message: MESSAGE_CLE_PAGESPEED_ABSENTE });
    expect(requestSpeedMeasure).not.toHaveBeenCalled();
  });

  it("série démarrée : EN_COURS, enFond résolu avec le résumé, jamais forcé", async () => {
    runSpeedSeries.mockResolvedValue({ planned: 4, measured: 3, skipped: 0, failed: 1, stoppedBy: null, message: null });
    requestSpeedMeasure.mockImplementation(async (_id: string, _input: unknown, deps: { runSeries: (id: string, o: object) => Promise<unknown> }) => {
      void deps.runSeries("s1", {});
      return { status: "started", planned: 4, alreadyMeasured: 0, forceLimit: {} };
    });
    const sortie = await lanceurVitesse.lancer(ctx);
    expect(sortie.statut).toBe("EN_COURS");
    expect(requestSpeedMeasure.mock.calls[0][1]).toEqual({});
    const fin = await sortie.enFond;
    expect(fin?.message).toContain("3 mesure(s) enregistrée(s), 1 en échec");
  });

  it("série interrompue : le message du service est repris", async () => {
    runSpeedSeries.mockResolvedValue({ planned: 4, measured: 1, skipped: 0, failed: 0, stoppedBy: "quota", message: "Quota atteint." });
    requestSpeedMeasure.mockImplementation(async (_i: string, _x: unknown, deps: { runSeries: (id: string, o: object) => Promise<unknown> }) => {
      void deps.runSeries("s1", {});
      return { status: "started", planned: 4, alreadyMeasured: 0, forceLimit: {} };
    });
    const sortie = await lanceurVitesse.lancer(ctx);
    expect((await sortie.enFond)?.message).toContain("Quota atteint.");
  });

  it("série rejetée : enFond rejette, sans rejet non géré", async () => {
    runSpeedSeries.mockRejectedValue(new Error("secret"));
    requestSpeedMeasure.mockImplementation(async (_i: string, _x: unknown, deps: { runSeries: (id: string, o: object) => Promise<unknown> }) => {
      void deps.runSeries("s1", {}).catch(() => undefined);
      return { status: "started", planned: 4, alreadyMeasured: 0, forceLimit: {} };
    });
    const sortie = await lanceurVitesse.lancer(ctx);
    await expect(sortie.enFond).rejects.toThrow("La série de mesures PageSpeed a échoué.");
  });

  it("rien à mesurer : OK avec le message du service, sans enFond", async () => {
    requestSpeedMeasure.mockResolvedValue({ status: "nothing", planned: 0, alreadyMeasured: 4, message: "Toutes les pages ont déjà été mesurées aujourd'hui.", forceLimit: {} });
    const sortie = await lanceurVitesse.lancer(ctx);
    expect(sortie).toEqual({ statut: "OK", message: "Toutes les pages ont déjà été mesurées aujourd'hui." });
  });

  it.each([
    [404, "INDISPONIBLE"],
    [400, "INDISPONIBLE"],
    [429, "INDISPONIBLE"],
    [409, "DEJA_EN_COURS"],
  ])("refus %s -> %s avec le message du service", async (code, attendu) => {
    requestSpeedMeasure.mockResolvedValue({ status: "refused", code, message: "Message du service." });
    await expect(lanceurVitesse.lancer(ctx)).rejects.toMatchObject({ code: attendu, message: "Message du service." });
  });
});
