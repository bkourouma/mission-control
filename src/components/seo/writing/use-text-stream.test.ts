import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { consumeStream, INITIAL_TEXT_STREAM_STATE, textStreamReducer, type TextStreamAction, type TextStreamState } from "./use-text-stream";

function reduce(actions: TextStreamAction[], from: TextStreamState = INITIAL_TEXT_STREAM_STATE): TextStreamState {
  return actions.reduce(textStreamReducer, from);
}

async function* fromList(chunks: string[]): AsyncGenerator<string> {
  for (const c of chunks) yield c;
}

describe("textStreamReducer", () => {
  it("cumule les fragments puis termine", () => {
    const s = reduce([{ type: "start" }, { type: "chunk", text: "Bon" }, { type: "chunk", text: "jour" }, { type: "finish" }]);
    expect(s).toEqual({ phase: "done", text: "Bonjour", error: null });
  });
  it("l'arrêt manuel conserve le texte reçu", () => {
    const s = reduce([{ type: "start" }, { type: "chunk", text: "Début" }, { type: "stop" }]);
    expect(s.phase).toBe("stopped");
    expect(s.text).toBe("Début");
  });
  it("erreur avant tout fragment", () => {
    const err = new ApiError(402, "Plafond");
    const s = reduce([{ type: "start" }, { type: "fail", error: err }]);
    expect(s.phase).toBe("error");
    expect(s.text).toBe("");
    expect(s.error).toBe(err);
  });
  it("erreur après des fragments : le texte est gardé", () => {
    const s = reduce([{ type: "start" }, { type: "chunk", text: "Abc" }, { type: "fail", error: new Error("coupure") }]);
    expect(s.phase).toBe("error");
    expect(s.text).toBe("Abc");
  });
  it("une annulation n'est jamais une erreur", () => {
    const s = reduce([{ type: "start" }, { type: "chunk", text: "Abc" }, { type: "fail", error: new DOMException("x", "AbortError") }]);
    expect(s.phase).toBe("stopped");
    expect(s.text).toBe("Abc");
  });
  it("un deuxième start pendant un flux est ignoré", () => {
    const mid = reduce([{ type: "start" }, { type: "chunk", text: "Abc" }]);
    expect(textStreamReducer(mid, { type: "start" })).toBe(mid);
  });
  it("un nouveau start après la fin repart de zéro", () => {
    const s = reduce([{ type: "start" }, { type: "chunk", text: "Abc" }, { type: "finish" }, { type: "start" }]);
    expect(s).toEqual({ phase: "streaming", text: "", error: null });
  });
  it("ignore les fragments tardifs hors flux", () => {
    const stopped = reduce([{ type: "start" }, { type: "chunk", text: "A" }, { type: "stop" }]);
    expect(textStreamReducer(stopped, { type: "chunk", text: "B" })).toBe(stopped);
    expect(textStreamReducer(stopped, { type: "finish" })).toBe(stopped);
    expect(textStreamReducer(INITIAL_TEXT_STREAM_STATE, { type: "chunk", text: "B" })).toBe(INITIAL_TEXT_STREAM_STATE);
  });
  it("reset revient à l'état initial", () => {
    expect(reduce([{ type: "start" }, { type: "chunk", text: "A" }, { type: "reset" }])).toEqual(INITIAL_TEXT_STREAM_STATE);
  });
});

describe("consumeStream", () => {
  async function collect(source: AsyncIterable<string>, signal: AbortSignal): Promise<TextStreamAction[]> {
    const actions: TextStreamAction[] = [];
    await consumeStream(source, signal, (a) => actions.push(a));
    return actions;
  }

  it("transmet les fragments puis finish", async () => {
    const actions = await collect(fromList(["a", "b"]), new AbortController().signal);
    expect(actions).toEqual([{ type: "chunk", text: "a" }, { type: "chunk", text: "b" }, { type: "finish" }]);
  });
  it("flux vide : finish seul", async () => {
    expect(await collect(fromList([]), new AbortController().signal)).toEqual([{ type: "finish" }]);
  });
  it("erreur du flux : fail avec l'erreur", async () => {
    const err = new ApiError(503, "Non configurée");
    async function* broken(): AsyncGenerator<string> {
      yield "a";
      throw err;
    }
    const actions = await collect(broken(), new AbortController().signal);
    expect(actions).toEqual([{ type: "chunk", text: "a" }, { type: "fail", error: err }]);
  });
  it("erreur d'annulation levée par le flux : arrêt, pas d'erreur", async () => {
    async function* aborting(): AsyncGenerator<string> {
      yield "a";
      throw new DOMException("annulé", "AbortError");
    }
    const actions = await collect(aborting(), new AbortController().signal);
    expect(actions.at(-1)).toEqual({ type: "stop" });
  });
  it("signal annulé en cours de route : plus de fragment, fin = arrêt", async () => {
    const controller = new AbortController();
    async function* slow(): AsyncGenerator<string> {
      yield "a";
      controller.abort();
      yield "b";
      yield "c";
    }
    const actions = await collect(slow(), controller.signal);
    expect(actions).toEqual([{ type: "chunk", text: "a" }, { type: "stop" }]);
  });
  it("signal déjà annulé : aucun fragment", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await collect(fromList(["a"]), controller.signal)).toEqual([{ type: "stop" }]);
  });
  it("dans le réducteur, le texte reçu avant l'erreur est gardé", async () => {
    async function* broken(): AsyncGenerator<string> {
      yield "Bon";
      yield "jour";
      throw new Error("coupure");
    }
    let state: TextStreamState = textStreamReducer(INITIAL_TEXT_STREAM_STATE, { type: "start" });
    await consumeStream(broken(), new AbortController().signal, (a) => {
      state = textStreamReducer(state, a);
    });
    expect(state.phase).toBe("error");
    expect(state.text).toBe("Bonjour");
  });
});
