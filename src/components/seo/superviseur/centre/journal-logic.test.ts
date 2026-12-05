import { describe, expect, it } from "vitest";
import { lancerBodySchema } from "@/lib/seo/superviseur/centre/schemas";
import type { CentreExecutionDto, CentreLancementResultat } from "@/lib/seo/superviseur/centre/types";
import {
  ActionInconnueError,
  corpsRelance,
  derniereCoutConnu,
  estActionPayante,
  FILTRES_VIDES,
  filtresActifs,
  filtrerExecutions,
  formatCoutUsd,
  formatDateExecution,
  formatDuree,
  formatHeure,
  libelleActionJournal,
  libelleDeclencheur,
  libelleStatutExecution,
  libelleTentative,
  LIBELLES_DECLENCHEUR,
  limiteMaxAtteinte,
  messageResultatRelance,
  optionsFiltres,
  peutRelancer,
  plafondParDefaut,
  prochainePage,
  tonStatut,
  tronquerMessage,
  validerPlafondRelance,
} from "./journal-logic";

const ex = (o: Partial<CentreExecutionDto> = {}): CentreExecutionDto => ({
  id: "e1",
  siteId: "s1",
  actionId: "AUDIT_TECHNIQUE",
  trigger: "MANUEL",
  status: "OK",
  refId: null,
  costUsd: null,
  message: null,
  attempt: 1,
  startedAt: "2026-11-01T10:00:00.000Z",
  finishedAt: null,
  ...o,
});

describe("libellés", () => {
  it("déclencheurs", () => {
    expect(LIBELLES_DECLENCHEUR.AUTO).toBe("Automatique");
    expect(libelleDeclencheur("MANUEL")).toBe("Manuel");
    expect(libelleDeclencheur("RELANCE")).toBe("Relance");
    expect(libelleDeclencheur("X")).toBe("X");
  });
  it("statuts et tons", () => {
    expect(libelleStatutExecution("EN_FILE")).toBe("En file");
    expect(libelleStatutExecution("EN_COURS")).toBe("En cours");
    expect(libelleStatutExecution("OK")).toBe("Réussie");
    expect(libelleStatutExecution("ECHEC")).toBe("Échec");
    expect(libelleStatutExecution("?")).toBe("?");
    expect(tonStatut("OK")).toBe("succes");
    expect(tonStatut("ECHEC")).toBe("erreur");
    expect(tonStatut("EN_COURS")).toBe("info");
    expect(tonStatut("EN_FILE")).toBe("neutre");
  });
  it("action connue ou inconnue", () => {
    expect(libelleActionJournal("AUDIT_TECHNIQUE")).toBe("Audit technique");
    expect(libelleActionJournal("ANCIENNE_ACTION")).toBe("ANCIENNE_ACTION");
    expect(estActionPayante("POSITIONS_RELEVE")).toBe(true);
    expect(estActionPayante("AGENT_SEO")).toBe(true);
    expect(estActionPayante("AUDIT_TECHNIQUE")).toBe(false);
    expect(estActionPayante("INCONNUE")).toBe(false);
  });
});

describe("formats", () => {
  it("coût", () => {
    expect(formatCoutUsd(null)).toBe("—");
    expect(formatCoutUsd(null, "POSITIONS_RELEVE")).toBe("—");
    expect(formatCoutUsd(null, "AUDIT_TECHNIQUE")).toBe("Gratuit");
    expect(formatCoutUsd(0, "AUDIT_TECHNIQUE")).toBe("Gratuit");
    expect(formatCoutUsd(null, "INCONNUE")).toBe("—");
    expect(formatCoutUsd(1.5, "POSITIONS_RELEVE")).toMatch(/1,50/);
    expect(formatCoutUsd(1.5, "POSITIONS_RELEVE")).toMatch(/\$/);
  });
  it("tentative", () => {
    expect(libelleTentative(1)).toBe("1re");
    expect(libelleTentative(2)).toBe("2e");
    expect(libelleTentative(3)).toBe("3e");
    expect(libelleTentative(0)).toBe("—");
    expect(libelleTentative(Number.NaN)).toBe("—");
  });
  it("date et heure", () => {
    expect(formatDateExecution("2026-11-01T10:05:00.000Z")).toMatch(/1.*nov.*2026.*10:05/);
    expect(formatDateExecution("nope")).toBe("—");
    expect(formatHeure(Date.UTC(2026, 10, 1, 9, 8, 7))).toMatch(/09:08:07/);
    expect(formatHeure(0)).toBe("—");
  });
  it("durée", () => {
    const d = "2026-11-01T10:00:00.000Z";
    expect(formatDuree(d, null)).toBe("");
    expect(formatDuree(d, "2026-11-01T10:00:00.200Z")).toBe("< 1 s");
    expect(formatDuree(d, "2026-11-01T10:00:45.000Z")).toBe("45 s");
    expect(formatDuree(d, "2026-11-01T10:03:05.000Z")).toBe("3 min 05 s");
    expect(formatDuree(d, "2026-11-01T10:05:00.000Z")).toBe("5 min");
    expect(formatDuree(d, "2026-11-01T12:10:00.000Z")).toBe("2 h 10 min");
    expect(formatDuree(d, "2026-11-01T12:00:00.000Z")).toBe("2 h");
    expect(formatDuree(d, "2026-11-01T09:00:00.000Z")).toBe("");
    expect(formatDuree("x", d)).toBe("");
  });
  it("troncature", () => {
    expect(tronquerMessage(null, 10)).toEqual({ texte: "", tronque: false });
    expect(tronquerMessage("court", 10)).toEqual({ texte: "court", tronque: false });
    const r = tronquerMessage("un message vraiment très long à couper", 20);
    expect(r.tronque).toBe(true);
    expect(r.texte.length).toBeLessThanOrEqual(20);
    expect(r.texte.endsWith("…")).toBe(true);
    expect(tronquerMessage("a   b\n c", 50).texte).toBe("a b c");
  });
});

