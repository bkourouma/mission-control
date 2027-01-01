import type { AuthMode, AutopilotRule } from "@/lib/seo/autopilote/types";
import type { RecommendationKind } from "@/lib/seo/superviseur/types";
import type { GeneralState, MergeState } from "./types";

/**
 * Libellés français (vouvoiement) partagés par l'écran global et la section du site.
 * Règle : aucun nom de variable ni mot de développeur dans le texte principal ; les noms exacts
 * ne sont jamais affichés ; les précisions pour l'installation sont repliées, voir `generalTechnicalDetail` et `mergeTechnicalDetail`.
 * Vocabulaire : « fusionner » = mettre en ligne une modification vérifiée ; une « proposition de modification (PR) »
 * est une modification soumise à relecture avant sa mise en ligne.
 */


export const GENERAL_STATE_TITLES: Record<GeneralState, string> = {
  ACTIVE: "L'autopilote est actif",
  OFF_ENV: "L'autopilote est éteint",
  OFF_SUPERVISOR: "L'autopilote est éteint",
  OFF_POLICY: "L'autopilote est coupé",
};

/** Explication de chaque état. Pour « actif », préférez `generalStateReason` : elle tient compte de l'état des fusions. */
export const GENERAL_STATE_REASONS: Record<GeneralState, string> = {
  ACTIVE: "Il détecte, approuve, vérifie et met en ligne seul (on dit « fusionner »), dans les limites ci-dessous.",
  OFF_ENV:
    "L'autopilote n'est pas encore mis en service sur le serveur. Tant que ce n'est pas fait, il ne fait rien. Cela se règle à l'installation du serveur, pas depuis cet écran.",
  OFF_SUPERVISOR:
    "Le superviseur SEO, qui prépare les propositions, est éteint sur le serveur. Sans lui, l'autopilote ne fait rien. Cela se règle à l'installation du serveur, pas depuis cet écran.",
  OFF_POLICY:
    "Vous l'avez coupé avec l'interrupteur général : plus d'approbation, de vérification, de mise en ligne ni de rapport. La surveillance et le retour arrière des mises en ligne déjà faites continuent.",
};

/** Texte du bandeau d'état : ne promet des mises en ligne que si les fusions sont réellement actives. */
export function generalStateReason(state: GeneralState, mergeState: MergeState): string {
  if (state === "ACTIVE" && mergeState !== "ACTIVE") {
    return "Il détecte, approuve et vérifie seul ; les mises en ligne sont à l'arrêt (voir ci-dessous).";
  }
  return GENERAL_STATE_REASONS[state];
}

/** Précision pour la personne qui installe l'application (sans nom de réglage) ; null si rien à préciser. */
export function generalTechnicalDetail(state: GeneralState): string | null {
  if (state === "OFF_ENV") return "Pour la personne qui installe l'application : l'autopilote n'est pas mis en service dans la configuration du serveur.";
  if (state === "OFF_SUPERVISOR") return "Pour la personne qui installe l'application : le superviseur SEO est désactivé dans la configuration du serveur.";
  return null;
}

export const MERGE_STATE_LABELS: Record<MergeState, string> = {
  ACTIVE: "Fusions automatiques actives",
  OFF_GENERAL: "Fusions à l'arrêt (autopilote coupé ou éteint)",
  OFF_POLICY: "Fusions suspendues par vos réglages",
  OFF_ENV: "Fusions interdites par le serveur",
  NO_TOKEN: "Mises en ligne impossibles : l'autorisation de mise en ligne n'est pas configurée sur le serveur.",
};

export const MERGE_STATE_HINTS: Record<MergeState, string> = {
  ACTIVE: "Une modification vérifiée, dont les contrôles sont verts, est mise en ligne puis contrôlée en ligne.",
  OFF_GENERAL: "Tant que l'autopilote est coupé ou éteint, aucune mise en ligne automatique n'a lieu.",
  OFF_POLICY: "Les recommandations, les propositions de modification (PR) et les vérifications continuent ; rien n'est mis en ligne sans vous.",
  OFF_ENV: "Le serveur interdit les mises en ligne automatiques. Cela se règle à l'installation du serveur.",
  NO_TOKEN: "Il faut ajouter cette autorisation à l'installation du serveur ; sans elle, rien n'est mis en ligne seul.",
};

/** Précision sur les fusions pour la personne qui installe l'application ; null si rien à préciser. */
export function mergeTechnicalDetail(mergeState: MergeState): string | null {
  if (mergeState === "OFF_ENV") return "Pour la personne qui installe l'application : les mises en ligne automatiques sont interdites dans la configuration du serveur.";
  if (mergeState === "NO_TOKEN") return "Pour la personne qui installe l'application : il manque l'autorisation de mise en ligne sur les dépôts des sites.";
  return null;
}

