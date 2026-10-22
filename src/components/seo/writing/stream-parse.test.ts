import { describe, expect, it } from "vitest";
import {
  SseParser,
  extractFragment,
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

  it("extrait le fragment d'un JSON ou d'un texte brut", () => {
    expect(extractFragment('{"text":"Bonjour"}')).toBe("Bonjour");
    expect(extractFragment('{"delta":"là"}')).toBe("là");
    expect(extractFragment('{"content":"x"}')).toBe("x");
    expect(extractFragment('{"usage":3}')).toBe("");
    expect(extractFragment("{pas du json")).toBe("{pas du json");
    expect(extractFragment("texte brut")).toBe("texte brut");
  });

  it("interprète fragment, fin, erreur et événements ignorés", () => {
    expect(interpretSseBlock('data: {"text":"a"}')).toEqual({ kind: "fragment", text: "a" });
    expect(interpretSseBlock("data: [DONE]")).toEqual({ kind: "done" });
    expect(interpretSseBlock(": ping")).toEqual({ kind: "ignore" });
    expect(interpretSseBlock('event: error\ndata: {"error":"Plafond atteint"}')).toEqual({ kind: "error", message: "Plafond atteint" });
    expect(interpretSseBlock("event: error\ndata: Panne")).toEqual({ kind: "error", message: "Panne" });
    expect(interpretSseBlock("event: error")).toEqual({ kind: "error", message: "Le flux a été interrompu par le serveur." });
  });

  it("recolle les événements coupés entre deux paquets, avec \r\n", () => {
    const parser = new SseParser();
    expect(parser.push("data: Bon")).toEqual([]);
    expect(parser.push("jour\r")).toEqual([]);
    expect(parser.push("\n\r\ndata: suite\r\n\r\n")).toEqual([
      { kind: "fragment", text: "Bonjour" },
      { kind: "fragment", text: "suite" },
    ]);
  });

  it("interprète le dernier événement non terminé à la fin du flux", () => {
    const parser = new SseParser();
    parser.push("data: fin");
    expect(parser.flush()).toEqual([{ kind: "fragment", text: "fin" }]);
    expect(parser.flush()).toEqual([]);
  });
});

describe("readTextStream", () => {
  it("lit un flux SSE : JSON, brut, commentaires et [DONE]", async () => {
    const response = responseFromChunks(
      [': ok\n\ndata: {"text":"Bon"}\n\n', 'data: {"delta":"jour"}\n\ndata: brut\n\n', "data: [DONE]\n\ndata: ignoré\n\n"],
      "text/event-stream; charset=utf-8",
    );
    expect(await collect(readTextStream(response))).toEqual(["Bon", "jour", "brut"]);
  });

  it("gère un événement coupé en plein milieu et un octet multi-octets coupé", async () => {
    const bytes = encoder.encode('data: {"text":"é"}\n\n');
    const cut = bytes.indexOf(0xc3) + 1; // coupe entre les deux octets de « é »
    const response = responseFromChunks([bytes.slice(0, cut), bytes.slice(cut)], "text/event-stream");
    expect(await collect(readTextStream(response))).toEqual(["é"]);
  });

  it("lève l'erreur annoncée par le serveur après les fragments reçus", async () => {
    const response = responseFromChunks(['data: {"text":"a"}\n\n', "event: error\ndata: Service indisponible\n\n"], "text/event-stream");
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const part of readTextStream(response)) seen.push(part);
      })(),
    ).rejects.toThrow("Service indisponible");
    expect(seen).toEqual(["a"]);
  });

  it("lit un corps de texte brut en fragments, avec un caractère multi-octets coupé", async () => {
    const bytes = encoder.encode("Été à Paris");
    const response = responseFromChunks([bytes.slice(0, 1), bytes.slice(1, 5), bytes.slice(5)], "text/plain; charset=utf-8");
    const parts = await collect(readTextStream(response));
    expect(parts.join("")).toBe("Été à Paris");
    expect(parts.every((p) => !p.includes("\ufffd"))).toBe(true);
  });

  it("lit le texte brut quand le type de contenu est absent", async () => {
    const response = new Response("<p>Bonjour</p>");
    expect((await collect(readTextStream(response))).join("")).toBe("<p>Bonjour</p>");
  });

  it("se termine sans erreur quand le signal est déjà annulé", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await collect(readTextStream(responseFromChunks(["a"], "text/plain"), controller.signal))).toEqual([]);
  });

  it("se termine sans erreur quand le signal est annulé en cours de lecture", async () => {
    let push: (text: string) => void = () => undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (text) => controller.enqueue(encoder.encode(text));
      },
    });
    const controller = new AbortController();
    const response = new Response(stream, { headers: { "content-type": "text/plain" } });
    const seen: string[] = [];
    const done = (async () => {
      for await (const part of readTextStream(response, controller.signal)) {
        seen.push(part);
        controller.abort();
      }
    })();
    push("un");
    await done;
    expect(seen).toEqual(["un"]);
  });

  it("l'annulation interrompt une lecture en attente", async () => {
    const stream = new ReadableStream<Uint8Array>({ start() {} });
    const controller = new AbortController();
    const response = new Response(stream, { headers: { "content-type": "text/event-stream" } });
    const done = collect(readTextStream(response, controller.signal));
    setTimeout(() => controller.abort(), 10);
    expect(await done).toEqual([]);
  });
});
