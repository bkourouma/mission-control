import { describe, expect, it } from "vitest";
import { evaluateAutoApproval, ruleOfExecutorCap } from "./approbation";
import { mergePolicy } from "./politique";
import {
  AUTOPILOT_POLICY_DEFAULTS,
  AUTOPILOT_RULE_LABELS,
  type ApprovalCounters,
  type ApprovalInput,
  type AutopilotGlobalPolicy,
  type EffectiveAutopilotPolicy,
} from "./types";

const global = (over: Partial<AutopilotGlobalPolicy> = {}): AutopilotGlobalPolicy => ({
  ...AUTOPILOT_POLICY_DEFAULTS,
  currentAuthMode: null,
  authSwitchedAt: null,
  updatedBy: null,
  updatedAt: null,
  ...over,
});

const policy = (over: Partial<EffectiveAutopilotPolicy> = {}, g: Partial<AutopilotGlobalPolicy> = {}): EffectiveAutopilotPolicy => ({
  ...mergePolicy(global(g), null, { siteId: "s1", repoLinked: true }),
  ...over,
});

const counters = (over: Partial<ApprovalCounters> = {}): ApprovalCounters => ({ approvedToday: 0, openPrs: 0, siteSpendUsd: 0, globalSpendUsd: 0, ...over });

function input(over: Partial<ApprovalInput> = {}, rec: Partial<ApprovalInput["rec"]> = {}): ApprovalInput {
  return {
    rec: { id: "r1", siteId: "s1", kind: "CODE", source: "AUDIT", priority: "HIGH", effort: "SMALL", status: "PROPOSED", ...rec },
    policy: policy(),
    counters: counters(),
    state: null,
    reopenedByUser: false,
    ...over,
  };
}

const refused = (d: ReturnType<typeof evaluateAutoApproval>) => (d.approve ? null : d.rule);

describe("evaluateAutoApproval : approbation", () => {
  it.each(["CODE", "WORDPRESS_DRAFT", "EXTERNAL_AUTO"] as const)("approuve le type autorisé %s", (kind) => {
    expect(evaluateAutoApproval(input({}, { kind }))).toEqual({ approve: true, rule: "POLICY_MATCH" });
  });

  it("approuve la source SUPERVISOR par défaut (articles de blog planifiés)", () => {
    expect(evaluateAutoApproval(input({}, { source: "SUPERVISOR", priority: "MEDIUM", effort: "MEDIUM" }))).toEqual({
      approve: true,
      rule: "POLICY_MATCH",
    });
  });

  it("CHAT refusé avec SOURCE_NOT_ALLOWED même si la politique l'inclut dans autoApproveSources", () => {
    const withChat = policy({ autoApproveSources: ["AUDIT", "CHAT"] });
    expect(evaluateAutoApproval(input({ policy: withChat }, { source: "CHAT" }))).toEqual({
      approve: false,
      rule: "SOURCE_NOT_ALLOWED",
      message: `${AUTOPILOT_RULE_LABELS.SOURCE_NOT_ALLOWED}.`,
    });
  });

  it("POSITIONS refusé avec SOURCE_NOT_ALLOWED même si la politique l'inclut dans autoApproveSources", () => {
    const withPositions = policy({ autoApproveSources: ["AUDIT", "POSITIONS"] });
    expect(evaluateAutoApproval(input({ policy: withPositions }, { source: "POSITIONS" }))).toEqual({
      approve: false,
      rule: "SOURCE_NOT_ALLOWED",
      message: `${AUTOPILOT_RULE_LABELS.SOURCE_NOT_ALLOWED}.`,
    });
  });

  it.each(["position_drop", "leave_top10", "competitor_ahead", "cannibalisation"])("alerte de positions (%s) refusée même si la politique autorise la source ALERT", (alertKind) => {
    const withAlerts = policy({ autoApproveSources: ["AUDIT", "ALERT"] });
    expect(evaluateAutoApproval(input({ policy: withAlerts, alertKind }, { source: "ALERT" }))).toEqual({
      approve: false,
      rule: "SOURCE_NOT_ALLOWED",
      message: `${AUTOPILOT_RULE_LABELS.SOURCE_NOT_ALLOWED} (alerte fondée sur un relevé de positions).`,
    });
  });

  it("les autres alertes (page en erreur, problème bloquant) restent approuvées quand la politique autorise la source ALERT", () => {
    const withAlerts = policy({ autoApproveSources: ["AUDIT", "ALERT"] });
    for (const alertKind of ["page_error", "new_blocking_issue", null, undefined]) {
      expect(evaluateAutoApproval(input({ policy: withAlerts, alertKind }, { source: "ALERT" }))).toEqual({ approve: true, rule: "POLICY_MATCH" });
    }
    // Le type d'alerte ne joue que pour la source ALERT.
    expect(evaluateAutoApproval(input({ alertKind: "position_drop" }, { source: "AUDIT" }))).toEqual({ approve: true, rule: "POLICY_MATCH" });
  });

  it("une autre source du défaut reste approuvée quand POSITIONS est dans la politique", () => {
    const withPositions = policy({ autoApproveSources: ["AUDIT", "POSITIONS", "SEARCH_CONSOLE"] });
    expect(evaluateAutoApproval(input({ policy: withPositions }, { source: "AUDIT" }))).toEqual({ approve: true, rule: "POLICY_MATCH" });
    expect(evaluateAutoApproval(input({ policy: withPositions }, { source: "SEARCH_CONSOLE" }))).toEqual({ approve: true, rule: "POLICY_MATCH" });
  });

  it("approuve avec un verdict de budget favorable", () => {
    expect(evaluateAutoApproval(input(), { ok: true, rule: null, message: "" })).toEqual({ approve: true, rule: "POLICY_MATCH" });
  });
});