/** Raison courte de l'arrêt des fusions, pour la liste des sites ; null si les fusions sont actives. */
/** Raison courte de l'arrêt des fusions quand l'état général n'est pas actif : « coupé » si c'est vous, « éteint » si c'est le serveur. */
export function generalStopReason(state: GeneralState): string {
  return state === "OFF_POLICY" ? "autopilote coupé" : "autopilote éteint";
}

export function mergeStopReason(mergeState: MergeState): string | null {
  switch (mergeState) {
    case "ACTIVE":
      return null;
    case "OFF_GENERAL":
      return "autopilote éteint";
    case "OFF_POLICY":
      return "fusions suspendues par vos réglages";
    case "OFF_ENV":
      return "interdites par le serveur";
    case "NO_TOKEN":
      return "autorisation de mise en ligne absente";
  }
}

/** Libellés simples des règles de l'autopilote (remplacent ceux de la bibliothèque, qui emploient des termes techniques). */
export const RULE_LABELS: Record<AutopilotRule, string> = {
  POLICY_MATCH: "Correspond à votre politique d'autonomie",
  KILL_SWITCH: "L'autopilote est coupé : plus d'approbation, de vérification, de mise en ligne ni de rapport (la surveillance et le retour arrière des mises en ligne déjà faites continuent)",
  SITE_DISABLED: "L'autopilote est coupé pour ce site",
  REPO_NOT_LINKED: "Aucun dépôt n'est relié à ce site",
  KIND_NOT_ALLOWED: "Ce type d'action n'est pas approuvé automatiquement",
  SOURCE_NOT_ALLOWED: "Cette source n'est pas approuvée automatiquement",
  PRIORITY_NOT_ALLOWED: "Cette priorité n'est pas approuvée automatiquement",
  EFFORT_NOT_ALLOWED: "Cet effort n'est pas approuvé automatiquement",
  ALREADY_HANDLED: "Une personne s'en est déjà occupée : l'autopilote n'y revient pas",
  CAP_APPROVALS_PER_DAY: "Plafond d'approbations du jour atteint pour ce site",
  CAP_OPEN_PRS: "Plafond de propositions de modification ouvertes atteint pour ce site",
  CAP_MERGES_PER_DAY: "Plafond de mises en ligne du jour atteint pour ce site",
  CAP_SITE_BUDGET: "Budget IA du mois atteint pour ce site",
  CAP_GLOBAL_BUDGET: "Budget IA du mois atteint pour l'ensemble des sites",
  MERGE_DISABLED: "Les fusions automatiques sont coupées",
  SITE_PAUSED: "Les fusions de ce site sont suspendues",
  PROTECTED_PATH: "La modification touche un fichier protégé",
  VERIFIER_REQUIRED: "Le second agent n'a pas encore validé la dernière version",
  VERIFIER_REFUSED: "Le second agent a refusé la modification",
  CI_NOT_GREEN: "Les contrôles automatiques ne sont pas tous réussis",
  NOT_MERGEABLE: "La proposition de modification ne peut pas être mise en ligne en l'état",
  PUBLICATION_BLOCKED: "Un problème technique de la page bloque la mise en ligne",
  MERGE_IN_FLIGHT: "Une autre mise en ligne de ce dépôt n'est pas encore terminée",
  DEPLOY_UNHEALTHY: "La dernière mise en ligne de ce dépôt n'est pas saine",
  MERGE_TOKEN_MISSING: "L'autorisation de mise en ligne n'est pas configurée sur le serveur",
};

/** Libellés d'affichage des modes de paiement de l'IA. */
export const AUTH_MODE_DISPLAY: Record<AuthMode, string> = {
  API: "Clé API (paiement à l'usage)",
  SUBSCRIPTION: "Abonnement Claude",
  API_THEN_SUBSCRIPTION: "Clé API, puis abonnement à la date choisie",
};

/** Libellés d'affichage des types d'actions (sans terme de développeur). */
export const KIND_DISPLAY: Record<RecommendationKind, string> = {
  CODE: "Modification du site (proposition de modification, PR)",
  WORDPRESS_DRAFT: "Brouillon WordPress",
  EXTERNAL_MANUAL: "Action à faire vous-même",
  EXTERNAL_AUTO: "Action externe automatique",
};

/** Explication des motifs de chemins, partagée par tous les champs de chemins. */
export const PATTERN_HELP =
  "Un chemin par ligne ; * remplace n'importe quel nom dans un dossier, ** remplace n'importe quels dossiers : par exemple « docs/** » protège tout le dossier docs, « **/tarifs* » tout fichier dont le nom commence par tarifs.";
