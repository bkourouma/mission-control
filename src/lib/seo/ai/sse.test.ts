import { describe, expect, it } from "vitest";
import { parseSse } from "./sse";

function streamOf(parts: Array<string | Uint8Array>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(typeof p === "string" ? enc.encode(p) : p);
      controller.close();
    },
  });
}

async function collect(body: ReadableStream<Uint8Array>): Promise<string[]> {
  const out: string[] = [];
  for await (const d of parseSse(body)) out.push(d);
  return out;
}

describe("parseSse", () => {
  it("renvoie les lignes data et ignore commentaires et lignes vides", async () => {
    const body = streamOf([": OPENROUTER PROCESSING\n\n", 'data: {"a":1}\n\n', ": OPENROUTER PROCESSING\n\n", 'data: {"b":2}\n\n']);
    expect(await collect(body)).toEqual(['{"a":1}', '{"b":2}']);
  });

  it("gère les fragments coupés au milieu d'une ligne", async () => {
    expect(await collect(streamOf(["da", 'ta: {"a"', ":1}\n", "\ndata: x", "yz\n\n"]))).toEqual(['{"a":1}', "xyz"]);
  });

  it("gère un caractère UTF-8 multi-octets coupé", async () => {
    const bytes = new TextEncoder().encode("data: é€\n\n");
    const cut = 7; // au milieu du « é »
    expect(await collect(streamOf([bytes.slice(0, cut), bytes.slice(cut)]))).toEqual(["é€"]);
  });

  it("gère les fins de ligne CRLF, même coupées", async () => {
    expect(await collect(streamOf(["data: un\r", "\n\r\ndata: deux\r\n\r\n"]))).toEqual(["un", "deux"]);
  });

  it("s'arrête sur [DONE]", async () => {
    expect(await collect(streamOf(["data: a\n\ndata: [DONE]\n\ndata: b\n\n"]))).toEqual(["a"]);
  });

  it("renvoie la dernière ligne sans saut de ligne final", async () => {
    expect(await collect(streamOf(["data: fin"]))).toEqual(["fin"]);
  });
});
