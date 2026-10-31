import { describe, expect, it } from "vitest";
import {
  ATTENTION_REASONS,
  ATTENTION_REASON_LABELS,
  AUTH_DECISION_REASONS,
  AUTH_DECISION_REASON_LABELS,
  AUTH_MODES,
  AUTH_MODE_LABELS,
  AUTOPILOT_EVENT_TYPES,
  AUTOPILOT_EVENT_TYPE_LABELS,
  AUTOPILOT_POLICY_DEFAULTS,
  AUTOPILOT_RULES,
  AUTOPILOT_RULE_LABELS,
  CYCLE_STEPS,
  CYCLE_STEP_LABELS,
  DEFAULT_API_UNTIL,
  DEPLOY_STATES,
  DEPLOY_STATE_LABELS,
  EVENT_SEVERITIES,
  EVENT_SEVERITY_LABELS,
  NEVER_AUTO_APPROVED_KINDS,
  POLICY_LIMITS,
  POST_DEPLOY_STATES,
  POST_DEPLOY_STATE_LABELS,
  RESOLVED_AUTH_MODES,
  RESOLVED_AUTH_MODE_LABELS,
  ROLLBACK_STATES,
  ROLLBACK_STATE_LABELS,
  SITE_EVENT_TYPES,
  SITE_EVENT_TYPE_LABELS,
  STEPS_ACTIVE_WHEN_DISABLED,
  VERIFY_VERDICTS,
  VERIFY_VERDICT_LABELS,
} from "./types";

const couvre = (labels: Record<string, string>, cles: readonly string[]) => {
  expect(Object.keys(labels).sort()).toEqual([...cles].sort());
  for (const [k, v] of Object.entries(labels)) expect(v.trim().length, k).toBeGreaterThan(0);
};

describe("libellés", () => {
  it("chaque table de libellés couvre exactement les clés de son énumération", () => {
    couvre(AUTH_MODE_LABELS, AUTH_MODES);
    couvre(RESOLVED_AUTH_MODE_LABELS, RESOLVED_AUTH_MODES);
    couvre(AUTH_DECISION_REASON_LABELS, AUTH_DECISION_REASONS);
    couvre(AUTOPILOT_RULE_LABELS, AUTOPILOT_RULES);
    couvre(ATTENTION_REASON_LABELS, ATTENTION_REASONS);
    couvre(AUTOPILOT_EVENT_TYPE_LABELS, AUTOPILOT_EVENT_TYPES);
    couvre(EVENT_SEVERITY_LABELS, EVENT_SEVERITIES);
    couvre(VERIFY_VERDICT_LABELS, VERIFY_VERDICTS);
    couvre(DEPLOY_STATE_LABELS, DEPLOY_STATES);
    couvre(POST_DEPLOY_STATE_LABELS, POST_DEPLOY_STATES);
    couvre(ROLLBACK_STATE_LABELS, ROLLBACK_STATES);
    couvre(CYCLE_STEP_LABELS, CYCLE_STEPS);
    couvre(SITE_EVENT_TYPE_LABELS, SITE_EVENT_TYPES);
  });

  it("les énumérations n'ont pas de doublon", () => {
    for (const liste of [AUTOPILOT_RULES, ATTENTION_REASONS, AUTOPILOT_EVENT_TYPES, CYCLE_STEPS, DEPLOY_STATES]) {
      expect(new Set(liste).size).toBe(liste.length);
    }
  });

  it("les étapes qui continuent coupe-circuit levé sont des étapes du cycle", () => {
    for (const s of STEPS_ACTIVE_WHEN_DISABLED) expect(CYCLE_STEPS).toContain(s);
  });
});

describe("AUTOPILOT_POLICY_DEFAULTS", () => {
  it("reprend les valeurs documentées", () => {
    expect(AUTOPILOT_POLICY_DEFAULTS).toMatchObject({
      enabled: true,
      mergeEnabled: true,
      maxMergesPerDay: 3,
      maxOpenPrs: 5,
      maxApprovalsPerDay: 5,
      siteMonthlyBudgetUsd: 30,
      monthlyBudgetUsd: 150,
      subscriptionMonthlyBudgetUsd: 300,
      apiUntil: "2026-11-16",
      authMode: "API_THEN_SUBSCRIPTION",
      autoApprovePriorities: ["HIGH", "MEDIUM"],
      autoApproveEfforts: ["SMALL", "MEDIUM"],
      autoApproveKinds: ["CODE", "WORDPRESS_DRAFT", "EXTERNAL_AUTO"],
      weeklyAnalysis: true,
      weeklyAnalysisIntervalDays: 7,
      protectedPaths: [],
    });
    expect(DEFAULT_API_UNTIL).toBe("2026-11-16");
  });

  it("n'approuve jamais EXTERNAL_MANUAL et respecte les bornes", () => {
    for (const k of NEVER_AUTO_APPROVED_KINDS) expect(AUTOPILOT_POLICY_DEFAULTS.autoApproveKinds).not.toContain(k);
    expect(NEVER_AUTO_APPROVED_KINDS).toEqual(["EXTERNAL_MANUAL"]);
    const d = AUTOPILOT_POLICY_DEFAULTS;
    const dans = (v: number, l: { min: number; max: number }) => v >= l.min && v <= l.max;
    expect(dans(d.maxApprovalsPerDay, POLICY_LIMITS.maxApprovalsPerDay)).toBe(true);
    expect(dans(d.maxOpenPrs, POLICY_LIMITS.maxOpenPrs)).toBe(true);
    expect(dans(d.maxMergesPerDay, POLICY_LIMITS.maxMergesPerDay)).toBe(true);
    expect(dans(d.siteMonthlyBudgetUsd, POLICY_LIMITS.monthlyBudgetUsd)).toBe(true);
    expect(dans(d.monthlyBudgetUsd, POLICY_LIMITS.monthlyBudgetUsd)).toBe(true);
    expect(dans(d.subscriptionMonthlyBudgetUsd, POLICY_LIMITS.monthlyBudgetUsd)).toBe(true);
    expect(dans(d.weeklyAnalysisIntervalDays, POLICY_LIMITS.weeklyAnalysisIntervalDays)).toBe(true);
    expect(dans(d.deployTimeoutMinutes, POLICY_LIMITS.deployTimeoutMinutes)).toBe(true);
    expect(dans(d.postDeploySettleSeconds, POLICY_LIMITS.postDeploySettleSeconds)).toBe(true);
    expect(dans(d.eventMinIntervalMinutes, POLICY_LIMITS.eventMinIntervalMinutes)).toBe(true);
  });
});
