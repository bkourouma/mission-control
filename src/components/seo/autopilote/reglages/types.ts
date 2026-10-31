import type { AutopilotGlobalPolicy, AutopilotSiteOverride, EffectiveAutopilotPolicy } from "@/lib/seo/autopilote/types";

/**
 * Contrat entre les routes `/api/seo/autopilote/politique`, `/api/seo/[siteId]/autopilote/politique` et les écrans de réglage.
 * Les dates voyagent en texte ISO ; aucune valeur secrète n'y figure (seulement des indicateurs vrai/faux sur l'environnement).
 */

type WithIsoDates<T, K extends keyof T> = Omit<T, K> & { [P in K]: string | null };

export type GlobalPolicyDto = WithIsoDates<AutopilotGlobalPolicy, "authSwitchedAt" | "updatedAt">;
export type SiteOverrideDto = WithIsoDates<AutopilotSiteOverride, "pausedAt" | "updatedAt">;
/** Politique effective d'un site (aucune date : tel quel). */
export type SiteEffectiveDto = EffectiveAutopilotPolicy;

/** État général de l'autopilote : actif, ou éteint par la variable d'environnement, par le superviseur éteint ou par la politique. */
export const GENERAL_STATES = ["ACTIVE", "OFF_ENV", "OFF_SUPERVISOR", "OFF_POLICY"] as const;
export type GeneralState = (typeof GENERAL_STATES)[number];

/** État des fusions automatiques : actives, ou suspendues pour une raison (par ordre de priorité). */
export const MERGE_STATES = ["ACTIVE", "OFF_GENERAL", "OFF_POLICY", "OFF_ENV", "NO_TOKEN"] as const;
export type MergeState = (typeof MERGE_STATES)[number];

/** Ce que l'environnement du serveur autorise (indicateurs seulement, jamais de valeur). */
export interface AutopilotEnvDto {
  /** `MC_SEO_AUTONOMY_ENABLED` : mise en service volontaire du cycle. */
  cycleEnabled: boolean;
  /** `MC_SEO_SUPERVISOR_ENABLED` : superviseur SEO en service. */
  supervisorEnabled: boolean;
  /** `MC_SEO_AUTONOMY_MERGE_ENABLED` : fusions permises par l'environnement. */
  mergeAllowedByEnv: boolean;
  /** Un jeton de fusion est configuré (sa valeur n'est jamais transmise). */
  mergeTokenConfigured: boolean;
}

/** Résumé d'un site dans l'écran global. */
export interface SiteSummaryDto {
  siteId: string;
  name: string;
  domain: string;
  repoLinked: boolean;
  active: boolean;
  /** Règle (`AutopilotRule`) qui rend le site inactif, sinon null. */
  inactiveReason: string | null;
  mergeActive: boolean;
  mergeInactiveReason: string | null;
  paused: boolean;
}

/** Réponse de GET et PUT `/api/seo/autopilote/politique`. */
export interface GlobalPolicyResponse {
  policy: GlobalPolicyDto;
  env: AutopilotEnvDto;
  state: GeneralState;
  mergeState: MergeState;
  /** Dépense IA du mois, si elle est mesurable ; null sinon. */
  spentThisMonthUsd: number | null;
  sites: SiteSummaryDto[];
}

/** Réponse de GET, PUT et POST (suspension) `/api/seo/[siteId]/autopilote/politique`. */
export interface SitePolicyResponse {
  siteId: string;
  /** Surcharge du site ; null s'il n'en a aucune (tout est hérité). */
  override: SiteOverrideDto | null;
  effective: SiteEffectiveDto;
  /** Politique globale : valeurs héritées quand un champ de la surcharge est vide. */
  global: GlobalPolicyDto;
  env: AutopilotEnvDto;
  state: GeneralState;
  mergeState: MergeState;
}

export type SuspensionAction = "suspendre" | "reprendre";
