import { describe, expect, it } from "vitest";
import type { ChatEvent } from "@/lib/seo/chat/evenements";
import { CHAT_LIMITS } from "@/lib/seo/chat/types";
import {
  ETAT_INITIAL,
  afficherSquelette,
  RESUME_APPEL_INTERROMPU,
  appelExpire,
  appelParId,
  appelsEnAttente,
  chatReducer,
  etatPourConversation,
  libelleOutil,
  messageEnCours,
  messagesDepuisServeur,
  peutRenvoyer,
  raisonBlocageSaisie,
  statutAppelDepuisFin,
  texteDuMessage,
  type ChatAction,
} from "./chat-etat-logic";
import { LIBELLES } from "./chat-libelles";
import type { AppelAffiche, ChatFilState, ChatMessageAvecAppelsDto, ChatToolCallDto } from "./chat-types";

const MAINTENANT = "2026-12-12T10:00:00.000Z";

function appliquer(state: ChatFilState, ...actions: ChatAction[]): ChatFilState {
  return actions.reduce(chatReducer, state);
}

function ev(evenement: ChatEvent, modele?: string): ChatAction {
  return { type: "evenement", evenement, modele, maintenant: MAINTENANT };
}

const envoi: ChatAction = { type: "envoi", texte: "Bonjour", idUtilisateur: "u-local", idAssistant: "a-local", maintenant: MAINTENANT };
const messageStart: ChatEvent = { type: "message_start", messageId: "a1", conversationId: "c1", userMessageId: "u1" };
const delta = (text: string): ChatEvent => ({ type: "delta", text });
const toolStart = (id: string, kind: "LECTURE" | "ECRITURE" = "LECTURE"): ChatEvent => ({
  type: "tool_start", id, callId: `call-${id}`, name: "lire_positions", label: "Lecture des positions", kind,
});
const toolEnd = (id: string, ok = true, summary = "12 positions", errorCode: string | null = null): ChatEvent => ({
  type: "tool_end", id, ok, summary, errorCode,
});
const confirmation = (id: string): ChatEvent => ({
  type: "confirmation", id, name: "lancer_audit", label: "Lancer un audit", summary: "Audit technique de ex.com", estimatedCostUsd: 0.5, siteId: "s1",
});
const done = (over: Partial<Extract<ChatEvent, { type: "done" }>> = {}): ChatEvent => ({
  type: "done", messageId: "a1", status: "TERMINE", costUsd: 0.02, inputTokens: 100, outputTokens: 50, title: null, awaitingConfirmation: false, ...over,
});

function appels(state: ChatFilState): AppelAffiche[] {
  return state.messages.flatMap((m) => m.segments.flatMap((s) => (s.type === "appel" ? [s.appel] : [])));
}

function dtoAppel(over: Partial<ChatToolCallDto> = {}): ChatToolCallDto {
  return {
    id: "t1", messageId: "a1", conversationId: "c1", callId: "call-1", rank: 0, toolName: "lire_positions", kind: "LECTURE",
    label: "Lecture des positions", inputs: {}, summary: "12 positions", status: "REUSSI", result: null, errorCode: null, errorMessage: null,
    estimatedCostUsd: null, confirmedCostCapUsd: null, actualCostUsd: null, siteId: null,
    createdAt: MAINTENANT, confirmedAt: null, finishedAt: null, ...over,
  };
}

function dtoMessage(over: Partial<ChatMessageAvecAppelsDto> = {}): ChatMessageAvecAppelsDto {
  return {
    id: "m1", conversationId: "c1", role: "ASSISTANT", content: "Réponse", status: "TERMINE", model: "m", inputTokens: 1, outputTokens: 2,
    costUsd: 0.01, errorMessage: null, createdAt: MAINTENANT, finishedAt: MAINTENANT, appels: [], ...over,
  };
}

