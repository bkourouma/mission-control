// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/navigate", () => ({ hardNavigate: vi.fn() }));

import { ApiError } from "@/lib/api-client";
import { hardNavigate } from "@/lib/navigate";
import type { ChatEvent } from "@/lib/seo/chat/evenements";
import {
  CHAT_API_BASE,
  confirmerAppel,
  createChatConversation,
  deleteChatConversation,
  envoyerMessage,
  fetchChatConversation,
  fetchChatConversations,
  fetchChatEtat,
  FluxCoupeError,
  lireFluxChat,
  patchChatConversation,
  refuserAppel,
  saveChatPlafond,
  urlConfirmer,
  urlConversation,
  urlConversations,
  urlMessages,
  urlRefuser,
} from "./chat-api";
import { LIBELLES } from "./chat-libelles";

const enc = new TextEncoder();
const ev = (o: Record<string, unknown>) => `data: ${JSON.stringify(o)}\n\n`;
const START = ev({ type: "start" });
const MSG = ev({ type: "message_start", messageId: "m1", conversationId: "c1", userMessageId: "u1" });
const DELTA = ev({ type: "delta", text: "Bonjour" });
const DONE = ev({ type: "done", messageId: "m1", status: "TERMINE", costUsd: 0.01, inputTokens: 1, outputTokens: 2, title: null, awaitingConfirmation: false });
const ERR = ev({ type: "error", error: "Panne", status: 500 });

function sse(chunks: string[], opts: { fermer?: boolean } = {}): Response {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      if (opts.fermer !== false) c.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function collecter(it: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(hardNavigate).mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("URL", () => {
  it("construit les adresses", () => {
    expect(CHAT_API_BASE).toBe("/api/seo/superviseur/chat");
    expect(urlConversations()).toBe(`${CHAT_API_BASE}/conversations?archivees=0`);
    expect(urlConversations({ archivees: true, siteId: "s 1" })).toBe(`${CHAT_API_BASE}/conversations?archivees=1&siteId=s+1`);
    expect(urlConversation("a/b")).toBe(`${CHAT_API_BASE}/conversations/a%2Fb`);
    expect(urlMessages("c1")).toBe(`${CHAT_API_BASE}/conversations/c1/messages`);
    expect(urlConfirmer("c1", "x y")).toBe(`${CHAT_API_BASE}/conversations/c1/appels/x%20y/confirmer`);
    expect(urlRefuser("c1", "a1")).toBe(`${CHAT_API_BASE}/conversations/c1/appels/a1/refuser`);
  });
});

describe("appels JSON", () => {
  it("etat et plafond", async () => {
    const etat = { configure: true, modele: "m", depenseMoisUsd: 1, plafondUsd: 10, plafondAtteint: false };
    fetchMock.mockResolvedValueOnce(json(200, etat)).mockResolvedValueOnce(json(200, etat));
    expect(await fetchChatEtat()).toEqual(etat);
    expect(fetchMock.mock.calls[0][0]).toBe(`${CHAT_API_BASE}/etat`);
    await saveChatPlafond(null);
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe(`${CHAT_API_BASE}/etat`);
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(JSON.stringify({ plafondUsd: null }));
  });

  it("conversations", async () => {
    const conv = { id: "c1" };
    fetchMock
      .mockResolvedValueOnce(json(200, { conversations: [conv] }))
      .mockResolvedValueOnce(json(201, { conversation: conv }))
      .mockResolvedValueOnce(json(200, { conversation: conv, messages: [] }))
      .mockResolvedValueOnce(json(200, { conversation: conv }))
      .mockResolvedValueOnce(json(200, { ok: true }));
    expect(await fetchChatConversations({ siteId: "s1" })).toEqual([conv]);
    expect(fetchMock.mock.calls[0][0]).toBe(`${CHAT_API_BASE}/conversations?archivees=0&siteId=s1`);
    expect(await createChatConversation({ titre: "T", siteId: null })).toEqual(conv);
    expect(fetchMock.mock.calls[1][1].method).toBe("POST");
    expect(fetchMock.mock.calls[1][1].body).toBe(JSON.stringify({ titre: "T", siteId: null }));
    expect((await fetchChatConversation("c1")).messages).toEqual([]);
    expect(await patchChatConversation("c1", { archivee: true })).toEqual(conv);
    expect(fetchMock.mock.calls[3][1].method).toBe("PATCH");
    expect(await deleteChatConversation("c1")).toEqual({ ok: true });
    expect(fetchMock.mock.calls[4][1].method).toBe("DELETE");
  });
});

describe("ouverture des flux", () => {
  it("envoyerMessage : requête POST avec corps JSON", async () => {
    fetchMock.mockResolvedValueOnce(sse([START, DONE]));
    const signal = new AbortController().signal;
    const flux = await envoyerMessage("c/1", "Salut", signal);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${CHAT_API_BASE}/conversations/c%2F1/messages`);
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toEqual({ Accept: "text/event-stream", "Content-Type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ contenu: "Salut" }));
    expect(init.signal).toBe(signal);
    expect((await collecter(flux)).map((e) => e.type)).toEqual(["start", "done"]);
  });

  it.each([
    ["confirmer", confirmerAppel, "confirmer"],
    ["refuser", refuserAppel, "refuser"],
  ] as const)("%s : sans corps ni Content-Type", async (_n, fn, fin) => {
    fetchMock.mockResolvedValueOnce(sse([DONE]));
    await fn("c1", "a1");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${CHAT_API_BASE}/conversations/c1/appels/a1/${fin}`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ Accept: "text/event-stream" });
    expect(init.body).toBeUndefined();
  });

  it.each([
    [400, "bad_request", "Corps invalide"],
    [402, "budget", "Plafond"],
    [404, "not_found", "Introuvable"],
    [409, "busy", "Déjà en cours"],
    [410, "expired", "Expiré"],
    [503, "not_configured", "IA absente"],
  ])("réponse %i avant flux : ApiError", async (status, code, message) => {
    fetchMock.mockResolvedValueOnce(json(status, { error: message, code }));
    const err = await envoyerMessage("c1", "x").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(status);
    expect(err.errorCode).toBe(code);
    expect(err.message).toBe(message);
    expect(err.body).toEqual({ error: message, code });
  });

  it("message par défaut si le corps n'est pas JSON", async () => {
    fetchMock.mockResolvedValueOnce(new Response("oups", { status: 502 }));
    const err = await confirmerAppel("c1", "a1").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toBe("Erreur 502");
    expect(err.errorCode).toBeUndefined();
  });

  it("401 : redirection vers la connexion puis ApiError", async () => {
    vi.stubGlobal("window", { location: { pathname: "/seo/superviseur", search: "?a=1" } });
    fetchMock.mockResolvedValueOnce(json(401, { error: "Non connecté" }));
    const err = await envoyerMessage("c1", "x").catch((e) => e);
    expect(err.status).toBe(401);
    expect(hardNavigate).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/seo/superviseur?a=1")}`);
  });

  it("fetch qui échoue : l'erreur se propage telle quelle", async () => {
    const boom = new TypeError("Failed to fetch");
    fetchMock.mockRejectedValueOnce(boom);
    await expect(envoyerMessage("c1", "x")).rejects.toBe(boom);
    const abort = new DOMException("Aborted", "AbortError");
    fetchMock.mockRejectedValueOnce(abort);
    await expect(envoyerMessage("c1", "x")).rejects.toBe(abort);
  });
});

