import { enqueueAudit } from "@/lib/seo/audit/job-queue";
import { RefusLanceur, type Lanceur } from "./types";

/** Audit technique manuel, avec les refus de `POST /api/seo/[siteId]/audit/runs` (404, 409 déjà actif ou archivé, 400 Chromium absent). */
export const lanceurAudit: Lanceur = {
  actionId: "AUDIT_TECHNIQUE",
  async devis() {
    return { coutUsd: 0, detail: "Audit technique du site (exploration des pages)", disponible: true };
  },
  async lancer(ctx) {
    const result = await enqueueAudit(ctx.siteId, "MANUAL");
    if (!result.ok) {
      if (result.code === "AUDIT_ALREADY_RUNNING") throw new RefusLanceur("DEJA_EN_COURS", result.message);
      throw new RefusLanceur("INDISPONIBLE", result.message);
    }
    return { statut: "EN_FILE", refId: result.audit.id, message: "Audit technique mis en file." };
  },
};
