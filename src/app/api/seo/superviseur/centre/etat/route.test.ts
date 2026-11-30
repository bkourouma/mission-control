import { beforeEach, describe, expect, it, vi } from "vitest";

const lireEtatCentre = vi.hoisted(() => vi.fn());
vi.mock("@/lib/seo/superviseur/centre/etat", () => ({ lireEtatCentre }));

import { GET } from "./route";

const get = (qs = "") => GET(new Request(`http://test/api/seo/superviseur/centre/etat${qs}`));

beforeEach(() => {
  lireEtatCentre.mockReset();
  lireEtatCentre.mockResolvedValue([{ siteId: "a", actionId: "AUDIT_TECHNIQUE", statut: "JAMAIS" }]);
});

describe("GET /api/seo/superviseur/centre/etat", () => {
  it("sans paramètre : tous les sites", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(lireEtatCentre).toHaveBeenCalledWith(undefined);
    expect(await res.json()).toEqual({ etats: [{ siteId: "a", actionId: "AUDIT_TECHNIQUE", statut: "JAMAIS" }] });
  });

  it("?siteIds=a,b : liste nettoyée transmise", async () => {
    await get("?siteIds=a,%20b,,c");
    expect(lireEtatCentre).toHaveBeenCalledWith({ siteIds: ["a", "b", "c"] });
  });

  it("400 au-delà de 200 sites", async () => {
    const trop = Array.from({ length: 201 }, (_, i) => `s${i}`).join(",");
    expect((await get(`?siteIds=${trop}`)).status).toBe(400);
    expect(lireEtatCentre).not.toHaveBeenCalled();
  });
});