/** État en cours de confirmation : un appel à confirmer, flux terminé. */
function etatAvecConfirmation(): ChatFilState {
  return appliquer(
    etatPourConversation("c1"),
    envoi,
    ev(messageStart),
    ev(delta("Je lance.")),
    ev(toolStart("t1", "ECRITURE")),
    ev(confirmation("t1")),
    ev(done({ awaitingConfirmation: true }), "modele-x"),
  );
}

describe("état initial", () => {
  it("est vide au repos", () => {
    expect(ETAT_INITIAL).toEqual({ conversationId: null, messages: [], phase: "repos", erreur: null, titre: null, fluxType: null, dernierEnvoi: null });
    expect(etatPourConversation("c9")).toEqual({ ...ETAT_INITIAL, conversationId: "c9" });
  });
});

describe("séquence nominale", () => {
  it("envoi puis message_start, deltas et done", () => {
    let s = appliquer(etatPourConversation("c1"), envoi);
    expect(s.phase).toBe("flux");
    expect(s.dernierEnvoi).toBe("Bonjour");
    expect(s.messages).toHaveLength(2);
    expect(s.messages[0]).toMatchObject({ id: "u-local", role: "UTILISATEUR", statut: "TERMINE", local: true });
    expect(s.messages[1]).toMatchObject({ id: "a-local", role: "ASSISTANT", statut: "EN_COURS", local: true, segments: [] });

    s = appliquer(s, ev(messageStart));
    expect(s.messages[0]).toMatchObject({ id: "u1", local: false });
    expect(s.messages[1]).toMatchObject({ id: "a1", local: false });

    s = appliquer(s, ev({ type: "start" }), ev(delta("Bon")), ev(delta("jour !")));
    expect(texteDuMessage(s.messages[1])).toBe("Bonjour !");
    expect(s.messages[1].segments).toHaveLength(1);

    s = appliquer(s, ev(done({ title: "Salutations" }), "modele-x"));
    expect(s.phase).toBe("repos");
    expect(s.titre).toBe("Salutations");
    expect(s.messages[1]).toMatchObject({ statut: "TERMINE", coutUsd: 0.02, tokensEntree: 100, tokensSortie: 50, modele: "modele-x" });
    expect(messageEnCours(s)).toBeNull();
    expect(raisonBlocageSaisie(s)).toBeNull();
  });

  it("garde le titre précédent quand done n'en renvoie pas", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("a")), ev(done({ title: "T" })), envoi, ev({ ...messageStart, messageId: "a2", userMessageId: "u2" }), ev(delta("b")), ev(done({ messageId: "a2" })));
    expect(s.titre).toBe("T");
  });

  it("modèle absent devient nul", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("a")), ev(done()));
    expect(s.messages[1].modele).toBeNull();
  });

  it("un message_start sans userMessageId laisse le message utilisateur local", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev({ ...messageStart, userMessageId: null }));
    expect(s.messages[0]).toMatchObject({ id: "u-local", local: true });
  });

  it("ignore l'événement inconnu et start", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart));
    const inconnu = { type: "futur", x: 1 } as unknown as ChatEvent;
    expect(appliquer(s, ev(inconnu))).toBe(s);
    expect(appliquer(s, ev({ type: "start" }))).toBe(s);
  });

  it("un message assistant vide à la fin est retiré", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(done()));
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0].role).toBe("UTILISATEUR");
  });
});

describe("envoi", () => {
  it("est ignoré pendant un flux", () => {
    const s = appliquer(etatPourConversation("c1"), envoi);
    const autre: ChatAction = { ...envoi, texte: "Autre", idUtilisateur: "u2", idAssistant: "a2" };
    expect(chatReducer(s, autre)).toBe(s);
  });

  it("efface l'erreur précédente", () => {
    const s = appliquer(
      etatPourConversation("c1"),
      envoi,
      { type: "echec", erreur: { genre: "http", message: "x", code: null, status: 500, renvoyable: true } },
      envoi,
    );
    expect(s.erreur).toBeNull();
    expect(s.phase).toBe("flux");
  });
});

