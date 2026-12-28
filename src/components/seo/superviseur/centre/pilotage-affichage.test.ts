// @vitest-environment node
import { describe, expect, it } from "vitest";
import { affichagePilotage } from "./pilotage-logic";

describe("affichagePilotage : grille seulement quand elle tient sans défilement", () => {
  it("toutes les rubriques (12 actions) : cartes jusqu'à une très grande largeur ; une rubrique : grille", () => {
    expect(affichagePilotage(12)).toEqual({ grille: "@[104rem]:block", cartes: "@[104rem]:hidden" });
    expect(affichagePilotage(1).grille).toBe("@[36rem]:block");
    expect(affichagePilotage(6).grille).toBe("@[56rem]:block");
  });
});
