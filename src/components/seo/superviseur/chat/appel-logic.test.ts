import { describe, expect, it } from "vitest";
import { coutEstimeTexte, etatCarte, libelleEtatCarte, lignePourAppel, peutAgir } from "./appel-logic";
import { RESUME_APPEL_INTERROMPU } from "./chat-etat-logic";
import { LIBELLES } from "./chat-libelles";
import type { AppelAffiche } from "./chat-types";

const MAINTENANT = new Date("2026-12-12T12:00:00Z");

function appelTest(over: Partial<AppelAffiche> = {}): AppelAffiche {
  return {
    id: "a1",
    callId: "c1",
    nom: "creer_tache",
    libelle: "Créer une tâche",
    genre: "ECRITURE",
    statut: "A_CONFIRMER",
    resume: "Créer la tâche « Corriger les titres »",
    erreurCode: null,
    erreurMessage: null,
    coutEstimeUsd: 0.42,
    siteId: null,
    creeLe: "2026-12-12T11:59:00Z",
    action: "aucune",
    ...over,
  };
}

describe("etatCarte", () => {
  it("attente : à confirmer, sans action, non expiré", () => {
    expect(etatCarte(appelTest(), MAINTENANT)).toBe("attente");
  });
  it("exécution : action de confirmation, CONFIRME ou EN_COURS", () => {
    expect(etatCarte(appelTest({ action: "confirmation" }), MAINTENANT)).toBe("execution");
    expect(etatCarte(appelTest({ statut: "CONFIRME" }), MAINTENANT)).toBe("execution");
    expect(etatCarte(appelTest({ statut: "EN_COURS" }), MAINTENANT)).toBe("execution");
  });
  it("interrompue : exécution sans flux qui suit la carte", () => {
    const sans = { suiviActif: false };
    expect(etatCarte(appelTest({ statut: "CONFIRME" }), MAINTENANT, sans)).toBe("interrompue");
    expect(etatCarte(appelTest({ statut: "EN_COURS" }), MAINTENANT, sans)).toBe("interrompue");
    expect(etatCarte(appelTest({ action: "confirmation" }), MAINTENANT, sans)).toBe("interrompue");
    expect(etatCarte(appelTest({ action: "refus" }), MAINTENANT, sans)).toBe("interrompue");
    expect(etatCarte(appelTest(), MAINTENANT, sans)).toBe("attente");
    expect(etatCarte(appelTest({ statut: "REUSSI" }), MAINTENANT, sans)).toBe("reussie");
    expect(libelleEtatCarte("interrompue")).toBe(RESUME_APPEL_INTERROMPU);
  });
  it("refus en cours : action de refus", () => {
    expect(etatCarte(appelTest({ action: "refus" }), MAINTENANT)).toBe("refus_en_cours");
  });
  it("états finaux", () => {
    expect(etatCarte(appelTest({ statut: "REUSSI" }), MAINTENANT)).toBe("reussie");
    expect(etatCarte(appelTest({ statut: "ECHOUE" }), MAINTENANT)).toBe("echouee");
    expect(etatCarte(appelTest({ statut: "REFUSE" }), MAINTENANT)).toBe("refusee");
    expect(etatCarte(appelTest({ statut: "EXPIRE" }), MAINTENANT)).toBe("expiree");
  });
  it("expirée : à confirmer dépassé (date ancienne)", () => {
    expect(etatCarte(appelTest({ creeLe: "2026-12-10T11:59:00Z" }), MAINTENANT)).toBe("expiree");
  });
  it("une confirmation déjà envoyée reste en exécution même si le délai passe", () => {
    expect(etatCarte(appelTest({ creeLe: "2026-12-10T11:59:00Z", action: "confirmation" }), MAINTENANT)).toBe("execution");
  });
  it("libellés", () => {
    expect(libelleEtatCarte("execution")).toBe(LIBELLES.confirmationEnCours);
    expect(libelleEtatCarte("expiree")).toBe("Cette demande n'a pas été confirmée à temps");
    expect(libelleEtatCarte("refus_en_cours")).toBe(LIBELLES.refusEnCours);
  });
});

describe("lignePourAppel", () => {
  it("en cours seulement dans le message en flux", () => {
    const a = appelTest({ genre: "LECTURE", statut: "EN_COURS", resume: "" });
    expect(lignePourAppel(a, { enFlux: true })).toEqual({ icone: "lecture", statutVisuel: "en_cours", texte: LIBELLES.appelEnCours });
    expect(lignePourAppel(a, { enFlux: false })).toEqual({ icone: "lecture", statutVisuel: "interrompu", texte: RESUME_APPEL_INTERROMPU });
  });
  it("réussi, échoué, attente, refusé", () => {
    expect(lignePourAppel(appelTest({ statut: "REUSSI", resume: "3 pages lues" }), { enFlux: false })).toEqual({
      icone: "ecriture",
      statutVisuel: "reussi",
      texte: "3 pages lues",
    });
    expect(lignePourAppel(appelTest({ statut: "ECHOUE", erreurMessage: "Délai dépassé" }), { enFlux: false }).texte).toBe("Délai dépassé");
    expect(lignePourAppel(appelTest(), { enFlux: true }).statutVisuel).toBe("attente");
    expect(lignePourAppel(appelTest({ statut: "REFUSE" }), { enFlux: false }).statutVisuel).toBe("interrompu");
  });
  it("le texte est la première ligne du résumé", () => {
    expect(lignePourAppel(appelTest({ statut: "REUSSI", resume: "Ligne 1\nLigne 2" }), { enFlux: false }).texte).toBe("Ligne 1");
  });
});

describe("coutEstimeTexte", () => {
  it("chiffré", () => {
    expect(coutEstimeTexte(appelTest({ coutEstimeUsd: 0.42 }))).toBe("Coût estimé\u00a0: 0,42\u00a0$");
    expect(coutEstimeTexte(appelTest({ coutEstimeUsd: 0 }))).toBe("Coût estimé\u00a0: 0\u00a0$");
  });
  it("non estimé", () => {
    expect(coutEstimeTexte(appelTest({ coutEstimeUsd: null }))).toBe(LIBELLES.confirmationCoutNonEstime);
  });
});

describe("peutAgir", () => {
  it("seulement à confirmer, sans action, non expiré", () => {
    expect(peutAgir(appelTest(), MAINTENANT)).toBe(true);
    expect(peutAgir(appelTest({ action: "confirmation" }), MAINTENANT)).toBe(false);
    expect(peutAgir(appelTest({ action: "refus" }), MAINTENANT)).toBe(false);
    expect(peutAgir(appelTest({ statut: "CONFIRME" }), MAINTENANT)).toBe(false);
    expect(peutAgir(appelTest({ creeLe: "2026-12-10T11:59:00Z" }), MAINTENANT)).toBe(false);
  });
});
