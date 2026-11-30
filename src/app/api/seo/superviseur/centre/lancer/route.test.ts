import { beforeEach, describe, expect, it, vi } from "vitest";

const lancerAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/superviseur/centre/lanceurs", () => ({ lancerAction }));

import { POST } from "./route";

const post = (body: unknown) =>
  POST(new Request("http://test/api/seo/superviseur/centre/lancer", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  lancerAction.mockReset();
  lancerAction.mockImplementation(async (e: { actionId: string; siteIds: string[] }) => e.siteIds.map((siteId) => ({ siteId, actionId: e.actionId, ok: true, statut: "EN_FILE" })));
});

describe("POST /api/seo/superviseur/centre/lancer", () => {
  it("lance l'action : déclencheur MANUEL par défaut, doublons retirés, un résultat par site", async () => {
    const res = await post({ actionId: "AUDIT_TECHNIQUE", siteIds: ["a", "b", "a"] });
    expect(res.status).toBe(200);
    expect(lancerAction).toHaveBeenCalledWith({ actionId: "AUDIT_TECHNIQUE", siteIds: ["a", "b"], declencheur: "MANUEL" });
    expect(((await res.json()) as { resultats: unknown[] }).resultats).toHaveLength(2);
  });

  it("transmet le plafond et accepte RELANCE", async () => {
    await post({ actionId: "POSITIONS_RELEVE", siteIds: ["a"], maxCostUsd: 0.5, declencheur: "RELANCE" });
    expect(lancerAction).toHaveBeenCalledWith({ actionId: "POSITIONS_RELEVE", siteIds: ["a"], maxCostUsd: 0.5, declencheur: "RELANCE" });
  });

  it("le client ne peut jamais envoyer AUTO (400, aucun lancement)", async () => {
    const res = await post({ actionId: "AUDIT_TECHNIQUE", siteIds: ["a"], declencheur: "AUTO" });
    expect(res.status).toBe(400);
    expect(lancerAction).not.toHaveBeenCalled();
  });

  it("refuse une action inconnue, une liste vide, un plafond négatif, un champ inconnu et un corps invalide", async () => {
    for (const body of [
      { actionId: "INCONNUE", siteIds: ["a"] },
      { actionId: "AUDIT_TECHNIQUE", siteIds: [] },
      { actionId: "POSITIONS_RELEVE", siteIds: ["a"], maxCostUsd: -1 },
      { actionId: "AUDIT_TECHNIQUE", siteIds: ["a"], force: true },
      "pas du json",
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(lancerAction).not.toHaveBeenCalled();
  });

  it("un refus métier reste un 200 avec ok:false et son code", async () => {
    lancerAction.mockResolvedValue([{ siteId: "a", actionId: "POSITIONS_RELEVE", ok: false, statut: "INDISPONIBLE", code: "DEVIS_REQUIS", devis: { coutUsd: 0.3 } }]);
    const res = await post({ actionId: "POSITIONS_RELEVE", siteIds: ["a"] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { resultats: Array<{ code: string }> }).resultats[0]!.code).toBe("DEVIS_REQUIS");
  });
});
