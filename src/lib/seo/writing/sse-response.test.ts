import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { AiError } from "@/lib/seo/ai/errors";
import type { AiStreamResult, AiTextStream } from "@/lib/seo/ai/types";
import { pumpAiStream, sseResponse, type SseContext, type SseEvent } from "./sse-response";

vi.mock("@/lib/db", () => ({ prisma: {} }));

function parseEvents(body: string): SseEvent[] {
  return body
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.startsWith("data: "))
    .map((block) => JSON.parse(block.slice(6)) as SseEvent);
}

const RESULT: AiStreamResult = {
  text: "ab",
  usage: { inputTokens: 1, outputTokens: 2, cachedTokens: 0, costUsd: 0.01, costSource: "reported" },
  model: "m",
  truncated: false,
};

function streamOf(chunks: string[], fail?: unknown): AiTextStream {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
      if (fail) throw fail;
    },
    async result() {
      return RESULT;
    },
  };
}

describe("sseResponse", () => {
  it("envoie start, les événements de run, puis ferme le flux", async () => {
    const res = sseResponse({
      run: async (ctx) => {
        ctx.emit({ type: "delta", text: "Bonjour" });
        ctx.emit({ type: "done", html: "<p>Bonjour</p>" });
      },
    });
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const events = parseEvents(await res.text());
    expect(events).toEqual([{ type: "start" }, { type: "delta", text: "Bonjour" }, { type: "done", html: "<p>Bonjour</p>" }]);
  });

  it("une HttpError en cours de flux devient un événement error avec son statut", async () => {
    const res = sseResponse({
      run: async () => {
        throw new HttpError(409, "Générez d'abord le brief.");
      },
    });
    const events = parseEvents(await res.text());
    expect(events).toEqual([{ type: "start" }, { type: "error", error: "Générez d'abord le brief.", status: 409 }]);
  });

  it("une erreur inconnue donne un message générique sans détail", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = sseResponse({
      run: async () => {
        throw new Error("secret interne sk-or-abc");
      },
    });
    const body = await res.text();
    spy.mockRestore();
    expect(parseEvents(body)[1]).toEqual({ type: "error", error: "Erreur interne du serveur.", status: 500 });
    expect(body).not.toContain("sk-or-abc");
  });

  it("une erreur du client IA est traduite avec son statut HTTP", async () => {
    const res = sseResponse({
      run: async () => {
        throw new AiError("cap_reached", "Plafond mensuel atteint.");
      },
    });
    expect(parseEvents(await res.text())[1]).toEqual({ type: "error", error: "Plafond mensuel atteint.", status: 402 });
  });

  it("l'annulation du signal de la requête annule le signal transmis à run", async () => {
    const request = new AbortController();
    let seenBefore: boolean | undefined;
    let abortedAfter = false;
    const res = sseResponse({
      signal: request.signal,
      run: async (ctx) => {
        seenBefore = ctx.signal.aborted;
        await new Promise<void>((resolve) => ctx.signal.addEventListener("abort", () => resolve(), { once: true }));
        abortedAfter = ctx.signal.aborted;
      },
    });
    const pending = res.text();
    await new Promise((r) => setTimeout(r, 10));
    request.abort();
    await pending;
    expect(seenBefore).toBe(false);
    expect(abortedAfter).toBe(true);
  });

  it("un signal déjà annulé annule aussitôt le signal de run", async () => {
    const request = new AbortController();
    request.abort();
    let aborted = false;
    const res = sseResponse({
      signal: request.signal,
      run: async (ctx) => {
        aborted = ctx.signal.aborted;
      },
    });
    await res.text();
    expect(aborted).toBe(true);
  });

  it("la fermeture du flux par le client (cancel) annule le signal", async () => {
    let signal: AbortSignal | undefined;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const res = sseResponse({
      run: async (ctx) => {
        signal = ctx.signal;
        await gate;
        ctx.emit({ type: "delta", text: "tard" });
      },
    });
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('"type":"start"');
    expect(signal?.aborted).toBe(false);
    await reader.cancel();
    expect(signal?.aborted).toBe(true);
    release();
    await new Promise((r) => setTimeout(r, 10));
  });

  it("envoie des commentaires ping pour garder la connexion ouverte", async () => {
    const res = sseResponse({
      heartbeatMs: 5,
      run: async () => {
        await new Promise((r) => setTimeout(r, 40));
      },
    });
    expect(await res.text()).toContain(": ping\n\n");
  });
});

describe("pumpAiStream", () => {
  function makeCtx(signal = new AbortController().signal) {
    const events: SseEvent[] = [];
    const ctx: SseContext = { emit: (e) => events.push(e), signal };
    return { ctx, events };
  }

  it("flux complet : un delta par fragment, texte et bilan rendus", async () => {
    const { ctx, events } = makeCtx();
    const out = await pumpAiStream(streamOf(["a", "b"]), ctx);
    expect(events).toEqual([
      { type: "delta", text: "a" },
      { type: "delta", text: "b" },
    ]);
    expect(out).toEqual({ text: "ab", result: RESULT, aborted: false, error: null });
  });

  it("annulation (AiError aborted) : texte partiel, aborted vrai, pas d'erreur", async () => {
    const { ctx } = makeCtx();
    const out = await pumpAiStream(streamOf(["a"], new AiError("aborted", "Annulé.")), ctx);
    expect(out).toEqual({ text: "a", result: null, aborted: true, error: null });
  });

  it("signal annulé : toute erreur est traitée comme une annulation", async () => {
    const controller = new AbortController();
    controller.abort();
    const { ctx } = makeCtx(controller.signal);
    const out = await pumpAiStream(streamOf(["a"], new Error("coupé")), ctx);
    expect(out.aborted).toBe(true);
    expect(out.error).toBeNull();
    expect(out.text).toBe("a");
  });

  it("erreur au milieu du flux : texte reçu conservé et erreur rendue sans lever", async () => {
    const { ctx, events } = makeCtx();
    const boom = new AiError("network", "Réseau coupé.");
    const out = await pumpAiStream(streamOf(["a", "b"], boom), ctx);
    expect(out.text).toBe("ab");
    expect(out.aborted).toBe(false);
    expect(out.result).toBeNull();
    expect(out.error).toBe(boom);
    expect(events).toHaveLength(2);
  });
});