describe("appels d'outils", () => {
  it("lecture réussie entre deux textes", () => {
    let s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("Je regarde.")), ev(toolStart("t1")));
    expect(appels(s)[0]).toMatchObject({ id: "t1", statut: "EN_COURS", resume: "", genre: "LECTURE", libelle: "Lecture des positions", nom: "lire_positions" });
    s = appliquer(s, ev(toolEnd("t1")), ev(delta("Voilà.")));
    expect(appels(s)[0]).toMatchObject({ statut: "REUSSI", resume: "12 positions", action: "aucune" });
    expect(s.messages[1].segments.map((x) => x.type)).toEqual(["texte", "appel", "texte"]);
    expect(texteDuMessage(s.messages[1])).toBe("Je regarde.Voilà.");
  });

  it("appel en tout premier, avant tout texte", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(toolStart("t1")), ev(delta("ok")));
    expect(s.messages[1].segments.map((x) => x.type)).toEqual(["appel", "texte"]);
  });

  it("échec d'outil conserve le code et le message", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(toolStart("t1")), ev(toolEnd("t1", false, "Site inconnu", "INTROUVABLE")));
    expect(appels(s)[0]).toMatchObject({ statut: "ECHOUE", erreurCode: "INTROUVABLE", erreurMessage: "Site inconnu", resume: "Site inconnu" });
  });

  it("écriture directe réussie", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(toolStart("t2", "ECRITURE")), ev(toolEnd("t2", true, "Tâche créée")));
    expect(appels(s)[0]).toMatchObject({ genre: "ECRITURE", statut: "REUSSI" });
  });

  it("tool_end d'un appel inconnu ne change rien d'utile", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("a")));
    expect(appliquer(s, ev(toolEnd("zzz"))).messages).toEqual(s.messages);
  });

  it("statutAppelDepuisFin", () => {
    expect(statutAppelDepuisFin(true, null)).toBe("REUSSI");
    expect(statutAppelDepuisFin(false, "ERREUR")).toBe("ECHOUE");
    expect(statutAppelDepuisFin(false, "REFUSE_PAR_UTILISATEUR")).toBe("REFUSE");
    expect(statutAppelDepuisFin(false, "EXPIRE")).toBe("EXPIRE");
  });
});

