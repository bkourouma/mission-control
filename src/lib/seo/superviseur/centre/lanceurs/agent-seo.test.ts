import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";

const findUnique = vi.fn();
const createAudit = vi.fn();
const resolveLegacySite = vi.fn();
const gsc = { fake: true };
vi.mock("@/lib/db", () => ({ prisma: { site: { findUnique: (...a: unknown[]) => findUnique(...a) } } }));
vi.mock("@/lib/gsc", () => ({ sharedGscClient: () => gsc }));
vi.mock("@/lib/seo-audits", () => ({ createAudit: (...a: unknown[]) => createAudit(...a) }));
vi.mock("@/lib/seo-keywords", () => ({ resolveLegacySite: (...a: unknown[]) => resolveLegacySite(...a) }));

import { lanceurAgentSeo } from "./agent-seo";
import { RefusLanceur } from "./types";

const ctx = { siteId: "s1", declencheur: "MANUEL" } as never;

async function refus(): Promise<RefusLanceur> {
  try {
    await lanceurAgentSeo.lancer(ctx);
  } catch (e) {
    return e as RefusLanceur;
  }
  throw new Error("aucun refus");
}

describe("lanceur agent SEO", () => {
  beforeEach(() => {
    findUnique.mockReset().mockResolvedValue({ umamiWebsiteId: "um-1", archivedAt: null });
    createAudit.mockReset();
    resolveLegacySite.mockReset().mockResolvedValue({ id: "um-1", name: "Site", domain: "site.ci" });
  });

  it("dépose l'analyse avec l'identifiant Umami et renvoie EN_FILE", async () => {
    createAudit.mockResolvedValue({ id: "run-1" });
    const sortie = await lanceurAgentSeo.lancer(ctx);
    expect(resolveLegacySite).toHaveBeenCalledWith("um-1", expect.objectContaining({ write: true, umami: null }));
    expect(createAudit).toHaveBeenCalledWith(gsc, { id: "um-1", name: "Site", domain: "site.ci" }, "30d", fetch, expect.any(Number));
    expect(sortie).toMatchObject({ statut: "EN_FILE", refId: "run-1" });
  });

  it("refuse INDISPONIBLE sans site Umami lié (devis et lancement)", async () => {
    findUnique.mockResolvedValue({ umamiWebsiteId: null, archivedAt: null });
    const e = await refus();
    expect(e.code).toBe("INDISPONIBLE");
    expect(e.message).toBe("Aucun site Umami lié");
    expect(await lanceurAgentSeo.devis("s1")).toMatchObject({ disponible: false, raison: "Aucun site Umami lié" });
    expect(createAudit).not.toHaveBeenCalled();
  });

  it("refuse un site archivé", async () => {
    findUnique.mockResolvedValue({ umamiWebsiteId: "um-1", archivedAt: new Date() });
    expect((await refus()).code).toBe("INDISPONIBLE");
    expect((await lanceurAgentSeo.devis("s1")).disponible).toBe(false);
  });

  it("mappe 409 en DEJA_EN_COURS", async () => {
    createAudit.mockRejectedValue(new HttpError(409, "Une analyse de ce site est déjà en cours"));
    const e = await refus();
    expect(e.code).toBe("DEJA_EN_COURS");
    expect(e.message).toContain("déjà en cours");
  });

  it("mappe 400 (pas de domaine) en INDISPONIBLE", async () => {
    createAudit.mockRejectedValue(new HttpError(400, "Ce site n'a pas de domaine"));
    expect((await refus()).code).toBe("INDISPONIBLE");
  });

  it("laisse passer une autre erreur", async () => {
    createAudit.mockRejectedValue(new Error("boom"));
    await expect(lanceurAgentSeo.lancer(ctx)).rejects.toThrow("boom");
  });

  it("devis : coût non estimable mais disponible", async () => {
    expect(await lanceurAgentSeo.devis("s1")).toEqual({ coutUsd: null, detail: "Analyse confiée à Claude (abonnement ou API)", disponible: true });
  });
});