describe("filtres", () => {
  const liste = [
    ex({ id: "1", siteId: "s1", actionId: "AUDIT_TECHNIQUE", status: "OK", trigger: "MANUEL" }),
    ex({ id: "2", siteId: "s2", actionId: "POSITIONS_RELEVE", status: "ECHEC", trigger: "AUTO" }),
    ex({ id: "3", siteId: "s1", actionId: "POSITIONS_RELEVE", status: "ECHEC", trigger: "RELANCE" }),
    ex({ id: "4", siteId: "s1", actionId: "VIEILLE", status: "EN_COURS", trigger: "MANUEL" }),
  ];
  const ids = (l: CentreExecutionDto[]) => l.map((e) => e.id);
  it("vides = tout", () => {
    expect(filtresActifs(FILTRES_VIDES)).toBe(false);
    expect(ids(filtrerExecutions(liste, FILTRES_VIDES))).toEqual(["1", "2", "3", "4"]);
  });
  it("combinés", () => {
    expect(ids(filtrerExecutions(liste, { ...FILTRES_VIDES, siteId: "s1" }))).toEqual(["1", "3", "4"]);
    expect(ids(filtrerExecutions(liste, { ...FILTRES_VIDES, actionId: "POSITIONS_RELEVE", statut: "ECHEC" }))).toEqual(["2", "3"]);
    expect(ids(filtrerExecutions(liste, { siteId: "s1", actionId: "POSITIONS_RELEVE", statut: "ECHEC", declencheur: "RELANCE" }))).toEqual(["3"]);
    expect(filtrerExecutions(liste, { ...FILTRES_VIDES, declencheur: "AUTO", siteId: "s1" })).toEqual([]);
    expect(filtresActifs({ ...FILTRES_VIDES, statut: "OK" })).toBe(true);
  });
  it("options présentes", () => {
    const o = optionsFiltres(liste);
    expect(o.actions).toEqual(["AUDIT_TECHNIQUE", "POSITIONS_RELEVE", "VIEILLE"]);
    expect(o.sites).toEqual(["s1", "s2"]);
    expect(optionsFiltres([])).toEqual({ actions: [], sites: [] });
  });
});

describe("dernier coût connu", () => {
  const liste = [
    ex({ id: "a", actionId: "POSITIONS_RELEVE", costUsd: 1, startedAt: "2026-11-01T10:00:00Z" }),
    ex({ id: "b", actionId: "POSITIONS_RELEVE", costUsd: 2.5, startedAt: "2026-11-03T10:00:00Z" }),
    ex({ id: "c", actionId: "POSITIONS_RELEVE", costUsd: null, startedAt: "2026-11-05T10:00:00Z" }),
    ex({ id: "d", actionId: "POSITIONS_RELEVE", siteId: "s2", costUsd: 9, startedAt: "2026-11-06T10:00:00Z" }),
    ex({ id: "e", actionId: "VISIBILITE_IA", costUsd: 4, startedAt: "2026-11-06T10:00:00Z" }),
  ];
  it("le plus récent non nul, pour action+site", () => {
    expect(derniereCoutConnu(liste, "POSITIONS_RELEVE", "s1")).toBe(2.5);
    expect(derniereCoutConnu(liste, "POSITIONS_RELEVE", "s2")).toBe(9);
    expect(derniereCoutConnu(liste, "VISIBILITE_IA", "s2")).toBeNull();
    expect(derniereCoutConnu([], "POSITIONS_RELEVE", "s1")).toBeNull();
  });
  it("ignore un coût à 0", () => {
    expect(derniereCoutConnu([ex({ costUsd: 0 })], "AUDIT_TECHNIQUE", "s1")).toBeNull();
  });
  it("plafond par défaut", () => {
    expect(plafondParDefaut(null)).toBe("");
    expect(plafondParDefaut(2.5)).toBe("2,5");
  });
});

