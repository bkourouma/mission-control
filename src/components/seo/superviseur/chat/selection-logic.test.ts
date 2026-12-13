import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attendreAdresse,
  conversationVisible,
  decisionChangement,
  ensembleAttentes,
  raisonIgnoree,
  type AttenteAdresse,
} from "./selection-logic";

// ── Rejeu de la séquence de rendus du hook ─────────────────────
// Pas de DOM ici : on rejoue ce que fait `useChatDiscussion` (état local, adresse, attente, annulation du flux) avec un
// routeur simulé dont l'adresse ne suit qu'après un délai, comme `router.replace` sur une page dynamique.

function creerEcran(adresseInitiale: string | null = null) {
  const ecran = {
    etat: null as string | null, // conversation de l'état local
    adresse: adresseInitiale,
    attente: null as AttenteAdresse | null,
    fluxAnnule: false,
    reinitialisations: [] as Array<string | null>,
    /** Un rendu + l'effet de changement de conversation du hook. */
    rendre() {
      const d = decisionChangement({ conversationIdEtat: ecran.etat, conversationIdAdresse: ecran.adresse, attente: ecran.attente });
      ecran.attente = d.attente;
      if (d.action === "reinitialiser") {
        ecran.fluxAnnule = true;
        ecran.etat = ecran.adresse;
        ecran.reinitialisations.push(ecran.adresse);
      }
      return d;
    },
    /** `router.replace` : l'adresse suit après `delaiMs`. */
    remplacer(id: string | null, delaiMs: number) {
      setTimeout(() => {
        ecran.adresse = id;
        ecran.rendre();
      }, delaiMs);
    },
    /** `envoyer` sur une nouvelle conversation : création, état local, attente, adresse différée. */
    envoyerSurNouvelle(id: string, delaiMs: number) {
      ecran.attente = attendreAdresse(id, ecran.adresse);
      ecran.etat = id;
      ecran.remplacer(id, delaiMs);
    },
  };
  return ecran;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("première phrase sans conversation : l'adresse suit après un délai", () => {
  it.each([0, 5, 60, 300])("adresse rattrapée après %i ms : le flux n'est jamais annulé", async (delai) => {
    const e = creerEcran(null);
    e.envoyerSurNouvelle("c-new", delai);

    // Rendus avant le rattrapage : état = nouvelle conversation, adresse inchangée.
    expect(e.rendre().action).toBe("rien");
    expect(e.attente).not.toBeNull();
    expect(conversationVisible({ conversationIdEtat: e.etat, conversationIdAdresse: e.adresse, attente: e.attente })).toBe("c-new");
    await vi.advanceTimersByTimeAsync(Math.max(delai - 1, 0));
    if (delai > 0) {
      expect(e.rendre().action).toBe("rien");
      expect(e.fluxAnnule).toBe(false);
    }

    // Rattrapage.
    await vi.advanceTimersByTimeAsync(delai + 1);
    expect(e.adresse).toBe("c-new");
    expect(e.fluxAnnule).toBe(false);
    expect(e.reinitialisations).toEqual([]);
    expect(e.attente).toBeNull();
    expect(e.rendre().action).toBe("rien");
  });

  it("sans protocole d'attente, la même séquence annulerait le flux (régression B1)", () => {
    const d = decisionChangement({ conversationIdEtat: "c-new", conversationIdAdresse: null, attente: null });
    expect(d.action).toBe("reinitialiser");
  });

  it("depuis une conversation affichée, nouvelle conversation créée : attente gardée jusqu'au rattrapage", async () => {
    const e = creerEcran("c-old");
    e.etat = "c-old";
    e.envoyerSurNouvelle("c-new", 60);
    expect(e.rendre()).toEqual({ action: "rien", attente: { id: "c-new", adresseAvant: "c-old" } });
    await vi.advanceTimersByTimeAsync(61);
    expect(e.fluxAnnule).toBe(false);
    expect(e.attente).toBeNull();
  });
});

describe("navigation de l'utilisateur pendant ou après l'attente", () => {
  it("vers une autre conversation avant le rattrapage : remise à zéro et flux annulé", async () => {
    const e = creerEcran(null);
    e.envoyerSurNouvelle("c-new", 300);
    expect(e.rendre().action).toBe("rien");
    e.adresse = "c-autre"; // clic de l'utilisateur, appliqué avant le rattrapage
    const d = e.rendre();
    expect(d.action).toBe("reinitialiser");
    expect(d.attente).toBeNull();
    expect(e.fluxAnnule).toBe(true);
    expect(e.reinitialisations).toEqual(["c-autre"]);
  });

  it("vers une autre conversation après le rattrapage : remise à zéro et flux annulé", async () => {
    const e = creerEcran(null);
    e.envoyerSurNouvelle("c-new", 5);
    await vi.advanceTimersByTimeAsync(6);
    expect(e.fluxAnnule).toBe(false);
    e.adresse = "c-autre";
    expect(e.rendre().action).toBe("reinitialiser");
    expect(e.fluxAnnule).toBe(true);
  });

  it("retour à c absent après le rattrapage : remise à zéro", async () => {
    const e = creerEcran(null);
    e.envoyerSurNouvelle("c-new", 5);
    await vi.advanceTimersByTimeAsync(6);
    e.adresse = null;
    const d = e.rendre();
    expect(d.action).toBe("reinitialiser");
    expect(e.etat).toBeNull();
  });

  it("retour à c absent avant le rattrapage (clic sur Nouvelle discussion) : le hook efface l'attente, donc remise à zéro", () => {
    const e = creerEcran(null);
    e.envoyerSurNouvelle("c-new", 300);
    e.attente = null; // `deselectionner` / `selectionner` effacent l'attente
    expect(e.rendre().action).toBe("reinitialiser");
    expect(e.fluxAnnule).toBe(true);
  });

  it("une attente périmée n'est pas conservée : retour à l'adresse d'avant avec un autre état", () => {
    const attente = attendreAdresse("c-new", "c-old");
    expect(decisionChangement({ conversationIdEtat: "c-autre", conversationIdAdresse: "c-old", attente })).toEqual({
      action: "reinitialiser",
      attente: null,
    });
  });
});

describe("decisionChangement : cas simples", () => {
  it("état et adresse identiques : rien", () => {
    expect(decisionChangement({ conversationIdEtat: "a", conversationIdAdresse: "a", attente: null })).toEqual({ action: "rien", attente: null });
    expect(decisionChangement({ conversationIdEtat: null, conversationIdAdresse: null, attente: null }).action).toBe("rien");
  });

  it("adresse différente de l'état, sans attente : remise à zéro", () => {
    expect(decisionChangement({ conversationIdEtat: "a", conversationIdAdresse: "b", attente: null }).action).toBe("reinitialiser");
    expect(decisionChangement({ conversationIdEtat: null, conversationIdAdresse: "b", attente: null }).action).toBe("reinitialiser");
  });

  it("adresse rattrapée mais état différent : remise à zéro, attente effacée", () => {
    const d = decisionChangement({ conversationIdEtat: "autre", conversationIdAdresse: "c-new", attente: attendreAdresse("c-new", null) });
    expect(d).toEqual({ action: "reinitialiser", attente: null });
  });
});

describe("conversationVisible", () => {
  it("la nouvelle conversation pendant l'attente, l'adresse sinon", () => {
    const attente = attendreAdresse("c-new", null);
    expect(conversationVisible({ conversationIdEtat: "c-new", conversationIdAdresse: null, attente })).toBe("c-new");
    expect(conversationVisible({ conversationIdEtat: "c-new", conversationIdAdresse: "c-new", attente })).toBe("c-new");
    expect(conversationVisible({ conversationIdEtat: "c-new", conversationIdAdresse: "c-autre", attente })).toBe("c-autre");
    expect(conversationVisible({ conversationIdEtat: null, conversationIdAdresse: "c1", attente: null })).toBe("c1");
    expect(conversationVisible({ conversationIdEtat: null, conversationIdAdresse: null, attente: null })).toBeNull();
  });
});

describe("ensembleAttentes (pastille de la liste)", () => {
  const liste = [
    { id: "a", awaitingConfirmation: true },
    { id: "b", awaitingConfirmation: false },
    { id: "c", awaitingConfirmation: true },
  ];

  it("reprend toutes les conversations en attente de la liste", () => {
    expect([...ensembleAttentes(liste, null, null)].sort()).toEqual(["a", "c"]);
  });

  it("l'état local fait foi pour la conversation affichée : ajout", () => {
    expect([...ensembleAttentes(liste, "b", 1)].sort()).toEqual(["a", "b", "c"]);
  });

  it("l'état local fait foi pour la conversation affichée : retrait", () => {
    expect([...ensembleAttentes(liste, "a", 0)].sort()).toEqual(["c"]);
  });

  it("état local inconnu (non chargé) : la liste fait foi", () => {
    expect([...ensembleAttentes(liste, "a", null)].sort()).toEqual(["a", "c"]);
  });

  it("conversation de l'état absente de la liste : ajoutée si des demandes attendent", () => {
    expect([...ensembleAttentes(liste, "z", 2)].sort()).toEqual(["a", "c", "z"]);
    expect([...ensembleAttentes([], "z", 0)]).toEqual([]);
  });
});

describe("raisonIgnoree (garde de traiter)", () => {
  const base = { conversationId: "c1", appelId: "t1", verrou: new Set<string>(), fluxEnCours: false };

  it("laisse passer une demande normale", () => {
    expect(raisonIgnoree(base)).toBeNull();
  });

  it("ignore explicitement sans conversation, pendant un flux et pour un appel déjà en traitement", () => {
    expect(raisonIgnoree({ ...base, conversationId: null })).toBe("sans_conversation");
    expect(raisonIgnoree({ ...base, fluxEnCours: true })).toBe("flux_en_cours");
    expect(raisonIgnoree({ ...base, verrou: new Set(["t1"]) })).toBe("deja_en_traitement");
  });
});
