import { beforeEach, describe, expect, it, vi } from "vitest";

const enqueueAudit = vi.fn();
vi.mock("@/lib/seo/audit/job-queue", () => ({ enqueueAudit: (...a: unknown[]) => enqueueAudit(...a) }));

import { lanceurAudit } from "./audit";
import { RefusLanceur } from "./types";

const ctx = { siteId: "s1", declencheur: "MANUEL" } as const;

beforeEach(() => vi.clearAllMocks());

describe("lanceurAudit", () => {
  it("devis gratuit et disponible", async () => {
    expect(await lanceurAudit.devis("s1")).toMatchObject({ coutUsd: 0, disponible: true });
  });

  it("succès : EN_FILE avec l'identifiant de l'audit", async () => {
    enqueueAudit.mockResolvedValue({ ok: true, audit: { id: "a1" } });
    expect(await lanceurAudit.lancer(ctx)).toMatchObject({ statut: "EN_FILE", refId: "a1" });
    expect(enqueueAudit).toHaveBeenCalledWith("s1", "MANUAL");
  });

  it("audit déjà actif -> DEJA_EN_COURS", async () => {
    enqueueAudit.mockResolvedValue({ ok: false, status: 409, code: "AUDIT_ALREADY_RUNNING", message: "Un audit est déjà actif." });
    const err = await lanceurAudit.lancer(ctx).catch((e) => e);
    expect(err).toBeInstanceOf(RefusLanceur);
    expect(err).toMatchObject({ code: "DEJA_EN_COURS", message: "Un audit est déjà actif." });
  });

  it.each([
    [400, undefined, "Chromium est absent."],
    [404, undefined, "Site introuvable."],
    [409, "SITE_ARCHIVED", "Site archivé."],
  ])("refus %s -> INDISPONIBLE avec le message du service", async (status, code, message) => {
    enqueueAudit.mockResolvedValue({ ok: false, status, code, message });
    await expect(lanceurAudit.lancer(ctx)).rejects.toMatchObject({ code: "INDISPONIBLE", message });
  });
});
