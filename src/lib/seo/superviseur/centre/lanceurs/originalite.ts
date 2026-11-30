import { HttpError } from "@/lib/http";
import { PageScanHttpError } from "@/lib/seo/page-originality/errors";
import { startPageScan } from "@/lib/seo/page-originality/service";
import { RefusLanceur, type Lanceur } from "./types";

/**
 * Analyse d'originalité des pages publiées, comme `POST /api/seo/[siteId]/originalite-pages`. Gratuite : moteur de calcul local,
 * seules les pages du site lui-même sont lues (aucun modèle payant, aucun fournisseur).
 */
export const lanceurOriginalite: Lanceur = {
  actionId: "ORIGINALITE_PAGES",
  async devis() {
    return { coutUsd: 0, detail: "Analyse d'originalité des pages publiées (calcul local)", disponible: true };
  },
  async lancer(ctx) {
    try {
      const { scan, completion } = await startPageScan(ctx.siteId);
      completion.catch(() => undefined);
      return { statut: "EN_COURS", refId: scan.id, message: "Analyse d'originalité des pages démarrée." };
    } catch (err) {
      if (err instanceof PageScanHttpError) {
        throw new RefusLanceur(err.code === "scan_running" ? "DEJA_EN_COURS" : "INDISPONIBLE", err.message);
      }
      if (err instanceof HttpError && [400, 404, 409].includes(err.status)) throw new RefusLanceur("INDISPONIBLE", err.message);
      throw err;
    }
  },
};
