import { describe, expect, it } from "vitest";
import { evaluateClaimAuth, formatUsd, isSubscriptionConfigured, monthBoundsUtc, resolveAuthMode, runBudgetCaps, type AuthContext } from "./authentification";
import { AUTOPILOT_POLICY_DEFAULTS } from "./types";

const NOW = new Date("2026-10-31T10:00:00.000Z");

function ctx(over: Partial<Omit<AuthContext, "policy">> & { policy?: Partial<AuthContext["policy"]> } = {}): AuthContext {
  const policy = {
    ...AUTOPILOT_POLICY_DEFAULTS,
    monthlyBudgetUsd: 150,
    subscriptionMonthlyBudgetUsd: 100,
    currentAuthMode: null,
    authSwitchedAt: null,
    updatedBy: null,
    updatedAt: null,
    ...over.policy,
  } as AuthContext["policy"];
  const apiSpentUsd = over.apiSpentUsd ?? 0;
  const decision = over.decision ?? resolveAuthMode({ authMode: policy.authMode, apiUntil: policy.apiUntil, apiSpentUsd, apiBudgetUsd: policy.monthlyBudgetUsd, now: over.now ?? NOW });
  return { policy, apiSpentUsd, reservedApiUsd: over.reservedApiUsd, runBudgetCaps: over.runBudgetCaps, subscriptionSpentUsd: over.subscriptionSpentUsd ?? 0, subscriptionReady: over.subscriptionReady ?? true, decision, now: over.now ?? NOW };
}

describe("isSubscriptionConfigured", () => {
  it("absent, vide ou inconnu : non configuré", () => {
    expect(isSubscriptionConfigured({})).toBe(false);
    expect(isSubscriptionConfigured({ MC_CLAUDE_SUBSCRIPTION_READY: "" })).toBe(false);
    expect(isSubscriptionConfigured({ MC_CLAUDE_SUBSCRIPTION_READY: "  " })).toBe(false);
    expect(isSubscriptionConfigured({ MC_CLAUDE_SUBSCRIPTION_READY: "0" })).toBe(false);
    expect(isSubscriptionConfigured({ MC_CLAUDE_SUBSCRIPTION_READY: "faux" })).toBe(false);
  });
  it("accepte les valeurs vraies, sans tenir compte de la casse ni des espaces", () => {
    for (const v of ["1", "true", "TRUE", "vrai", "oui", "yes", "on", "enabled", "active", "actif", "activé", " 1 "]) {
      expect(isSubscriptionConfigured({ MC_CLAUDE_SUBSCRIPTION_READY: v })).toBe(true);
    }
  });
});

describe("formatUsd et bornes de mois", () => {
  it("formate en « 12,50 $ »", () => {
    expect(formatUsd(12.5)).toBe("12,50 $");
    expect(formatUsd(0)).toBe("0,00 $");
    expect(formatUsd(149.999)).toBe("150,00 $");
  });
  it("le mois UTC va du 1er à 00:00 au 1er suivant exclu, y compris en décembre", () => {
    expect(monthBoundsUtc(new Date("2026-10-31T23:59:59.999Z"))).toEqual({ start: new Date("2026-10-01T00:00:00.000Z"), end: new Date("2026-11-01T00:00:00.000Z") });
    expect(monthBoundsUtc(new Date("2026-12-15T00:00:00Z"))).toEqual({ start: new Date("2026-12-01T00:00:00.000Z"), end: new Date("2027-01-01T00:00:00.000Z") });
    expect(monthBoundsUtc(new Date("2026-11-01T00:00:00Z")).start).toEqual(new Date("2026-11-01T00:00:00.000Z"));
  });
});

describe("runBudgetCaps", () => {
  it("valeurs documentées par défaut, surchargeables par l'environnement du dashboard, valeurs invalides ignorées", () => {
    expect(runBudgetCaps({})).toEqual({ run: 5, review: 1 });
    expect(runBudgetCaps({ MC_CLAUDE_MAX_BUDGET_USD: "8", MC_VERIFIER_MAX_BUDGET_USD: "0,5" })).toEqual({ run: 8, review: 0.5 });
    expect(runBudgetCaps({ MC_CLAUDE_MAX_BUDGET_USD: "abc", MC_VERIFIER_MAX_BUDGET_USD: "-2" })).toEqual({ run: 5, review: 1 });
  });
});

