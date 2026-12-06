import { describe, expect, it } from "vitest";
import {
  aUneExecutionEnVol,
  cleRegle,
  delaiRelanceMs,
  decisionRelance,
  echecsConsecutifs,
  estDue,
  grouperCandidats,
  indexerRegles,
  limiterCandidats,
  peutLancerAuto,
  prochaineEcheance,
  regleEffective,
  type Candidat,
  type ExecutionLue,
  type RegleEffective,
  type RegleStockee,
} from "./automatisation-logic";
import { CENTRE_ACTIONS } from "./registre";
import { CENTRE_SITE_GLOBAL } from "./types";

const NOW = new Date("2026-11-30T10:00:00Z");
const HEURE = 3_600_000;
const MINUTE = 60_000;
const avant = (ms: number) => new Date(NOW.getTime() - ms);

const stockee = (p: Partial<RegleStockee> = {}): RegleStockee => ({
  siteId: "s1",
  actionId: "AUDIT_TECHNIQUE",
  active: true,
  intervalHours: 12,
  maxCostUsd: null,
  autoRetry: true,
  maxRetries: 2,
  ...p,
});

const effective = (p: Partial<RegleEffective> = {}): RegleEffective => ({
  origine: "SITE",
  active: true,
  intervalleHeures: 24,
  maxCostUsd: null,
  relanceAuto: true,
  maxRelances: 2,
  ...p,
});

const exec = (status: string, finishedAt: Date | null, startedAt?: Date): ExecutionLue => ({
  status,
  trigger: "AUTO",
  startedAt: startedAt ?? finishedAt ?? NOW,
  finishedAt,
});

describe("regleEffective", () => {
  it("H1 : sans règle, une action gratuite automatisable est active par défaut", () => {
    const r = regleEffective("s1", "AUDIT_TECHNIQUE", new Map());
    expect(r).toEqual({
      origine: "DEFAUT",
      active: true,
      intervalleHeures: CENTRE_ACTIONS.AUDIT_TECHNIQUE.intervalleParDefautHeures,
      maxCostUsd: null,
      relanceAuto: true,
      maxRelances: 2,
    });
    for (const id of ["VITESSE_PAGESPEED", "ORIGINALITE_PAGES"] as const) {
      const d = regleEffective("s1", id, new Map());
      expect(d.origine).toBe("DEFAUT");
      expect(d.active).toBe(true);
      expect(d.intervalleHeures).toBe(CENTRE_ACTIONS[id].intervalleParDefautHeures);
    }
  });

  it("H1 : sans règle, une action payante est inactive (origine AUCUNE)", () => {
    for (const id of ["POSITIONS_RELEVE", "BACKLINKS_RELEVE", "VISIBILITE_IA", "AGENT_SEO"] as const) {
      const r = regleEffective("s1", id, new Map());
      expect(r.origine).toBe("AUCUNE");
      expect(r.active).toBe(false);
      expect(r.maxCostUsd).toBeNull();
    }
  });

  it("H1 : sans règle, une action non automatisable est inactive (origine AUCUNE)", () => {
    for (const id of ["PASSAGE_SUPERVISEUR", "IDEES_ACTUALISER", "SEARCH_CONSOLE_SYNC", "RAPPORTS_PRODUIRE"] as const) {
      const r = regleEffective("s1", id, new Map());
      expect(r.origine).toBe("AUCUNE");
      expect(r.active).toBe(false);
    }
  });

  it("la règle du site est reprise telle quelle (origine SITE)", () => {
    const idx = indexerRegles([stockee({ intervalHours: 6, maxCostUsd: 1.5, autoRetry: false, maxRetries: 4 })]);
    expect(regleEffective("s1", "AUDIT_TECHNIQUE", idx)).toEqual({
      origine: "SITE",
      active: true,
      intervalleHeures: 6,
      maxCostUsd: 1.5,
      relanceAuto: false,
      maxRelances: 4,
    });
  });

  it("la règle du site gagne sur la globale, même si le site la désactive", () => {
    const idx = indexerRegles([
      stockee({ siteId: CENTRE_SITE_GLOBAL, active: true, intervalHours: 48 }),
      stockee({ siteId: "s1", active: false, intervalHours: 6 }),
    ]);
    const r = regleEffective("s1", "AUDIT_TECHNIQUE", idx);
    expect(r.origine).toBe("SITE");
    expect(r.active).toBe(false);
    expect(r.intervalleHeures).toBe(6);
  });

  it("la règle globale s'applique à un site sans règle propre", () => {
    const idx = indexerRegles([stockee({ siteId: CENTRE_SITE_GLOBAL, actionId: "POSITIONS_RELEVE", maxCostUsd: 2, intervalHours: 72 })]);
    const r = regleEffective("s2", "POSITIONS_RELEVE", idx);
    expect(r.origine).toBe("GLOBALE");
    expect(r.active).toBe(true);
    expect(r.maxCostUsd).toBe(2);
    expect(r.intervalleHeures).toBe(72);
  });

  it("une règle globale désactivée coupe aussi l'activation par défaut d'une gratuite", () => {
    const idx = indexerRegles([stockee({ siteId: CENTRE_SITE_GLOBAL, active: false })]);
    const r = regleEffective("s9", "AUDIT_TECHNIQUE", idx);
    expect(r.origine).toBe("GLOBALE");
    expect(r.active).toBe(false);
  });

  it("une règle d'un autre site ou d'une autre action n'est pas prise en compte", () => {
    const idx = indexerRegles([stockee({ siteId: "autre" }), stockee({ actionId: "VITESSE_PAGESPEED" })]);
    expect(regleEffective("s1", "AUDIT_TECHNIQUE", idx).origine).toBe("DEFAUT");
  });

  it("indexerRegles utilise la clé site|action", () => {
    const r = stockee();
    expect(indexerRegles([r]).get(cleRegle("s1", "AUDIT_TECHNIQUE"))).toBe(r);
    expect(cleRegle("s1", "AUDIT_TECHNIQUE")).toBe("s1|AUDIT_TECHNIQUE");
  });
});

