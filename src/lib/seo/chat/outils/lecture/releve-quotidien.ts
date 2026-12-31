/**
 * Outil de lecture `lire_releve_quotidien` : état du relevé quotidien OPTIONNEL des mots-clés prioritaires d'un site (réglage,
 * devis, plafonds, dépense du mois, relevés réservés aujourd'hui). Même source que l'écran des positions et que la route
 * `/api/seo/<siteId>/positions/releve-quotidien` : `getDailyStatus` (lecture seule : aucune ligne créée, aucun relevé lancé,
 * aucune dépense, aucun appel DataForSEO). L'écriture est `regler_releve_quotidien` (groupe reglages-depenses).
 */
import { z } from "zod";
import { getDailyStatus } from "@/lib/seo/rank-daily/service";
import { definirOutil, reussite } from "../contrat";
import { arrondi, resoudreSite, schemaSiteIdFacultatif } from "./communs";

const schema = z.object({ siteId: schemaSiteIdFacultatif });

const usd = (n: number | null | undefined): number | null => (n === null || n === undefined ? null : arrondi(n, 4));

export const lireReleveQuotidien = definirOutil({
  nom: "lire_releve_quotidien",
  groupe: "positions-mots-cles",
  libelle: "Relevé quotidien des mots-clés prioritaires",
  description:
    "État du relevé QUOTIDIEN optionnel des mots-clés prioritaires d'un site (écran Positions, panneau « Relevé quotidien ») : option activée ou non (désactivée par défaut), " +
    "état et message, DEVIS mensuel (mots-clés prioritaires × appareils × 30 jours × 0,0066 $, coût mensuel maximal), plafond propre à l'option, reste du plafond mensuel DataForSEO, " +
    "dépense du mois, relevés réservés aujourd'hui. Lecture seule : ne lance aucun relevé et ne dépense rien. " +
    "Pour l'activer, relever son plafond, le désactiver ou le baisser : regler_releve_quotidien (groupe reglages-depenses, via charger_outils) ; l'activation passe toujours par une carte de confirmation du devis. " +
    "Sans siteId, utilise le site de la conversation.",
  genre: "LECTURE",
  schema,
  resumer: (e) => `Relevé quotidien du site ${e.siteId ?? "de la conversation"}`,
  executer: async (e, ctx) => {
    const site = await resoudreSite(ctx, e.siteId);
    if (!site.ok) return site.echec;
    const s = await getDailyStatus(site.site.id, { prisma: ctx.prisma, now: ctx.maintenant() });
    const q = s.quote;
    return reussite(
      {
        site: site.site,
        active: s.settings.enabled,
        etat: s.state,
        message: s.message,
        etiquettePrioritaire: s.priorityTag,
        plafondOptionUsd: usd(s.settings.monthlyCapUsd),
        devisConfirmeUsd: usd(s.settings.acceptedQuoteUsd),
        confirmeLe: s.settings.acceptedAt,
        devis: {
          motsClesPrioritaires: q.keywords,
          appareils: q.devices,
          jours: q.days,
          relevesParMois: q.tasksPerMonth,
          prixUnitaireUsd: usd(q.unitUsd),
          coutMensuelMaxUsd: usd(q.maxMonthlyUsd),
          limiteEffectiveUsd: usd(q.effectiveLimitUsd),
          depassePlafondOption: q.exceedsOptionCap,
          depasseResteDataForSeo: q.exceedsGlobalRemaining,
          lignes: q.lines,
        },
        mois: s.month,
        depenseMoisUsd: usd(s.monthSpentUsd),
        resteOptionUsd: usd(s.optionRemainingUsd),
        resteDataForSeoUsd: usd(s.globalRemainingUsd),
        relevesReservesAujourdhui: s.reservedToday,
        dernierJourReleve: s.lastDay,
        dataForSeoConfigure: s.dataForSeoConfigured,
        cheminEcran: `/seo/${site.site.id}/positions`,
      },
      s.settings.enabled ? `Relevé quotidien actif (${q.keywords} mot(s)-clé(s) prioritaire(s))` : "Relevé quotidien désactivé",
    );
  },
});
