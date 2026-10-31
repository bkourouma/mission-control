import { describe, expect, it } from "vitest";
import { evaluateCodeLimits, OCCUPYING_STATUSES } from "./plafonds";

describe("evaluateCodeLimits", () => {
  const ok = { openPrs: 1, maxOpenPrs: 5, spentUsd: 3, budgetUsd: 15 };

  it("renvoie null sous les plafonds", () => {
    expect(evaluateCodeLimits(ok)).toBeNull();
  });

  it("signale le plafond de pull requests avec les chiffres", () => {
    const m = evaluateCodeLimits({ ...ok, openPrs: 5 });
    expect(m).toContain("pull requests");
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
