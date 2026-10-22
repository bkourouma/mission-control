import { describe, expect, it } from "vitest";
import { CostChangedError } from "./api-errors";
import type { KeywordQuote } from "./api-types";
import {
  askQuotedRun,
  executeQuotedRun,
  isFreeQuote,
  quotedRunReducer,
  type QuotedFlowDeps,
  type QuotedRunAction,
  type QuotedRunState,
} from "./use-quoted-run";

const quote = (over: Partial<KeywordQuote> = {}): KeywordQuote => ({
  estimate: { usd: 0.096, parts: [{ label: "Fiche de mots-clés", usd: 0.096 }] },
  fromCache: false,
  cachedAt: null,
  spentUsd: 1,
  capUsd: 50,
  exceedsCap: false,
  ...over,
});

const IDLE: QuotedRunState<string> = { phase: "idle" };
const reduce = (s: QuotedRunState<string>, a: QuotedRunAction<string>) => quotedRunReducer<string>(s, a);

describe("quotedRunReducer", () => {
  it("parcours nominal : devis, confirmation, exécution, résultat", () => {
    let s = reduce(IDLE, { type: "ask" });
    expect(s).toEqual({ phase: "quoting" });
    const q = quote();
    s = reduce(s, { type: "quoted", quote: q, force: false });
    expect(s).toEqual({ phase: "confirm", quote: q, force: false });
    s = reduce(s, { type: "started", force: false });
    expect(s).toEqual({ phase: "running", force: false });
    s = reduce(s, { type: "succeeded", result: "ok" });
    expect(s).toEqual({ phase: "done", result: "ok" });
  });

  it("coût changé pendant l'exécution : retour à la confirmation avec le nouveau devis et l'explication", () => {
    const newer = quote({ estimate: { usd: 0.2, parts: [] } });
    const s = reduce({ phase: "running", force: true }, { type: "requoted", quote: newer, force: true, notice: "Le coût a changé." });
    expect(s).toEqual({ phase: "confirm", quote: newer, force: true, notice: "Le coût a changé." });
    // Hors exécution : ignoré.
    expect(reduce(IDLE, { type: "requoted", quote: newer, force: false, notice: "x" })).toBe(IDLE);
  });

  it("recherche gratuite : on passe directement du devis à l'exécution", () => {
    const s = reduce({ phase: "quoting" }, { type: "started", force: false });
    expect(s).toEqual({ phase: "running", force: false });
  });

  it("l'erreur d'origine est conservée", () => {
    const boom = new Error("panne");
    expect(reduce({ phase: "quoting" }, { type: "failed", error: boom })).toEqual({ phase: "error", error: boom });
    const s = reduce({ phase: "running", force: true }, { type: "failed", error: boom });
    expect(s.phase === "error" && s.error).toBe(boom);
  });

  it("ask repart de n'importe quelle étape", () => {
    for (const s of [IDLE, { phase: "done", result: "x" }, { phase: "error", error: 1 }, { phase: "running", force: false }] as QuotedRunState<string>[]) {
      expect(reduce(s, { type: "ask" })).toEqual({ phase: "quoting" });
    }
  });

  it("cancel abandonne devis, confirmation et exécution", () => {
    expect(reduce({ phase: "quoting" }, { type: "cancel" })).toEqual(IDLE);
    expect(reduce({ phase: "confirm", quote: quote(), force: false }, { type: "cancel" })).toEqual(IDLE);
    expect(reduce({ phase: "running", force: false }, { type: "cancel" })).toEqual(IDLE);
  });

  it("cancel ne touche ni un résultat ni une erreur", () => {
    const done: QuotedRunState<string> = { phase: "done", result: "r" };
    expect(reduce(done, { type: "cancel" })).toBe(done);
    const err: QuotedRunState<string> = { phase: "error", error: 1 };
    expect(reduce(err, { type: "cancel" })).toBe(err);
  });

  it("reset remet à zéro depuis toute étape", () => {
    expect(reduce({ phase: "done", result: "r" }, { type: "reset" })).toEqual(IDLE);
    expect(reduce({ phase: "error", error: 1 }, { type: "reset" })).toEqual(IDLE);
    expect(reduce({ phase: "running", force: false }, { type: "reset" })).toEqual(IDLE);
    expect(reduce(IDLE, { type: "reset" })).toBe(IDLE);
  });

  it("réponses tardives après annulation : ignorées", () => {
    expect(reduce(IDLE, { type: "quoted", quote: quote(), force: false })).toBe(IDLE);
    expect(reduce(IDLE, { type: "succeeded", result: "tard" })).toBe(IDLE);
    expect(reduce(IDLE, { type: "failed", error: 1 })).toBe(IDLE);
    expect(reduce(IDLE, { type: "started", force: false })).toBe(IDLE);
  });

  it("actions hors étape : ignorées", () => {
    const confirm: QuotedRunState<string> = { phase: "confirm", quote: quote(), force: false };
    expect(reduce(confirm, { type: "succeeded", result: "x" })).toBe(confirm);
    expect(reduce(confirm, { type: "failed", error: 1 })).toBe(confirm);
    expect(reduce(confirm, { type: "quoted", quote: quote(), force: true })).toBe(confirm);
    const running: QuotedRunState<string> = { phase: "running", force: false };
    expect(reduce(running, { type: "quoted", quote: quote(), force: false })).toBe(running);
    expect(reduce(running, { type: "started", force: false })).toBe(running);
    const done: QuotedRunState<string> = { phase: "done", result: "r" };
    expect(reduce(done, { type: "failed", error: 1 })).toBe(done);
    expect(reduce(done, { type: "succeeded", result: "autre" })).toBe(done);
  });
});

