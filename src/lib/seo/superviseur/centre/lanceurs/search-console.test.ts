import { beforeEach, describe, expect, it, vi } from "vitest";

const requestGscSync = vi.fn();
const findUnique = vi.fn();
const sharedGscClient = vi.fn();
vi.mock("@/lib/seo/gsc-import", () => ({ requestGscSync: (...a: unknown[]) => requestGscSync(...a) }));
vi.mock("@/lib/db", () => ({ prisma: { site: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));
vi.mock("@/lib/gsc", () => ({ sharedGscClient: () => sharedGscClient() }));

import { lanceurSearchConsole } from "./search-console";

const ctx = { siteId: "s1", declencheur: "MANUEL" } as const;

beforeEach(() => {
  vi.clearAllMocks();
  sharedGscClient.mockReturnValue({});
});

describe("lanceurSearchConsole", () => {
  it("devis : gratuit et disponible avec propriété et configuration", async () => {
    findUnique.mockResolvedValue({ gscProperty: "sc-domain:exemple.net" });
    expect(await lanceurSearchConsole.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
  });

  it("devis : sans propriété -> indisponible", async () => {
    findUnique.mockResolvedValue({ gscProperty: null });
    expect(await lanceurSearchConsole.devis("s1")).toMatchObject({ disponible: false, raison: "Aucune propriété Search Console liée" });
  });

  it("devis : non configuré (ou clé illisible) -> indisponible", async () => {
    findUnique.mockResolvedValue({ gscProperty: "sc-domain:exemple.net" });
    sharedGscClient.mockReturnValue(null);
    expect(await lanceurSearchConsole.devis("s1")).toMatchObject({ disponible: false, raison: "Search Console n'est pas configuré sur le serveur" });
    sharedGscClient.mockImplementation(() => {
      throw new Error("clé illisible");
    });
    expect((await lanceurSearchConsole.devis("s1")).disponible).toBe(false);
  });

  it("succès : EN_COURS avec l'identifiant de la collecte", async () => {
    requestGscSync.mockResolvedValue({ started: true, runId: "r1", reason: null });
    expect(await lanceurSearchConsole.lancer(ctx)).toMatchObject({ statut: "EN_COURS", refId: "r1" });
    expect(requestGscSync).toHaveBeenCalledWith("s1");
  });

  it.each(["not-found", "archived", "no-property", "not-configured"])("refus %s -> INDISPONIBLE", async (reason) => {
    requestGscSync.mockResolvedValue({ started: false, runId: null, reason });
    await expect(lanceurSearchConsole.lancer(ctx)).rejects.toMatchObject({ code: "INDISPONIBLE" });
  });

  it("déjà en cours -> DEJA_EN_COURS", async () => {
    requestGscSync.mockResolvedValue({ started: false, runId: null, reason: "already-running" });
    await expect(lanceurSearchConsole.lancer(ctx)).rejects.toMatchObject({
      code: "DEJA_EN_COURS",
      message: "Une collecte Search Console est déjà en cours pour ce site.",
    });
  });
});
