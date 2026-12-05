import { describe, expect, it } from "vitest";
import { estimateAddCost, type AddCostBudget } from "@/lib/seo/rank-cost-core";
import { addCostLines, gscAddCostLines, NOT_CONFIGURED_COST_LINE, NOTHING_NEW_COST_LINE, singleAddCostLines } from "./add-cost";

const NBSP = " "; // espace insécable de formatUsd
const usd = (text: string) => text.replace(/ \$/g, `${NBSP}$`);
const budget = (over: Partial<AddCostBudget> = {}): AddCostBudget => ({
  configured: true,
  capUsd: 50,
  spentUsd: 10,
  remainingUsd: 40,
  paused: false,
  trackedAllSites: 100,
  ...over,
});

describe("estimateAddCost", () => {
  it("11 mots-clés, ordinateur et mobile : 22 relevés à 0,006 $ (0,132 $, le constat de production), plus les premières métriques", () => {
    const e = estimateAddCost(11, budget());
    expect(e).toMatchObject({ keywords: 11, devices: 2, tasks: 22, firstPositionsUsd: 0.132, firstMetricsUsd: 0.01332, firstUsd: 0.14532 });
    // Relevé chaque semaine (22 x 4,33 x 0,006 $) + métriques une fois par mois.
    expect(e.monthlyUsd).toBe(0.58488);
    expect(e).toMatchObject({ remainingUsd: 40, firstExceedsRemaining: false, tasksWithinBudget: 22, monthlyAfterExceedsCap: false });
  });

  it("un seul appareil : moitié moins de relevés", () => {
    expect(estimateAddCost(11, budget(), 1)).toMatchObject({ tasks: 11, firstPositionsUsd: 0.066 });
  });

  it("plafond presque atteint : le premier relevé dépasse le reste, seuls 8 relevés sur 22 passent ce mois-ci", () => {
    const e = estimateAddCost(11, budget({ spentUsd: 49.95, remainingUsd: 0.05 }));
    expect(e).toMatchObject({ firstExceedsRemaining: true, tasksWithinBudget: 8, tasks: 22 });
  });

  it("plafond atteint : aucun relevé ce mois-ci", () => {
    expect(estimateAddCost(3, budget({ spentUsd: 50, remainingUsd: 0, paused: true }))).toMatchObject({ firstExceedsRemaining: true, tasksWithinBudget: 0 });
  });

  it("projection mensuelle de tous les sites au-delà du plafond", () => {
    const e = estimateAddCost(10, budget({ trackedAllSites: 2000 }));
    expect(e.monthlyAfterExceedsCap).toBe(true);
    expect(e.monthlyAfterUsd).toBeGreaterThan(50);
  });

  it("aucun mot-clé : rien à payer, aucune alerte", () => {
    expect(estimateAddCost(0, budget({ paused: true }))).toMatchObject({ tasks: 0, firstUsd: 0, monthlyUsd: 0, firstExceedsRemaining: false, monthlyAfterExceedsCap: false });
  });
});