describe("peutLancerAuto", () => {
  it("H2 : une payante active sans plafond (null) ou à 0 ne part pas", () => {
    expect(peutLancerAuto("POSITIONS_RELEVE", effective({ maxCostUsd: null }))).toBe(false);
    expect(peutLancerAuto("POSITIONS_RELEVE", effective({ maxCostUsd: 0 }))).toBe(false);
    expect(peutLancerAuto("VISIBILITE_IA", effective({ maxCostUsd: -1 }))).toBe(false);
    expect(peutLancerAuto("AGENT_SEO", effective({ maxCostUsd: Number.NaN }))).toBe(false);
  });

  it("H2 : une payante active avec un plafond > 0 part", () => {
    for (const id of ["POSITIONS_RELEVE", "BACKLINKS_RELEVE", "VISIBILITE_IA"] as const) {
      expect(peutLancerAuto(id, effective({ maxCostUsd: 0.5 }))).toBe(true);
    }
  });

  it("AGENT_SEO n'est jamais lancée par l'automatisation du centre (planifiée par l'autopilote de l'agent SEO)", () => {
    expect(peutLancerAuto("AGENT_SEO", effective({ maxCostUsd: 0.5 }))).toBe(false);
  });

  it("une gratuite active part, avec ou sans plafond", () => {
    expect(peutLancerAuto("AUDIT_TECHNIQUE", effective())).toBe(true);
    expect(peutLancerAuto("ORIGINALITE_PAGES", effective({ maxCostUsd: 3 }))).toBe(true);
  });

  it("une règle inactive ne part jamais, même payante avec plafond", () => {
    expect(peutLancerAuto("AUDIT_TECHNIQUE", effective({ active: false }))).toBe(false);
    expect(peutLancerAuto("POSITIONS_RELEVE", effective({ active: false, maxCostUsd: 5 }))).toBe(false);
  });

  it("une action non automatisable ne part jamais", () => {
    for (const id of ["PASSAGE_SUPERVISEUR", "IDEES_ACTUALISER", "SEARCH_CONSOLE_SYNC", "RAPPORTS_PRODUIRE"] as const) {
      expect(peutLancerAuto(id, effective({ maxCostUsd: 5 }))).toBe(false);
    }
  });
});