describe("evaluateClaimAuth : réservation des plafonds par run (mode API)", () => {
  it("refuse un run automatique si dépense + réservations + plafond du run dépasse le plafond mensuel", () => {
    const c = ctx({ policy: { authMode: "API" }, apiSpentUsd: 130, reservedApiUsd: 16 }); // 130 + 16 + 5 = 151 > 150
    const v = evaluateClaimAuth(c, { automatic: true, kind: "ISSUE" });
    expect(v).toMatchObject({ allowed: false, code: "BUDGET_REACHED", rule: "CAP_GLOBAL_BUDGET" });
    if (!v.allowed) {
      expect(v.message).toContain("130,00 $");
      expect(v.message).toContain("16,00 $");
      expect(v.message).toContain("5,00 $");
    }
  });
  it("le plafond d'une vérification (1 $) est plus petit que celui d'un run (5 $)", () => {
    const c = ctx({ policy: { authMode: "API" }, apiSpentUsd: 140, reservedApiUsd: 5 }); // 145 + 1 = 146 <= 150 ; 145 + 5 = 150 <= 150 ; +1 de plus passe
    expect(evaluateClaimAuth(c, { automatic: true, kind: "PR_REVIEW" })).toMatchObject({ allowed: true, mode: "API" });
    expect(evaluateClaimAuth(c, { automatic: true, kind: "ISSUE" })).toMatchObject({ allowed: true, mode: "API" });
    const c2 = ctx({ policy: { authMode: "API" }, apiSpentUsd: 140, reservedApiUsd: 5.5 });
    expect(evaluateClaimAuth(c2, { automatic: true, kind: "PR_REVIEW" })).toMatchObject({ allowed: true });
    expect(evaluateClaimAuth(c2, { automatic: true, kind: "ISSUE" })).toMatchObject({ allowed: false, code: "BUDGET_REACHED" });
  });
  it("sans réservation fournie : comportement d'avant (seule la dépense réalisée compte, plus le plafond du run)", () => {
    expect(evaluateClaimAuth(ctx({ policy: { authMode: "API" }, apiSpentUsd: 140 }), { automatic: true })).toMatchObject({ allowed: true });
    expect(evaluateClaimAuth(ctx({ policy: { authMode: "API" }, apiSpentUsd: 146 }), { automatic: true })).toMatchObject({ allowed: false });
  });
  it("un run lancé à la main n'est jamais retenu par la réservation", () => {
    const c = ctx({ policy: { authMode: "API" }, apiSpentUsd: 140, reservedApiUsd: 50 });
    expect(evaluateClaimAuth(c, { automatic: false, kind: "ISSUE" })).toMatchObject({ allowed: true, mode: "API" });
  });
  it("API puis abonnement et abonnement prêt : le run qui ne tient pas passe en abonnement (pas de zone morte)", () => {
    const c = ctx({ apiSpentUsd: 148, reservedApiUsd: 0, subscriptionReady: true });
    expect(c.decision.mode).toBe("API");
    expect(evaluateClaimAuth(c, { automatic: true, kind: "ISSUE" })).toEqual({ allowed: true, mode: "SUBSCRIPTION", reason: "API_BUDGET_EXHAUSTED" });
  });
  it("API puis abonnement mais abonnement non prêt : le run attend", () => {
    const c = ctx({ apiSpentUsd: 148, subscriptionReady: false });
    expect(evaluateClaimAuth(c, { automatic: true, kind: "ISSUE" })).toMatchObject({ allowed: false, code: "BUDGET_REACHED" });
  });
  it("mode abonnement : la réservation de l'API ne joue pas", () => {
    const c = ctx({ now: new Date("2026-11-20T00:00:00Z"), reservedApiUsd: 999, apiSpentUsd: 10 });
    expect(evaluateClaimAuth(c, { automatic: true, kind: "ISSUE" })).toMatchObject({ allowed: true, mode: "SUBSCRIPTION" });
  });
});

