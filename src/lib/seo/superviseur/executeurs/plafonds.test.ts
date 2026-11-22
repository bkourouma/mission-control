import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateCodeLimits, OCCUPYING_STATUSES } from "./plafonds";

describe("evaluateCodeLimits", () => {
  const ok = { openPrs: 1, maxOpenPrs: 5, spentUsd: 3, budgetUsd: 15 };

  it("renvoie null sous les plafonds", () => {
    expect(evaluateCodeLimits(ok)).toBeNull();
  });

  it("signale le plafond de pull requests avec les chiffres", () => {
    const m = evaluateCodeLimits({ ...ok, openPrs: 5 });
    expect(m).toContain("propositions de modification (PR)");
    expect(m).toContain("5 ouvertes sur 5");
  });

  it("signale le budget du mois avec les chiffres", () => {
    const m = evaluateCodeLimits({ ...ok, spentUsd: 15.4, budgetUsd: 15 });
    expect(m).toContain("budget du mois");
    expect(m).toContain("15,40 $");
    expect(m).toContain("15,00 $");
  });
});

describe("OCCUPYING_STATUSES", () => {
  it("compte une modification en cours de vérification comme une place occupée", () => {
    expect(OCCUPYING_STATUSES).toContain("VERIFYING");
    expect(OCCUPYING_STATUSES).not.toContain("DEPLOYING");
  });
});

describe("evaluateCodeLimits : budget IA global", () => {
  const ok = { openPrs: 1, maxOpenPrs: 5, spentUsd: 3, budgetUsd: 15 };

  it("renvoie en priorité le message du contrôle du budget IA", () => {
    expect(evaluateCodeLimits({ ...ok, openPrs: 9, spentUsd: 99, aiBudgetBlock: "Plafond IA atteint." })).toBe("Plafond IA atteint.");
  });
  it("champ nul, vide ou absent : sans effet", () => {
    expect(evaluateCodeLimits({ ...ok, aiBudgetBlock: null })).toBeNull();
    expect(evaluateCodeLimits({ ...ok, aiBudgetBlock: "" })).toBeNull();
    expect(evaluateCodeLimits(ok)).toBeNull();
  });
});