describe("aUneExecutionEnVol", () => {
  it("EN_FILE ou EN_COURS récent bloque", () => {
    expect(aUneExecutionEnVol([exec("EN_FILE", null, avant(HEURE))], NOW)).toBe(true);
    expect(aUneExecutionEnVol([exec("EN_COURS", null, avant(2 * HEURE))], NOW)).toBe(true);
  });

  it("plus vieux que 24 h, ne bloque plus", () => {
    expect(aUneExecutionEnVol([exec("EN_COURS", null, avant(25 * HEURE))], NOW)).toBe(false);
    expect(aUneExecutionEnVol([exec("EN_FILE", null, avant(24 * HEURE))], NOW)).toBe(false);
  });

  it("une exécution terminée ne bloque pas, et une liste vide non plus", () => {
    expect(aUneExecutionEnVol([exec("OK", avant(MINUTE)), exec("ECHEC", avant(HEURE))], NOW)).toBe(false);
    expect(aUneExecutionEnVol([], NOW)).toBe(false);
  });

  it("une exécution en vol récente derrière une périmée bloque encore", () => {
    expect(aUneExecutionEnVol([exec("OK", avant(MINUTE)), exec("EN_COURS", null, avant(HEURE))], NOW)).toBe(true);
  });
});

describe("echecsConsecutifs", () => {
  it("compte les échecs les plus récents", () => {
    expect(echecsConsecutifs([exec("ECHEC", avant(MINUTE)), exec("ECHEC", avant(HEURE)), exec("ECHEC", avant(2 * HEURE))])).toBe(3);
  });

  it("un succès remet le compteur à zéro", () => {
    expect(echecsConsecutifs([exec("ECHEC", avant(MINUTE)), exec("OK", avant(HEURE)), exec("ECHEC", avant(2 * HEURE))])).toBe(1);
    expect(echecsConsecutifs([exec("OK", avant(MINUTE)), exec("ECHEC", avant(HEURE))])).toBe(0);
  });

  it("ignore les exécutions en vol", () => {
    expect(echecsConsecutifs([exec("EN_COURS", null, avant(MINUTE)), exec("ECHEC", avant(HEURE)), exec("ECHEC", avant(2 * HEURE))])).toBe(2);
  });

  it("vaut zéro sans exécution", () => {
    expect(echecsConsecutifs([])).toBe(0);
  });
});

describe("delaiRelanceMs", () => {
  it("applique le retrait progressif 30 min, 2 h, 6 h, 12 h", () => {
    expect(delaiRelanceMs(1)).toBe(30 * MINUTE);
    expect(delaiRelanceMs(2)).toBe(2 * HEURE);
    expect(delaiRelanceMs(3)).toBe(6 * HEURE);
    expect(delaiRelanceMs(4)).toBe(12 * HEURE);
  });

  it("borne les valeurs hors plage", () => {
    expect(delaiRelanceMs(0)).toBe(30 * MINUTE);
    expect(delaiRelanceMs(-3)).toBe(30 * MINUTE);
    expect(delaiRelanceMs(99)).toBe(12 * HEURE);
  });
});

