/**
 * Outils de LECTURE du chat avec le superviseur SEO (lot 2). Tous : genre `LECTURE`, aucune confirmation, aucune écriture,
 * aucune dépense, aucun appel réseau. Le registre (`../registre.ts`) agrège cette liste ; le test d'intégrité la vérifie.
 *
 * Deux étages :
 * - outils DÉDIÉS (un fichier par domaine) : synthèses compactes et chiffrées ;
 * - outils GÉNÉRIQUES (`decrire_donnees`, `interroger_donnees`) : lecture bornée de tout modèle classé LISIBLE dans
 *   `classement.ts` (classement fermé de TOUS les modèles Prisma : un futur modèle n'est jamais exposé par défaut).
 */
import type { OutilChat } from "../contrat";
import { lireAlertesSeo, lireAlertesSysteme } from "./alertes";
import { lireAuditTechnique, lireDonneesStructurees, lireIndexation, lireVitessePagespeed } from "./audit";
import { lireAutopilote } from "./autopilote";
import { lireBacklinks } from "./backlinks";
import { lireChangementsPageClassee } from "./changements-page";
import { lireConcurrents } from "./concurrents";
import { lireDepenses, lirePlafonds } from "./depenses";
import { decrireDonnees, interrogerDonnees } from "./donnees-generiques";
import { outilComparerPages, outilLirePageEnLigne } from "./page-en-ligne";
import { lireIdeesSeo, lireTachesSeo } from "./plan-actions";
import { lireIndiceVisibilite } from "./indice-visibilite";
import { lireHistoriqueMotCle, lirePositions, lireRelevesAConfirmer } from "./positions";
import { lireProjets } from "./projets";
import { lirePublicationsSeo } from "./publications";
import { lireSerpMotCle } from "./serp-mot-cle";
import { lireRapportsSeo } from "./rapports";
import { lireReleveQuotidien } from "./releve-quotidien";
import { lireDocumentsRedaction, lireOriginalite } from "./redaction";
import { lireRunClaude, lireRunsClaude, lireSessionsClaude } from "./runs-claude";
import { lirePullRequestOutil } from "./pull-request";
import { lireSearchConsole } from "./search-console";
import { lireVueEnsembleSite, listerSites } from "./sites";
import { lireCentrePilotage, lireExecutionsCentre, lirePassagesSuperviseur, lireRecommandation, lireRecommandations } from "./superviseur";
import { lireTraficSite, lireVisitesSitesSuivis } from "./trafic";
import { lireRobotsEtReferentsIa, lireVisibiliteIa } from "./visibilite-ia";
import { lireYoutube } from "./youtube";

export const OUTILS_LECTURE: readonly OutilChat[] = [
  // Sites
  listerSites,
  lireVueEnsembleSite,
  // Superviseur, centre de pilotage, autopilote
  lireRecommandations,
  lireRecommandation,
  lireCentrePilotage,
  lireExecutionsCentre,
  lirePassagesSuperviseur,
  lireAutopilote,
  lirePullRequestOutil,
  // Positions, Search Console, trafic
  lirePositions,
  lireHistoriqueMotCle,
  lireChangementsPageClassee,
  lireSerpMotCle,
  lireRelevesAConfirmer,
  lireReleveQuotidien,
  lireIndiceVisibilite,
  lireSearchConsole,
  lireTraficSite,
  lireVisitesSitesSuivis,
  // Audit, vitesse, indexation
  lireAuditTechnique,
  lireVitessePagespeed,
  lireDonneesStructurees,
  lireIndexation,
  outilLirePageEnLigne,
  outilComparerPages,
  // Backlinks, concurrents, visibilité IA
  lireBacklinks,
  lireConcurrents,
  lireVisibiliteIa,
  lireRobotsEtReferentsIa,
  // Rédaction, plan d'actions, alertes, rapports, publications
  lireDocumentsRedaction,
  lireOriginalite,
  lireTachesSeo,
  lireIdeesSeo,
  lireAlertesSeo,
  lireRapportsSeo,
  lirePublicationsSeo,
  // Dépenses et plafonds
  lireDepenses,
  lirePlafonds,
  // Projets, dépôts, runs et sessions Claude, YouTube, système
  lireProjets,
  lireRunsClaude,
  lireRunClaude,
  lireSessionsClaude,
  lireYoutube,
  lireAlertesSysteme,
  // Outils génériques (tout le reste des modèles lisibles)
  decrireDonnees,
  interrogerDonnees,
];