describe("evaluateAutoApproval : une règle à la fois", () => {
  it.each([
    ["KILL_SWITCH"],
    ["SITE_DISABLED"],
    ["REPO_NOT_LINKED"],
  ] as const)("politique inactive : %s", (rule) => {
    const d = evaluateAutoApproval(input({ policy: policy({ active: false, inactiveReason: rule }) }));
    expect(d).toMatchObject({ approve: false, rule, message: `${AUTOPILOT_RULE_LABELS[rule]}.` });
  });

  it("type absent de la politique", () => {
    expect(refused(evaluateAutoApproval(input({ policy: policy({ autoApproveKinds: ["CODE"] }) }, { kind: "WORDPRESS_DRAFT" })))).toBe("KIND_NOT_ALLOWED");
  });

  it("EXTERNAL_MANUAL n'est jamais approuvé, même autorisé à la main dans la politique", () => {
    const forced = policy({ autoApproveKinds: ["CODE", "EXTERNAL_MANUAL"] });
    expect(refused(evaluateAutoApproval(input({ policy: forced }, { kind: "EXTERNAL_MANUAL" })))).toBe("KIND_NOT_ALLOWED");
    expect(refused(evaluateAutoApproval(input({ policy: policy() }, { kind: "EXTERNAL_MANUAL" })))).toBe("KIND_NOT_ALLOWED");
  });

  it("source, priorité et effort non autorisés", () => {
    expect(refused(evaluateAutoApproval(input({ policy: policy({ autoApproveSources: ["AUDIT"] }) }, { source: "SUPERVISOR" })))).toBe("SOURCE_NOT_ALLOWED");
    expect(refused(evaluateAutoApproval(input({}, { priority: "LOW" })))).toBe("PRIORITY_NOT_ALLOWED");
    expect(refused(evaluateAutoApproval(input({}, { effort: "LARGE" })))).toBe("EFFORT_NOT_ALLOWED");
  });

  it("ALREADY_HANDLED : statut autre que PROPOSED, réouverture, retour arrière, attente d'une personne", () => {
    expect(refused(evaluateAutoApproval(input({}, { status: "APPROVED" })))).toBe("ALREADY_HANDLED");
    expect(refused(evaluateAutoApproval(input({ reopenedByUser: true })))).toBe("ALREADY_HANDLED");
    expect(refused(evaluateAutoApproval(input({ state: { rollbackState: "PR_OPEN", attentionReason: null } })))).toBe("ALREADY_HANDLED");
    expect(refused(evaluateAutoApproval(input({ state: { rollbackState: null, attentionReason: "CI_FAILING" } })))).toBe("ALREADY_HANDLED");
    expect(evaluateAutoApproval(input({ state: { rollbackState: null, attentionReason: null } })).approve).toBe(true);
  });

  it("plafond d'approbations du jour, à la limite", () => {
    const max = policy().maxApprovalsPerDay;
    expect(evaluateAutoApproval(input({ counters: counters({ approvedToday: max - 1 }) })).approve).toBe(true);
    const d = evaluateAutoApproval(input({ counters: counters({ approvedToday: max }) }));
    expect(d).toMatchObject({ approve: false, rule: "CAP_APPROVALS_PER_DAY" });
    expect(d.approve ? "" : d.message).toContain(`${max} sur ${max}`);
    expect(refused(evaluateAutoApproval(input({ counters: counters({ approvedToday: max + 3 }) })))).toBe("CAP_APPROVALS_PER_DAY");
  });

  it("plafond de pull requests ouvertes, à la limite, pour CODE seulement", () => {
    const max = policy().maxOpenPrs;
    expect(evaluateAutoApproval(input({ counters: counters({ openPrs: max - 1 }) })).approve).toBe(true);
    expect(refused(evaluateAutoApproval(input({ counters: counters({ openPrs: max }) })))).toBe("CAP_OPEN_PRS");
    expect(evaluateAutoApproval(input({ counters: counters({ openPrs: max + 4 }) }, { kind: "WORDPRESS_DRAFT" })).approve).toBe(true);
    expect(evaluateAutoApproval(input({ counters: counters({ openPrs: max }) }, { kind: "EXTERNAL_AUTO" })).approve).toBe(true);
  });

  it("budget du site, à la limite (>=)", () => {
    const max = policy().siteMonthlyBudgetUsd;
    expect(evaluateAutoApproval(input({ counters: counters({ siteSpendUsd: max - 0.01 }) })).approve).toBe(true);
    expect(refused(evaluateAutoApproval(input({ counters: counters({ siteSpendUsd: max }) })))).toBe("CAP_SITE_BUDGET");
  });

  it("budget global : plafond du mode API, puis de l'abonnement", () => {
    const api = policy({}, { authMode: "API", monthlyBudgetUsd: 100, subscriptionMonthlyBudgetUsd: 400 });
    expect(evaluateAutoApproval(input({ policy: api, counters: counters({ globalSpendUsd: 99.99 }) })).approve).toBe(true);
    expect(refused(evaluateAutoApproval(input({ policy: api, counters: counters({ globalSpendUsd: 100 }) })))).toBe("CAP_GLOBAL_BUDGET");
    const sub = policy({}, { authMode: "SUBSCRIPTION", monthlyBudgetUsd: 100, subscriptionMonthlyBudgetUsd: 400 });
    expect(evaluateAutoApproval(input({ policy: sub, counters: counters({ globalSpendUsd: 399.99 }) })).approve).toBe(true);
    expect(refused(evaluateAutoApproval(input({ policy: sub, counters: counters({ globalSpendUsd: 400 }) })))).toBe("CAP_GLOBAL_BUDGET");
  });

  it("verdict de budget refusé : sa règle et son message, à défaut CAP_GLOBAL_BUDGET", () => {
    expect(evaluateAutoApproval(input(), { ok: false, rule: "CAP_SITE_BUDGET", message: "Site au plafond." })).toEqual({
      approve: false,
      rule: "CAP_SITE_BUDGET",
      message: "Site au plafond.",
    });
    expect(evaluateAutoApproval(input(), { ok: false, rule: null, message: "Budget épuisé." })).toEqual({
      approve: false,
      rule: "CAP_GLOBAL_BUDGET",
      message: "Budget épuisé.",
    });
  });

  it("le deuxième paramètre est facultatif et n'est pas lu pour une recommandation déjà refusée", () => {
    expect(refused(evaluateAutoApproval(input({}, { priority: "LOW" }), { ok: false, rule: "CAP_SITE_BUDGET", message: "x" }))).toBe("PRIORITY_NOT_ALLOWED");
  });
});

