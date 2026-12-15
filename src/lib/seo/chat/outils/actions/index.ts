/**
 * Outils d'ACTION du superviseur pour le chat (lot 3) : devis et lancement des actions du centre de pilotage, recommandations de la
 * boîte du superviseur (création, application, rejet, réouverture, « faite »), règles d'automatisation d'un site.
 *
 * Règle d'or : chaque outil passe par le SERVICE métier existant (devis, plafonds, anti-doublon, journaux `SeoCentreExecution` et
 * `SeoActionRun`), jamais par une écriture Prisma directe. Les réglages de l'autopilote (`regler_autopilote`) sont permis sans
 * confirmation (décision de l'utilisateur du 2026-12-13), avec les mêmes validations que l'écran ; `NEVER_AUTO_APPROVED_SOURCES` reste appliqué.
 * La fusion d'une PR (`fusionner_pr`) passe par `mergeRecommendationNow` (même chemin que l'autopilote) : sans confirmation quand tous les contrôles
 * passent et que le vérificateur est favorable (décision du 2026-12-13), avec confirmation si un garde-fou serait passé.
 * Volontairement ABSENTE : l'approbation d'une recommandation sans passer par « appliquer ».
 * Le registre (`../registre.ts`) agrège cette liste ; le test d'intégrité la vérifie.
 */
import type { OutilChat } from "../contrat";
import { appliquerRecommandation } from "./appliquer";
import { reglerAutopilote } from "./autopilote";
import { reglerAutomatisation } from "./automatisation";
import { devisActionCentre, lancerActionCentre } from "./centre";
import { fusionnerPr } from "./fusionner-pr";
import { releverTop10MotCle } from "./releve-top10";
import { creerRecommandation, marquerRecommandationFaite, rejeterRecommandation, rouvrirRecommandation } from "./recommandations";

export const OUTILS_ACTIONS: readonly OutilChat[] = [
  devisActionCentre,
  lancerActionCentre,
  creerRecommandation,
  appliquerRecommandation,
  rejeterRecommandation,
  rouvrirRecommandation,
  marquerRecommandationFaite,
  reglerAutomatisation,
  reglerAutopilote,
  fusionnerPr,
  releverTop10MotCle,
];
