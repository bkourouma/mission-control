/**
 * Outil de RÉGLAGE du relevé quotidien optionnel des mots-clés prioritaires (`regler_releve_quotidien`).
 *
 * Écrit par le service de l'écran (`updateDailySettings`, `src/lib/seo/rank-daily/service.ts`, appelé par la route
 * `/api/seo/<siteId>/positions/releve-quotidien`) : mêmes validations, mêmes bornes (plafond de l'option 0,1 à 50 $), même devis.
 *
 * Politique de confirmation (règle de sécurité : une option qui peut DÉPENSER n'est jamais activée sans carte) :
 *  - ACTIVER l'option, ou RELEVER le plafond d'une option active : carte de confirmation, `coutEstimeUsd` = devis mensuel MAXIMAL
 *    courant (mots-clés prioritaires × appareils × 30 jours × 0,0066 $), résumé calculé par le serveur (devis, plafond, nombre de
 *    mots-clés) ;
 *  - DÉSACTIVER ou BAISSER le plafond : ne peut que réduire la dépense, exécuté sans carte (coût 0).
 * À l'exécution après confirmation, le devis est RECALCULÉ : s'il dépasse le coût confirmé (plafond de dépense de l'appel), rien
 * n'est activé (`PLAFOND`) ; sinon il est envoyé tel quel au service comme devis confirmé (un 409 `quote_changed` devient un échec
 * clair, jamais une activation au mauvais prix). Activer ne dépense rien tout de suite (`coutReelUsd` = 0) : les relevés partent
 * ensuite chaque jour, dans la limite du plafond de l'option et du plafond mensuel DataForSEO. Aucun appel DataForSEO ici.
 */
import { z } from "zod";
import { EPSILON_USD } from "@/lib/seo/superviseur/centre/lanceurs/plafond";
import { DAILY_CAP_MAX_USD, DAILY_CAP_MIN_USD } from "@/lib/seo/rank-daily/logic";
import { DailyConfirmationError, getDailyQuote, getDailySettings, updateDailySettings, type DailyQuoteResult, type DailySettings } from "@/lib/seo/rank-daily/service";
import { definirOutil, echec, plafondDepenseUsd, reussite, type ContexteEvaluation, type DecisionPolitique, type OutilChat, type ResultatEchec } from "../contrat";
import { dollars, echecDepuisErreur } from "./commun";

const schema = z.object({
  siteId: z.string().min(1).max(64).describe("Identifiant du site (voir lister_sites)."),
  enabled: z.boolean().nullable().describe("true : activer le relevé quotidien (carte de confirmation du devis) ; false : le désactiver ; null : ne pas changer l'état."),
  monthlyCapUsd: z
    .number()
    .min(DAILY_CAP_MIN_USD)
    .max(DAILY_CAP_MAX_USD)
    .nullable()
    .describe(`Plafond mensuel PROPRE à l'option, en dollars (${DAILY_CAP_MIN_USD} à ${DAILY_CAP_MAX_USD}) ; null : ne pas changer. Le relever (option active) demande une confirmation.`),
});
type Entrees = z.infer<typeof schema>;

/** Ce que l'appel ferait : états suivants, et si cela peut autoriser de la dépense (activer, ou relever le plafond d'une option active). */
function plan(e: Entrees, actuel: DailySettings) {
  const enabled = e.enabled ?? actuel.enabled;
  const plafond = e.monthlyCapUsd ?? actuel.monthlyCapUsd;
  const activation = enabled && !actuel.enabled;
  const relevement = enabled && actuel.enabled && plafond > actuel.monthlyCapUsd + 1e-9;
  return { enabled, plafond, activation, relevement, payant: activation || relevement };
}

type Chargement = { ok: true; actuel: DailySettings } | { ok: false; refus: ResultatEchec };

