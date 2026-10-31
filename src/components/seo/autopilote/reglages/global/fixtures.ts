import { AUTOPILOT_POLICY_DEFAULTS } from "@/lib/seo/autopilote/types";
import type { GlobalPolicyDto, GlobalPolicyResponse, SiteSummaryDto } from "../types";

/** Données de test (aucun appel réel). */

export const POLICY: GlobalPolicyDto = {
  ...AUTOPILOT_POLICY_DEFAULTS,
  autoApproveKinds: [...AUTOPILOT_POLICY_DEFAULTS.autoApproveKinds],
  autoApproveSources: [...AUTOPILOT_POLICY_DEFAULTS.autoApproveSources],
  autoApprovePriorities: [...AUTOPILOT_POLICY_DEFAULTS.autoApprovePriorities],
  autoApproveEfforts: [...AUTOPILOT_POLICY_DEFAULTS.autoApproveEfforts],
  protectedPaths: ["src/contenu/**"],
  currentAuthMode: "API",
  authSwitchedAt: null,
  updatedBy: null,
  updatedAt: null,
};

export const SITES: SiteSummaryDto[] = [
  { siteId: "s1", name: "Alliance Consultants", domain: "allianceconsultants.net", repoLinked: true, active: true, inactiveReason: null, mergeActive: true, mergeInactiveReason: null, paused: false },
  { siteId: "s 2", name: "ImmoTopia", domain: "immotopia.cloud", repoLinked: false, active: false, inactiveReason: "REPO_NOT_LINKED", mergeActive: false, mergeInactiveReason: "REPO_NOT_LINKED", paused: false },
  { siteId: "s3", name: "CliniquePro", domain: "cliniquepro.net", repoLinked: true, active: true, inactiveReason: null, mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true },
];

export const RESPONSE: GlobalPolicyResponse = {
  policy: POLICY,
  env: { cycleEnabled: true, supervisorEnabled: true, mergeAllowedByEnv: true, mergeTokenConfigured: true },
  state: "ACTIVE",
  mergeState: "ACTIVE",
  spentThisMonthUsd: 12.5,
  sites: SITES,
};
