import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import {
  STREAM_CUT_ERROR,
  SseParser,
  interpretSseBlock,
  normalizeNewlines,
  parseSseBlock,
  readTextStream,
  splitSseBlocks,
} from "./stream-parse";

const encoder = new TextEncoder();

/** Réponse dont le corps est livré en paquets d'octets donnés. */
function responseFromChunks(chunks: (string | Uint8Array)[], contentType: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(typeof c === "string" ? encoder.encode(c) : c);
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": contentType } });
}

const sse = (events: unknown[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`);
const SSE = "text/event-stream; charset=utf-8";

async function collect(iterable: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const part of iterable) out.push(part);
  return out;
}

describe("analyse pure", () => {
  it("unifie les fins de ligne", () => {
    expect(normalizeNewlines("a\r\nb\rc\nd")).toBe("a\nb\nc\nd");
  });

  it("sépare les événements complets et garde le reste", () => {
    expect(splitSseBlocks("data: a\n\ndata: b\n\ndata: c")).toEqual({ blocks: ["data: a", "data: b"], rest: "data: c" });
    expect(splitSseBlocks("")).toEqual({ blocks: [], rest: "" });
  });

  it("lit les champs d'un événement, ignore les commentaires, réunit les data", () => {
    expect(parseSseBlock(": ping\nevent: error\ndata: un\ndata:deux")).toEqual({ event: "error", data: "un\ndeux" });
    expect(parseSseBlock(": seulement un commentaire")).toEqual({ event: null, data: null });
  });

  it("interprète start, delta, done et error du protocole", () => {
    expect(interpretSseBlock('data: {"type":"start"}')).toEqual({ kind: "ignore" });
    expect(interpretSseBlock('data: {"type":"delta","text":"Bon"}')).toEqual({ kind: "fragment", text: "Bon" });
    expect(interpretSseBlock('data: {"type":"delta","text":""}')).toEqual({ kind: "ignore" });
    expect(interpretSseBlock('data: {"type":"done","html":"<p>a</p>"}')).toEqual({ kind: "done", html: "<p>a</p>" });
    expect(interpretSseBlock('data: {"type":"done","usage":{}}')).toEqual({ kind: "done", html: null });
    expect(interpretSseBlock('data: {"type":"error","error":"Plafond atteint","status":402}')).toEqual({
      kind: "error",
      status: 402,
      message: "Plafond atteint",
    });
  });

  it("donne un statut 500 et un message par défaut à une erreur incomplète", () => {
    expect(interpretSseBlock('data: {"type":"error"}')).toMatchObject({ kind: "error", status: 500 });
    expect(interpretSseBlock('data: {"type":"error","error":"x","status":200}')).toMatchObject({ status: 500 });
  });

  it("ignore commentaires, types inconnus et données qui ne sont pas du JSON", () => {
    expect(interpretSseBlock(": ping")).toEqual({ kind: "ignore" });
    expect(interpretSseBlock('data: {"type":"autre"}')).toEqual({ kind: "ignore" });
    expect(interpretSseBlock("data: texte brut")).toEqual({ kind: "ignore" });
    expect(interpretSseBlock("data: [1,2]")).toEqual({ kind: "ignore" });
  });
});

describe("SseParser", () => {
  it("assemble un événement coupé en plusieurs morceaux", () => {
    const parser = new SseParser();
    expect(parser.push('data: {"type":"del')).toEqual([]);
    expect(parser.push('ta","text":"a"}\n')).toEqual([]);
    expect(parser.push("\n")).toEqual([{ kind: "fragment", text: "a" }]);
  });

  it("gère un retour chariot séparé de son saut de ligne", () => {
    const parser = new SseParser();
    const out = [...parser.push('data: {"type":"delta","text":"a"}\r\n\r'), ...parser.push("\n")];
    expect(out).toEqual([{ kind: "fragment", text: "a" }]);
  });

  it("interprète le dernier événement non terminé au flush", () => {
    const parser = new SseParser();
    parser.push('data: {"type":"done"}');
    expect(parser.flush()).toEqual([{ kind: "done", html: null }]);
    expect(parser.flush()).toEqual([]);
  });
});

describe("readTextStream : SSE", () => {
  it("rend les deltas et ignore start, ping et done", async () => {
    const res = responseFromChunks(
      [...sse([{ type: "start" }, { type: "delta", text: "<p>Bon" }]), ": ping\n\n", ...sse([{ type: "delta", text: "jour</p>" }, { type: "done" }])],
      SSE,
    );
    expect(await collect(readTextStream(res))).toEqual(["<p>Bon", "jour</p>"]);
  });

  it("recolle un événement et un caractère UTF-8 coupés entre deux paquets", async () => {
    const bytes = encoder.encode('data: {"type":"delta","text":"é"}\n\ndata: {"type":"done"}\n\n');
    const cut = bytes.indexOf(0xc3) + 1;
    const res = responseFromChunks([bytes.slice(0, cut), bytes.slice(cut)], SSE);
    expect(await collect(readTextStream(res))).toEqual(["é"]);
  });

  it("le html final de done complète les deltas quand il les prolonge", async () => {
    const res = responseFromChunks(sse([{ type: "delta", text: "<p>Bon" }, { type: "done", html: "<p>Bonjour</p>" }]), SSE);
    expect(await collect(readTextStream(res))).toEqual(["<p>Bon", "jour</p>"]);
  });

  it("le html final est rendu en entier quand aucun delta n'est arrivé", async () => {
    const res = responseFromChunks(sse([{ type: "done", html: "<p>Texte</p>" }]), SSE);
    expect(await collect(readTextStream(res))).toEqual(["<p>Texte</p>"]);
  });

  it("garde les deltas quand le html final est différent ou plus court", async () => {
    const different = responseFromChunks(sse([{ type: "delta", text: "<p>A **b**</p>" }, { type: "done", html: "<p>A <strong>b</strong></p>" }]), SSE);
    expect(await collect(readTextStream(different))).toEqual(["<p>A **b**</p>"]);
    const shorter = responseFromChunks(sse([{ type: "delta", text: "<p>Long</p>" }, { type: "done", html: "<p>L</p>" }]), SSE);
    expect(await collect(readTextStream(shorter))).toEqual(["<p>Long</p>"]);
  });

  it.each([402, 503, 500])("lève une ApiError(%i) pour un événement error, après les deltas déjà rendus", async (status) => {
    const res = responseFromChunks(sse([{ type: "start" }, { type: "delta", text: "début" }, { type: "error", error: "Service refusé.", status }]), SSE);
    const seen: string[] = [];
    const run = async () => {
      for await (const part of readTextStream(res)) seen.push(part);
    };
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, message: "Service refusé." });
    expect(seen).toEqual(["début"]);
  });

  it("un flux fermé sans done ni error est une coupure (502)", async () => {
    const res = responseFromChunks(sse([{ type: "start" }, { type: "delta", text: "début" }]), SSE);
    const seen: string[] = [];
    const run = async () => {
      for await (const part of readTextStream(res)) seen.push(part);
    };
    await expect(run()).rejects.toMatchObject({ status: 502, message: STREAM_CUT_ERROR });
    expect(seen).toEqual(["début"]);
  });

  it("une rupture de connexion en cours de lecture est une coupure (502)", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode(sse([{ type: "delta", text: "a" }])[0]));
        c.error(new TypeError("network error"));
      },
    });
    const res = new Response(stream, { headers: { "content-type": SSE } });
    await expect(collect(readTextStream(res))).rejects.toMatchObject({ status: 502 });
  });

  it("termine sans erreur quand le signal est déjà annulé", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await collect(readTextStream(responseFromChunks(sse([{ type: "delta", text: "a" }]), SSE), controller.signal))).toEqual([]);
  });

  it("termine sans erreur quand le signal est annulé pendant le flux (même sans done)", async () => {
    const controller = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder.encode(sse([{ type: "delta", text: "début" }])[0]));
      },
    });
    const res = new Response(stream, { headers: { "content-type": SSE } });
    const seen: string[] = [];
    for await (const part of readTextStream(res, controller.signal)) {
      seen.push(part);
      controller.abort();
    }
    expect(seen).toEqual(["début"]);
  });
});

describe("readTextStream : texte brut", () => {
  it("rend le corps fragment par fragment sans couper un caractère multi-octets", async () => {
    const bytes = encoder.encode("été");
    const res = responseFromChunks([bytes.slice(0, 1), bytes.slice(1)], "text/plain; charset=utf-8");
    expect((await collect(readTextStream(res))).join("")).toBe("été");
  });

  it("rend rien pour un corps vide", async () => {
    expect(await collect(readTextStream(new Response(null)))).toEqual([]);
  });
});

describe("readTextStream : HTML final", () => {
  it("onDone reçoit le html final nettoyé du serveur, une seule fois, après les deltas", async () => {
    const res = responseFromChunks(
      sse([{ type: "start" }, { type: "delta", text: "<p>Un <strong>texte" }, { type: "delta", text: "</strong></p>" }, { type: "done", html: "<p>Un <strong>texte</strong></p>" }]),
      SSE,
    );
    const finals: (string | null)[] = [];
    const parts = await collect(readTextStream(res, undefined, { onDone: (html) => finals.push(html) }));
    expect(parts.join("")).toBe("<p>Un <strong>texte</strong></p>");
    expect(finals).toEqual(["<p>Un <strong>texte</strong></p>"]);
  });

  it("onDone reçoit null quand done n'a pas de html, et n'est pas appelé sur une coupure", async () => {
    const finals: (string | null)[] = [];
    await collect(readTextStream(responseFromChunks(sse([{ type: "delta", text: "a" }, { type: "done" }]), SSE), undefined, { onDone: (h) => finals.push(h) }));
    expect(finals).toEqual([null]);
    const cut = responseFromChunks(sse([{ type: "delta", text: "a" }]), SSE);
    await expect(collect(readTextStream(cut, undefined, { onDone: (h) => finals.push(h) }))).rejects.toBeInstanceOf(ApiError);
    expect(finals).toEqual([null]);
  });
});