describe("decisionRelance (H3)", () => {
  const regle = effective();

  it("aucune relance sans exécution ou si la dernière est OK", () => {
    expect(decisionRelance([], regle, NOW)).toEqual({ etat: "AUCUNE", raison: "pas-d-echec" });
    expect(decisionRelance([exec("OK", avant(MINUTE)), exec("ECHEC", avant(HEURE))], regle, NOW)).toEqual({ etat: "AUCUNE", raison: "pas-d-echec" });
  });

  it("aucune relance si la dernière exécution est en vol", () => {
    expect(decisionRelance([exec("EN_COURS", null, avant(MINUTE)), exec("ECHEC", avant(HEURE))], regle, NOW)).toEqual({ etat: "AUCUNE", raison: "en-vol" });
    expect(decisionRelance([exec("EN_FILE", null, avant(MINUTE))], regle, NOW)).toEqual({ etat: "AUCUNE", raison: "en-vol" });
  });

  it("aucune relance d'un échec marqué « Inutile de relancer » (chaque essai serait facturé pour rien)", () => {
    const e = { ...exec("ECHEC", avant(3 * HEURE)), message: "DataForSEO a répondu et l'appel a été facturé (0,0240 $), mais le format de la réponse n'est pas reconnu. Inutile de relancer le relevé : chaque essai serait facturé de nouveau." };
    expect(decisionRelance([e], regle, NOW)).toEqual({ etat: "AUCUNE", raison: "non-relancable" });
    expect(decisionRelance([{ ...e, message: "Erreur réseau." }], regle, NOW).etat).toBe("A_RELANCER");
  });

  it("aucune relance si relanceAuto est faux ou la règle inactive", () => {
    const lignes = [exec("ECHEC", avant(HEURE))];
    expect(decisionRelance(lignes, effective({ relanceAuto: false }), NOW)).toEqual({ etat: "AUCUNE", raison: "desactivee" });
    expect(decisionRelance(lignes, effective({ active: false }), NOW)).toEqual({ etat: "AUCUNE", raison: "desactivee" });
  });

  it("après 1 échec : ATTENTE avant finishedAt + 30 min, A_RELANCER à partir de", () => {
    const fin = avant(10 * MINUTE);
    const due = new Date(fin.getTime() + 30 * MINUTE);
    expect(decisionRelance([exec("ECHEC", fin)], regle, NOW)).toEqual({ etat: "ATTENTE", relancerA: due });
    const pile = new Date(fin.getTime() + 30 * MINUTE);
    expect(decisionRelance([exec("ECHEC", fin)], regle, pile)).toEqual({ etat: "A_RELANCER", relancerA: due });
    const juste = new Date(pile.getTime() - 1);
    expect(decisionRelance([exec("ECHEC", fin)], regle, juste).etat).toBe("ATTENTE");
    const apres = new Date(pile.getTime() + HEURE);
    expect(decisionRelance([exec("ECHEC", fin)], regle, apres).etat).toBe("A_RELANCER");
  });

  it("après 2 échecs consécutifs : relance due à finishedAt + 2 h", () => {
    const fin = avant(MINUTE);
    const lignes = [exec("ECHEC", fin), exec("ECHEC", avant(5 * HEURE))];
    const due = new Date(fin.getTime() + 2 * HEURE);
    expect(decisionRelance(lignes, regle, NOW)).toEqual({ etat: "ATTENTE", relancerA: due });
    expect(decisionRelance(lignes, regle, due)).toEqual({ etat: "A_RELANCER", relancerA: due });
  });

  it("après 3 échecs consécutifs (maxRelances 2) : relances épuisées", () => {
    const lignes = [exec("ECHEC", avant(MINUTE)), exec("ECHEC", avant(5 * HEURE)), exec("ECHEC", avant(9 * HEURE))];
    expect(decisionRelance(lignes, regle, NOW)).toEqual({ etat: "AUCUNE", raison: "epuisee" });
  });

  it("un succès entre deux échecs remet le compteur à zéro", () => {
    const fin = avant(10 * MINUTE);
    const lignes = [exec("ECHEC", fin), exec("OK", avant(2 * HEURE)), exec("ECHEC", avant(3 * HEURE)), exec("ECHEC", avant(4 * HEURE))];
    expect(echecsConsecutifs(lignes)).toBe(1);
    expect(decisionRelance(lignes, regle, NOW)).toEqual({ etat: "ATTENTE", relancerA: new Date(fin.getTime() + 30 * MINUTE) });
  });

  it("un échec plus vieux que 48 h n'est plus relancé", () => {
    expect(decisionRelance([exec("ECHEC", avant(49 * HEURE))], regle, NOW)).toEqual({ etat: "AUCUNE", raison: "trop-ancienne" });
    expect(decisionRelance([exec("ECHEC", avant(47 * HEURE))], regle, NOW).etat).toBe("A_RELANCER");
  });

  it("sans finishedAt, utilise startedAt comme référence", () => {
    const debut = avant(10 * MINUTE);
    const r = decisionRelance([exec("ECHEC", null, debut)], regle, NOW);
    expect(r).toEqual({ etat: "ATTENTE", relancerA: new Date(debut.getTime() + 30 * MINUTE) });
    expect(decisionRelance([exec("ECHEC", null, avant(HEURE))], regle, NOW).etat).toBe("A_RELANCER");
  });

  it("maxRelances à 0 : jamais de relance", () => {
    expect(decisionRelance([exec("ECHEC", avant(HEURE))], effective({ maxRelances: 0 }), NOW)).toEqual({ etat: "AUCUNE", raison: "epuisee" });
  });

  it("maxRelances à 1 : une seule relance, le 2e échec arrête", () => {
    const r1 = effective({ maxRelances: 1 });
    expect(decisionRelance([exec("ECHEC", avant(HEURE))], r1, NOW).etat).toBe("A_RELANCER");
    expect(decisionRelance([exec("ECHEC", avant(MINUTE)), exec("ECHEC", avant(3 * HEURE))], r1, NOW)).toEqual({ etat: "AUCUNE", raison: "epuisee" });
  });
});

