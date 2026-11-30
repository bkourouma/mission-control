import { beforeEach, describe, expect, it, vi } from "vitest";

const devisAction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/superviseur/centre/lanceurs", () => ({ devisAction }));

import { GET } from "./route";

const get = (qs: string) => GET(new Request(`http://test/api/seo/superviseur/centre/devis${qs}`));

beforeEach(() => {
  devisAction.mockReset();
  devisAction.mockImplementation(async (actionId: string, siteId: string) => ({ siteId, actionId, requis: true, coutUsd: 0.12, disponible: true }));
});

describe("GET /api/seo/superviseur/centre/devis", () => {
  it("renvoie le devis d'une action pour un site", async () => {
    const res = await get("?actionId=POSITIONS_RELEVE&siteId=s1");
    expect(res.status).toBe(200);
    expect(devisAction).toHaveBeenCalledWith("POSITIONS_RELEVE", "s1");
    expect(await res.json()).toMatchObject({ siteId: "s1", coutUsd: 0.12, requis: true });
  });

  it("400 si l'action est inconnue ou si un paramètre manque", async () => {
    for (const qs of ["?actionId=INCONNUE&siteId=s1", "?actionId=POSITIONS_RELEVE", "?siteId=s1", ""]) expect((await get(qs)).status).toBe(400);
    expect(devisAction).not.toHaveBeenCalled();
  });
});
