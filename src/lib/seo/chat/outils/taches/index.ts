/**
 * Outils de TÂCHES et de RÉGLAGES du chat (lot 4) : plan d'actions SEO, kanban des projets, demandes confiées à Claude,
 * mots-clés suivis et concurrents, plafonds de dépense, alertes, annotations, documents de rédaction. Chaque outil écrit par le
 * SERVICE métier qu'appelle la route de l'écran correspondant (voir l'en-tête de chaque module) et porte une politique de
 * confirmation explicite. Le registre (`../registre.ts`) agrège cette liste ; le test d'intégrité la vérifie.
 *
 * Toute suppression (y compris archiver ou supprimer un site entier) est possible depuis le chat, TOUJOURS avec confirmation
 * (décision de l'utilisateur) : résumé chiffré calculé par le serveur, rien d'écrit avant la réponse, objet introuvable ou hors
 * périmètre refusé avant la carte. Voir `suppressions-sites.ts`, `suppressions-contenus.ts`, `suppressions-divers.ts`.
 *
 * Écritures laissées HORS de ces outils (données que le chat ne lit pas, donc qu'il ne supprime pas à l'aveugle) : authentification
 * et 2FA, comptes de messagerie et e-mails, CRM (contacts, activités, formulaires), événements et invités, messages WhatsApp,
 * secrets (clés IndexNow et de vitesse réelle, jetons), connexions YouTube, plafond DataForSEO (variable d'environnement),
 * e-mails d'alertes, génération payante de texte. Les réglages de l'autopilote et la fusion de PR relèvent du lot 3 (outils
 * de l'autopilote et du superviseur), pas de ce dossier.
 */
import type { OutilChat } from "../contrat";
import { OUTILS_ALERTES } from "./alertes";
import { OUTILS_ANNOTATIONS } from "./annotations";
import { OUTILS_CLAUDE } from "./claude";
import { OUTILS_KANBAN } from "./kanban";
import { OUTILS_MOTS_CLES } from "./mots-cles";
import { OUTILS_PLAFONDS } from "./plafonds";
import { OUTILS_PLAN_ACTIONS } from "./plan-actions";
import { OUTILS_REDACTION } from "./redaction";
import { OUTILS_RELEVE_QUOTIDIEN } from "./releve-quotidien";
import { OUTILS_SUPPRESSIONS_CONTENUS } from "./suppressions-contenus";
import { OUTILS_SUPPRESSIONS_DIVERS } from "./suppressions-divers";
import { OUTILS_SUPPRESSIONS_SITES } from "./suppressions-sites";

export const OUTILS_TACHES: readonly OutilChat[] = [
  ...OUTILS_PLAN_ACTIONS,
  ...OUTILS_KANBAN,
  ...OUTILS_CLAUDE,
  ...OUTILS_MOTS_CLES,
  ...OUTILS_PLAFONDS,
  ...OUTILS_RELEVE_QUOTIDIEN,
  ...OUTILS_ALERTES,
  ...OUTILS_ANNOTATIONS,
  ...OUTILS_REDACTION,
  ...OUTILS_SUPPRESSIONS_SITES,
  ...OUTILS_SUPPRESSIONS_CONTENUS,
  ...OUTILS_SUPPRESSIONS_DIVERS,
];