describe("addCostLines (phrases du devis)", () => {
  it("N mots-clés, deux appareils : premier relevé, coût mensuel, reste du plafond", () => {
    expect(addCostLines(estimateAddCost(11, budget()))).toEqual([
      {
        text: usd("L'ajout de 11 mots-clés lance un premier relevé (ordinateur et mobile) : environ 0,145 $ maintenant, puis environ 0,585 $ par mois. Il reste 40,00 $ sur le plafond du mois."),
        warning: false,
      },
    ]);
  });

  it("un mot-clé (formulaire d'ajout) : singulier", () => {
    const [line] = singleAddCostLines(budget());
    expect(line!.text).toBe(
      usd("L'ajout de 1 mot-clé lance un premier relevé (ordinateur et mobile) : environ 0,024 $ maintenant, puis environ 0,064 $ par mois. Il reste 40,00 $ sur le plafond du mois."),
    );
  });

  it("plafond presque atteint : dit AVANT l'ajout combien de relevés passeront", () => {
    const lines = addCostLines(estimateAddCost(11, budget({ spentUsd: 49.95, remainingUsd: 0.05 })));
    expect(lines[0]!.text).toContain(usd("Il reste 0,05 $ sur le plafond du mois."));
    expect(lines[1]).toEqual({
      text: "Le plafond du mois serait dépassé : le budget restant couvre environ 8 relevés sur 22. Les autres attendront le mois prochain : le plafond n'est jamais dépassé.",
      warning: true,
    });
  });

  it("reste juste assez pour les relevés mais pas pour les métriques : « presque atteint »", () => {
    const lines = addCostLines(estimateAddCost(1, budget({ spentUsd: 49.985, remainingUsd: 0.015 })));
    expect(lines[1]).toEqual({ text: "Le plafond du mois est presque atteint : il reste à peine de quoi faire ce premier relevé, la suite attendra le mois prochain.", warning: true });
  });

  it("reste moins qu'un relevé : aucun ne passe", () => {
    const lines = addCostLines(estimateAddCost(2, budget({ spentUsd: 49.997, remainingUsd: 0.003 })));
    expect(lines[1]!.text).toBe("Le plafond du mois serait dépassé : le budget restant ne couvre aucun relevé. Ils attendront le mois prochain : le plafond n'est jamais dépassé.");
  });

  it("plafond atteint : alerte, sans projection mensuelle en plus", () => {
    const lines = addCostLines(estimateAddCost(2, budget({ spentUsd: 50, remainingUsd: 0, paused: true, trackedAllSites: 5000 })));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toEqual({ text: usd("Le plafond du mois (50 $) est atteint : aucun relevé ne sera fait avant le mois prochain."), warning: true });
  });

  it("projection mensuelle au-delà du plafond : alerte", () => {
    const lines = addCostLines(estimateAddCost(10, budget({ trackedAllSites: 2000 })));
    expect(lines.at(-1)!.warning).toBe(true);
    expect(lines.at(-1)!.text).toMatch(/^Avec cet ajout, le suivi de tous les sites coûterait environ .* par mois, plus que le plafond de 50 \$ : une partie des relevés sera reportée au mois suivant\.$/);
  });

  it("DataForSEO non configuré : aucun relevé payant", () => {
    expect(addCostLines(estimateAddCost(5, budget({ configured: false })))).toEqual([{ text: NOT_CONFIGURED_COST_LINE, warning: false }]);
  });

  it("aucun nouveau mot-clé (tous déjà suivis) : aucun relevé", () => {
    expect(addCostLines(estimateAddCost(0, budget()))).toEqual([{ text: NOTHING_NEW_COST_LINE, warning: false }]);
  });
});

describe("gscAddCostLines (import Search Console, avant l'import)", () => {
  it("au plus la limite demandée, bornée par la place restante sous le plafond de mots-clés", () => {
    const [line] = gscAddCostLines(budget(), { limit: "50", defaultLimit: 50, tracked: 495, maxKeywords: 500 });
    expect(line!.text).toMatch(/^L'ajout de 5 mots-clés au plus lance un premier relevé \(ordinateur et mobile\) : au plus environ /);
  });

  it("limite vide ou invalide : valeur par défaut du serveur", () => {
    const [line] = gscAddCostLines(budget(), { limit: "abc", defaultLimit: 50, tracked: 0, maxKeywords: 500 });
    expect(line!.text).toContain("L'ajout de 50 mots-clés au plus");
  });

  it("plafond de mots-clés atteint : rien de nouveau", () => {
    expect(gscAddCostLines(budget(), { limit: "10", defaultLimit: 50, tracked: 500, maxKeywords: 500 })).toEqual([{ text: NOTHING_NEW_COST_LINE, warning: false }]);
  });
});