describe("échéancier", () => {
  it("prochaineEcheance : null si jamais lancée, sinon dernier + intervalle", () => {
    expect(prochaineEcheance(null, 24)).toBeNull();
    expect(prochaineEcheance(NOW, 24)).toEqual(new Date("2026-12-01T10:00:00Z"));
  });

  it("estDue : vrai si jamais lancée", () => {
    expect(estDue(null, 24, NOW)).toBe(true);
  });

  it("estDue : faux avant dernier + intervalle", () => {
    expect(estDue(avant(23 * HEURE), 24, NOW)).toBe(false);
    expect(estDue(avant(24 * HEURE - 1), 24, NOW)).toBe(false);
  });

  it("estDue : vrai à l'instant exact et après", () => {
    expect(estDue(avant(24 * HEURE), 24, NOW)).toBe(true);
    expect(estDue(avant(30 * HEURE), 24, NOW)).toBe(true);
  });
});

describe("limiterCandidats", () => {
  const c = (siteId: string, type: Candidat["type"], priorite: number, over: Partial<Candidat> = {}): Candidat => ({
    siteId,
    actionId: "AUDIT_TECHNIQUE",
    type,
    maxCostUsd: null,
    priorite,
    ...over,
  });

  it("respecte le plafond", () => {
    const liste = [c("a", "AUTO", 1), c("b", "AUTO", 2), c("c", "AUTO", 3)];
    expect(limiterCandidats(liste, 2)).toHaveLength(2);
    expect(limiterCandidats(liste, 10)).toHaveLength(3);
  });

  it("max 0 (ou négatif) renvoie une liste vide", () => {
    const liste = [c("a", "AUTO", 1)];
    expect(limiterCandidats(liste, 0)).toEqual([]);
    expect(limiterCandidats(liste, -5)).toEqual([]);
  });

  it("les relances passent avant les échéances", () => {
    const liste = [c("a", "AUTO", 0), c("b", "RELANCE", 999), c("c", "AUTO", 1), c("d", "RELANCE", 500)];
    expect(limiterCandidats(liste, 3).map((x) => x.siteId)).toEqual(["d", "b", "a"]);
  });

  it("ordonne par priorité croissante (jamais lancée = 0 d'abord)", () => {
    const liste = [c("a", "AUTO", 300), c("b", "AUTO", 0), c("c", "AUTO", 100)];
    expect(limiterCandidats(liste, 3).map((x) => x.siteId)).toEqual(["b", "c", "a"]);
  });

  it("départage à priorité égale par site puis action, sans modifier l'entrée", () => {
    const liste = [c("b", "AUTO", 1), c("a", "AUTO", 1, { actionId: "VITESSE_PAGESPEED" }), c("a", "AUTO", 1)];
    const copie = [...liste];
    expect(limiterCandidats(liste, 3).map((x) => `${x.siteId}|${x.actionId}`)).toEqual(["a|AUDIT_TECHNIQUE", "a|VITESSE_PAGESPEED", "b|AUDIT_TECHNIQUE"]);
    expect(liste).toEqual(copie);
  });
});

