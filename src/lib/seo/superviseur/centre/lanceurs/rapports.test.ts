import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";

const findMany = vi.fn();
const produceReportRun = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { seoReport: { findMany: (...a: unknown[]) => findMany(...a) } } }));
vi.mock("@/lib/seo/reports/produce", () => ({ produceReportRun: (...a: unknown[]) => produceReportRun(...a) }));

import { lanceurRapports } from "./rapports";
import { RefusLanceur } from "./types";

const ctx = { siteId: "s1", declencheur: "MANUEL" } as never;
const chromium = () => new HttpError(503, "La production du PDF demande Chromium.");

async function refus(): Promise<RefusLanceur> {
  try {
    await lanceurRapports.lancer(ctx);
  } catch (e) {
    return e as RefusLanceur;
  }
  throw new Error("aucun refus");
}

describe("lanceur rapports", () => {
  beforeEach(() => {
    findMany.mockReset();
    produceReportRun.mockReset();
  });

  it("produit chaque modèle dans l'ordre, un par un, et renvoie le dernier rapport", async () => {
    findMany.mockResolvedValue([{ id: "r1" }, { id: "r2" }]);
    const ordre: string[] = [];
    produceReportRun.mockImplementation(async (_s: string, id: string) => {
      ordre.push(`début ${id}`);
      await Promise.resolve();
      ordre.push(`fin ${id}`);
      return { id: `run-${id}` };
    });
    const sortie = await lanceurRapports.lancer(ctx);
    expect(findMany).toHaveBeenCalledWith({ where: { siteId: "s1" }, select: { id: true }, orderBy: { createdAt: "asc" } });
    expect(ordre).toEqual(["début r1", "fin r1", "début r2", "fin r2"]);
    expect(sortie).toEqual({ statut: "OK", refId: "run-r2", message: "2 rapports produits" });
  });

  it("accepte un échec partiel (Chromium absent sur un rapport)", async () => {
    findMany.mockResolvedValue([{ id: "r1" }, { id: "r2" }, { id: "r3" }, { id: "r4" }]);
    produceReportRun.mockResolvedValueOnce({ id: "a" }).mockResolvedValueOnce({ id: "b" }).mockResolvedValueOnce({ id: "c" }).mockRejectedValueOnce(chromium());
    const sortie = await lanceurRapports.lancer(ctx);
    expect(sortie.statut).toBe("OK");
    expect(sortie.refId).toBe("c");
    expect(sortie.message).toBe("3 rapports produits, 1 en échec (PDF indisponible)");
  });

  it("refuse INDISPONIBLE quand tous échouent faute de Chromium", async () => {
    findMany.mockResolvedValue([{ id: "r1" }, { id: "r2" }]);
    produceReportRun.mockRejectedValue(chromium());
    const e = await refus();
    expect(e).toBeInstanceOf(RefusLanceur);
    expect(e.code).toBe("INDISPONIBLE");
    expect(e.message).toContain("Chromium");
  });

  it("refuse ERREUR quand tous échouent pour une autre raison", async () => {
    findMany.mockResolvedValue([{ id: "r1" }]);
    produceReportRun.mockRejectedValue(new Error("secret interne"));
    const e = await refus();
    expect(e.code).toBe("ERREUR");
    expect(e.message).not.toContain("secret");
  });

  it("refuse INDISPONIBLE sans modèle de rapport", async () => {
    findMany.mockResolvedValue([]);
    const e = await refus();
    expect(e.code).toBe("INDISPONIBLE");
    expect(e.message).toBe("Aucun modèle de rapport configuré pour ce site");
    expect(produceReportRun).not.toHaveBeenCalled();
  });

  it("devis gratuit, indisponible sans modèle", async () => {
    findMany.mockResolvedValueOnce([{ id: "r1" }]);
    expect(await lanceurRapports.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
    findMany.mockResolvedValueOnce([]);
    expect(await lanceurRapports.devis("s1")).toMatchObject({ coutUsd: 0, disponible: false, raison: expect.stringContaining("Aucun modèle") });
  });
});