describe("confirmation", () => {
  it("la demande bloque la saisie et apparaît dans les appels en attente", () => {
    const s = etatAvecConfirmation();
    expect(s.phase).toBe("repos");
    expect(appelsEnAttente(s)).toHaveLength(1);
    expect(appelsEnAttente(s)[0]).toMatchObject({ id: "t1", statut: "A_CONFIRMER", resume: "Audit technique de ex.com", coutEstimeUsd: 0.5, siteId: "s1", genre: "ECRITURE" });
    expect(raisonBlocageSaisie(s)).toBe("confirmation");
    expect(s.messages[1].statut).toBe("TERMINE");
  });

  it("confirmation d'un appel inconnu le crée dans le message en cours", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(confirmation("tx")));
    expect(appels(s)[0]).toMatchObject({ id: "tx", statut: "A_CONFIRMER", nom: "lancer_audit" });
  });

  it("séquence complète : confirmer, suite, exécution, nouveau message", () => {
    let s = etatAvecConfirmation();
    s = appliquer(s, { type: "appel_demande", appelId: "t1", action: "confirmation" });
    expect(appelParId(s, "t1")?.action).toBe("confirmation");
    // l'action en cours bloque encore la saisie : l'appel reste A_CONFIRMER
    expect(raisonBlocageSaisie(s)).toBe("confirmation");

    s = appliquer(s, { type: "suite" });
    expect(s.phase).toBe("flux");
    expect(raisonBlocageSaisie(s)).toBe("flux");
    expect(s.messages).toHaveLength(2);

    s = appliquer(s, ev(toolStart("t1", "ECRITURE")));
    expect(appelParId(s, "t1")).toMatchObject({ statut: "EN_COURS", action: "aucune" });
    expect(appels(s)).toHaveLength(1);

    s = appliquer(s, ev(toolEnd("t1", true, "Audit lancé")));
    expect(appelParId(s, "t1")).toMatchObject({ statut: "REUSSI", resume: "Audit lancé" });
    expect(appelsEnAttente(s)).toHaveLength(0);

    s = appliquer(s, ev({ type: "message_start", messageId: "a2", conversationId: "c1", userMessageId: null }));
    expect(s.messages).toHaveLength(3);
    expect(s.messages[2]).toMatchObject({ id: "a2", role: "ASSISTANT", statut: "EN_COURS", local: false });

    s = appliquer(s, ev(delta("L'audit est lancé.")), ev(done({ messageId: "a2" })));
    expect(s.phase).toBe("repos");
    expect(texteDuMessage(s.messages[2])).toBe("L'audit est lancé.");
    expect(raisonBlocageSaisie(s)).toBeNull();
  });

  it("refus : tool_end REFUSE_PAR_UTILISATEUR", () => {
    let s = appliquer(etatAvecConfirmation(), { type: "appel_demande", appelId: "t1", action: "refus" }, { type: "suite" });
    s = appliquer(s, ev(toolStart("t1", "ECRITURE")), ev(toolEnd("t1", false, "Refusé par l'utilisateur", "REFUSE_PAR_UTILISATEUR")));
    expect(appelParId(s, "t1")).toMatchObject({ statut: "REFUSE", erreurCode: null });
  });

  it("expiration signalée par le serveur", () => {
    const s = appliquer(etatAvecConfirmation(), ev(toolEnd("t1", false, "Demande expirée", "EXPIRE")));
    expect(appelParId(s, "t1")?.statut).toBe("EXPIRE");
  });

  it("double clic ignoré", () => {
    const s1 = appliquer(etatAvecConfirmation(), { type: "appel_demande", appelId: "t1", action: "confirmation" });
    expect(chatReducer(s1, { type: "appel_demande", appelId: "t1", action: "refus" })).toBe(s1);
    expect(chatReducer(s1, { type: "appel_demande", appelId: "t1", action: "confirmation" })).toBe(s1);
  });

  it("appel_demande ignoré si l'appel n'est pas à confirmer ou inconnu", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(toolStart("t1")));
    expect(chatReducer(s, { type: "appel_demande", appelId: "t1", action: "confirmation" })).toBe(s);
    expect(chatReducer(s, { type: "appel_demande", appelId: "nope", action: "confirmation" })).toBe(s);
  });

  it("appel_annule remet l'action à aucune", () => {
    const s = appliquer(etatAvecConfirmation(), { type: "appel_demande", appelId: "t1", action: "confirmation" }, { type: "appel_annule", appelId: "t1" });
    expect(appelParId(s, "t1")).toMatchObject({ statut: "A_CONFIRMER", action: "aucune" });
    // on peut alors recommencer
    expect(appliquer(s, { type: "appel_demande", appelId: "t1", action: "refus" }).messages).not.toEqual(s.messages);
  });

  it("done avec confirmation en attente laisse l'appel A_CONFIRMER sans résumé interrompu", () => {
    const s = etatAvecConfirmation();
    expect(appelParId(s, "t1")?.resume).toBe("Audit technique de ex.com");
  });

  it("done sans confirmation marque interrompus les appels restés EN_COURS", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(toolStart("t1")), ev(done()));
    expect(appelParId(s, "t1")).toMatchObject({ statut: "EN_COURS", resume: RESUME_APPEL_INTERROMPU });
  });
});

