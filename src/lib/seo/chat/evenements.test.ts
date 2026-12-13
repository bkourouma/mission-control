import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { errorEvent, sseResponse } from "@/lib/seo/writing/sse-response";
import {
  CHAT_EVENT_TYPES,
  ChatEventParser,
  decoderBloc,
  decoderEvenement,
  emettreEvenement,
  encoderEvenement,
  type ChatEvent,
} from "./evenements";

vi.mock("@/lib/db", () => ({ prisma: {} }));

const EXEMPLES: ChatEvent[] = [
  { type: "start" },
  { type: "message_start", messageId: "m1", conversationId: "c1", userMessageId: "u1" },
  { type: "message_start", messageId: "m1", conversationId: "c1", userMessageId: null },
  { type: "delta", text: "Bonjour é « » 😀" },
  { type: "tool_start", id: "t1", callId: "call_1", name: "lire_positions", label: "Lecture des positions", kind: "LECTURE" },
  { type: "tool_start", id: "t2", callId: "call_2", name: "lancer_audit", label: "Lancement d'un audit", kind: "ECRITURE" },
  { type: "tool_end", id: "t1", ok: true, summary: "12 mots-clés", errorCode: null },
  { type: "tool_end", id: "t2", ok: false, summary: "Refusé", errorCode: "PLAFOND" },
  { type: "confirmation", id: "t2", name: "lancer_audit", label: "Lancement d'un audit", summary: "Audit de example.com", estimatedCostUsd: 0.4, siteId: "s1" },
  { type: "confirmation", id: "t3", name: "x", label: "X", summary: "", estimatedCostUsd: null, siteId: null },
  { type: "done", messageId: "m1", status: "TERMINE", costUsd: 0.0123, inputTokens: 10, outputTokens: 20, title: null, awaitingConfirmation: false },
  { type: "done", messageId: "m1", status: "INTERROMPU", costUsd: 0, inputTokens: 0, outputTokens: 0, title: "Nouveau titre", awaitingConfirmation: true },
  { type: "error", error: "Plafond atteint.", status: 402 },
  { type: "error", error: "Échec.", status: 500, code: "ERREUR" },
];

describe("constantes", () => {
  it("liste les huit types exacts", () => {
    expect([...CHAT_EVENT_TYPES]).toEqual(["start", "message_start", "delta", "tool_start", "tool_end", "confirmation", "done", "error"]);
    for (const t of CHAT_EVENT_TYPES) expect(EXEMPLES.some((e) => e.type === t)).toBe(true);
  });
});

describe("encodage et décodage", () => {
  it.each(EXEMPLES.map((e, i) => [i, e] as const))("aller-retour de l'événement %i", (_i, event) => {
    const encode = encoderEvenement(event);
    expect(encode.startsWith("data: ")).toBe(true);
    expect(encode.endsWith("\n\n")).toBe(true);
    expect(encode.slice(0, -2)).not.toContain("\n");
    expect(decoderBloc(encode.slice(0, -2))).toEqual(event);
    expect(decoderEvenement(encode.slice(6).trim())).toEqual(event);
  });

  it("lève une erreur claire sur un événement invalide", () => {
    expect(() => encoderEvenement({ type: "delta", text: "" } as ChatEvent)).toThrow(/delta.*text/);
    expect(() => encoderEvenement({ type: "done", messageId: "m", status: "ERREUR" } as unknown as ChatEvent)).toThrow(/invalide/);
    expect(() => encoderEvenement({ type: "inconnu" } as unknown as ChatEvent)).toThrow(/inconnu/);
  });

  it("rejette les charges invalides sans exception", () => {
    expect(decoderEvenement("pas du json")).toBeNull();
    expect(decoderEvenement("[1]")).toBeNull();
    expect(decoderEvenement("null")).toBeNull();
    expect(decoderEvenement(JSON.stringify({ type: "delta", text: "" }))).toBeNull();
    expect(decoderEvenement(JSON.stringify({ type: "delta" }))).toBeNull();
    expect(decoderEvenement(JSON.stringify({ type: "tool_start", id: "a", callId: "b", name: "n", label: "l", kind: "AUTRE" }))).toBeNull();
    expect(decoderEvenement(JSON.stringify({ type: "done", messageId: "m", status: "ERREUR", costUsd: 0, inputTokens: 0, outputTokens: 0, title: null, awaitingConfirmation: false }))).toBeNull();
  });

  it("ignore les événements de type inconnu et les champs inconnus", () => {
    expect(decoderEvenement(JSON.stringify({ type: "futur", x: 1 }))).toBeNull();
    expect(decoderEvenement(JSON.stringify({ type: "delta", text: "a", extra: true }))).toEqual({ type: "delta", text: "a" });
  });

  it("décode un `error` produit par errorEvent du transport", () => {
    const brut = errorEvent(new HttpError(402, "Plafond mensuel atteint."));
    expect(decoderEvenement(JSON.stringify(brut))).toEqual({ type: "error", error: "Plafond mensuel atteint.", status: 402 });
  });

  it("décode les blocs réels du transport sseResponse", async () => {
    const reponse = sseResponse({
      async run(ctx) {
        emettreEvenement(ctx, { type: "delta", text: "ok" });
        throw new HttpError(503, "IA non configurée.");
      },
    });
    const texte = await reponse.text();
    const parser = new ChatEventParser();
    expect([...parser.push(texte), ...parser.flush()]).toEqual([
      { type: "start" },
      { type: "delta", text: "ok" },
      { type: "error", error: "IA non configurée.", status: 503 },
    ]);
  });

  it("décodeBloc ignore les commentaires et les blocs sans données", () => {
    expect(decoderBloc(": ping")).toBeNull();
    expect(decoderBloc("")).toBeNull();
    expect(decoderBloc(`: ping\ndata: ${JSON.stringify({ type: "start" })}`)).toEqual({ type: "start" });
  });
});