describe("isFreeQuote", () => {
  it("cache non forcé ou coût nul", () => {
    expect(isFreeQuote(quote({ fromCache: true }), false)).toBe(true);
    expect(isFreeQuote(quote({ fromCache: true }), true)).toBe(false);
    expect(isFreeQuote(quote({ estimate: { usd: 0, parts: [] } }), true)).toBe(true);
    expect(isFreeQuote(quote(), false)).toBe(false);
  });
});

/** Banc d'essai : applique les actions au réducteur et garde la trace. */
function harness(over: Partial<QuotedFlowDeps<string, string>> = {}) {
  const box = { state: IDLE as QuotedRunState<string>, generation: 1 };
  const log: string[] = [];
  const myGeneration = box.generation;
  const deps: QuotedFlowDeps<string, string> = {
    quote: async () => quote(),
    run: async (p) => `résultat:${p}`,
    autoRunWhenFree: true,
    dispatch: (a) => {
      log.push(a.type);
      box.state = reduce(box.state, a);
    },
    isCurrent: () => box.generation === myGeneration,
    ...over,
  };
  return { box, log, deps };
}

describe("executeQuotedRun : coût changé", () => {
  it("une CostChangedError avec un nouveau devis ramène à la confirmation", async () => {
    const newer = quote({ estimate: { usd: 0.5, parts: [] } });
    const h = harness({
      run: async () => {
        throw new CostChangedError("Le coût de cette recherche a changé.", newer);
      },
    });
    h.box.state = { phase: "quoting" };
    await executeQuotedRun(h.deps, "seo", false);
    expect(h.box.state).toEqual({ phase: "confirm", quote: newer, force: false, notice: "Le coût de cette recherche a changé." });
  });

  it("sans nouveau devis : erreur ordinaire, avec son message", async () => {
    const error = new CostChangedError("Le coût a changé.", null);
    const h = harness({
      run: async () => {
        throw error;
      },
    });
    h.box.state = { phase: "quoting" };
    await executeQuotedRun(h.deps, "seo", false);
    expect(h.box.state).toEqual({ phase: "error", error });
  });
});