describe("erreurs", () => {
  it("402 avant le flux : garde le message utilisateur, retire le provisoire vide, non renvoyable", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, {
      type: "echec",
      erreur: { genre: "http", message: "Plafond atteint", code: "PLAFOND", status: 402, renvoyable: false },
    });
    expect(s.phase).toBe("repos");
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]).toMatchObject({ role: "UTILISATEUR", local: true });
    expect(s.erreur?.status).toBe(402);
    expect(s.dernierEnvoi).toBe("Bonjour");
    expect(peutRenvoyer(s)).toBe(false);
  });

  it("erreur réseau renvoyable", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, {
      type: "echec",
      erreur: { genre: "http", message: LIBELLES.erreurReseau, code: null, status: null, renvoyable: true },
    });
    expect(peutRenvoyer(s)).toBe(true);
  });

  it("événement error en cours de flux : texte conservé, message en ERREUR", () => {
    let s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("Début")), ev(toolStart("t1")));
    s = appliquer(s, ev({ type: "error", error: "Le modèle est indisponible", status: 502, code: "UPSTREAM" }));
    expect(s.phase).toBe("repos");
    expect(s.erreur).toEqual({ genre: "flux", message: "Le modèle est indisponible", code: "UPSTREAM", status: 502, renvoyable: true });
    expect(s.messages[1]).toMatchObject({ statut: "ERREUR", erreur: "Le modèle est indisponible" });
    expect(texteDuMessage(s.messages[1])).toBe("Début");
    expect(appelParId(s, "t1")).toMatchObject({ statut: "EN_COURS", resume: RESUME_APPEL_INTERROMPU });
    expect(peutRenvoyer(s)).toBe(true);
  });

  it("error 503 et 402 non renvoyables, code absent devient nul", () => {
    const base = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("a")));
    expect(appliquer(base, ev({ type: "error", error: "x", status: 503 })).erreur).toMatchObject({ renvoyable: false, code: null });
    expect(appliquer(base, ev({ type: "error", error: "x", status: 402 })).erreur?.renvoyable).toBe(false);
  });

  it("error avant tout texte après message_start : le message vide non local passe en ERREUR", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev({ type: "error", error: "x", status: 500 }));
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1].statut).toBe("ERREUR");
  });

  it("error sur une suite de confirmation sans message en cours : seule l'erreur est posée", () => {
    const s0 = etatAvecConfirmation();
    const s = appliquer(s0, { type: "suite" }, ev({ type: "error", error: "x", status: 500 }));
    expect(s.messages).toEqual(s0.messages);
    expect(s.phase).toBe("repos");
    expect(s.erreur?.message).toBe("x");
  });

  it("effacer_erreur", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev({ type: "error", error: "x", status: 500 }), { type: "effacer_erreur" });
    expect(s.erreur).toBeNull();
    expect(peutRenvoyer(s)).toBe(false);
  });
});

describe("coupure et arrêt", () => {
  it("coupure : message interrompu, texte conservé, erreur de coupure, appels ouverts annotés", () => {
    let s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("Début")), ev(toolStart("t1")), ev(toolStart("t2")), ev(toolEnd("t2")));
    s = appliquer(s, { type: "coupure" });
    expect(s.phase).toBe("repos");
    expect(s.messages[1].statut).toBe("INTERROMPU");
    expect(texteDuMessage(s.messages[1])).toBe("Début");
    expect(s.erreur).toEqual({ genre: "coupure", message: LIBELLES.coupure, code: null, status: null, renvoyable: true });
    expect(appelParId(s, "t1")).toMatchObject({ statut: "EN_COURS", resume: RESUME_APPEL_INTERROMPU });
    expect(appelParId(s, "t2")).toMatchObject({ statut: "REUSSI", resume: "12 positions" });
    expect(peutRenvoyer(s)).toBe(true);
  });

  it("arrêt avec texte : message interrompu sans erreur affichée", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("Début")), { type: "arret" });
    expect(s.erreur).toBeNull();
    expect(s.phase).toBe("repos");
    expect(s.messages[1]).toMatchObject({ statut: "INTERROMPU" });
    expect(texteDuMessage(s.messages[1])).toBe("Début");
  });

  it("arrêt sans texte : le message provisoire vide est retiré", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, { type: "arret" });
    expect(s.messages).toHaveLength(1);
    expect(s.erreur).toBeNull();
    expect(s.phase).toBe("repos");
  });

  it("arrêt avec seulement un appel : le message est conservé", () => {
    const s = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(toolStart("t1")), { type: "arret" });
    expect(s.messages).toHaveLength(2);
    expect(s.messages[1].statut).toBe("INTERROMPU");
  });
});

