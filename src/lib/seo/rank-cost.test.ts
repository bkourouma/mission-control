import { describe, expect, it } from "vitest";
import { estimateMonthlyCost, estimerDevisReleve } from "@/lib/seo/rank-cost";

describe("estimateMonthlyCost", () => {
  it("100 mots-clés, 2 appareils : 5,196 $ de positions", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 100 });
    expect(e).toMatchObject({ trackedKeywords: 100, devices: 2, tasksPerWeek: 200, weeksPerMonth: 4.33, positionsUsd: 5.196, capUsd: 50 });
    // une requête Labs : 0,012 + 100 x 0,00012
    expect(e.metricsUsd).toBe(0.024);
    expect(e.totalUsd).toBe(5.22);
    expect(e.withinCap).toBe(true);
    expect(e.percentOfCap).toBe(10.44);
  });

  it("500 mots-clés, 2 appareils : environ 26 $ de positions", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 500 });
    expect(e.positionsUsd).toBe(25.98);
    expect(e.metricsUsd).toBe(0.072);
    expect(e.withinCap).toBe(true);
  });

  it("métriques par lots de 700 : 1 500 mots-clés = 3 requêtes", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 1500, devices: 1 });
    expect(e.metricsUsd).toBe(Math.round((3 * 0.012 + 1500 * 0.00012) * 1e6) / 1e6);
  });

  it("sans métriques, plafond dépassé, plafond personnalisé", () => {
    const e = estimateMonthlyCost({ trackedKeywords: 1000, includeMetrics: false });
    expect(e.metricsUsd).toBe(0);
    expect(e.totalUsd).toBe(e.positionsUsd);
    expect(e.withinCap).toBe(false);
    expect(e.percentOfCap).toBeGreaterThan(100);
    expect(estimateMonthlyCost({ trackedKeywords: 100, capUsd: 5 }).withinCap).toBe(false);
  });

  it("zéro mot-clé et valeurs absurdes : zéro", () => {
    expect(estimateMonthlyCost({ trackedKeywords: 0 })).toMatchObject({ positionsUsd: 0, metricsUsd: 0, totalUsd: 0, percentOfCap: 0, withinCap: true });
    expect(estimateMonthlyCost({ trackedKeywords: -5, devices: Number.NaN }).totalUsd).toBe(0);
  });

  it("plafond nul", () => {
    expect(estimateMonthlyCost({ trackedKeywords: 10, capUsd: 0 })).toMatchObject({ percentOfCap: 100, withinCap: false });
    expect(estimateMonthlyCost({ trackedKeywords: 0, capUsd: 0 }).percentOfCap).toBe(0);
  });
});

describe("estimerDevisReleve", () => {
  const budget = (remainingUsd: number, paused = false) => ({ remainingUsd, paused, capUsd: 50 });

  it("1 appareil : une tâche par mot-clé à 0,006 $", () => {
    expect(estimerDevisReleve({ motsCles: 10, appareils: 1, budget: budget(50) })).toEqual({
      taches: 10,
      coutUnitaireUsd: 0.006,
      coutTotalUsd: 0.06,
      tachesDansLeBudget: 10,
      depasseLePlafond: false,
      budgetRestantUsd: 50,
      capUsd: 50,
    });
  });

  it("2 appareils : 10 mots-clés = 20 tâches = 0,12 $", () => {
    const d = estimerDevisReleve({ motsCles: 10, appareils: 2, budget: budget(50) });
    expect(d).toMatchObject({ taches: 20, coutTotalUsd: 0.12, tachesDansLeBudget: 20, depasseLePlafond: false });
  });

  it("0 mot-clé ou 0 appareil : devis nul, sans dépassement hors pause", () => {
    expect(estimerDevisReleve({ motsCles: 0, appareils: 2, budget: budget(50) })).toMatchObject({ taches: 0, coutTotalUsd: 0, tachesDansLeBudget: 0, depasseLePlafond: false });
    expect(estimerDevisReleve({ motsCles: 3, appareils: 0, budget: budget(50) }).taches).toBe(0);
    expect(estimerDevisReleve({ motsCles: -2, appareils: Number.NaN, budget: budget(50) }).taches).toBe(0);
  });

  it("budget tout juste suffisant : pas de dépassement", () => {
    expect(estimerDevisReleve({ motsCles: 1, appareils: 2, budget: budget(0.012) })).toMatchObject({ tachesDansLeBudget: 2, depasseLePlafond: false });
    expect(estimerDevisReleve({ motsCles: 3, appareils: 1, budget: budget(0.018) })).toMatchObject({ tachesDansLeBudget: 3, depasseLePlafond: false });
  });

  it("budget insuffisant : seules les tâches couvertes passent", () => {
    expect(estimerDevisReleve({ motsCles: 1, appareils: 2, budget: budget(0.011) })).toMatchObject({ taches: 2, tachesDansLeBudget: 1, depasseLePlafond: true });
    expect(estimerDevisReleve({ motsCles: 1, appareils: 2, budget: budget(0.005) })).toMatchObject({ tachesDansLeBudget: 0, depasseLePlafond: true });
    expect(estimerDevisReleve({ motsCles: 2, appareils: 1, budget: budget(-3) })).toMatchObject({ tachesDansLeBudget: 0, budgetRestantUsd: 0, depasseLePlafond: true });
  });

  it("plafond pausé : aucune tâche dans le budget, dépassement", () => {
    expect(estimerDevisReleve({ motsCles: 1, appareils: 2, budget: budget(50, true) })).toMatchObject({ tachesDansLeBudget: 0, depasseLePlafond: true });
  });

  it("arrondis : pas d'erreur de virgule flottante (0,018 $ = 3 tâches, 0,1 $ restant)", () => {
    const d = estimerDevisReleve({ motsCles: 3, appareils: 1, budget: budget(0.1) });
    expect(d.coutTotalUsd).toBe(0.018);
    expect(d.budgetRestantUsd).toBe(0.1);
    expect(estimerDevisReleve({ motsCles: 20, appareils: 1, budget: budget(0.1 + 0.02) }).tachesDansLeBudget).toBe(20);
  });
});