describe("grouperCandidats", () => {
  const c = (siteId: string, over: Partial<Candidat> = {}): Candidat => ({
    siteId,
    actionId: "AUDIT_TECHNIQUE",
    type: "AUTO",
    maxCostUsd: null,
    priorite: 0,
    ...over,
  });

  it("regroupe par (action, type, plafond)", () => {
    const g = grouperCandidats([c("a"), c("b"), c("c", { type: "RELANCE" }), c("d", { actionId: "VITESSE_PAGESPEED" })]);
    expect(g).toEqual([
      { actionId: "AUDIT_TECHNIQUE", type: "AUTO", maxCostUsd: null, siteIds: ["a", "b"] },
      { actionId: "AUDIT_TECHNIQUE", type: "RELANCE", maxCostUsd: null, siteIds: ["c"] },
      { actionId: "VITESSE_PAGESPEED", type: "AUTO", maxCostUsd: null, siteIds: ["d"] },
    ]);
  });

  it("sépare des plafonds différents", () => {
    const g = grouperCandidats([
      c("a", { actionId: "POSITIONS_RELEVE", maxCostUsd: 1 }),
      c("b", { actionId: "POSITIONS_RELEVE", maxCostUsd: 2 }),
      c("c", { actionId: "POSITIONS_RELEVE", maxCostUsd: 1 }),
      c("d", { actionId: "POSITIONS_RELEVE", maxCostUsd: null }),
    ]);
    expect(g).toHaveLength(3);
    expect(g.find((x) => x.maxCostUsd === 1)?.siteIds).toEqual(["a", "c"]);
    expect(g.find((x) => x.maxCostUsd === 2)?.siteIds).toEqual(["b"]);
    expect(g.find((x) => x.maxCostUsd === null)?.siteIds).toEqual(["d"]);
  });

  it("renvoie une liste vide sans candidat", () => {
    expect(grouperCandidats([])).toEqual([]);
  });
});

describe("budgetPassage (borne de concurrence)", () => {
  it("réduit le budget du nombre d'exécutions en vol, sans passer sous zéro ni dépasser le plafond du passage", async () => {
    const { budgetPassage, MAX_EN_VOL } = await import("./automatisation-logic");
    expect(MAX_EN_VOL).toBe(10);
    expect(budgetPassage(20, 0)).toBe(10);
    expect(budgetPassage(20, 7)).toBe(3);
    expect(budgetPassage(20, 10)).toBe(0);
    expect(budgetPassage(20, 25)).toBe(0);
    expect(budgetPassage(4, 0)).toBe(4);
  });
});
