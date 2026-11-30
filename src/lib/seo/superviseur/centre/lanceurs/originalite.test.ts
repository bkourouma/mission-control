import { beforeEach, describe, expect, it, vi } from "vitest";

const startPageScan = vi.fn();
vi.mock("@/lib/seo/page-originality/service", () => ({ startPageScan: (...a: unknown[]) => startPageScan(...a) }));

import { HttpError } from "@/lib/http";
import { PageScanHttpError } from "@/lib/seo/page-originality/errors";
import { lanceurOriginalite } from "./originalite";

const ctx = { siteId: "s1", declencheur: "MANUEL" } as const;

beforeEach(() => vi.clearAllMocks());

describe("lanceurOriginalite", () => {
  it("devis gratuit et disponible", async () => {
    expect(await lanceurOriginalite.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
  });

  it("succès : EN_COURS avec l'identifiant de l'analyse, sans attendre la fin", async () => {
    startPageScan.mockResolvedValue({ scan: { id: "sc1" }, completion: new Promise(() => undefined) });
    expect(await lanceurOriginalite.lancer(ctx)).toMatchObject({ statut: "EN_COURS", refId: "sc1" });
    expect(startPageScan).toHaveBeenCalledWith("s1");
  });

  it("ne laisse aucun rejet non géré sur la fin de l'analyse", async () => {
    startPageScan.mockResolvedValue({ scan: { id: "sc1" }, completion: Promise.reject(new Error("x")) });
    await expect(lanceurOriginalite.lancer(ctx)).resolves.toMatchObject({ refId: "sc1" });
    await new Promise((r) => setTimeout(r, 0));
  });

  it("analyse déjà en cours -> DEJA_EN_COURS", async () => {
    startPageScan.mockRejectedValue(new PageScanHttpError(409, "Une analyse est déjà en cours.", "scan_running"));
    await expect(lanceurOriginalite.lancer(ctx)).rejects.toMatchObject({ code: "DEJA_EN_COURS", message: "Une analyse est déjà en cours." });
  });

  it.each([
    ["site_archived", "Ce site est archivé."],
    ["no_pages", "Aucune page publiée à analyser."],
  ] as const)("refus %s -> INDISPONIBLE", async (code, message) => {
    startPageScan.mockRejectedValue(new PageScanHttpError(409, message, code));
    await expect(lanceurOriginalite.lancer(ctx)).rejects.toMatchObject({ code: "INDISPONIBLE", message });
  });

  it("site inconnu (404) -> INDISPONIBLE", async () => {
    startPageScan.mockRejectedValue(new HttpError(404, "Site introuvable."));
    await expect(lanceurOriginalite.lancer(ctx)).rejects.toMatchObject({ code: "INDISPONIBLE", message: "Site introuvable." });
  });

  it("laisse passer une autre erreur", async () => {
    startPageScan.mockRejectedValue(new Error("base"));
    await expect(lanceurOriginalite.lancer(ctx)).rejects.toThrow("base");
  });
});