describe("lireFluxChat", () => {
  it("rend tous les événements dans l'ordre, malgré morceaux coupés, ping et \\r\\n", async () => {
    const complet = (START + ": ping\n\n" + MSG + DELTA + DONE).replace(/\n/g, "\r\n");
    const coupe = Math.floor(complet.length / 3);
    const milieu = DELTA.length; // coupure au milieu d'un événement
    const res = sse([complet.slice(0, coupe), complet.slice(coupe, coupe + milieu), complet.slice(coupe + milieu)]);
    const evts = await collecter(lireFluxChat(res));
    expect(evts.map((e) => e.type)).toEqual(["start", "message_start", "delta", "done"]);
    expect(evts[2]).toMatchObject({ text: "Bonjour" });
  });

  it("se termine après done, même si le corps continue", async () => {
    const res = sse([START, DONE, DELTA], { fermer: false });
    const evts = await collecter(lireFluxChat(res));
    expect(evts.map((e) => e.type)).toEqual(["start", "done"]);
  });

  it("se termine après error", async () => {
    const res = sse([START, DELTA, ERR, DELTA], { fermer: false });
    const evts = await collecter(lireFluxChat(res));
    expect(evts.map((e) => e.type)).toEqual(["start", "delta", "error"]);
    expect(evts[2]).toMatchObject({ status: 500 });
  });

  it("coupure sans done : FluxCoupeError après les événements reçus", async () => {
    const res = sse([START, DELTA]);
    const recus: string[] = [];
    let err: unknown;
    try {
      for await (const e of lireFluxChat(res)) recus.push(e.type);
    } catch (e) {
      err = e;
    }
    expect(recus).toEqual(["start", "delta"]);
    expect(err).toBeInstanceOf(FluxCoupeError);
    expect((err as Error).message).toBe(LIBELLES.coupure);
  });

  it("dernier événement sans ligne vide final : décodé à la fermeture", async () => {
    const res = sse([START, DONE.trimEnd()]);
    expect((await collecter(lireFluxChat(res))).map((e) => e.type)).toEqual(["start", "done"]);
  });

  it("erreur de lecture réseau : FluxCoupeError", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(START));
      },
      pull() {
        throw new TypeError("network error");
      },
    });
    await expect(collecter(lireFluxChat(new Response(body)))).rejects.toBeInstanceOf(FluxCoupeError);
  });

  it("réponse sans corps : FluxCoupeError", async () => {
    await expect(collecter(lireFluxChat(new Response(null, { status: 200 })))).rejects.toBeInstanceOf(FluxCoupeError);
  });

  it("annulation par signal : fin silencieuse et lecteur annulé", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(START));
      },
      cancel,
    });
    const ctrl = new AbortController();
    const recus: string[] = [];
    for await (const e of lireFluxChat(new Response(body), ctrl.signal)) {
      recus.push(e.type);
      ctrl.abort();
    }
    expect(recus).toEqual(["start"]);
    expect(cancel).toHaveBeenCalled();
  });

  it("annulation pendant une lecture en attente : fin sans erreur", async () => {
    const body = new ReadableStream<Uint8Array>({ start() {} });
    const ctrl = new AbortController();
    const p = collecter(lireFluxChat(new Response(body), ctrl.signal));
    setTimeout(() => ctrl.abort(), 5);
    expect(await p).toEqual([]);
  });
});