describe("relance", () => {
  it("peutRelancer : échec + action connue seulement", () => {
    expect(peutRelancer(ex({ status: "ECHEC" }))).toBe(true);
    expect(peutRelancer(ex({ status: "OK" }))).toBe(false);
    expect(peutRelancer(ex({ status: "EN_COURS" }))).toBe(false);
    expect(peutRelancer(ex({ status: "EN_FILE" }))).toBe(false);
    expect(peutRelancer(ex({ status: "ECHEC", actionId: "INCONNUE" }))).toBe(false);
  });
  it("peutRelancer : jamais pour un échec dont le message déconseille la relance (appel payé, réponse illisible)", () => {
    expect(peutRelancer(ex({ status: "ECHEC", message: "DataForSEO a répondu et l'appel a été facturé (0,0240 $), mais le format de la réponse n'est pas reconnu. Inutile de relancer le relevé : chaque essai serait facturé de nouveau." }))).toBe(false);
    expect(peutRelancer(ex({ status: "ECHEC", message: "Le relevé de backlinks a échoué." }))).toBe(true);
  });
  it("validation du plafond", () => {
    expect(validerPlafondRelance("1,5")).toEqual({ ok: true, valeur: 1.5 });
    expect(validerPlafondRelance(" 2.25 ")).toEqual({ ok: true, valeur: 2.25 });
    expect(validerPlafondRelance("3 $")).toEqual({ ok: true, valeur: 3 });
    for (const t of ["", "  ", "0", "0,0", "abc", "-1", "1e3", "1,2,3", "10001"]) {
      expect(validerPlafondRelance(t).ok).toBe(false);
    }
  });
  it("corps : payante avec plafond, gratuite sans", () => {
    const payante = corpsRelance(ex({ actionId: "POSITIONS_RELEVE" }), 3);
    expect(payante).toEqual({ actionId: "POSITIONS_RELEVE", siteIds: ["s1"], declencheur: "RELANCE", maxCostUsd: 3 });
    expect(lancerBodySchema.safeParse(payante).success).toBe(true);
    const gratuite = corpsRelance(ex({ actionId: "AUDIT_TECHNIQUE" }), 3);
    expect(gratuite).toEqual({ actionId: "AUDIT_TECHNIQUE", siteIds: ["s1"], declencheur: "RELANCE" });
    expect("maxCostUsd" in gratuite).toBe(false);
    expect(lancerBodySchema.safeParse(gratuite).success).toBe(true);
    expect(() => corpsRelance(ex({ actionId: "INCONNUE" }))).toThrow(ActionInconnueError);
    expect(() => corpsRelance(ex({ actionId: "INCONNUE" }))).toThrow("Action inconnue");
  });
  it("messages par code", () => {
    const base: CentreLancementResultat = { siteId: "s1", actionId: "POSITIONS_RELEVE", ok: false, statut: "ECHEC" };
    expect(messageResultatRelance({ ...base, ok: true, statut: "EN_FILE" }, "Mon site")).toMatchObject({ ton: "succes", titre: expect.stringContaining("Mon site") });
    expect(messageResultatRelance({ ...base, code: "DEVIS_REQUIS" }, "S").versPilotage).toBe(true);
    const p = messageResultatRelance({ ...base, code: "PLAFOND", devis: { coutUsd: 4.2 } }, "S");
    expect(p.titre).toMatch(/dépasse votre plafond/);
    expect(p.titre).toMatch(/4,20/);
    expect(messageResultatRelance({ ...base, code: "DEJA_EN_COURS" }, "S").titre).toMatch(/déjà en cours/);
    expect(messageResultatRelance({ ...base, code: "INDISPONIBLE", message: "pas de Umami" }, "S")).toMatchObject({ titre: expect.stringMatching(/indisponible/), detail: "pas de Umami" });
    expect(messageResultatRelance({ ...base, code: "ERREUR", message: "boom" }, "S")).toMatchObject({ ton: "erreur", detail: "boom" });
    expect(messageResultatRelance(undefined, "S").ton).toBe("erreur");
  });
});

describe("pagination", () => {
  it("paliers de 50 jusqu'à 200", () => {
    expect(prochainePage(50, 50)).toBe(100);
    expect(prochainePage(100, 100)).toBe(150);
    expect(prochainePage(150, 150)).toBe(200);
    expect(prochainePage(200, 200)).toBeNull();
  });
  it("fin des données", () => {
    expect(prochainePage(50, 12)).toBeNull();
    expect(prochainePage(100, 99)).toBeNull();
  });
  it("limite max", () => {
    expect(limiteMaxAtteinte(200, 200)).toBe(true);
    expect(limiteMaxAtteinte(200, 150)).toBe(false);
    expect(limiteMaxAtteinte(150, 150)).toBe(false);
  });
});