describe("ChatEventParser", () => {
  const flux = [": ping\n\n", ...EXEMPLES.map(encoderEvenement), ": ping\n\n"].join("");

  it("lit tous les événements quel que soit le découpage en morceaux", () => {
    for (const taille of [1, 2, 3, 7, 50, flux.length]) {
      const parser = new ChatEventParser();
      const lus: ChatEvent[] = [];
      for (let i = 0; i < flux.length; i += taille) lus.push(...parser.push(flux.slice(i, i + taille)));
      lus.push(...parser.flush());
      expect(lus, `taille ${taille}`).toEqual(EXEMPLES);
    }
  });

  it("gère un \\r\\n coupé entre deux morceaux", () => {
    const crlf = flux.replace(/\n/g, "\r\n");
    for (const taille of [1, 5, 13]) {
      const parser = new ChatEventParser();
      const lus: ChatEvent[] = [];
      for (let i = 0; i < crlf.length; i += taille) lus.push(...parser.push(crlf.slice(i, i + taille)));
      lus.push(...parser.flush());
      expect(lus, `taille ${taille}`).toEqual(EXEMPLES);
    }
    const parser = new ChatEventParser();
    const bloc = encoderEvenement({ type: "delta", text: "a" }).replace(/\n/g, "\r\n");
    expect(parser.push(bloc.slice(0, -1))).toEqual([]);
    expect(parser.push(bloc.slice(-1))).toEqual([{ type: "delta", text: "a" }]);
  });

  it("ignore un commentaire `: ping` et les événements inconnus", () => {
    const parser = new ChatEventParser();
    expect(parser.push(": ping\n\n")).toEqual([]);
    expect(parser.push(`data: ${JSON.stringify({ type: "futur" })}\n\n`)).toEqual([]);
    expect(parser.push("data: pas du json\n\n")).toEqual([]);
    expect(parser.flush()).toEqual([]);
  });

  it("flush décode le dernier bloc non terminé", () => {
    const parser = new ChatEventParser();
    expect(parser.push(`data: ${JSON.stringify({ type: "delta", text: "fin" })}`)).toEqual([]);
    expect(parser.flush()).toEqual([{ type: "delta", text: "fin" }]);
    expect(parser.flush()).toEqual([]);
  });
});

describe("emettreEvenement", () => {
  it("valide puis appelle ctx.emit", () => {
    const emit = vi.fn();
    const event: ChatEvent = { type: "delta", text: "a" };
    emettreEvenement({ emit }, event);
    expect(emit).toHaveBeenCalledExactlyOnceWith({ type: "delta", text: "a" });
  });

  it("n'émet rien et lève une erreur sur un événement invalide", () => {
    const emit = vi.fn();
    expect(() => emettreEvenement({ emit }, { type: "delta", text: "" })).toThrow(/invalide/);
    expect(emit).not.toHaveBeenCalled();
  });
});