describe("reprise depuis le serveur", () => {
  it("assistant : appels d'abord dans l'ordre de rang, puis le texte", () => {
    const messages = messagesDepuisServeur([
      dtoMessage({ id: "m0", role: "UTILISATEUR", content: "Salut", appels: [] }),
      dtoMessage({ appels: [dtoAppel({ id: "t2", rank: 1 }), dtoAppel({ id: "t1", rank: 0, toolName: "creerTache", label: "Création d'une tâche" })] }),
    ]);
    expect(messages[0].segments).toEqual([{ type: "texte", texte: "Salut" }]);
    expect(messages[1].segments.map((s) => (s.type === "appel" ? s.appel.id : "texte"))).toEqual(["t1", "t2", "texte"]);
    expect(messages[1]).toMatchObject({ local: false, modele: "m", coutUsd: 0.01, tokensEntree: 1, tokensSortie: 2 });
    const premier = messages[1].segments[0];
    expect(premier.type === "appel" && premier.appel).toMatchObject({ libelle: "Création d'une tâche", resume: "12 positions", action: "aucune", creeLe: MAINTENANT });
  });

  it("message assistant sans texte : pas de segment texte", () => {
    const [m] = messagesDepuisServeur([dtoMessage({ content: "", appels: [dtoAppel()] })]);
    expect(m.segments).toHaveLength(1);
  });

  it("charger remplace tout l'état et réaffiche les confirmations en attente", () => {
    const sale = appliquer(etatPourConversation("ancienne"), envoi, { type: "echec", erreur: { genre: "http", message: "x", code: null, status: 500, renvoyable: true } });
    const s = chatReducer(sale, {
      type: "charger",
      conversationId: "c1",
      messages: [dtoMessage({ appels: [dtoAppel({ id: "t9", status: "A_CONFIRMER", kind: "ECRITURE", summary: "Audit", estimatedCostUsd: 1.2, createdAt: new Date().toISOString() })] })],
    });
    expect(s).toMatchObject({ conversationId: "c1", phase: "repos", erreur: null, titre: null, fluxType: null, dernierEnvoi: null });
    expect(appelsEnAttente(s).map((a) => a.id)).toEqual(["t9"]);
    expect(appelsEnAttente(s)[0].coutEstimeUsd).toBe(1.2);
    expect(raisonBlocageSaisie(s)).toBe("confirmation");
  });

  it("message EN_COURS venant du serveur : affiché INTERROMPU", () => {
    const [m] = messagesDepuisServeur([dtoMessage({ status: "EN_COURS" })]);
    expect(m.statut).toBe("INTERROMPU");
  });

  it("message en erreur : message d'erreur conservé", () => {
    const [m] = messagesDepuisServeur([dtoMessage({ status: "ERREUR", errorMessage: "Boom" })]);
    expect(m).toMatchObject({ statut: "ERREUR", erreur: "Boom" });
  });

  it("confirmation expirée affichée EXPIRE", () => {
    const maintenant = new Date("2026-12-12T10:00:00.000Z");
    const ancien = new Date(maintenant.getTime() - CHAT_LIMITS.confirmationTtlMs - 1000).toISOString();
    const recent = new Date(maintenant.getTime() - CHAT_LIMITS.confirmationTtlMs + 60_000).toISOString();
    const messages = messagesDepuisServeur(
      [dtoMessage({ appels: [dtoAppel({ id: "vieux", status: "A_CONFIRMER", createdAt: ancien }), dtoAppel({ id: "frais", rank: 1, status: "A_CONFIRMER", createdAt: recent })] })],
      maintenant,
    );
    const etat: ChatFilState = { ...etatPourConversation("c1"), messages };
    expect(appelParId(etat, "vieux")?.statut).toBe("EXPIRE");
    expect(appelParId(etat, "frais")?.statut).toBe("A_CONFIRMER");
    expect(raisonBlocageSaisie(etat)).toBe("confirmation");
  });

  it("appelExpire ignore les appels non à confirmer et sans date", () => {
    const base = messagesDepuisServeur([dtoMessage({ appels: [dtoAppel({ status: "REUSSI", createdAt: "2000-01-01T00:00:00.000Z" })] })])[0].segments[0];
    if (base.type !== "appel") throw new Error("appel attendu");
    const loin = new Date("2030-01-01T00:00:00.000Z");
    expect(appelExpire(base.appel, loin)).toBe(false);
    expect(appelExpire({ ...base.appel, statut: "A_CONFIRMER", creeLe: null }, loin)).toBe(false);
    expect(appelExpire({ ...base.appel, statut: "A_CONFIRMER" }, loin)).toBe(true);
  });
});

