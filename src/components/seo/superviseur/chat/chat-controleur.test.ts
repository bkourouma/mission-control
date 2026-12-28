import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "@/lib/seo/chat/evenements";
import { traiterAppel, consommerFlux, envoyerUnMessage, idsProvisoires, reducerChat, type ActionControleur } from "./chat-controleur";
import { appelParId, appelsEnAttente, ETAT_INITIAL, peutRenvoyer, texteDuMessage } from "./chat-etat-logic";
import type { ChatFilState } from "./chat-types";

// ── Outils de test ────────────────────────────────────────────

function creerStore(initial: ChatFilState = { ...ETAT_INITIAL, conversationId: "c1" }) {
  let state = initial;
  const actions: ActionControleur[] = [];
  return {
    get state() {
      return state;
    },
    actions,
    dispatch: (a: ActionControleur) => {
      actions.push(a);
      state = reducerChat(state, a);
    },
  };
}

const enc = new TextEncoder();
const bloc = (e: object) => `data: ${JSON.stringify(e)}\n\n`;

/** Réponse SSE construite à la main ; chaque élément de `morceaux` est un morceau d'octets distinct. */
function reponseSse(morceaux: string[], opts: { garderOuvert?: boolean } = {}): Response {
  let i = 0;
  const flux = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < morceaux.length) {
        controller.enqueue(enc.encode(morceaux[i++]));
      } else if (!opts.garderOuvert) {
        controller.close();
      } else {
        return new Promise<void>(() => undefined); // reste ouvert jusqu'à l'annulation
      }
    },
  });
  return new Response(flux, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

/** Découpe les blocs en morceaux au milieu des lignes, pour éprouver le lecteur. */
function enMorceaux(evenements: object[], taille = 17): string[] {
  const texte = evenements.map(bloc).join("");
  const morceaux: string[] = [];
  for (let i = 0; i < texte.length; i += taille) morceaux.push(texte.slice(i, i + taille));
  return morceaux;
}

const reponseJson = (status: number, corps: object) =>
  new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });

