import { describe, expect, it } from "vitest";
import { actionDefilement, afficherBoutonBas, doitSuivre, estEnBas } from "./defilement-logic";

describe("estEnBas", () => {
  it("en bas exactement, dans le seuil, au-delà", () => {
    expect(estEnBas(600, 400, 1000)).toBe(true);
    expect(estEnBas(560, 400, 1000)).toBe(true); // 40 px
    expect(estEnBas(552, 400, 1000)).toBe(true); // 48 px : seuil inclus
    expect(estEnBas(551, 400, 1000)).toBe(false);
  });
  it("seuil personnalisé et contenu plus court que la vue", () => {
    expect(estEnBas(0, 400, 1000, 700)).toBe(true);
    expect(estEnBas(0, 400, 300)).toBe(true);
  });
});

describe("suivi", () => {
  it("suit seulement si en bas avant ET contenu changé", () => {
    expect(doitSuivre(true, true)).toBe(true);
    expect(doitSuivre(true, false)).toBe(false);
    expect(doitSuivre(false, true)).toBe(false);
    expect(actionDefilement({ enBasAvant: true, contenuChange: true })).toBe("suivre");
    expect(actionDefilement({ enBasAvant: false, contenuChange: true })).toBe("rien");
    expect(actionDefilement({ enBasAvant: true, contenuChange: false })).toBe("rien");
  });
  it("bouton « Aller en bas » seulement hors du bas", () => {
    expect(afficherBoutonBas(true, false)).toBe(false);
    expect(afficherBoutonBas(true, true)).toBe(false);
    expect(afficherBoutonBas(false, false)).toBe(true);
    expect(afficherBoutonBas(false, true)).toBe(true);
  });
});