describe("libelleOutil", () => {
  it("rend un libellé lisible", () => {
    expect(libelleOutil("lire_positions")).toBe("Lire positions");
    expect(libelleOutil("lirePositions")).toBe("Lire positions");
    expect(libelleOutil("creer-tache")).toBe("Creer tache");
    expect(libelleOutil("")).toBe("");
  });
});

describe("raisonBlocageSaisie", () => {
  it("renvoie le flux avant la confirmation", () => {
    const s = appliquer(etatAvecConfirmation(), { type: "suite" });
    expect(raisonBlocageSaisie(s)).toBe("flux");
  });
  it("renvoie nul au repos sans confirmation", () => {
    expect(raisonBlocageSaisie(etatPourConversation("c1"))).toBeNull();
  });
});

describe("immutabilité", () => {
  it("ne modifie jamais l'état précédent", () => {
    const avant = appliquer(etatPourConversation("c1"), envoi, ev(messageStart), ev(delta("Début")), ev(toolStart("t1")));
    const copie = structuredClone(avant);
    appliquer(avant, ev(delta(" suite")), ev(toolEnd("t1")), ev(done()), { type: "coupure" }, { type: "arret" }, { type: "appel_demande", appelId: "t1", action: "refus" });
    expect(avant).toEqual(copie);
  });
});

