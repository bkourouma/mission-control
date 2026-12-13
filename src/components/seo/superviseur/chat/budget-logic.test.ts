import { describe, expect, it } from "vitest";
import { MAX_CHAT_MONTHLY_CAP_USD } from "@/lib/seo/chat/types";
import { LIBELLES } from "./chat-libelles";
import { libelleBudget, niveauBudget, plafondInitialSaisie, pourcentageBudget, validerPlafond } from "./budget-logic";

const e = (depenseMoisUsd: number, plafondUsd = 10, plafondAtteint = false) => ({ depenseMoisUsd, plafondUsd, plafondAtteint });

describe("niveauBudget et pourcentageBudget", () => {
  it("seuils", () => {
    expect(niveauBudget(e(0))).toBe("ok");
    expect(niveauBudget(e(7.99))).toBe("ok");
    expect(niveauBudget(e(8))).toBe("proche");
    expect(niveauBudget(e(9.99))).toBe("proche");
    expect(niveauBudget(e(10))).toBe("atteint");
    expect(niveauBudget(e(3, 10, true))).toBe("atteint");
  });
  it("pourcentage borné", () => {
    expect(pourcentageBudget(e(2.5))).toBe(25);
    expect(pourcentageBudget(e(50))).toBe(100);
    expect(pourcentageBudget(e(-3))).toBe(0);
    expect(pourcentageBudget(e(0, 0))).toBe(0);
    expect(pourcentageBudget(e(1, 0))).toBe(100);
    expect(pourcentageBudget(e(Number.NaN))).toBe(0);
  });
});

describe("libelleBudget", () => {
  it("format", () => {
    expect(libelleBudget(e(2.5)).replace(/\u00a0/g, " ")).toBe("2,50 $ sur 10 $ ce mois-ci");
  });
});

describe("validerPlafond", () => {
  it("accepte virgule et point", () => {
    expect(validerPlafond("12,5")).toEqual({ ok: true, plafondUsd: 12.5 });
    expect(validerPlafond("12.5")).toEqual({ ok: true, plafondUsd: 12.5 });
    expect(validerPlafond(" 10 ")).toEqual({ ok: true, plafondUsd: 10 });
    expect(validerPlafond("0")).toEqual({ ok: true, plafondUsd: 0 });
    expect(validerPlafond(String(MAX_CHAT_MONTHLY_CAP_USD))).toEqual({ ok: true, plafondUsd: MAX_CHAT_MONTHLY_CAP_USD });
  });
  it("refuse les saisies invalides", () => {
    for (const s of ["-1", "abc", "", "  ", "1e3", "1,2,3", "Infinity", "NaN", "1 000x"]) {
      expect(validerPlafond(s)).toEqual({ ok: false, message: LIBELLES.budgetInvalide });
    }
  });
  it("refuse au-delà du maximum", () => {
    expect(validerPlafond("1001")).toEqual({ ok: false, message: LIBELLES.budgetTropEleve });
    expect(validerPlafond("1000,01")).toEqual({ ok: false, message: LIBELLES.budgetTropEleve });
  });
});

describe("plafondInitialSaisie", () => {
  it("virgule décimale", () => {
    expect(plafondInitialSaisie({ plafondUsd: 10 })).toBe("10");
    expect(plafondInitialSaisie({ plafondUsd: 12.5 })).toBe("12,5");
    expect(plafondInitialSaisie(undefined)).toBe("");
  });
});