describe("evaluateAutoApproval : ordre des règles", () => {
  const inactive = policy({ active: false, inactiveReason: "SITE_DISABLED" });
  const full = counters({ approvedToday: 99, openPrs: 99, siteSpendUsd: 999, globalSpendUsd: 9999 });
  const noBudget = { ok: false, rule: "CAP_SITE_BUDGET", message: "x" } as const;

  it("politique inactive avant tout", () => {
    expect(refused(evaluateAutoApproval(input({ policy: inactive, counters: full, reopenedByUser: true }, { kind: "EXTERNAL_MANUAL", priority: "LOW" }), noBudget))).toBe("SITE_DISABLED");
  });

  it("type avant source, priorité, effort", () => {
    expect(
      refused(
        evaluateAutoApproval(
          input({ policy: policy({ autoApproveSources: ["AUDIT"] }) }, { kind: "EXTERNAL_MANUAL", source: "SUPERVISOR", priority: "LOW", effort: "LARGE" }),
        ),
      ),
    ).toBe("KIND_NOT_ALLOWED");
  });

  it("source avant priorité, priorité avant effort", () => {
    expect(
      refused(
        evaluateAutoApproval(input({ policy: policy({ autoApproveSources: ["AUDIT"] }) }, { source: "SUPERVISOR", priority: "LOW", effort: "LARGE" })),
      ),
    ).toBe("SOURCE_NOT_ALLOWED");
    expect(refused(evaluateAutoApproval(input({}, { priority: "LOW", effort: "LARGE" })))).toBe("PRIORITY_NOT_ALLOWED");
  });

  it("effort avant ALREADY_HANDLED, ALREADY_HANDLED avant les plafonds", () => {
    expect(refused(evaluateAutoApproval(input({ reopenedByUser: true }, { effort: "LARGE" })))).toBe("EFFORT_NOT_ALLOWED");
    expect(refused(evaluateAutoApproval(input({ reopenedByUser: true, counters: full }), noBudget))).toBe("ALREADY_HANDLED");
  });

  it("plafond du jour avant PR ouvertes avant budget du site avant budget global avant verdict", () => {
    expect(refused(evaluateAutoApproval(input({ counters: full }), noBudget))).toBe("CAP_APPROVALS_PER_DAY");
    expect(refused(evaluateAutoApproval(input({ counters: counters({ openPrs: 99, siteSpendUsd: 999, globalSpendUsd: 9999 }) }), noBudget))).toBe("CAP_OPEN_PRS");
    expect(refused(evaluateAutoApproval(input({ counters: counters({ siteSpendUsd: 999, globalSpendUsd: 9999 }) }), { ok: false, rule: "CAP_GLOBAL_BUDGET", message: "x" }))).toBe("CAP_SITE_BUDGET");
    expect(refused(evaluateAutoApproval(input({ counters: counters({ globalSpendUsd: 9999 }) }), noBudget))).toBe("CAP_GLOBAL_BUDGET");
    expect(refused(evaluateAutoApproval(input(), noBudget))).toBe("CAP_SITE_BUDGET");
  });

  it("pour un type non CODE, les PR ouvertes sont ignorées et le plafond suivant s'applique", () => {
    expect(refused(evaluateAutoApproval(input({ counters: counters({ openPrs: 99, siteSpendUsd: 999 }) }, { kind: "WORDPRESS_DRAFT" })))).toBe("CAP_SITE_BUDGET");
  });
});

describe("ruleOfExecutorCap : plafond de l'exécuteur journalisé comme plafond", () => {
  it.each([
    ["Le plafond de propositions de modification (PR) ouvertes est atteint pour ce site (3 ouvertes sur 3 autorisées).", "CAP_OPEN_PRS"],
    ["Le budget du mois est atteint pour ce site (5 $ dépensés sur 5 $).", "CAP_SITE_BUDGET"],
    ["Le budget IA du mois est atteint pour ce site (2 $ dépensés sur 2 $).", "CAP_SITE_BUDGET"],
    ["Le plafond mensuel IA de la clé API est atteint pour l'ensemble des sites (9 $ dépensés sur 9 $).", "CAP_GLOBAL_BUDGET"],
    ["Le plafond mensuel de la clé API serait dépassé par ce run.", "CAP_GLOBAL_BUDGET"],
  ] as const)("%s -> %s", (message, rule) => {
    expect(ruleOfExecutorCap({ message })).toBe(rule);
  });
});