describe("corrections du vérificateur", () => {
  const echecHttp = { genre: "http", message: "x", code: null, status: 500, renvoyable: true } as const;

  it("C1 : renvoi autorisé après une erreur d'envoi, interdit après une erreur de confirmation ou de refus", () => {
    const envoye = appliquer(etatPourConversation("c1"), envoi, { type: "echec", erreur: echecHttp });
    expect(envoye.fluxType).toBe("envoi");
    expect(peutRenvoyer(envoye)).toBe(true);

    for (const erreurAction of [
      { type: "echec", erreur: echecHttp } as ChatAction,
      ev({ type: "error", error: "x", status: 500 }),
      { type: "coupure" } as ChatAction,
    ]) {
      const s = appliquer(etatAvecConfirmation(), { type: "suite" }, erreurAction);
      expect(s.fluxType).toBe("suite");
      expect(s.erreur?.renvoyable).toBe(false);
      expect(peutRenvoyer(s)).toBe(false);
    }
  });

  it("C1 : charger remet fluxType à nul", () => {
    const s = chatReducer(appliquer(etatPourConversation("c1"), envoi), { type: "charger", conversationId: "c1", messages: [] });
    expect(s.fluxType).toBeNull();
  });

  it("C2 : appel rechargé EN_COURS ou CONFIRME sans résumé reçoit le résumé d'interruption", () => {
    const [m] = messagesDepuisServeur([
      dtoMessage({ appels: [dtoAppel({ id: "a", status: "EN_COURS", summary: "" }), dtoAppel({ id: "b", rank: 1, status: "CONFIRME", summary: "" }), dtoAppel({ id: "c", rank: 2, status: "EN_COURS", summary: "déjà là" })] }),
    ]);
    const etat: ChatFilState = { ...etatPourConversation("c1"), messages: [m] };
    expect(appelParId(etat, "a")?.resume).toBe(RESUME_APPEL_INTERROMPU);
    expect(appelParId(etat, "b")?.resume).toBe(RESUME_APPEL_INTERROMPU);
    expect(appelParId(etat, "c")?.resume).toBe("déjà là");
  });

  it("C2 : échec, arrêt ou coupure d'une suite remet les cartes à l'action « aucune » (appel_annule aussi)", () => {
    const enCours = appliquer(etatAvecConfirmation(), { type: "appel_demande", appelId: "t1", action: "confirmation" }, { type: "suite" });
    expect(appelParId(enCours, "t1")?.action).toBe("confirmation");
    for (const fin of [{ type: "echec", erreur: echecHttp } as ChatAction, { type: "arret" } as ChatAction, { type: "coupure" } as ChatAction, ev({ type: "error", error: "x", status: 500 })]) {
      expect(appelParId(appliquer(enCours, fin), "t1")?.action).toBe("aucune");
    }
    expect(appelParId(appliquer(enCours, { type: "appel_annule", appelId: "t1" }), "t1")?.action).toBe("aucune");
  });

  it("C3 : done d'un flux de confirmation conserve coût, jetons, modèle et statut du message d'origine", () => {
    const avant = etatAvecConfirmation();
    const s = appliquer(avant, { type: "suite" }, ev(done({ awaitingConfirmation: true, costUsd: 0, inputTokens: 0, outputTokens: 0 }), "autre"));
    expect(s.messages[1]).toMatchObject({ statut: "TERMINE", coutUsd: 0.02, tokensEntree: 100, tokensSortie: 50, modele: "modele-x" });
    expect(s.phase).toBe("repos");
    // Message déjà terminé ciblé sans attente de confirmation : rien n'est écrasé non plus.
    const t = appliquer(avant, { type: "suite" }, ev(done({ costUsd: 0 }), "autre"));
    expect(t.messages[1]).toMatchObject({ coutUsd: 0.02, modele: "modele-x" });
  });

  it("C4 : le libellé du DTO est repris, repli sur le nom de l'outil", () => {
    const [m] = messagesDepuisServeur([dtoMessage({ appels: [dtoAppel({ id: "a", label: "Lecture des positions" }), dtoAppel({ id: "b", rank: 1, label: "" })] })]);
    const etat: ChatFilState = { ...etatPourConversation("c1"), messages: [m] };
    expect(appelParId(etat, "a")?.libelle).toBe("Lecture des positions");
    expect(appelParId(etat, "b")?.libelle).toBe("Lire positions");
  });
});

describe("afficherSquelette (non-régression recette : première phrase d'une nouvelle conversation)", () => {
  const base = { conversationId: "c1", enAttenteAdresse: false, detailEnAttente: true, detailArrive: false, detailAMessages: false, state: { messages: [] as ChatFilState["messages"], dernierEnvoi: null, phase: "repos" as const } };
  const message = { id: "m", role: "UTILISATEUR" } as ChatFilState["messages"][number];
  it("squelette tant que le détail charge et que le fil est vide", () => {
    expect(afficherSquelette(base)).toBe(true);
  });
  it("pas de squelette par-dessus le message envoyé et la réponse en flux, même si le détail n'est pas encore arrivé", () => {
    expect(afficherSquelette({ ...base, state: { messages: [message], dernierEnvoi: "Bonjour", phase: "flux" } })).toBe(false);
  });
  it("pas de squelette sans conversation ou en attente de l'adresse", () => {
    expect(afficherSquelette({ ...base, conversationId: null })).toBe(false);
    expect(afficherSquelette({ ...base, enAttenteAdresse: true })).toBe(false);
  });
  it("détail arrivé mais pas encore posé dans le fil : squelette (pas d'éclair d'accueil)", () => {
    expect(afficherSquelette({ ...base, detailEnAttente: false, detailArrive: true, detailAMessages: true })).toBe(true);
    expect(afficherSquelette({ ...base, detailEnAttente: false, detailArrive: true, detailAMessages: false })).toBe(false);
  });
});