describe("askQuotedRun", () => {
  it("devis payant : s'arrête à la confirmation, sans lancer la recherche", async () => {
    let runs = 0;
    const h = harness({ run: async () => (runs++, "x") });
    await askQuotedRun(h.deps, "seo", false);
    expect(h.box.state.phase).toBe("confirm");
    expect(runs).toBe(0);
  });

  it("copie en mémoire : la recherche part directement", async () => {
    const h = harness({ quote: async () => quote({ fromCache: true, cachedAt: "2026-10-20" }) });
    await askQuotedRun(h.deps, "seo", false);
    expect(h.box.state).toEqual({ phase: "done", result: "résultat:seo" });
  });

  it("copie en mémoire mais actualisation forcée : confirmation demandée", async () => {
    const h = harness({ quote: async () => quote({ fromCache: true }) });
    await askQuotedRun(h.deps, "seo", true);
    expect(h.box.state.phase).toBe("confirm");
  });

  it("coût nul : la recherche part directement", async () => {
    const h = harness({ quote: async () => quote({ estimate: { usd: 0, parts: [] } }) });
    await askQuotedRun(h.deps, "seo", false);
    expect(h.box.state.phase).toBe("done");
  });

  it("autoRunWhenFree faux : confirmation même si gratuit", async () => {
    const h = harness({ autoRunWhenFree: false, quote: async () => quote({ fromCache: true }) });
    await askQuotedRun(h.deps, "seo", false);
    expect(h.box.state.phase).toBe("confirm");
  });

  it("transmet params et force au devis puis à la recherche", async () => {
    const calls: unknown[] = [];
    const h = harness({
      quote: async (p, f) => (calls.push(["quote", p, f]), quote({ estimate: { usd: 0, parts: [] } })),
      run: async (p, f) => (calls.push(["run", p, f]), "ok"),
    });
    await askQuotedRun(h.deps, "mot", true);
    expect(calls).toEqual([["quote", "mot", true], ["run", "mot", true]]);
  });

  it("erreur du devis : phase error avec l'erreur d'origine", async () => {
    const boom = new Error("402");
    const h = harness({ quote: async () => Promise.reject(boom) });
    await askQuotedRun(h.deps, "seo", false);
    expect(h.box.state).toEqual({ phase: "error", error: boom });
  });

  it("erreur de la recherche automatique : phase error", async () => {
    const boom = new Error("503");
    const h = harness({ quote: async () => quote({ fromCache: true }), run: async () => Promise.reject(boom) });
    await askQuotedRun(h.deps, "seo", false);
    expect(h.box.state).toEqual({ phase: "error", error: boom });
  });

  it("course : devis tardif d'une ancienne demande ignoré", async () => {
    let release: (q: KeywordQuote) => void = () => {};
    const h = harness({ quote: () => new Promise<KeywordQuote>((r) => (release = r)) });
    const pending = askQuotedRun(h.deps, "ancien", false);
    h.box.generation += 1; // nouvelle demande, annulation ou remise à zéro
    h.box.state = IDLE;
    release(quote());
    await pending;
    expect(h.box.state).toBe(IDLE);
    expect(h.log).toEqual(["ask"]);
  });

  it("course : erreur tardive du devis ignorée", async () => {
    let fail: (e: unknown) => void = () => {};
    const h = harness({ quote: () => new Promise<KeywordQuote>((_, r) => (fail = r)) });
    const pending = askQuotedRun(h.deps, "seo", false);
    h.box.generation += 1;
    h.box.state = IDLE;
    fail(new Error("tard"));
    await pending;
    expect(h.box.state).toBe(IDLE);
  });
});

describe("executeQuotedRun", () => {
  it("passe par running puis done", async () => {
    const h = harness();
    h.box.state = { phase: "confirm", quote: quote(), force: false };
    await executeQuotedRun(h.deps, "seo", false);
    expect(h.log).toEqual(["started", "succeeded"]);
    expect(h.box.state).toEqual({ phase: "done", result: "résultat:seo" });
  });

  it("course : résultat tardif après annulation ignoré", async () => {
    let release: (r: string) => void = () => {};
    const h = harness({ run: () => new Promise<string>((r) => (release = r)) });
    h.box.state = { phase: "confirm", quote: quote(), force: false };
    const pending = executeQuotedRun(h.deps, "seo", false);
    expect(h.box.state.phase).toBe("running");
    h.box.generation += 1;
    h.box.state = reduce(h.box.state, { type: "cancel" });
    release("trop tard");
    await pending;
    expect(h.box.state).toEqual(IDLE);
  });

  it("erreur de la recherche : phase error", async () => {
    const boom = new Error("panne");
    const h = harness({ run: async () => Promise.reject(boom) });
    h.box.state = { phase: "confirm", quote: quote(), force: false };
    await executeQuotedRun(h.deps, "seo", false);
    expect(h.box.state).toEqual({ phase: "error", error: boom });
  });
});
