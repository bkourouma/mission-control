import { loadActionsSite } from "@/app/api/seo/[siteId]/actions/_route";
import { HttpError } from "@/lib/http";
import { refreshIdeas } from "@/lib/seo/actions/refresh";
import { RefusLanceur, type Lanceur } from "./types";

/** Actualisation des idées du plan d'actions, avec les garde-fous de `POST .../actions/idees/actualiser` (404 site inconnu, 409 site archivé). */
export const lanceurIdees: Lanceur = {
  actionId: "IDEES_ACTUALISER",
  async devis() {
    return { coutUsd: 0, detail: "Actualisation des idées du plan d'actions", disponible: true };
  },
  async lancer(ctx) {
    let siteId: string;
    try {
      siteId = (await loadActionsSite(ctx.siteId, { write: true })).id;
    } catch (err) {
      if (err instanceof HttpError) throw new RefusLanceur("INDISPONIBLE", err.message);
      throw err;
    }
    const s = await refreshIdeas(siteId);
    if (s.skipped) return { statut: "OK", message: "Aucune actualisation : le site est archivé ou l'actualisation est impossible." };
    let message = `${s.created} idée(s) créée(s), ${s.updated} mise(s) à jour, ${s.removed} retirée(s).`;
    if (s.failedGenerators.length > 0) message += ` Sources en échec : ${s.failedGenerators.join(", ")}.`;
    return { statut: "OK", message };
  },
};