/** Site existant ; archivé : seule la désactivation est permise (même règle que la route). Lecture seule. */
async function charger(e: Entrees, ctx: Pick<ContexteEvaluation, "prisma">): Promise<Chargement> {
  if (e.enabled === null && e.monthlyCapUsd === null) {
    return { ok: false, refus: echec("ENTREES_INVALIDES", "Indiquez ce qu'il faut régler : « enabled » (activer ou désactiver) et/ou « monthlyCapUsd » (plafond de l'option).") };
  }
  const site = await ctx.prisma.site.findUnique({ where: { id: e.siteId }, select: { id: true, archivedAt: true } });
  if (!site) return { ok: false, refus: echec("INTROUVABLE", "Ce site n'existe pas.") };
  if (site.archivedAt && e.enabled !== false) {
    return { ok: false, refus: echec("INDISPONIBLE", "Ce site est archivé : le relevé quotidien ne peut plus être modifié (seule la désactivation reste possible).") };
  }
  return { ok: true, actuel: await getDailySettings(e.siteId, { prisma: ctx.prisma }) };
}

function refusSansMotCle(): ResultatEchec {
  return echec("ENTREES_INVALIDES", "Aucun mot-clé suivi ne porte l'étiquette prioritaire avec un lieu connu : étiquetez d'abord les mots-clés à relever chaque jour (écran Mots-clés), puis réessayez.");
}

function resumeCarte(actuel: DailySettings, p: ReturnType<typeof plan>, quote: DailyQuoteResult): string {
  const base = `${quote.keywords} mot(s)-clé(s) prioritaire(s) × ${quote.devices} appareils × ${quote.days} jours × ${quote.unitUsd.toFixed(4).replace(".", ",")} $ = ${dollars(quote.maxMonthlyUsd)} au plus par mois`;
  const depassement = quote.maxMonthlyUsd > p.plafond + 1e-9 ? ` ; le plafond de l'option (${dollars(p.plafond)}) arrêtera les relevés avant` : "";
  return p.activation
    ? `Activer le relevé quotidien : ${base}${depassement}. Plafond de l'option : ${dollars(p.plafond)} par mois`
    : `Relever le plafond du relevé quotidien de ${dollars(actuel.monthlyCapUsd)} à ${dollars(p.plafond)} par mois (devis : ${base}${depassement})`;
}

