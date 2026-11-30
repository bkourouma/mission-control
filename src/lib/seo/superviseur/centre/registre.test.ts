import { describe, expect, it } from "vitest";
import { actionsSerialisables, CENTRE_ACTIONS, CENTRE_ACTIONS_LISTE } from "./registre";
import { CENTRE_ACTION_IDS, CENTRE_COUTS, CENTRE_MODES, isCentreActionId } from "./types";

describe("registre du centre", () => {
  it("définit chaque identifiant, et seulement eux", () => {
    expect(Object.keys(CENTRE_ACTIONS).sort()).toEqual([...CENTRE_ACTION_IDS].sort());
    for (const id of CENTRE_ACTION_IDS) expect(CENTRE_ACTIONS[id].id).toBe(id);
    expect(CENTRE_ACTIONS_LISTE.map((a) => a.id)).toEqual([...CENTRE_ACTION_IDS]);
  });

  it("renseigne des champs valides pour chaque action", () => {
    for (const a of CENTRE_ACTIONS_LISTE) {
      expect(a.libelle.length).toBeGreaterThan(2);
      expect(a.description.length).toBeGreaterThan(10);
      expect(CENTRE_COUTS).toContain(a.cout);
      expect(CENTRE_MODES).toContain(a.mode);
      expect(Number.isInteger(a.intervalleParDefautHeures)).toBe(true);
      expect(a.intervalleParDefautHeures).toBeGreaterThanOrEqual(1);
      // un devis n'a de sens que pour une action payante
      if (a.devisRequis) expect(a.cout).not.toBe("GRATUIT");
      // une action gratuite n'exige pas de devis
      if (a.cout === "GRATUIT") expect(a.devisRequis).toBe(false);
    }
  });

  it("construit un lien de rubrique valide, encodé, vers une page du site", () => {
    for (const a of CENTRE_ACTIONS_LISTE) {
      const href = a.lienRubrique("site 1/é");
      expect(href.startsWith(`/seo/${encodeURIComponent("site 1/é")}`)).toBe(true);
      expect(href).toMatch(/^\/seo\/[^/]+(\/[a-z-]+)*$/);
      expect(href.endsWith(a.rubrique.suffixe)).toBe(true);
      expect(a.rubrique.suffixe === "" || a.rubrique.suffixe.startsWith("/")).toBe(true);
    }
  });

  it("cible des rubriques qui existent dans la navigation du site", () => {
    const connues = new Set(["", "/audit", "/audit/vitesse", "/search-console", "/actions", "/originalite", "/positions", "/visibilite-ia", "/backlinks", "/rapports", "/agent"]);
    for (const a of CENTRE_ACTIONS_LISTE) expect(connues.has(a.rubrique.suffixe)).toBe(true);
  });

  it("ne rend automatisables que des actions qui n'ont pas déjà leur propre tick", () => {
    for (const id of ["PASSAGE_SUPERVISEUR", "SEARCH_CONSOLE_SYNC", "IDEES_ACTUALISER", "RAPPORTS_PRODUIRE", "AGENT_SEO"] as const) expect(CENTRE_ACTIONS[id].automatisable).toBe(false);
  });

  it("sérialise sans fonction", () => {
    const dto = actionsSerialisables();
    expect(dto).toHaveLength(CENTRE_ACTION_IDS.length);
    for (const a of dto) expect(a).not.toHaveProperty("lienRubrique");
    expect(JSON.parse(JSON.stringify(dto))).toEqual(dto);
  });

  it("reconnaît les identifiants", () => {
    expect(isCentreActionId("AUDIT_TECHNIQUE")).toBe(true);
    expect(isCentreActionId("autre")).toBe(false);
    expect(isCentreActionId(3)).toBe(false);
  });
});