/** loadCodeLimits : plafonds issus de la politique de l'autopilote (base et réglages simulés, aucune requête réelle). */
describe("loadCodeLimits avec la politique de l'autopilote", () => {
  const state = {
    cycle: true,
    settings: null as { maxOpenPrs: number; monthlyBudgetUsd: number } | null,
    policy: null as unknown,
    policyError: false,
    budgetError: false,
    budget: { ok: true, rule: null as string | null, message: "ok" },
  };

  beforeEach(() => {
    state.cycle = true;
    state.settings = null;
    state.policy = { inactiveReason: null, maxOpenPrs: 2, siteMonthlyBudgetUsd: 8 };
    state.policyError = false;
    state.budgetError = false;
    state.budget = { ok: true, rule: null, message: "ok" };
  });

  async function load() {
    vi.resetModules();
    vi.doMock("@/lib/db", () => ({
      prisma: {
        seoAutopilot: { findUnique: async () => state.settings },
        seoRecommendation: { count: async () => 0 },
        seoActionRun: { findMany: async () => [] },
        claudeRun: { findMany: async () => [] },
      },
    }));
    vi.doMock("@/lib/seo-autopilot", () => ({ getAutopilot: async () => ({ spentThisMonthUsd: 0 }) }));
    vi.doMock("@/lib/seo/autopilote/config", () => ({ isAutopilotCycleEnabled: () => state.cycle }));
    vi.doMock("@/lib/seo/autopilote/politique", () => ({
      loadEffectivePolicy: async () => {
        if (state.policyError) throw new Error("politique illisible");
        return state.policy;
      },
    }));
    vi.doMock("@/lib/seo/autopilote/authentification", () => ({
      checkAiBudget: async () => {
        if (state.budgetError) throw new Error("budget illisible");
        return state.budget;
      },
    }));
    const mod = await import("./plafonds");
    return (now = new Date("2026-10-31T10:00:00Z")) => mod.loadCodeLimits({ id: "s1", umamiWebsiteId: "u1" }, { openPrs: 0 }, undefined, now);
  }

  it("politique active : ses plafonds remplacent les constantes du superviseur", async () => {
    const limits = await (await load())();
    expect(limits).toMatchObject({ maxOpenPrs: 2, budgetUsd: 8, aiBudgetBlock: null });
  });

  it("avec une ligne SeoAutopilot : le plus bas des deux l'emporte, dans les deux sens", async () => {
    state.settings = { maxOpenPrs: 1, monthlyBudgetUsd: 20 };
    expect(await (await load())()).toMatchObject({ maxOpenPrs: 1, budgetUsd: 8 });
    state.settings = { maxOpenPrs: 9, monthlyBudgetUsd: 3 };
    expect(await (await load())()).toMatchObject({ maxOpenPrs: 2, budgetUsd: 3 });
  });

  it("autopilote désactivé par l'environnement : comportement d'avant (constantes, ou ligne SeoAutopilot seule)", async () => {
    state.cycle = false;
    expect(await (await load())()).toMatchObject({ maxOpenPrs: 5, budgetUsd: 15, aiBudgetBlock: null });
    state.settings = { maxOpenPrs: 4, monthlyBudgetUsd: 6 };
    expect(await (await load())()).toMatchObject({ maxOpenPrs: 4, budgetUsd: 6, aiBudgetBlock: null });
  });

  it("site inactif dans la politique : comportement d'avant", async () => {
    state.policy = { inactiveReason: "SITE_DISABLED", maxOpenPrs: 1, siteMonthlyBudgetUsd: 1 };
    state.budget = { ok: false, rule: "CAP_GLOBAL_BUDGET", message: "ne doit pas être lu" };
    expect(await (await load())()).toMatchObject({ maxOpenPrs: 5, budgetUsd: 15, aiBudgetBlock: null });
  });

  it("autopilote en service et politique illisible : échec fermé (aucun nouveau run), sans lever", async () => {
    state.policyError = true;
    state.settings = { maxOpenPrs: 4, monthlyBudgetUsd: 6 };
    const limits = await (await load())();
    expect(limits.aiBudgetBlock).toContain("n'ont pas pu être lus");
    const { evaluateCodeLimits: evaluate } = await import("./plafonds");
    expect(evaluate(limits)).toBe(limits.aiBudgetBlock);
  });

  it("autopilote en service et contrôle du budget illisible : échec fermé", async () => {
    state.budgetError = true;
    const limits = await (await load())();
    expect(limits.aiBudgetBlock).toContain("n'ont pas pu être lus");
  });

  it("autopilote désactivé par l'environnement et politique illisible : aucune lecture, comportement d'avant", async () => {
    state.cycle = false;
    state.policyError = true;
    expect(await (await load())()).toMatchObject({ maxOpenPrs: 5, budgetUsd: 15, aiBudgetBlock: null });
  });

  it("le contrôle du budget IA qui refuse remonte son message, que evaluateCodeLimits renvoie", async () => {
    state.budget = { ok: false, rule: "CAP_SITE_BUDGET", message: "Le budget IA du mois est atteint pour ce site (8,00 $ dépensés sur 8,00 $)." };
    const limits = await (await load())();
    expect(limits.aiBudgetBlock).toContain("8,00 $");
    const { evaluateCodeLimits: evaluate } = await import("./plafonds");
    expect(evaluate(limits)).toBe(limits.aiBudgetBlock);
  });
});

describe("freshRepoOpenPrs : relevé du dépôt périmé ignoré", () => {
  const now = new Date("2026-11-22T12:00:00Z");
  it("garde le relevé récent", async () => {
    const { freshRepoOpenPrs } = await import("./plafonds");
    expect(freshRepoOpenPrs({ openPrs: 10, syncedAt: new Date("2026-11-22T11:30:00Z") }, now)).toBe(10);
  });
  it("ignore un relevé de plus d'une heure ou jamais fait", async () => {
    const { freshRepoOpenPrs } = await import("./plafonds");
    expect(freshRepoOpenPrs({ openPrs: 10, syncedAt: new Date("2026-11-13T15:33:27Z") }, now)).toBe(0);
    expect(freshRepoOpenPrs({ openPrs: 10, syncedAt: null }, now)).toBe(0);
  });
  it("sans date précisée, garde le chiffre", async () => {
    const { freshRepoOpenPrs } = await import("./plafonds");
    expect(freshRepoOpenPrs({ openPrs: 4 }, now)).toBe(4);
  });
});
