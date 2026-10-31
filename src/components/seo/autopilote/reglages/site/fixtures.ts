import { AUTOPILOT_POLICY_DEFAULTS, DEFAULT_PROTECTED_PATHS } from "@/lib/seo/autopilote/types";
import type { SiteOverrideDto, SitePolicyResponse } from "../types";

/** Jeux de données des tests (aucun appel réel). */

export const emptyOverride = (over: Partial<SiteOverrideDto> = {}): SiteOverrideDto => ({
  siteId: "s1",
  enabled: null,
  mergeEnabled: null,
  autoApproveKinds: null,
  autoApproveSources: null,
  autoApprovePriorities: null,
  autoApproveEfforts: null,
  maxApprovalsPerDay: null,
  maxOpenPrs: null,
  maxMergesPerDay: null,
  monthlyBudgetUsd: null,
  weeklyAnalysis: null,
  protectedPaths: null,
  editorialRulesPaths: null,
  keyPages: null,
  deployWorkflow: null,
  pausedAt: null,
  pauseReason: null,
  updatedBy: null,
  updatedAt: null,
  ...over,
});

export function siteResponse(over: { override?: SiteOverrideDto | null; effective?: Partial<SitePolicyResponse["effective"]>; state?: SitePolicyResponse["state"]; mergeState?: SitePolicyResponse["mergeState"] } = {}): SitePolicyResponse {
  const d = AUTOPILOT_POLICY_DEFAULTS;
  return {
    siteId: "s1",
    override: over.override === undefined ? null : over.override,
    effective: {
      siteId: "s1",
      repoLinked: true,
      active: true,
      inactiveReason: null,
      mergeActive: true,
      mergeInactiveReason: null,
      paused: false,
      pauseReason: null,
      autoApproveKinds: d.autoApproveKinds,
      autoApproveSources: d.autoApproveSources,
      autoApprovePriorities: d.autoApprovePriorities,
      autoApproveEfforts: d.autoApproveEfforts,
      maxApprovalsPerDay: d.maxApprovalsPerDay,
      maxOpenPrs: d.maxOpenPrs,
      maxMergesPerDay: d.maxMergesPerDay,
      siteMonthlyBudgetUsd: d.siteMonthlyBudgetUsd,
      weeklyAnalysis: d.weeklyAnalysis,
      weeklyAnalysisIntervalDays: d.weeklyAnalysisIntervalDays,
      protectedPaths: [...DEFAULT_PROTECTED_PATHS],
      editorialRulesPaths: [],
      keyPages: ["/"],
      deployWorkflow: null,
      deployTimeoutMinutes: d.deployTimeoutMinutes,
      postDeploySettleSeconds: d.postDeploySettleSeconds,
      eventMinIntervalMinutes: d.eventMinIntervalMinutes,
      global: { authMode: d.authMode, apiUntil: d.apiUntil, monthlyBudgetUsd: d.monthlyBudgetUsd, subscriptionMonthlyBudgetUsd: d.subscriptionMonthlyBudgetUsd },
      ...over.effective,
    },
    global: { ...d, currentAuthMode: null, authSwitchedAt: null, updatedBy: null, updatedAt: null },
    env: { cycleEnabled: true, supervisorEnabled: true, mergeAllowedByEnv: true, mergeTokenConfigured: true },
    state: over.state ?? "ACTIVE",
    mergeState: over.mergeState ?? "ACTIVE",
  };
}
