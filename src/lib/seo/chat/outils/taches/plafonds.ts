/**
 * Outil de RÉGLAGE des plafonds mensuels de dépense IA du chat (lot 4).
 *
 * Plafonds réglables depuis le chat :
 *  - `ia_mensuel`   : plafond global de dépense IA du mois (`setAiMonthlyCap`, `src/lib/seo/ai/spend.ts`, service de la route
 *                     `/api/seo/[siteId]/ia`) ;
 *  - `chat_mensuel` : plafond de la discussion elle-même (`ecrirePlafondChatUsd`, `../../store`).
 * Le plafond DataForSEO n'est PAS réglable ici : il n'existe que comme variable d'environnement du serveur
 * (`DATAFORSEO_MONTHLY_CAP_USD`, `src/lib/dataforseo/caps.ts`), aucun service d'écriture n'existe (hors périmètre).
 *
 * Politique de confirmation (choix prudent, validé par l'utilisateur dans le brief) : RELEVER un plafond autorise plus de
 * dépense => confirmation TOUJOURS (résumé calculé par le serveur à partir du plafond lu en base) ; le BAISSER (ou le laisser
 * identique) ne peut que réduire la dépense => exécuté sans confirmation. Un plafond qui n'a jamais été réglé est lu comme sa
 * valeur par défaut effective.
 */
import { z } from "zod";
import { AiSettingsError, getAiMonthlyCap, setAiMonthlyCap } from "@/lib/seo/ai/spend";
import { MAX_AI_MONTHLY_CAP_USD } from "@/lib/seo/ai/types";
import { ErreurStoreChat, ecrirePlafondChatUsd, lirePlafondChatUsd } from "../../store";
import { MAX_CHAT_MONTHLY_CAP_USD } from "../../types";
import { definirOutil, echec, reussite, type ContexteEvaluation, type DecisionPolitique, type OutilChat, type ResultatEchec } from "../contrat";
import { dollars } from "./commun";

const PLAFONDS = ["ia_mensuel", "chat_mensuel"] as const;
type Plafond = (typeof PLAFONDS)[number];

const LIBELLES: Record<Plafond, string> = {
  ia_mensuel: "plafond mensuel de dépense IA (tous usages)",
  chat_mensuel: "plafond mensuel de la discussion avec le superviseur",
};

const MAX_PAR_PLAFOND: Record<Plafond, number> = { ia_mensuel: MAX_AI_MONTHLY_CAP_USD, chat_mensuel: MAX_CHAT_MONTHLY_CAP_USD };
const BORNE_HAUTE = Math.max(...Object.values(MAX_PAR_PLAFOND));

const schema = z.object({
  plafond: z.enum(PLAFONDS).describe("« ia_mensuel » : plafond global de dépense IA du mois ; « chat_mensuel » : plafond de la discussion elle-même."),
  montantUsd: z.number().min(0.01).max(BORNE_HAUTE).describe("Nouveau plafond mensuel, en dollars (0,01 au minimum ; 1 000 au maximum)."),
});
type Entrees = z.infer<typeof schema>;

/** Plafond actuellement appliqué (valeur par défaut comprise). */
async function lirePlafond(plafond: Plafond, ctx: Pick<ContexteEvaluation, "prisma">): Promise<number> {
  return plafond === "ia_mensuel"
    ? getAiMonthlyCap(ctx.prisma as unknown as Parameters<typeof getAiMonthlyCap>[0])
    : lirePlafondChatUsd({ prisma: ctx.prisma });
}

function refusBorne(e: Entrees): ResultatEchec | null {
  const max = MAX_PAR_PLAFOND[e.plafond];
  return e.montantUsd > max ? echec("ENTREES_INVALIDES", `Ce plafond ne peut pas dépasser ${dollars(max)}.`) : null;
}

export const reglerPlafond = definirOutil({
  nom: "regler_plafond",
  groupe: "reglages-depenses",
  libelle: "Réglage d'un plafond de dépense",
  description:
    "Règle un plafond MENSUEL de dépense en dollars : « ia_mensuel » (plafond global des appels IA : analyses, rédaction, discussion…) " +
    "ou « chat_mensuel » (plafond de cette discussion). RELEVER un plafond autorise plus de dépense : une confirmation de l'utilisateur " +
    "est toujours demandée (rien n'est modifié avant sa réponse). Le BAISSER s'applique tout de suite, sans confirmation. " +
    "Bornes : 0,01 à 1 000 dollars. Le plafond DataForSEO n'est pas réglable ici (variable du serveur). " +
    "Ne relevez un plafond que si l'utilisateur le demande explicitement, avec le montant voulu.",
  genre: "ECRITURE",
  schema,
  resumer: (e) => `Régler le ${LIBELLES[e.plafond]} à ${dollars(e.montantUsd)}`,
  confirmation: {
    mode: "SELON_ENTREES",
    decider: async (e, ctx): Promise<DecisionPolitique | ResultatEchec> => {
      const refus = refusBorne(e);
      if (refus) return refus;
      const actuel = await lirePlafond(e.plafond, ctx);
      if (e.montantUsd > actuel + 1e-9) {
        return {
          confirmer: true,
          resume: `Relever le ${LIBELLES[e.plafond]} de ${dollars(actuel)} à ${dollars(e.montantUsd)} : autorise plus de dépense`,
          coutEstimeUsd: 0,
          siteId: null,
        };
      }
      return {
        confirmer: false,
        resume: `Baisser le ${LIBELLES[e.plafond]} de ${dollars(actuel)} à ${dollars(e.montantUsd)}`,
        coutEstimeUsd: 0,
        siteId: null,
      };
    },
  },
  executer: async (e, ctx) => {
    const refus = refusBorne(e);
    if (refus) return refus;
    try {
      const avant = await lirePlafond(e.plafond, ctx);
      const apres =
        e.plafond === "ia_mensuel"
          ? await setAiMonthlyCap(e.montantUsd, ctx.prisma as unknown as Parameters<typeof setAiMonthlyCap>[1])
          : await ecrirePlafondChatUsd(e.montantUsd, { prisma: ctx.prisma, maintenant: ctx.maintenant });
      return reussite(
        { plafond: e.plafond, avantUsd: avant, apresUsd: apres, cheminEcran: "/seo/superviseur" },
        `Plafond réglé : ${LIBELLES[e.plafond]} passe de ${dollars(avant)} à ${dollars(apres)}`,
      );
    } catch (erreur) {
      if (erreur instanceof AiSettingsError || (erreur instanceof ErreurStoreChat && erreur.code === "PLAFOND_INVALIDE")) {
        return echec("ENTREES_INVALIDES", erreur.message);
      }
      throw erreur;
    }
  },
});

export const OUTILS_PLAFONDS: readonly OutilChat[] = [reglerPlafond];