describe("evaluateClaimAuth", () => {
  it("(d) avant la date et sous le plafond : API autorisée", () => {
    expect(evaluateClaimAuth(ctx(), { automatic: true })).toEqual({ allowed: true, mode: "API", reason: "API_BEFORE_DATE" });
  });

  it("(a) mode abonnement sans abonnement configuré : refus pour tous, manuels compris", () => {
    const c = ctx({ now: new Date("2026-11-16T00:00:00Z"), subscriptionReady: false });
    for (const automatic of [true, false]) {
      const v = evaluateClaimAuth(c, { automatic });
      expect(v).toMatchObject({ allowed: false, code: "SUBSCRIPTION_NOT_CONFIGURED", rule: "CAP_GLOBAL_BUDGET" });
      if (!v.allowed) {
        expect(v.message).toContain("MC_CLAUDE_SUBSCRIPTION_READY=1");
        expect(v.message).toContain("claude setup-token");
      }
    }
  });

  it("(a) jamais de repli sur l'API après l'épuisement du plafond API si l'abonnement n'est pas prêt", () => {
    const c = ctx({ apiSpentUsd: 150, subscriptionReady: false });
    expect(c.decision).toEqual({ mode: "SUBSCRIPTION", reason: "API_BUDGET_EXHAUSTED" });
    expect(evaluateClaimAuth(c, { automatic: false })).toMatchObject({ allowed: false, code: "SUBSCRIPTION_NOT_CONFIGURED" });
  });

  it("l'épuisement du plafond API en mode API puis abonnement bascule, ce n'est pas un refus", () => {
    expect(evaluateClaimAuth(ctx({ apiSpentUsd: 150 }), { automatic: true })).toEqual({ allowed: true, mode: "SUBSCRIPTION", reason: "API_BUDGET_EXHAUSTED" });
  });

  it("(b) mode API fixe, plafond atteint : refus d'un run automatique avec montants lisibles", () => {
    const c = ctx({ policy: { authMode: "API" }, apiSpentUsd: 150 });
    const v = evaluateClaimAuth(c, { automatic: true });
    expect(v).toMatchObject({ allowed: false, code: "BUDGET_REACHED", rule: "CAP_GLOBAL_BUDGET" });
    if (!v.allowed) expect(v.message).toContain("150,00 $ dépensés sur 150,00 $");
  });

  it("(c) un run lancé à la main n'est jamais bloqué par un plafond", () => {
    const c = ctx({ policy: { authMode: "API" }, apiSpentUsd: 999 });
    expect(evaluateClaimAuth(c, { automatic: false })).toEqual({ allowed: true, mode: "API", reason: "FIXED_API" });
    const s = ctx({ policy: { authMode: "SUBSCRIPTION" }, subscriptionSpentUsd: 999 });
    expect(evaluateClaimAuth(s, { automatic: false })).toEqual({ allowed: true, mode: "SUBSCRIPTION", reason: "FIXED_SUBSCRIPTION" });
  });

  it("(b) abonnement prêt, plafond de l'abonnement atteint : refus automatique, pas de refus sous le plafond", () => {
    const base = { policy: { authMode: "SUBSCRIPTION" as const }, subscriptionReady: true };
    expect(evaluateClaimAuth(ctx({ ...base, subscriptionSpentUsd: 99.99 }), { automatic: true })).toMatchObject({ allowed: true, mode: "SUBSCRIPTION" });
    const v = evaluateClaimAuth(ctx({ ...base, subscriptionSpentUsd: 100 }), { automatic: true });
    expect(v).toMatchObject({ allowed: false, code: "BUDGET_REACHED" });
    if (!v.allowed) expect(v.message).toContain("de l'abonnement");
  });

  it("la dépense API n'entre pas dans le plafond de l'abonnement", () => {
    const c = ctx({ policy: { authMode: "SUBSCRIPTION" }, apiSpentUsd: 500, subscriptionSpentUsd: 1 });
    expect(evaluateClaimAuth(c, { automatic: true })).toMatchObject({ allowed: true, mode: "SUBSCRIPTION" });
  });
});
