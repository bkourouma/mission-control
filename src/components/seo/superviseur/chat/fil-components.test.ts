import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppelOutil } from "./appel-outil";
import { CarteConfirmation } from "./carte-confirmation";
import { LIBELLES } from "./chat-libelles";
import type { AppelAffiche, ErreurChat, MessageAffiche } from "./chat-types";
import { FilDiscussion } from "./fil-discussion";
import { MessageBulle } from "./message-bulle";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/\u00a0/g, " ").replace(/&#x27;/g, "'");
const noop = () => {};
const ATTR_DISABLED = /\sdisabled(=|\s|>)/;
const MAINTENANT = new Date("2026-12-12T12:00:00Z");

const appel = (over: Partial<AppelAffiche> = {}): AppelAffiche => ({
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
  siteId: "s1",
  creeLe: "2026-12-12T11:59:00Z",
  action: "aucune",
  ...over,
});

const carte = (over: Partial<AppelAffiche> = {}, siteNom: string | null = "Alliance Consultants") =>
  html(createElement(CarteConfirmation, { appel: appel(over), siteNom, maintenant: MAINTENANT, onConfirmer: noop, onRefuser: noop }));

const message = (over: Partial<MessageAffiche> = {}): MessageAffiche => ({
  id: "m1",
  role: "ASSISTANT",
  segments: [{ type: "texte", texte: "Bonjour" }],
  statut: "TERMINE",
  modele: "anthropic/claude-sonnet",
  coutUsd: 0.05,
  tokensEntree: 10,
  tokensSortie: 20,
  erreur: null,
  creeLe: "2026-12-12T11:30:00Z",
  local: false,
  ...over,
});

const bulle = (m: MessageAffiche, enFlux = false) =>
  html(createElement(MessageBulle, { message: m, enFlux, sites: [{ id: "s1", name: "Alliance Consultants" }], maintenant: MAINTENANT, onConfirmer: noop, onRefuser: noop }));

describe("AppelOutil", () => {
  it("lecture et écriture : texte du genre, libellé, état", () => {
    const l = html(createElement(AppelOutil, { appel: appel({ genre: "LECTURE", statut: "REUSSI", resume: "3 pages lues" }), enFlux: false }));
    expect(l).toContain('data-genre="lecture"');
    expect(l).toContain(LIBELLES.appelLecture);
    expect(l).toContain("Créer une tâche");
    expect(l).toContain(LIBELLES.appelReussi);
    expect(l).toContain('aria-expanded="false"');
    const e = html(createElement(AppelOutil, { appel: appel({ statut: "ECHOUE", erreurMessage: "Délai dépassé" }), enFlux: false }));
    expect(e).toContain('data-genre="ecriture"');
    expect(e).toContain(LIBELLES.appelEcriture);
    expect(e).toContain(LIBELLES.appelEchoue);
    expect(e).toContain("Délai dépassé");
  });
  it("en cours seulement en flux, sinon interrompu", () => {
    const a = appel({ genre: "LECTURE", statut: "EN_COURS", resume: "" });
    expect(html(createElement(AppelOutil, { appel: a, enFlux: true }))).toContain("animate-spin");
    const h = html(createElement(AppelOutil, { appel: a, enFlux: false }));
    expect(h).not.toContain("animate-spin");
    expect(h).toContain("Interrompu");
  });
});

describe("CarteConfirmation", () => {
  it("attente : résumé, coût, site, boutons actifs", () => {
    const h = carte();
    expect(h).toContain("Créer une tâche");
    expect(h).toContain("Corriger les titres");
    expect(h).toContain("Coût estimé : 0,42 $");
    expect(h).toContain("Site concerné");
    expect(h).toContain("Alliance Consultants");
    expect(h).toContain("En attente de votre réponse");
    expect(h).toContain('role="status"');
    expect(h).toContain("Confirmer");
    expect(h).toContain("Refuser");
    expect(h).not.toMatch(ATTR_DISABLED);
    expect(h).toContain("aria-describedby");
  });
  it("coût non estimé et site absent", () => {
    const h = carte({ coutEstimeUsd: null }, null);
    expect(h).toContain("Coût non estimé : une action payante sera refusée à l'exécution.");
    expect(h).not.toContain("Site concerné");
  });
  it("exécution et refus en cours : boutons désactivés", () => {
    for (const [over, texte] of [
      [{ action: "confirmation" as const }, "Exécution en cours…"],
      [{ statut: "EN_COURS" as const }, "Exécution en cours…"],
      [{ action: "refus" as const }, "Refus en cours…"],
    ] as const) {
      const h = carte(over);
      expect(h).toContain(texte);
      expect(h).toMatch(ATTR_DISABLED);
      expect(h).toContain("animate-spin");
    }
  });
  it("confirmée et réussie / échouée", () => {
    const ok = carte({ statut: "REUSSI", resume: "Tâche créée" });
    expect(ok).toContain("Confirmée et exécutée");
    expect(ok).toContain("Tâche créée");
    expect(ok).not.toContain("Confirmer</button>");
    const ko = carte({ statut: "ECHOUE", erreurMessage: "Quota dépassé" });
    expect(ko).toContain("Confirmée, mais l'action a échoué");
    expect(ko).toContain("Quota dépassé");
    expect(carte({ statut: "ECHOUE", resume: "Résumé d'échec" })).toContain("Résumé d'échec");
  });
  it("refusée et expirée", () => {
    expect(carte({ statut: "REFUSE" })).toContain("Refusée");
    expect(carte({ statut: "EXPIRE" })).toContain("Cette demande n'a pas été confirmée à temps");
    const expiree = carte({ creeLe: "2026-12-10T10:00:00Z" });
    expect(expiree).toContain("Cette demande n'a pas été confirmée à temps");
    expect(expiree).not.toContain("<button");
  });
});

describe("CarteConfirmation : accessibilité et interruption", () => {
  it("noms accessibles des boutons avec le libellé de l'outil", () => {
    const h = carte();
    expect(h).toContain('aria-label="Confirmer : Créer une tâche"');
    expect(h).toContain('aria-label="Refuser : Créer une tâche"');
    expect(h).toContain(">Confirmer</button>");
    expect(h).toContain(">Refuser</button>");
  });
  it("désactivée : boutons désactivés et texte d'attente relié", () => {
    const h = html(createElement(CarteConfirmation, { appel: appel(), maintenant: MAINTENANT, onConfirmer: noop, onRefuser: noop, desactive: true }));
    expect(h).toMatch(ATTR_DISABLED);
    expect(h).toContain("Une réponse est en cours : patientez avant de confirmer.");
  });
  it("sans flux, exécution devenue interrompue avec Actualiser", () => {
    for (const over of [{ statut: "CONFIRME" as const }, { statut: "EN_COURS" as const }, { action: "confirmation" as const }]) {
      const h = html(createElement(CarteConfirmation, { appel: appel(over), maintenant: MAINTENANT, onConfirmer: noop, onRefuser: noop, enFlux: false, onActualiser: noop }));
      expect(h).toContain('data-etat="interrompue"');
      expect(h).toContain("Suivi interrompu : rechargez la discussion pour voir le résultat.");
      expect(h).toContain(">Actualiser</button>");
      expect(h).not.toContain("Exécution en cours");
      expect(h).not.toContain("animate-spin");
    }
  });
});

describe("CarteConfirmation : demande en vol (non-régression recette)", () => {
  it("fil en flux et demande partie de la carte, mais flux de suite pas encore ouvert : exécution / refus en cours, pas « interrompue »", () => {
    for (const [action, texte] of [["confirmation", "Exécution en cours"], ["refus", "Refus en cours"]] as const) {
      const h = html(createElement(CarteConfirmation, { appel: appel({ action }), maintenant: MAINTENANT, onConfirmer: noop, onRefuser: noop, enFlux: false, desactive: true, onActualiser: noop }));
      expect(h).toContain(texte);
      expect(h).not.toContain("Suivi interrompu");
    }
  });
});

describe("MessageBulle", () => {
  it("utilisateur : texte brut, balise échappée, aligné à droite", () => {
    const h = bulle(message({ role: "UTILISATEUR", segments: [{ type: "texte", texte: "<script>alert(1)</script> **gras**" }] }));
    expect(h).not.toContain("<script>");
    expect(h).toContain("&lt;script&gt;");
    expect(h).toContain("**gras**");
    expect(h).toContain("whitespace-pre-wrap");
    expect(h).toContain("items-end");
    expect(h).toContain("Vous");
  });
  it("assistant terminé : texte, coût et modèle", () => {
    const h = bulle(message());
    expect(h).toContain("Superviseur");
    expect(h).toContain("Bonjour");
    expect(h).toContain("Coût : 0,05 $");
    expect(h).toContain("Modèle : anthropic/claude-sonnet");
  });
  it("interrompu et erreur", () => {
    expect(bulle(message({ statut: "INTERROMPU" }))).toContain("Réponse interrompue.");
    const e = bulle(message({ statut: "ERREUR", erreur: "Plafond atteint" }));
    expect(e).toContain("La réponse a échoué.");
    expect(e).toContain("Plafond atteint");
  });
  it("en flux sans texte : indicateur d'activité, pas de pied", () => {
    const h = bulle(message({ statut: "EN_COURS", segments: [] }), true);
    expect(h).toContain(LIBELLES.reflexion);
    expect(h).not.toContain("Coût");
  });
  it("écriture à confirmer : carte ; lecture : ligne", () => {
    const h = bulle(message({ segments: [{ type: "appel", appel: appel() }, { type: "appel", appel: appel({ id: "a2", genre: "LECTURE", statut: "REUSSI", libelle: "Lire les positions" }) }] }));
    expect(h).toContain("Confirmation demandée");
    expect(h).toContain("Alliance Consultants");
    expect(h).toContain('data-genre="lecture"');
  });
});

const fil = (props: Partial<Parameters<typeof FilDiscussion>[0]> = {}) =>
  html(
    createElement(FilDiscussion, {
      messages: [message({ role: "UTILISATEUR", id: "u1", segments: [{ type: "texte", texte: "Salut" }] }), message()],
      phase: "repos",
      erreur: null,
      sites: [],
      maintenant: MAINTENANT,
      peutRenvoyer: false,
      onConfirmer: noop,
      onRenvoyer: noop,
      onEffacerErreur: noop,
      onRefuser: noop,
      vide: createElement("p", null, "Aucun message"),
      ...props,
    }),
  );

describe("FilDiscussion", () => {
  it("journal accessible, sans bouton « Aller en bas » au départ", () => {
    const h = fil();
    expect(h).toContain('role="log"');
    expect(h).toContain(`aria-label="${LIBELLES.filAria}"`);
    expect(h).toContain("max-w-3xl");
    expect(h).not.toContain(LIBELLES.alleraBas);
    expect(h).not.toContain('role="alert"');
  });
  it("le message en cours est dans une région live polie, pas les autres", () => {
    const enCours = message({ id: "m2", statut: "EN_COURS", segments: [{ type: "texte", texte: "Je réfléchis" }] });
    const h = fil({ messages: [message(), enCours], phase: "flux" });
    expect(h.match(/aria-live="polite"/g)).toHaveLength(1);
    expect(h).not.toContain("aria-busy");
  });
  it("région live stable : même structure en cours et terminé, jamais d'aria-busy", () => {
    const enCours = message({ id: "m2", statut: "EN_COURS", segments: [] });
    const fini = message({ id: "m2", statut: "TERMINE", segments: [{ type: "texte", texte: "Fini" }] });
    const a = fil({ messages: [enCours], phase: "flux" });
    const b = fil({ messages: [fini], phase: "repos" });
    expect(a.match(/aria-live="polite"/g)).toHaveLength(1);
    expect(b.match(/aria-live="polite"/g)).toHaveLength(1);
    expect(a).not.toContain("aria-busy");
    expect(b).not.toContain("aria-busy");
    expect(a.indexOf('aria-live="polite"')).toBe(b.indexOf('aria-live="polite"'));
  });
  it("boutons de confirmation désactivés en flux, avec message d'attente", () => {
    const m = message({ id: "m3", segments: [{ type: "appel", appel: appel() }] });
    const repos = fil({ messages: [m], phase: "repos" });
    expect(repos).not.toMatch(ATTR_DISABLED);
    expect(repos).not.toContain("patientez");
    const flux = fil({ messages: [m], phase: "flux" });
    expect(flux).toMatch(ATTR_DISABLED);
    expect(flux).toContain("Une réponse est en cours : patientez avant de confirmer.");
  });
  it("carte interrompue : bouton Actualiser seulement si onActualiser est fourni", () => {
    const m = message({ id: "m3", segments: [{ type: "appel", appel: appel({ statut: "EN_COURS" }) }] });
    const avec = fil({ messages: [m], phase: "repos", onActualiser: noop });
    expect(avec).toContain("Suivi interrompu : rechargez la discussion pour voir le résultat.");
    expect(avec).toContain('aria-label="Actualiser : Créer une tâche"');
    expect(avec).not.toContain("Exécution en cours");
    expect(fil({ messages: [m], phase: "repos" })).not.toContain("Actualiser");
  });
  it("vide et chargement", () => {
    expect(fil({ messages: [] })).toContain("Aucun message");
    const c = fil({ messages: [], chargement: true });
    expect(c).not.toContain("Aucun message");
    expect(c).toContain(LIBELLES.chargement);
    expect(fil({ messages: [], erreurChargement: "Échec du chargement" })).toContain("Échec du chargement");
  });
  it("bandeau d'erreur avec « Renvoyer le message »", () => {
    const erreur: ErreurChat = { genre: "flux", message: "La connexion a été coupée.", code: null, status: null, renvoyable: true };
    const h = fil({ erreur, peutRenvoyer: true });
    expect(h).toContain('role="alert"');
    expect(h).toContain("La connexion a été coupée.");
    expect(h).toContain(LIBELLES.renvoyer);
    expect(h).toContain(`aria-label="${LIBELLES.fermer}"`);
    expect(fil({ erreur, peutRenvoyer: false })).not.toContain(LIBELLES.renvoyer);
  });
});
