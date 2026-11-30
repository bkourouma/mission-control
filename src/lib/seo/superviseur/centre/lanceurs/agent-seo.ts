import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { sharedGscClient } from "@/lib/gsc";
import { searchRangeOf } from "@/lib/search";
import { createAudit } from "@/lib/seo-audits";
import { resolveLegacySite } from "@/lib/seo-keywords";
import { RefusLanceur, type Lanceur, type LanceurDevis, type LancementContexte, type LancementSortie } from "./types";

/**
 * Lanceur « Analyse de l'Agent SEO » (AGENT_SEO, asynchrone). Même service que `POST /api/analytics/[id]/audits` : `createAudit`
 * dépose l'analyse (dossier Search Console, pages, sitemap...) dans `ClaudeRun`, et le relais VPS la confie à Claude (abonnement
 * ou API). Ce lanceur ne dépense rien lui-même : le coût n'est pas estimable (`coutUsd: null`), l'action n'exige pas de devis.
 *
 * La clé de l'analyse (`ClaudeRun.siteId`) est l'identifiant Umami du site : sans lien Umami, pas d'analyse.
 * Période Search Console : 30 jours, comme la route par défaut.
 */

const SANS_UMAMI = "Aucun site Umami lié";
const ARCHIVE = "Ce site est archivé : aucune analyse possible.";
const DETAIL = "Analyse confiée à Claude (abonnement ou API)";

/** Identifiant Umami d'un site non archivé, ou refus. */
async function umamiDuSite(siteId: string): Promise<string> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { umamiWebsiteId: true, archivedAt: true } });
  if (!site) throw new RefusLanceur("INDISPONIBLE", "Site introuvable.");
  if (site.archivedAt) throw new RefusLanceur("INDISPONIBLE", ARCHIVE);
  if (!site.umamiWebsiteId) throw new RefusLanceur("INDISPONIBLE", SANS_UMAMI);
  return site.umamiWebsiteId;
}

export const lanceurAgentSeo: Lanceur = {
  actionId: "AGENT_SEO",

  async devis(siteId: string): Promise<LanceurDevis> {
    try {
      await umamiDuSite(siteId);
    } catch (error) {
      if (error instanceof RefusLanceur) return { coutUsd: null, disponible: false, raison: error.message };
      throw error;
    }
    return { coutUsd: null, detail: DETAIL, disponible: true };
  },

  async lancer(ctx: LancementContexte): Promise<LancementSortie> {
    const umamiId = await umamiDuSite(ctx.siteId);
    try {
      // `umami: null` : pas de repli sur Umami (le site existe déjà dans le module SEO).
      const site = await resolveLegacySite(umamiId, { write: true, what: "lancer une analyse", umami: null });
      const run = await createAudit(sharedGscClient(), site, searchRangeOf("30d"), fetch, Date.now());
      return { statut: "EN_FILE", refId: run.id, message: "Analyse déposée : Claude la prend en charge." };
    } catch (error) {
      if (error instanceof HttpError) {
        if (error.status === 409) throw new RefusLanceur("DEJA_EN_COURS", error.message);
        if (error.status === 400) throw new RefusLanceur("INDISPONIBLE", error.message);
      }
      throw error;
    }
  },
};
