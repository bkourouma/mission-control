import type { RecommendationKind } from "@/lib/seo/superviseur/types";
import { PATTERN_HELP } from "../labels";

/** Textes d'aide propres à l'écran global (vouvoiement, sans jargon). */

/** Note sous l'origine « Positions » : jamais approuvée seule, même si la base la contient encore. */
export const NEVER_AUTO_SOURCE_NOTE = "Toujours à faire par vous : un relevé hebdomadaire peut se tromper, confirmez-le avant d'agir.";
/** Explication par origine jamais approuvée automatiquement (repli : `NEVER_AUTO_SOURCE_NOTE`). */
export const NEVER_AUTO_SOURCE_NOTES: Readonly<Record<string, string>> = {
  POSITIONS: NEVER_AUTO_SOURCE_NOTE,
  CHAT: "Toujours à faire par vous : une proposition née d'une discussion doit être validée par une personne avant d'agir.",
};

export const KIND_HELP: Record<RecommendationKind, string> = {
  CODE: "Une modification du site, proposée sous forme de proposition de modification (PR) : elle est soumise à relecture avant d'être mise en ligne.",
  WORDPRESS_DRAFT: "Un brouillon préparé dans WordPress.",
  EXTERNAL_AUTO: "Une action en dehors du site que l'autopilote peut faire seul.",
  EXTERNAL_MANUAL: "Toujours à faire par vous, jamais approuvé automatiquement",
};

export const GROUP_HELP = {
  kinds: "Cochez les types d'actions que l'autopilote peut approuver sans vous demander.",
  sources: "Seules les recommandations venant de ces origines sont approuvées seules.",
  priorities: "Seules les recommandations ayant ces priorités sont approuvées seules.",
  efforts: "Taille estimée du travail : décochez « Grand » pour garder les gros chantiers sous votre contrôle.",
} as const;

export const FIELD_HELP = {
  maxApprovalsPerDay: "Nombre maximum de recommandations approuvées seules en une journée, pour chaque site. 0 : aucune.",
  maxOpenPrs: "Nombre maximum de propositions de modification (PR) ouvertes en même temps, c'est-à-dire en attente de mise en ligne, pour chaque site.",
  maxMergesPerDay: "Nombre maximum de fusions (mises en ligne de modifications vérifiées) en une journée, pour chaque site. 0 : aucune.",
  siteMonthlyBudgetUsd: "Dépense maximale de l'IA par mois pour un site, en dollars. Au-delà, l'autopilote n'agit plus sur ce site jusqu'au mois suivant.",
  monthlyBudgetUsd: "Dépense maximale de l'IA par mois pour tous les sites ensemble, quand l'IA est utilisée avec une clé API (facturation à l'usage).",
  subscriptionMonthlyBudgetUsd:
    "Plafond mensuel quand l'IA est utilisée avec votre abonnement. Valeur au tarif API : un garde-fou, rien n'est facturé en abonnement.",
  authMode: "Choisit comment l'IA est payée : à l'usage avec une clé API, avec votre abonnement Claude, ou l'un puis l'autre.",
  apiUntil:
    "Le crédit offert pour la clé API expire à cette date. Jusqu'à ce jour inclus, la clé API est utilisée ; ensuite, l'abonnement prend le relais. Modifiable seulement pour « Clé API, puis abonnement à la date choisie ».",
  eventMinIntervalMinutes: "Temps minimal, en minutes, entre deux passages déclenchés par un événement (nouvelle analyse, alerte...) sur un même site.",
  weeklyAnalysis: "Lance une analyse complète de chaque site à intervalle régulier.",
  weeklyAnalysisIntervalDays: "Nombre de jours entre deux analyses complètes.",
  deployTimeoutMinutes: "Temps maximal, en minutes, pendant lequel l'autopilote attend la fin de la mise en ligne. Passé ce délai, il vous prévient sans rien annuler.",
  postDeploySettleSeconds: "Pause, en secondes, entre la fin de la mise en ligne et le contrôle des pages sur le site.",
  protectedPaths:
    `${PATTERN_HELP} Les pages légales, les prix, les formulaires, les secrets et la mise en ligne sont déjà protégés : ajoutez ici seulement ce qui doit l'être en plus. Une modification qui touche ces fichiers vous est toujours soumise.`,
} as const;
