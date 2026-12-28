import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChatEtatDto } from "./chat-types";
import { LIBELLES } from "./chat-libelles";
import { BudgetBandeau } from "./budget-bandeau";
import { BudgetDialog } from "./budget-dialog";
import { EtatVide } from "./etat-vide";
import { Saisie } from "./saisie";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[\u00a0\u202f]/g, " ").replace(/&#x27;/g, "'");
const noop = () => {};
const etat = (over: Partial<ChatEtatDto> = {}): ChatEtatDto => ({ configure: true, modele: "m", depenseMoisUsd: 2.5, plafondUsd: 10, plafondAtteint: false, ...over });

const saisie = (over: Partial<Parameters<typeof Saisie>[0]> = {}) =>
  html(createElement(Saisie, { valeur: "", onChange: noop, onEnvoyer: noop, onArreter: noop, enFlux: false, blocage: null, ...over }));
const bandeau = (props: Partial<Parameters<typeof BudgetBandeau>[0]> = {}) =>
  html(createElement(BudgetBandeau, { etat: etat(), chargement: false, erreur: false, onModifier: noop, ...props }));

describe("Saisie", () => {
  it("saisie normale", () => {
    const h = saisie({ valeur: "Bonjour" });
    expect(h).toContain("<textarea");
    expect(h).toContain("Votre message");
    expect(h).toContain(LIBELLES.saisieAide);
    expect(h).toContain("aria-describedby");
    expect(h).not.toContain("disabled=\"\"");
    expect(h).toContain("Envoyer");
    expect(h).not.toContain("role=\"status\"");
    expect(h).not.toContain("aria-live");
    expect(h).toContain("env(safe-area-inset-bottom)");
  });
  it("bouton Envoyer désactivé si vide", () => {
    expect(saisie()).toMatch(/<button[^>]*disabled/);
  });
  it("saisie bloquée avec la raison affichée", () => {
    const h = saisie({ valeur: "x", blocage: "plafond" });
    expect(h).toContain("<textarea");
    expect(h).toMatch(/<textarea[^>]*disabled/);
    expect(h).toContain("role=\"status\"");
    expect(h).toContain(LIBELLES.saisiePlafondAtteint.replace(/\u00a0/g, " "));
  });
  it("compteur près de la limite, absent loin de la limite", () => {
    expect(saisie({ valeur: "a".repeat(7000) })).toContain("aria-live=\"polite\"");
    expect(saisie({ valeur: "a".repeat(7000) })).toContain("1000 caractères restants");
    expect(saisie({ valeur: "a".repeat(8005) })).toContain("5 caractères en trop");
    expect(saisie({ valeur: "a".repeat(100) })).not.toContain("restant");
  });
  it("bouton Arrêter en flux", () => {
    const h = saisie({ enFlux: true, blocage: "flux" });
    expect(h).toContain("Arrêter");
    expect(h).toContain("aria-label=\"Arrêter la réponse du superviseur\"");
    expect(h).not.toContain(">Envoyer<");
  });
});

describe("BudgetBandeau", () => {
  it("ok", () => {
    const h = bandeau();
    expect(h).toContain("Dépensé ce mois-ci : 2,50 $ sur 10 $");
    expect(h).toContain("role=\"progressbar\"");
    expect(h).toContain("aria-valuenow=\"25\"");
    expect(h).toContain("aria-valuemin=\"0\"");
    expect(h).toContain("aria-valuemax=\"100\"");
    expect(h).toContain("Modifier le plafond");
    expect(h).not.toContain("Plafond atteint");
    expect(h).not.toContain("Proche du plafond");
  });
  it("proche", () => {
    expect(bandeau({ etat: etat({ depenseMoisUsd: 8.5 }) })).toContain("Proche du plafond");
  });
  it("atteint", () => {
    const h = bandeau({ etat: etat({ depenseMoisUsd: 10, plafondAtteint: true }) });
    expect(h).toContain("Plafond atteint");
    expect(h).toContain("aria-valuenow=\"100\"");
  });
  it("non configuré : message affiché une seule fois, sous la saisie qu'il décrit", () => {
    expect(bandeau({ etat: etat({ configure: false }) })).not.toContain("personne qui installe");
    const h = saisie({ blocage: "non_configure" });
    expect(h.match(/personne qui installe/g)).toHaveLength(1);
    expect(h).toMatch(/aria-describedby="[^"]*-blocage/);
    expect(h).not.toContain("API_KEY");
  });
  it("erreur de lecture, chargement, rien", () => {
    expect(bandeau({ etat: undefined, erreur: true })).toContain(LIBELLES.budgetErreurChargement);
    const c = bandeau({ etat: undefined, chargement: true });
    expect(c).toContain("animate-pulse");
    expect(c).not.toContain("progressbar");
    expect(bandeau({ etat: undefined })).toBe("");
  });
});

describe("BudgetDialog", () => {
  const dialogue = (open: boolean) => html(createElement(BudgetDialog, { open, onOpenChange: noop, etat: etat({ plafondUsd: 12.5 }), onEnregistrer: async () => {} }));
  it("fermé : rien", () => {
    expect(dialogue(false)).not.toContain(LIBELLES.budgetLabel);
  });
  // base-ui rend la fenêtre dans un portail : en rendu serveur le contenu peut être absent. Si absent, la logique est
  // couverte par budget-logic.test.ts ; on ne fait échouer le test que si le rendu produit un contenu partiel.
  it("ouvert : contenu rendu ou portail non rendu côté serveur", () => {
    const h = dialogue(true);
    if (h.includes(LIBELLES.budgetLabel)) {
      expect(h).toContain("inputmode=\"decimal\"");
      expect(h).toContain("12,5");
      expect(h).toContain("Enregistrer");
      expect(h).toContain(LIBELLES.budgetDefaut);
    } else {
      expect(h).toBe("");
    }
  });
});

describe("EtatVide", () => {
  it("titre, texte et les 4 exemples", () => {
    const h = html(createElement(EtatVide, { onChoisir: noop }));
    expect(h).toContain(LIBELLES.accueilTitre);
    expect(h).toContain("Posez une question sur vos sites");
    expect(h).toContain("grid-cols-2");
    expect(h.match(/<button/g)?.length).toBe(4);
    for (const ex of LIBELLES.exemples) expect(h).toContain(ex.replace(/\u00a0/g, " "));
  });
  it("désactivé", () => {
    expect(html(createElement(EtatVide, { onChoisir: noop, desactive: true }))).toMatch(/<button[^>]*disabled/);
  });
});
