import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { produceReportRun } from "@/lib/seo/reports/produce";
import { RefusLanceur, type Lanceur, type LanceurDevis, type LancementContexte, type LancementSortie } from "./types";

/**
 * Lanceur « Produire les rapports SEO » (RAPPORTS_PRODUIRE, synchrone).
 *
 * Hypothèse métier : le module n'a pas de notion de modèle « actif » (`SeoReport` n'a ni drapeau d'activité ni d'archivage) ;
 * « modèle actif » = tout modèle de rapport existant du site. Chaque modèle est produit à la demande avec la période de son
 * préréglage, comme `POST /api/seo/[siteId]/rapports/[reportId]/runs` sans corps. La production est SÉQUENTIELLE : le PDF
 * passe par Chromium (lourd).
 *
 * Coût : l'action est déclarée gratuite au registre. `produceReportRun` appelle pourtant `generateReportSummary`, qui fait un
 * appel IA payant (OpenRouter, usage « report », ~800 jetons de sortie maximum, quelques centimes au pire par rapport), soumis au
 * plafond mensuel d'IA (`assertWithinCap`, 30 $ par défaut) ; un plafond atteint ou une IA non configurée donne simplement un
 * rapport sans résumé. Ce coût n'est pas remonté ici (`costUsd` absent).
 */

const AUCUN_MODELE = "Aucun modèle de rapport configuré pour ce site";
const PDF_INDISPONIBLE = "PDF indisponible";

const pluriel = (n: number, mot: string): string => `${n} ${mot}${n > 1 ? "s" : ""}`;

async function modelesDuSite(siteId: string): Promise<Array<{ id: string }>> {
  return prisma.seoReport.findMany({ where: { siteId }, select: { id: true }, orderBy: { createdAt: "asc" } });
}

export const lanceurRapports: Lanceur = {
  actionId: "RAPPORTS_PRODUIRE",

  async devis(siteId: string): Promise<LanceurDevis> {
    const modeles = await modelesDuSite(siteId);
    if (modeles.length === 0) return { coutUsd: 0, disponible: false, raison: `${AUCUN_MODELE}.` };
    return { coutUsd: 0, detail: pluriel(modeles.length, "rapport") + " à produire", disponible: true };
  },

  async lancer(ctx: LancementContexte): Promise<LancementSortie> {
    const modeles = await modelesDuSite(ctx.siteId);
    if (modeles.length === 0) throw new RefusLanceur("INDISPONIBLE", AUCUN_MODELE);

    let dernierRunId: string | undefined;
    let produits = 0;
    const echecs: Array<{ status: number | null; message: string }> = [];
    for (const modele of modeles) {
      try {
        const run = await produceReportRun(ctx.siteId, modele.id);
        produits += 1;
        dernierRunId = run.id;
      } catch (error) {
        if (error instanceof HttpError) echecs.push({ status: error.status, message: error.message });
        else echecs.push({ status: null, message: "La production du rapport a échoué." });
      }
    }

    if (produits === 0) {
      const premier = echecs[0];
      const chromiumAbsent = echecs.every((e) => e.status === 503);
      throw new RefusLanceur(chromiumAbsent ? "INDISPONIBLE" : "ERREUR", premier.message);
    }
    const parts = [`${pluriel(produits, "rapport")} ${produits > 1 ? "produits" : "produit"}`];
    if (echecs.length > 0) {
      const raison = echecs.every((e) => e.status === 503) ? PDF_INDISPONIBLE : "erreur de production";
      parts.push(`${echecs.length} en échec (${raison})`);
    }
    return { statut: "OK", refId: dernierRunId, message: parts.join(", ") };
  },
};