export const reglerReleveQuotidien = definirOutil({
  nom: "regler_releve_quotidien",
  groupe: "reglages-depenses",
  libelle: "Réglage du relevé quotidien des mots-clés prioritaires",
  description:
    "Active ou désactive le relevé QUOTIDIEN optionnel des mots-clés prioritaires d'un site (désactivé par défaut) et règle son plafond mensuel propre (0,1 à 50 dollars, 2 par défaut). " +
    "ACTIVER l'option, ou RELEVER son plafond quand elle est active, peut autoriser de la dépense : une carte de confirmation avec le devis (mots-clés prioritaires × appareils × 30 jours × 0,0066 $, coût mensuel maximal) " +
    "est TOUJOURS demandée, rien n'est modifié avant la réponse de l'utilisateur. DÉSACTIVER ou BAISSER le plafond s'applique tout de suite, sans carte. " +
    "Le devis est recalculé au moment de la confirmation ; s'il a changé, l'activation est refusée. Les relevés partent ensuite chaque jour dans la limite du plafond de l'option et du plafond mensuel DataForSEO ; activer ne dépense rien sur le moment. " +
    "Lisez d'abord l'état avec lire_releve_quotidien (groupe positions-mots-cles, via charger_outils). N'activez que si l'utilisateur le demande explicitement ; n'invente jamais un plafond.",
  genre: "ECRITURE",
  schema,
  resumer: (e) => {
    const parties = [e.enabled === null ? null : e.enabled ? "activer" : "désactiver", e.monthlyCapUsd === null ? null : `plafond ${dollars(e.monthlyCapUsd)}`].filter(Boolean);
    return `Régler le relevé quotidien du site ${e.siteId} : ${parties.join(", ") || "aucun changement"}`;
  },
  confirmation: {
    mode: "SELON_ENTREES",
    // Ne fait que LIRE (réglage, devis). Le résumé est calculé ici, jamais par le modèle.
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      const c = await charger(e, ctx);
      if (!c.ok) return c.refus;
      const p = plan(e, c.actuel);
      if (!p.payant) {
        return {
          confirmer: false,
          resume: p.enabled ? `Baisser le plafond du relevé quotidien de ${dollars(c.actuel.monthlyCapUsd)} à ${dollars(p.plafond)}` : "Désactiver le relevé quotidien (seul le relevé hebdomadaire continue)",
          coutEstimeUsd: 0,
          siteId: e.siteId,
        };
      }
      const quote = await getDailyQuote(e.siteId, { prisma: ctx.prisma, now: ctx.maintenant(), optionCapUsd: p.plafond });
      if (p.activation && quote.keywords === 0) return refusSansMotCle();
      return { confirmer: true, resume: resumeCarte(c.actuel, p, quote), coutEstimeUsd: quote.maxMonthlyUsd, siteId: e.siteId };
    },
  },
  executer: async (e, ctx) => {
    const c = await charger(e, ctx);
    if (!c.ok) return c.refus;
    const p = plan(e, c.actuel);
    const patch: { enabled?: boolean; monthlyCapUsd?: number; confirmedQuoteUsd?: number } = {};
    if (e.enabled !== null) patch.enabled = e.enabled;
    if (e.monthlyCapUsd !== null) patch.monthlyCapUsd = e.monthlyCapUsd;
    try {
      if (p.payant) {
        if (!ctx.confirme) return echec("DEVIS_REQUIS", "Activer ou relever le plafond du relevé quotidien exige la confirmation du devis par l'utilisateur : rien n'a été modifié.");
        // Devis RECALCULÉ maintenant : il doit tenir dans le coût que l'utilisateur a confirmé sur la carte.
        const quote = await getDailyQuote(e.siteId, { prisma: ctx.prisma, now: ctx.maintenant(), optionCapUsd: p.plafond });
        if (p.activation && quote.keywords === 0) return refusSansMotCle();
        if (quote.maxMonthlyUsd > plafondDepenseUsd(ctx) + EPSILON_USD) {
          return echec("PLAFOND", `Le devis est maintenant de ${dollars(quote.maxMonthlyUsd)} par mois, au-dessus du montant confirmé (${dollars(plafondDepenseUsd(ctx))}) : rien n'a été activé. Redemandez l'activation pour confirmer le nouveau devis.`);
        }
        patch.confirmedQuoteUsd = quote.maxMonthlyUsd;
      }
      const statut = await updateDailySettings(e.siteId, patch, { prisma: ctx.prisma, now: ctx.maintenant() });
      return reussite(
        {
          siteId: e.siteId,
          active: statut.settings.enabled,
          plafondOptionUsd: statut.settings.monthlyCapUsd,
          devisConfirmeUsd: statut.settings.acceptedQuoteUsd,
          coutMensuelMaxUsd: statut.quote.maxMonthlyUsd,
          etat: statut.state,
          message: statut.message,
          cheminEcran: `/seo/${e.siteId}/positions`,
        },
        statut.settings.enabled
          ? `Relevé quotidien actif, plafond ${dollars(statut.settings.monthlyCapUsd)} par mois (aucune dépense à l'activation)`
          : "Relevé quotidien désactivé",
        0,
      );
    } catch (erreur) {
      if (erreur instanceof DailyConfirmationError) {
        return echec(
          "PLAFOND",
          erreur.code === "quote_changed"
            ? `Le devis a changé pendant l'opération (maintenant ${dollars(erreur.quote.maxMonthlyUsd)} par mois) : rien n'a été activé. Redemandez l'activation pour confirmer le nouveau devis.`
            : erreur.message,
        );
      }
      return echecDepuisErreur(erreur);
    }
  },
});

export const OUTILS_RELEVE_QUOTIDIEN: readonly OutilChat[] = [reglerReleveQuotidien];