function stubFetch(...reponses: Array<Response | (() => Response)>) {
  const fetchMock = vi.fn(async () => {
    const r = reponses.shift();
    if (!r) throw new Error("fetch inattendu");
    return typeof r === "function" ? r() : r;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const done = (over: Partial<Extract<ChatEvent, { type: "done" }>> = {}): ChatEvent => ({
  type: "done",
  messageId: "m-a1",
  status: "TERMINE",
  costUsd: 0.0123,
  inputTokens: 100,
  outputTokens: 40,
  title: null,
  awaitingConfirmation: false,
  ...over,
});
const messageStart = (over: object = {}): ChatEvent => ({
  type: "message_start",
  messageId: "m-a1",
  conversationId: "c1",
  userMessageId: "m-u1",
  ...over,
}) as ChatEvent;
const delta = (text: string): ChatEvent => ({ type: "delta", text });

const base = (store: ReturnType<typeof creerStore>, signal: AbortSignal = new AbortController().signal) => ({
  conversationId: "c1",
  signal,
  dispatch: store.dispatch,
  modele: "anthropic/test",
  maintenant: () => "2026-12-12T12:00:00.000Z",
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const dernier = (s: ChatFilState) => s.messages[s.messages.length - 1];

// ── Tests ─────────────────────────────────────────────────────

describe("idsProvisoires", () => {
  it("renvoie des identifiants locaux distincts à chaque appel", () => {
    const a = idsProvisoires();
    const b = idsProvisoires();
    expect(a.idUtilisateur).toMatch(/^local-u-\d+$/);
    expect(a.idAssistant).toMatch(/^local-a-\d+$/);
    expect(a.idUtilisateur).not.toBe(b.idUtilisateur);
  });
});

describe("envoyerUnMessage : parcours nominal", () => {
  it("affiche le message, le texte en flux puis le coût et le titre", async () => {
    const evenements: ChatEvent[] = [
      { type: "start" },
      messageStart(),
      delta("Bonjour, "),
      delta("voici la **réponse**."),
      done({ title: "Point de la semaine" }),
    ];
    const fetchMock = stubFetch(reponseSse(enMorceaux(evenements)));
    const store = creerStore();
    const res = await envoyerUnMessage({ ...base(store), texte: "Que se passe-t-il ?" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ termine: true, erreur: null, titre: "Point de la semaine", echecAvantFlux: null });
    const { state } = store;
    expect(state.phase).toBe("repos");
    expect(state.erreur).toBeNull();
    expect(state.titre).toBe("Point de la semaine");
    expect(state.messages).toHaveLength(2);
    expect(state.messages[0]).toMatchObject({ id: "m-u1", role: "UTILISATEUR", local: false });
    expect(state.messages[1]).toMatchObject({ id: "m-a1", role: "ASSISTANT", statut: "TERMINE", coutUsd: 0.0123, modele: "anthropic/test", local: false });
    expect(texteDuMessage(state.messages[1])).toBe("Bonjour, voici la **réponse**.");
  });

  it("garde l'état « flux » tant que `done` n'est pas arrivé", async () => {
    const store = creerStore();
    const fetchMock = stubFetch(reponseSse([bloc(messageStart()), bloc(delta("Début"))], { garderOuvert: true }));
    const ctrl = new AbortController();
    const promesse = envoyerUnMessage({ ...base(store, ctrl.signal), texte: "Salut" });
    await vi.waitFor(() => expect(texteDuMessage(dernier(store.state))).toBe("Début"));
    expect(store.state.phase).toBe("flux");
    ctrl.abort();
    await promesse;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("envoyerUnMessage : outil de lecture", () => {
  it("montre l'appel d'outil terminé entre deux morceaux de texte", async () => {
    const evenements: ChatEvent[] = [
      messageStart(),
      delta("Je regarde. "),
      { type: "tool_start", id: "t1", callId: "call1", name: "lire_positions", label: "Lecture des positions", kind: "LECTURE" },
      { type: "tool_end", id: "t1", ok: true, summary: "12 mots-clés lus", errorCode: null },
      delta("Tout va bien."),
      done(),
    ];
    stubFetch(reponseSse(enMorceaux(evenements, 23)));
    const store = creerStore();
    await envoyerUnMessage({ ...base(store), texte: "Positions ?" });

    const reponse = store.state.messages[1];
    expect(reponse.segments.map((s) => s.type)).toEqual(["texte", "appel", "texte"]);
    expect(appelParId(store.state, "t1")).toMatchObject({ statut: "REUSSI", resume: "12 mots-clés lus", genre: "LECTURE" });
    expect(reponse.statut).toBe("TERMINE");
  });
});

describe("confirmation d'une écriture", () => {
  const demande: ChatEvent[] = [
    messageStart(),
    delta("Je peux créer la tâche. "),
    { type: "tool_start", id: "t9", callId: "call9", name: "creer_tache", label: "Créer une tâche", kind: "ECRITURE" },
    { type: "confirmation", id: "t9", name: "creer_tache", label: "Créer une tâche", summary: "Créer la tâche X", estimatedCostUsd: null, siteId: "s1" },
    done({ awaitingConfirmation: true }),
  ];

  async function jusquALaCarte() {
    const store = creerStore();
    stubFetch(reponseSse(enMorceaux(demande, 29)));
    const res = await envoyerUnMessage({ ...base(store), texte: "Crée une tâche" });
    return { store, res };
  }

  it("le flux se termine par la carte à confirmer", async () => {
    const { store, res } = await jusquALaCarte();
    expect(res.termine).toBe(true);
    expect(store.state.phase).toBe("repos");
    expect(appelsEnAttente(store.state).map((a) => a.id)).toEqual(["t9"]);
    expect(appelParId(store.state, "t9")).toMatchObject({ statut: "A_CONFIRMER", action: "aucune", resume: "Créer la tâche X" });
    expect(dernier(store.state).statut).toBe("TERMINE");
  });

  it("confirmer : exécute l'outil puis ajoute un nouveau message de réponse", async () => {
    const { store } = await jusquALaCarte();
    const suite: ChatEvent[] = [
      { type: "tool_start", id: "t9", callId: "call9", name: "creer_tache", label: "Créer une tâche", kind: "ECRITURE" },
      { type: "tool_end", id: "t9", ok: true, summary: "Tâche créée", errorCode: null },
      messageStart({ messageId: "m-a2", userMessageId: null }),
      delta("C'est fait."),
      done({ messageId: "m-a2", costUsd: 0.002 }),
    ];
    const fetchMock = stubFetch(reponseSse(enMorceaux(suite, 31)));
    const res = await traiterAppel({ ...base(store), action: "confirmer", appelId: "t9" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/appels/t9/confirmer");
    expect(res.termine).toBe(true);
    expect(store.state.phase).toBe("repos");
    expect(appelsEnAttente(store.state)).toHaveLength(0);
    expect(appelParId(store.state, "t9")).toMatchObject({ statut: "REUSSI", resume: "Tâche créée", action: "aucune" });
    expect(store.state.messages).toHaveLength(3);
    expect(texteDuMessage(dernier(store.state))).toBe("C'est fait.");
    expect(dernier(store.state)).toMatchObject({ id: "m-a2", statut: "TERMINE", coutUsd: 0.002 });
  });

  it("refuser : l'appel passe à « refusé » et le superviseur répond", async () => {
    const { store } = await jusquALaCarte();
    const suite: ChatEvent[] = [
      { type: "tool_start", id: "t9", callId: "call9", name: "creer_tache", label: "Créer une tâche", kind: "ECRITURE" },
      { type: "tool_end", id: "t9", ok: false, summary: "Refusé par l'utilisateur", errorCode: "REFUSE_PAR_UTILISATEUR" },
      messageStart({ messageId: "m-a2", userMessageId: null }),
      delta("D'accord, je ne fais rien."),
      done({ messageId: "m-a2" }),
    ];
    const fetchMock = stubFetch(reponseSse(enMorceaux(suite)));
    await traiterAppel({ ...base(store), action: "refuser", appelId: "t9" });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/appels/t9/refuser");
    expect(appelParId(store.state, "t9")?.statut).toBe("REFUSE");
    expect(texteDuMessage(dernier(store.state))).toBe("D'accord, je ne fais rien.");
    expect(store.state.erreur).toBeNull();
  });

  it("double clic sur Confirmer : une seule requête", async () => {
    const { store } = await jusquALaCarte();
    const suite: ChatEvent[] = [
      { type: "tool_start", id: "t9", callId: "call9", name: "creer_tache", label: "Créer une tâche", kind: "ECRITURE" },
      { type: "tool_end", id: "t9", ok: true, summary: "Tâche créée", errorCode: null },
      done({ messageId: "m-a1" }),
    ];
    const fetchMock = stubFetch(reponseSse(enMorceaux(suite)));
    const verrou = new Set<string>();
    const [a, b] = await Promise.all([
      traiterAppel({ ...base(store), action: "confirmer", appelId: "t9", verrou }),
      traiterAppel({ ...base(store), action: "confirmer", appelId: "t9", verrou }),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect([a.ignore, b.ignore].filter(Boolean)).toHaveLength(1);
    expect(verrou.size).toBe(0);
  });

  it("échec avant le flux (410) : la carte redevient cliquable AVANT l'erreur", async () => {
    const { store } = await jusquALaCarte();
    stubFetch(reponseJson(410, { error: "Confirmation expirée" }));
    const avant = store.actions.length;
    const res = await traiterAppel({ ...base(store), action: "confirmer", appelId: "t9" });
    expect(res.echecAvantFlux).toEqual({ status: 410 });
    const types = store.actions.slice(avant).map((a) => a.type);
    expect(types).toEqual(["appel_demande", "suite", "appel_annule", "echec"]);
    expect(appelParId(store.state, "t9")).toMatchObject({ statut: "A_CONFIRMER", action: "aucune" });
    expect(store.state.erreur).toMatchObject({ status: 410, renvoyable: false });
    expect(store.state.erreur?.message).toMatch(/délai de confirmation/);
    expect(store.state.phase).toBe("repos");
  });

  it.each([404, 409])("échec avant le flux (%i) : erreur claire, non renvoyable, statut remonté", async (status) => {
    const { store } = await jusquALaCarte();
    stubFetch(reponseJson(status, { error: "x" }));
    const res = await traiterAppel({ ...base(store), action: "refuser", appelId: "t9" });
    expect(res.echecAvantFlux).toEqual({ status });
    expect(store.state.erreur?.renvoyable).toBe(false);
    expect(store.state.erreur?.message).not.toBe("");
  });
});

describe("arrêt par l'utilisateur", () => {
  it("conserve le texte partiel, marque le message interrompu, sans erreur", async () => {
    const ctrl = new AbortController();
    stubFetch(reponseSse([bloc({ type: "start" }), bloc(messageStart()), bloc(delta("Texte partiel"))], { garderOuvert: true }));
    const store = creerStore();
    const promesse = envoyerUnMessage({ ...base(store, ctrl.signal), texte: "Long travail" });
    await vi.waitFor(() => expect(texteDuMessage(dernier(store.state))).toBe("Texte partiel"));
    ctrl.abort();
    const res = await promesse;

    expect(res).toEqual({ termine: false, erreur: null, titre: null, echecAvantFlux: null });
    expect(store.state.phase).toBe("repos");
    expect(store.state.erreur).toBeNull();
    expect(dernier(store.state)).toMatchObject({ role: "ASSISTANT", statut: "INTERROMPU" });
    expect(texteDuMessage(dernier(store.state))).toBe("Texte partiel");
    expect(store.state.messages[0].role).toBe("UTILISATEUR");
  });

  it("arrêt avant toute réponse : la réponse vide disparaît, le message utilisateur reste", async () => {
    const ctrl = new AbortController();
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_, rejeter) => {
      init.signal?.addEventListener("abort", () => rejeter(Object.assign(new Error("aborted"), { name: "AbortError" })));
    })));
    const store = creerStore();
    const promesse = envoyerUnMessage({ ...base(store, ctrl.signal), texte: "Salut" });
    ctrl.abort();
    const res = await promesse;
    expect(res.erreur).toBeNull();
    expect(store.state.erreur).toBeNull();
    expect(store.state.phase).toBe("repos");
    expect(store.state.messages.map((m) => m.role)).toEqual(["UTILISATEUR"]);
  });
});

describe("coupure réseau", () => {
  it("flux fermé sans done : message interrompu, erreur renvoyable", async () => {
    stubFetch(reponseSse(enMorceaux([messageStart(), delta("Début de réponse")])));
    const store = creerStore();
    const res = await envoyerUnMessage({ ...base(store), texte: "Question" });
    expect(res.termine).toBe(false);
    expect(res.erreur).toMatchObject({ genre: "coupure", renvoyable: true });
    expect(dernier(store.state)).toMatchObject({ role: "ASSISTANT", statut: "INTERROMPU" });
    expect(texteDuMessage(dernier(store.state))).toBe("Début de réponse");
    expect(store.state.erreur?.genre).toBe("coupure");
    expect(peutRenvoyer(store.state)).toBe(true);
    expect(store.state.phase).toBe("repos");
  });

  it("erreur de lecture en cours de flux : même traitement", async () => {
    let i = 0;
    const flux = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (i++ === 0) controller.enqueue(enc.encode(bloc(messageStart()) + bloc(delta("Un peu"))));
        else controller.error(new TypeError("network error"));
      },
    });
    stubFetch(new Response(flux, { status: 200 }));
    const store = creerStore();
    const res = await envoyerUnMessage({ ...base(store), texte: "Question" });
    expect(res.erreur?.genre).toBe("coupure");
    expect(dernier(store.state).statut).toBe("INTERROMPU");
  });
});

describe("événement error en cours de flux", () => {
  it("garde le texte déjà reçu, marque le message en erreur et propose de renvoyer", async () => {
    stubFetch(reponseSse(enMorceaux([messageStart(), delta("Début"), { type: "error", error: "Le modèle a échoué", status: 502 }])));
    const store = creerStore();
    const res = await envoyerUnMessage({ ...base(store), texte: "Question" });
    expect(res.termine).toBe(true);
    expect(res.erreur).toMatchObject({ genre: "flux", status: 502, renvoyable: true });
    expect(dernier(store.state)).toMatchObject({ statut: "ERREUR", erreur: "Le modèle a échoué" });
    expect(texteDuMessage(dernier(store.state))).toBe("Début");
    expect(store.state.phase).toBe("repos");
    expect(peutRenvoyer(store.state)).toBe(true);
  });
});

describe("échecs avant le flux", () => {
  async function envoyerEnEchec(status: number, corps: object = { error: "x" }) {
    const fetchMock = stubFetch(reponseJson(status, corps));
    const store = creerStore();
    const res = await envoyerUnMessage({ ...base(store), texte: "Mon message", opts: { plafondUsd: 10 } });
    return { store, res, fetchMock };
  }

  it("402 : plafond atteint, message gardé, non renvoyable, statut remonté", async () => {
    const { store, res } = await envoyerEnEchec(402);
    expect(res.echecAvantFlux).toEqual({ status: 402 });
    expect(store.state.erreur?.message).toContain("plafond mensuel");
    expect(store.state.erreur?.message).toContain("10");
    expect(store.state.erreur?.renvoyable).toBe(false);
    expect(store.state.messages.map((m) => m.role)).toEqual(["UTILISATEUR"]);
    expect(texteDuMessage(store.state.messages[0])).toBe("Mon message");
    expect(store.state.phase).toBe("repos");
    expect(peutRenvoyer(store.state)).toBe(false);
  });

  it("503 : IA non configurée, non renvoyable", async () => {
    const { store, res } = await envoyerEnEchec(503, { error: "x", code: "IA_NON_CONFIGUREE" });
    expect(res.echecAvantFlux).toEqual({ status: 503 });
    expect(store.state.erreur?.message).toContain("personne qui installe");
    expect(store.state.erreur?.renvoyable).toBe(false);
    expect(store.state.messages).toHaveLength(1);
  });

  it("409 : une réponse est déjà en cours, non renvoyable", async () => {
    const { store } = await envoyerEnEchec(409);
    expect(store.state.erreur?.message).toMatch(/déjà en cours/);
    expect(store.state.erreur?.renvoyable).toBe(false);
  });

  it("404 : discussion disparue, non renvoyable", async () => {
    const { store, res } = await envoyerEnEchec(404);
    expect(res.echecAvantFlux).toEqual({ status: 404 });
    expect(store.state.erreur?.message).toMatch(/n'existe plus/);
    expect(store.state.erreur?.renvoyable).toBe(false);
  });

  it("500 et coupure réseau avant flux : renvoyables, message gardé", async () => {
    const r500 = await envoyerEnEchec(500);
    expect(r500.store.state.erreur?.renvoyable).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const store = creerStore();
    const res = await envoyerUnMessage({ ...base(store), texte: "Encore" });
    expect(res.echecAvantFlux).toBeNull();
    expect(store.state.erreur).toMatchObject({ genre: "http", renvoyable: true });
    expect(peutRenvoyer(store.state)).toBe(true);
  });
});

describe("renvoi sans doublon (reducerChat)", () => {
  it("retire le message utilisateur local resté après un échec avant flux, puis renvoie", async () => {
    stubFetch(reponseJson(500, { error: "x" }));
    const store = creerStore();
    await envoyerUnMessage({ ...base(store), texte: "Mon message" });
    expect(store.state.messages).toHaveLength(1);
    expect(peutRenvoyer(store.state)).toBe(true);

    stubFetch(reponseSse(enMorceaux([messageStart(), delta("Réponse"), done()])));
    store.dispatch({ type: "retirer_envoi" });
    expect(store.state.messages).toHaveLength(0);
    await envoyerUnMessage({ ...base(store), texte: "Mon message" });
    expect(store.state.messages.map((m) => m.role)).toEqual(["UTILISATEUR", "ASSISTANT"]);
    expect(store.state.erreur).toBeNull();
  });

  it("conserve un message déjà enregistré par le serveur (id réel)", async () => {
    stubFetch(reponseSse(enMorceaux([messageStart(), delta("Début")])));
    const store = creerStore();
    await envoyerUnMessage({ ...base(store), texte: "Question" });
    const avant = store.state.messages.length;
    store.dispatch({ type: "retirer_envoi" });
    expect(store.state.messages).toHaveLength(avant);
  });
});

describe("consommerFlux : exceptions inattendues", () => {
  it("convertit une exception quelconque en échec, sans la propager", async () => {
    const store = creerStore();
    const res = await consommerFlux({
      ouvrir: async () => {
        throw new Error("boum");
      },
      signal: new AbortController().signal,
      dispatch: store.dispatch,
      contexte: "envoi",
      modele: null,
    });
    expect(res.erreur).toMatchObject({ genre: "http", renvoyable: false });
    expect(res.echecAvantFlux).toBeNull();
    expect(store.actions.map((a) => a.type)).toEqual(["echec"]);
  });

  it("convertit une exception levée par le flux lui-même", async () => {
    const store = creerStore();
    const res = await consommerFlux({
      ouvrir: async () =>
        (async function* () {
          yield messageStart();
          throw new Error("boum");
        })(),
      signal: new AbortController().signal,
      dispatch: store.dispatch,
      contexte: "envoi",
      modele: null,
    });
    expect(res.erreur).not.toBeNull();
    expect(store.actions.at(-1)?.type).toBe("echec");
  });
});

describe("reducerChat : remise à zéro", () => {
  it("reinitialiser repart d'un état vide pour la conversation donnée", () => {
    const store = creerStore();
    store.dispatch({ type: "envoi", texte: "x", idUtilisateur: "local-u-1", idAssistant: "local-a-1", maintenant: "2026-12-12T12:00:00.000Z" });
    store.dispatch({ type: "reinitialiser", conversationId: "c2" });
    expect(store.state).toEqual({ ...ETAT_INITIAL, conversationId: "c2" });
  });
});

describe("événement error : messages dédiés", () => {
  it.each([
    [402, "plafond mensuel", false, "X"],
    [503, "personne qui installe", false, "IA_NON_CONFIGUREE"],
    [502, "Le modèle a échoué", true, "X"],
  ])("statut %i : erreur construite par erreurDepuisEvenement", async (status, extrait, renvoyable, code) => {
    stubFetch(reponseSse(enMorceaux([messageStart(), delta("Début"), { type: "error", error: "Le modèle a échoué", status, code }])));
    const store = creerStore();
    const res = await envoyerUnMessage({ ...base(store), texte: "Question", opts: { plafondUsd: 10 } });
    expect(res.termine).toBe(true);
    expect(res.erreur).toMatchObject({ genre: "flux", status, renvoyable, code });
    expect(res.erreur?.message).toContain(extrait);
    expect(store.state.erreur).toEqual(res.erreur);
    expect(store.actions.some((a) => a.type === "evenement" && a.evenement.type === "error")).toBe(false);
    expect(store.actions.filter((a) => a.type === "echec")).toHaveLength(1);
    expect(store.state.phase).toBe("repos");
  });
});

describe("confirmation : toute exception avant le flux rend la carte cliquable", () => {
  const demande: ChatEvent[] = [
    messageStart(),
    { type: "tool_start", id: "t9", callId: "call9", name: "creer_tache", label: "Créer une tâche", kind: "ECRITURE" },
    { type: "confirmation", id: "t9", name: "creer_tache", label: "Créer une tâche", summary: "Créer la tâche X", estimatedCostUsd: null, siteId: "s1" },
    done({ awaitingConfirmation: true }),
  ];

  it("réseau coupé (TypeError) : appel_annule avant l'erreur, erreur non renvoyable (pas un envoi)", async () => {
    const store = creerStore();
    stubFetch(reponseSse(enMorceaux(demande)));
    await envoyerUnMessage({ ...base(store), texte: "Crée une tâche" });
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const avant = store.actions.length;
    const res = await traiterAppel({ ...base(store), action: "confirmer", appelId: "t9" });
    expect(res.echecAvantFlux).toBeNull();
    expect(res.erreur).not.toBeNull();
    expect(store.actions.slice(avant).map((a) => a.type)).toEqual(["appel_demande", "suite", "appel_annule", "echec"]);
    expect(appelParId(store.state, "t9")).toMatchObject({ statut: "A_CONFIRMER", action: "aucune" });
    expect(store.state.phase).toBe("repos");
  });

  it("exception quelconque avant flux : même traitement", async () => {
    const store = creerStore();
    stubFetch(reponseSse(enMorceaux(demande)));
    await envoyerUnMessage({ ...base(store), texte: "Crée une tâche" });
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("boum");
    }));
    await traiterAppel({ ...base(store), action: "refuser", appelId: "t9" });
    expect(store.actions.map((a) => a.type)).toContain("appel_annule");
    expect(appelParId(store.state, "t9")?.action).toBe("aucune");
  });
});

describe("première phrase sans conversation (côté contrôleur)", () => {
  it("l'état posé sur la nouvelle conversation reçoit tout le flux, sans nouvelle remise à zéro", async () => {
    // Séquence du hook : création, `reinitialiser` vers la nouvelle conversation, puis envoi.
    const store = creerStore({ ...ETAT_INITIAL, conversationId: null });
    store.dispatch({ type: "reinitialiser", conversationId: "c-new" });
    stubFetch(reponseSse(enMorceaux([messageStart({ conversationId: "c-new" }), delta("Bonjour"), done({ title: "Premier échange" })])));
    const res = await envoyerUnMessage({ ...base(store), conversationId: "c-new", texte: "Ma première phrase" });

    expect(res).toMatchObject({ termine: true, titre: "Premier échange", erreur: null });
    expect(store.actions.filter((a) => a.type === "reinitialiser")).toHaveLength(1);
    expect(store.state.conversationId).toBe("c-new");
    expect(store.state.messages.map((m) => m.role)).toEqual(["UTILISATEUR", "ASSISTANT"]);
    expect(texteDuMessage(dernier(store.state))).toBe("Bonjour");
    expect(store.state.dernierEnvoi).toBe("Ma première phrase");
  });
});
