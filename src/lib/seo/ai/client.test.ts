import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("./spend", () => ({
  createPrismaAiSpendLedger: vi.fn(() => {
    throw new Error("Le compteur réel ne doit pas être utilisé dans ces tests.");
  }),
  getAiSpend: vi.fn(),
  setAiMonthlyCap: vi.fn(),
}));

import { aiStream as defaultAiStream, assertStrictCompatible, createAiClient, getAiState as defaultGetAiState, OPENROUTER_URL, reasoningParam } from "./client";
import { AiError } from "./errors";
import { AI_COMPLETE_MAX_ATTEMPTS, type AiSpendEntry, type AiSpendLedger } from "./types";

const KEY = "sk-or-test-SECRET";
const MODEL = "deepseek/deepseek-v4.1-flash-1017";
const NOW = new Date("2026-10-22T10:00:00Z");

class FakeLedger implements AiSpendLedger {
  records: AiSpendEntry[] = [];
  monthCalls = 0;
  constructor(
    public total = 0,
    public cap = 30,
    private failRecord = false,
  ) {}
  async monthTotal(): Promise<number> {
    this.monthCalls += 1;
    return this.total;
  }
  async getCap(): Promise<number> {
    return this.cap;
  }
  async record(entry: AiSpendEntry): Promise<void> {
    if (this.failRecord) throw new Error(`échec secret ${KEY}`);
    this.records.push(entry);
  }
}

const schema = z.object({ titre: z.string(), note: z.number().nullable() });

function completion(content: string, extra: { finish?: string; usage?: unknown; id?: string; refusal?: string } = {}): Response {
  return new Response(
    JSON.stringify({
      id: extra.id ?? "gen-1",
      model: MODEL,
      choices: [
        {
          finish_reason: extra.finish ?? "stop",
          message: { role: "assistant", content, reasoning: "RAISONNEMENT", ...(extra.refusal ? { refusal: extra.refusal } : {}) },
        },
      ],
      usage:
        "usage" in extra
          ? extra.usage
          : { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 400 }, cost: 0.0005 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function errorResponse(status: number, message = "erreur", headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: { message } }), { status, headers });
}

function sseResponse(parts: string[], opts: { hold?: boolean; signal?: AbortSignal | null } = {}): Response {
  const enc = new TextEncoder();
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      opts.signal?.addEventListener("abort", () => controller.error(new DOMException("annulé", "AbortError")));
    },
    pull(controller) {
      if (i < parts.length) {
        controller.enqueue(enc.encode(parts[i++]));
      } else if (!opts.hold) {
        controller.close();
      }
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const chunk = (content: string) => `data: ${JSON.stringify({ id: "gen-s", model: MODEL, choices: [{ delta: { content } }] })}\n\n`;

type Reply = Response | Error | (() => Response | Promise<Response>);

interface Setup {
  fetch: ReturnType<typeof vi.fn>;
  ledger: FakeLedger;
  sleep: ReturnType<typeof vi.fn>;
  client: ReturnType<typeof createAiClient>;
}

function setup(
  responses: Reply[],
  opts: { env?: Record<string, string | undefined>; ledger?: FakeLedger; timeouts?: { complete?: number; stream?: number } } = {},
): Setup {
  const queue = [...responses];
  const fetchMock = vi.fn(async (...args: [string, RequestInit?]) => {
    void args;
    const next = queue.shift();
    if (next === undefined) throw new Error("Aucune réponse simulée restante.");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  });
  const ledger = opts.ledger ?? new FakeLedger();
  const sleep = vi.fn(async (...args: [number]) => void args);
  const client = createAiClient({
    fetch: fetchMock,
    env: opts.env ?? { OPENROUTER_API_KEY: KEY },
    ledger,
    now: () => NOW,
    sleep,
    requestTimeoutMs: opts.timeouts,
  });
  return { fetch: fetchMock, ledger, sleep, client };
}

/** Réponse qui ne se termine que si la requête est annulée (signal de la requête). */
function hangUntilAborted(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("annulé", "AbortError")));
  });
}

const base = {
  usage: "brief" as const,
  system: [{ text: "variable-1" }, { text: "STABLE-A", stable: true }, { text: "variable-2" }, { text: "STABLE-B", stable: true }],
  user: "Bonjour",
};
const complete = { ...base, schemaName: "reponse", schema };
const GOOD = JSON.stringify({ titre: "Un titre", note: null });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sentBody(s: Setup, call = 0): Record<string, unknown> & { [k: string]: any } {
  const init = s.fetch.mock.calls[call][1] as RequestInit;
  return JSON.parse(init.body as string);
}
function sentHeaders(s: Setup, call = 0): Record<string, string> {
  return (s.fetch.mock.calls[call][1] as RequestInit).headers as Record<string, string>;
}

async function collect(stream: AsyncIterable<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const c of stream) out.push(c);
  return out;
}

afterEach(() => vi.restoreAllMocks());

describe("état et configuration", () => {
  it("sans clé : état non configuré, message français, aucune exception", () => {
    const s = setup([], { env: {} });
    const st = s.client.getAiState();
    expect(st.configured).toBe(false);
    expect(st.model).toBe(MODEL);
    expect(st.message).toBe(
      "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur, puis redémarrez l'application.",
    );
  });

  it("avec clé : configuré, sans message ni clé exposée", () => {
    const st = setup([]).client.getAiState();
    expect(st).toEqual({ configured: true, model: MODEL, message: null });
    expect(JSON.stringify(st)).not.toContain(KEY);
  });

  it("sans clé, les appels rejettent not_configured sans réseau ni base", async () => {
    const s = setup([], { env: { OPENROUTER_API_KEY: "  " } });
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "not_configured" });
    const stream = s.client.aiStream(base);
    await expect(collect(stream)).rejects.toMatchObject({ code: "not_configured" });
    await expect(stream.result()).rejects.toMatchObject({ code: "not_configured" });
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.ledger.monthCalls).toBe(0);
  });

  it("l'instance par défaut lit la clé à chaque appel", () => {
    const before = process.env.OPENROUTER_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    expect(defaultGetAiState().configured).toBe(false);
    process.env.OPENROUTER_API_KEY = KEY;
    expect(defaultGetAiState().configured).toBe(true);
    if (before === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = before;
    expect(typeof defaultAiStream).toBe("function");
  });

  it("prend SEO_AI_MODEL en compte, une valeur vide donne le défaut", async () => {
    const a = setup([completion(GOOD)], { env: { OPENROUTER_API_KEY: KEY, SEO_AI_MODEL: "deepseek/deepseek-v4-pro-0813" } });
    expect(a.client.getAiState().model).toBe("deepseek/deepseek-v4-pro-0813");
    await a.client.aiComplete(complete);
    expect(sentBody(a).model).toBe("deepseek/deepseek-v4-pro-0813");
    const b = setup([], { env: { OPENROUTER_API_KEY: KEY, SEO_AI_MODEL: "" } });
    expect(b.client.getAiState().model).toBe(MODEL);
  });
});

describe("requête", () => {
  it("envoie les bons en-têtes (HTTP-Referer présent)", async () => {
    const s = setup([completion(GOOD)], { env: { OPENROUTER_API_KEY: KEY, APP_URL: "https://dash.example.com" } });
    await s.client.aiComplete(complete);
    expect(s.fetch.mock.calls[0][0]).toBe(OPENROUTER_URL);
    const h = sentHeaders(s);
    expect(h.Authorization).toBe(`Bearer ${KEY}`);
    expect(h["Content-Type"]).toBe("application/json");
    expect(h["X-Title"]).toBe("Mission Control");
    expect(h["HTTP-Referer"]).toBe("https://dash.example.com");
  });

  it("omet HTTP-Referer sans APP_URL ou si vide", async () => {
    for (const env of [{ OPENROUTER_API_KEY: KEY }, { OPENROUTER_API_KEY: KEY, APP_URL: "" }]) {
      const s = setup([completion(GOOD)], { env });
      await s.client.aiComplete(complete);
      expect("HTTP-Referer" in sentHeaders(s)).toBe(false);
    }
  });

  it("construit le corps : blocs stables d'abord, raisonnement exclu, usage, schéma strict, rien d'autre", async () => {
    const s = setup([completion(GOOD)]);
    await s.client.aiComplete({ ...complete, maxOutputTokens: 1234, effort: "high" });
    const body = sentBody(s);
    expect(body.model).toBe(MODEL);
    expect(body.messages[0]).toEqual({ role: "system", content: "STABLE-A\n\nSTABLE-B\n\nvariable-1\n\nvariable-2" });
    expect(body.messages[1]).toEqual({ role: "user", content: "Bonjour" });
    expect(body.max_tokens).toBe(1234);
    expect(body.reasoning).toEqual({ effort: "high", exclude: true });
    expect(body.usage).toEqual({ include: true });
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.name).toBe("reponse");
    expect(body.response_format.json_schema.strict).toBe(true);
    expect(body.response_format.json_schema.schema.$schema).toBeUndefined();
    expect(body.response_format.json_schema.schema.additionalProperties).toBe(false);
    expect(body.response_format.json_schema.schema.required).toEqual(["titre", "note"]);
    expect("provider" in body).toBe(false);
    expect(body.stream).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("cache_control");
  });

  it("valeurs par défaut : 8000 jetons (complete), 16000 et stream (stream) ; « medium » ramené à « low » pour le modèle par défaut", async () => {
    const s = setup([completion(GOOD), sseResponse([chunk("a"), "data: [DONE]\n\n"])]);
    await s.client.aiComplete(complete);
    expect(sentBody(s).max_tokens).toBe(8000);
    // Le modèle par défaut n'accepte pas « medium » (max, high, low, none) : niveau accepté le plus proche, vers le bas.
    expect(sentBody(s).reasoning).toEqual({ effort: "low", exclude: true });
    await collect(s.client.aiStream(base));
    const body = sentBody(s, 1);
    expect(body.max_tokens).toBe(16000);
    expect(body.stream).toBe(true);
    expect(body.response_format).toBeUndefined();
  });

  it("réglage du raisonnement selon le modèle : coupé, au plus bas, jamais de budget en jetons", async () => {
    const ok = () => sseResponse([chunk("a"), "data: [DONE]\n\n"]);
    const s = setup([ok(), ok(), ok(), ok()]);
    // Modèle par défaut : coupure déclarée (« none ») et niveau actif le plus bas « low ».
    await collect(s.client.aiStream({ ...base, usage: "article", effort: "high", reasoning: "off", maxOutputTokens: 10000 }));
    expect(sentBody(s).reasoning).toEqual({ effort: "none", exclude: true });
    expect(sentBody(s).max_tokens).toBe(10000);
    await collect(s.client.aiStream({ ...base, reasoning: "lowest", maxOutputTokens: 3000 }));
    expect(sentBody(s, 1).reasoning).toEqual({ effort: "low", exclude: true });
    // Raisonnement obligatoire : ni « none » ni enabled:false, l'effort le plus bas à la place.
    await collect(s.client.aiStream({ ...base, model: "google/gemini-3.5-flash-lite", reasoning: "off", maxOutputTokens: 3000 }));
    expect(sentBody(s, 2).reasoning).toEqual({ effort: "minimal", exclude: true });
    await collect(s.client.aiStream({ ...base, model: "google/gemini-3.5-flash-lite", effort: "medium", maxOutputTokens: 3000 }));
    expect(sentBody(s, 3).reasoning).toEqual({ effort: "medium", exclude: true });
    for (let i = 0; i < 4; i += 1) expect(JSON.stringify(sentBody(s, i).reasoning)).not.toContain("max_tokens");
  });

  it("le contrôle du plafond porte sur la limite totale (raisonnement compris)", async () => {
    const ledger = new FakeLedger(0, 0.001);
    const s = setup([], { ledger });
    await expect(collect(s.client.aiStream({ ...base, reasoning: "off", maxOutputTokens: 20000 }))).rejects.toMatchObject({ code: "cap_reached" });
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("reasoningParam : `reasoning` l'emporte sur l'effort ; modèle inconnu : comportement historique", () => {
    expect(reasoningParam({}, MODEL)).toEqual({ effort: "low", exclude: true });
    expect(reasoningParam({ effort: "high" }, MODEL)).toEqual({ effort: "high", exclude: true });
    expect(reasoningParam({ effort: "high", reasoning: "off" }, MODEL)).toEqual({ effort: "none", exclude: true });
    expect(reasoningParam({}, "editeur/modele-inconnu")).toEqual({ effort: "medium", exclude: true });
    expect(reasoningParam({ reasoning: "off" }, "editeur/modele-inconnu")).toEqual({ effort: "low", exclude: true });
  });

  it("refuse un schéma avec propriété facultative", () => {
    expect(() => assertStrictCompatible(z.toJSONSchema(z.object({ a: z.string().optional() })))).toThrow(/nullable/);
    expect(() => assertStrictCompatible(z.toJSONSchema(z.object({ a: z.object({ b: z.string().nullable() }) })))).not.toThrow();
  });
});

describe("aiComplete", () => {
  it("renvoie les données validées et enregistre le coût rapporté", async () => {
    const s = setup([completion(GOOD)]);
    const res = await s.client.aiComplete({ ...complete, siteId: "site-1", documentId: "doc-1" });
    expect(res.data).toEqual({ titre: "Un titre", note: null });
    expect(res.truncated).toBe(false);
    expect(res.usage).toEqual({ inputTokens: 1000, outputTokens: 200, cachedTokens: 400, costUsd: 0.0005, costSource: "reported" });
    expect(s.ledger.records).toEqual([
      {
        month: "2026-10",
        usage: "brief",
        model: MODEL,
        inputTokens: 1000,
        outputTokens: 200,
        cachedTokens: 400,
        costUsd: 0.0005,
        costSource: "reported",
        generationId: "gen-1",
        documentId: "doc-1",
        siteId: "site-1",
      },
    ]);
  });

  it("n'utilise jamais le raisonnement et retire les clôtures json", async () => {
    const s = setup([completion("```json\n" + GOOD + "\n```")]);
    const res = await s.client.aiComplete(complete);
    expect(res.data.titre).toBe("Un titre");
  });

  it("replie sur le coût calculé (cache compris) sans usage.cost", async () => {
    const s = setup([
      completion(GOOD, { usage: { prompt_tokens: 1_000_000, completion_tokens: 500_000, prompt_tokens_details: { cached_tokens: 400_000 } } }),
    ]);
    const res = await s.client.aiComplete(complete);
    expect(res.usage.costSource).toBe("computed");
    expect(res.usage.costUsd).toBe(0.7824);
    expect(s.ledger.records[0].costSource).toBe("computed");
  });

  it("JSON invalide puis valide : deux dépenses enregistrées", async () => {
    const s = setup([completion("pas du json"), completion(GOOD, { id: "gen-2" })]);
    const res = await s.client.aiComplete(complete);
    expect(res.data.titre).toBe("Un titre");
    expect(s.fetch).toHaveBeenCalledTimes(2);
    expect(s.ledger.records.map((r) => r.generationId)).toEqual(["gen-1", "gen-2"]);
  });

  it("le client ne dépasse jamais AI_COMPLETE_MAX_ATTEMPTS appels (borne reprise par les devis)", async () => {
    const s = setup(Array.from({ length: AI_COMPLETE_MAX_ATTEMPTS + 3 }, () => completion('{"titre":3}')));
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "invalid_output" });
    expect(s.fetch).toHaveBeenCalledTimes(AI_COMPLETE_MAX_ATTEMPTS);
  });

  it("non conforme au schéma deux fois : invalid_output, deux dépenses", async () => {
    const s = setup([completion('{"titre":3}'), completion('{"titre":3}')]);
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "invalid_output" });
    expect(s.fetch).toHaveBeenCalledTimes(2);
    expect(s.ledger.records).toHaveLength(2);
  });

  it("corps illisible après un statut 200 : la dépense estimée est quand même enregistrée", async () => {
    const illisible = Object.assign(new Response("{}", { status: 200 }), { json: () => Promise.reject(new Error("corps coupé")) });
    const s = setup([illisible]);
    await expect(s.client.aiComplete(complete)).rejects.toBeInstanceOf(AiError);
    expect(s.ledger.records).toHaveLength(1);
    expect(s.ledger.records[0]).toMatchObject({ costSource: "computed", usage: "brief", outputTokens: 0 });
    expect(s.ledger.records[0].inputTokens).toBeGreaterThan(0);
    expect(s.ledger.records[0].costUsd).toBeGreaterThan(0);
  });

  it("la seconde tentative (JSON invalide) revérifie le plafond", async () => {
    // Après la dépense de la première tentative, le plafond est atteint : pas de second appel payant.
    const ledger = new FakeLedger(0, 30);
    const record = ledger.record.bind(ledger);
    ledger.record = async (entry) => {
      await record(entry);
      ledger.total = 30;
    };
    const s = setup([completion("pas du json"), completion(GOOD)], { ledger });
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "cap_reached" });
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.ledger.records).toHaveLength(1);
  });

  it("troncature valide : truncated vrai", async () => {
    const s = setup([completion(GOOD, { finish: "length" })]);
    expect((await s.client.aiComplete(complete)).truncated).toBe(true);
  });

  it("troncature invalide avec raisonnement actif : seconde tentative raisonnement coupé, même limite, qui réussit", async () => {
    const s = setup([completion('{"titre":"coupé', { finish: "length" }), completion(GOOD, { id: "gen-2" })]);
    const res = await s.client.aiComplete({ ...complete, effort: "medium", maxOutputTokens: 4000 });
    expect(res.data.titre).toBe("Un titre");
    expect(res.truncated).toBe(false);
    expect(s.fetch).toHaveBeenCalledTimes(2);
    expect(sentBody(s, 0).reasoning).toEqual({ effort: "low", exclude: true });
    expect(sentBody(s, 1).reasoning).toEqual({ effort: "none", exclude: true });
    // Seul le raisonnement change : même limite (même coût maximal), même demande.
    expect(sentBody(s, 1).max_tokens).toBe(4000);
    expect({ ...sentBody(s, 1), reasoning: null }).toEqual({ ...sentBody(s, 0), reasoning: null });
    expect(s.ledger.records.map((r) => r.generationId)).toEqual(["gen-1", "gen-2"]);
  });

  it("troncature invalide deux fois : invalid_output qui l'explique, deux appels au plus", async () => {
    const s = setup([completion('{"titre":"coupé', { finish: "length" }), completion('{"titre":"coupé aussi', { finish: "length" })]);
    const err = await s.client.aiComplete(complete).catch((e) => e);
    expect(err.code).toBe("invalid_output");
    expect(err.message).toBe("La réponse de l'IA a été tronquée (limite de longueur atteinte) et n'est pas exploitable : réduisez la demande ou réessayez.");
    expect(s.fetch).toHaveBeenCalledTimes(2);
    expect(s.ledger.records).toHaveLength(2);
  });

  it("troncature invalide alors que le raisonnement était déjà coupé : pas de second appel (même demande, même résultat)", async () => {
    const s = setup([completion('{"titre":"coupé', { finish: "length" })]);
    const err = await s.client.aiComplete({ ...complete, reasoning: "off" }).catch((e) => e);
    expect(err.code).toBe("invalid_output");
    expect(err.message).toContain("tronquée");
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.ledger.records).toHaveLength(1);
  });

  it("troncature invalide, raisonnement obligatoire déjà au plus bas : pas de second appel", async () => {
    const s = setup([completion('{"titre":"coupé', { finish: "length" })]);
    const err = await s.client.aiComplete({ ...complete, model: "google/gemini-3.5-flash-lite", reasoning: "lowest" }).catch((e) => e);
    expect(err.code).toBe("invalid_output");
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });

  it("troncature invalide, raisonnement obligatoire : seconde tentative à l'effort le plus bas, jamais « none »", async () => {
    const s = setup([completion('{"titre":"coupé', { finish: "length" }), completion(GOOD)]);
    await s.client.aiComplete({ ...complete, model: "google/gemini-3.5-flash-lite", effort: "medium" });
    expect(sentBody(s, 0).reasoning).toEqual({ effort: "medium", exclude: true });
    expect(sentBody(s, 1).reasoning).toEqual({ effort: "minimal", exclude: true });
  });

  it("la seconde tentative après une troncature revérifie le plafond", async () => {
    const ledger = new FakeLedger(0, 30);
    const record = ledger.record.bind(ledger);
    ledger.record = async (entry) => {
      await record(entry);
      ledger.total = 30;
    };
    const s = setup([completion('{"titre":"coupé', { finish: "length" }), completion(GOOD)], { ledger });
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "cap_reached" });
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });

  it("content_filter et refus du modèle : refused (dépense enregistrée)", async () => {
    const a = setup([completion("", { finish: "content_filter" })]);
    await expect(a.client.aiComplete(complete)).rejects.toMatchObject({ code: "refused" });
    expect(a.ledger.records).toHaveLength(1);
    const b = setup([completion("", { refusal: "Je ne peux pas." })]);
    await expect(b.client.aiComplete(complete)).rejects.toMatchObject({ code: "refused" });
  });

  it("une panne du compteur ne fait pas perdre le résultat et ne fuit rien", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = setup([completion(GOOD)], { ledger: new FakeLedger(0, 30, true) });
    const res = await s.client.aiComplete(complete);
    expect(res.data.titre).toBe("Un titre");
    expect(spy).toHaveBeenCalled();
    expect(JSON.stringify(spy.mock.calls)).not.toContain(KEY);
  });

  it("délai dépassé : timeout", async () => {
    const s = setup([], { timeouts: { complete: 20 } });
    s.fetch.mockImplementation(hangUntilAborted);
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "timeout" });
  });

  it("annulation par l'appelant : aborted", async () => {
    const ctrl = new AbortController();
    const s = setup([]);
    s.fetch.mockImplementation(hangUntilAborted);
    const p = s.client.aiComplete({ ...complete, signal: ctrl.signal });
    await vi.waitFor(() => expect(s.fetch).toHaveBeenCalled());
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ code: "aborted" });
  });
});

describe("plafond", () => {
  it("refuse AVANT l'appel quand le plafond est atteint", async () => {
    const s = setup([completion(GOOD)], { ledger: new FakeLedger(30, 30) });
    const err = await s.client.aiComplete(complete).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err.code).toBe("cap_reached");
    expect(err.message).toContain("Paramètres › IA");
    expect(err.message).toContain("30.00");
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("refuse quand c'est l'estimation qui fait dépasser", async () => {
    // 16 000 jetons de sortie au plus = 0,0192 $ ; 0,01 $ restant ne suffit pas.
    const s = setup([completion(GOOD)], { ledger: new FakeLedger(29.99, 30) });
    await expect(s.client.aiComplete({ ...complete, maxOutputTokens: 16000 })).rejects.toMatchObject({ code: "cap_reached" });
    expect(s.fetch).not.toHaveBeenCalled();
    const stream = setup([sseResponse([])], { ledger: new FakeLedger(29.99, 30) });
    await expect(collect(stream.client.aiStream({ ...base, maxOutputTokens: 16000 }))).rejects.toMatchObject({ code: "cap_reached" });
    expect(stream.fetch).not.toHaveBeenCalled();
  });

  it("accepte quand l'estimation tient dans le plafond", async () => {
    const s = setup([completion(GOOD)], { ledger: new FakeLedger(29.9, 30) });
    await expect(s.client.aiComplete(complete)).resolves.toBeDefined();
  });
});

describe("erreurs HTTP et nouveaux essais", () => {
  const cases: Array<[number, string]> = [
    [400, "bad_request"],
    [401, "auth"],
    [402, "credit"],
    [403, "refused"],
    [408, "timeout"],
  ];
  it.each(cases)("traduit %i en %s sans nouvel essai", async (status, code) => {
    const s = setup([errorResponse(status)]);
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code, status });
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.sleep).not.toHaveBeenCalled();
    expect(s.ledger.records).toHaveLength(0);
  });

  it("429 avec Retry-After puis succès", async () => {
    const s = setup([errorResponse(429, "lent", { "retry-after": "4" }), completion(GOOD)]);
    await s.client.aiComplete(complete);
    expect(s.fetch).toHaveBeenCalledTimes(2);
    expect(s.sleep).toHaveBeenCalledWith(4000);
  });

  it("Retry-After plafonné à 10 s", async () => {
    const s = setup([errorResponse(429, "lent", { "retry-after": "120" }), completion(GOOD)]);
    await s.client.aiComplete(complete);
    expect(s.sleep).toHaveBeenCalledWith(10_000);
  });

  it("5xx : au plus 2 nouveaux essais (1 s puis 3 s) puis l'erreur", async () => {
    const s = setup([errorResponse(500), errorResponse(502), errorResponse(503), completion(GOOD)]);
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "server", status: 503 });
    expect(s.fetch).toHaveBeenCalledTimes(3);
    expect(s.sleep.mock.calls.map((c) => c[0])).toEqual([1000, 3000]);
  });

  it("429 final : rate_limited avec délai conseillé", async () => {
    const s = setup([1, 2, 3].map(() => errorResponse(429, "x", { "retry-after": "2" })));
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "rate_limited", retryAfterSeconds: 2 });
  });

  it("erreur réseau puis succès", async () => {
    const s = setup([new TypeError("fetch failed"), completion(GOOD)]);
    await s.client.aiComplete(complete);
    expect(s.fetch).toHaveBeenCalledTimes(2);
  });

  it("erreur réseau persistante : network", async () => {
    const s = setup([new TypeError("a"), new TypeError("b"), new TypeError("c")]);
    await expect(s.client.aiComplete(complete)).rejects.toMatchObject({ code: "network" });
  });
});

describe("aiStream", () => {
  it("flux complet : commentaires, fragments coupés, raisonnement ignoré, usage final, [DONE]", async () => {
    const reasoning = `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "pense" } }] })}\n\n`;
    const full = chunk("Bon") + chunk("jour é");
    const cut = Math.floor(full.length / 2);
    const finalPacket = `data: ${JSON.stringify({
      id: "gen-s",
      choices: [{ delta: { content: "" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 500, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 100 }, cost: 0.0002 },
    })}\n\n`;
    const s = setup([
      sseResponse([
        ": OPENROUTER PROCESSING\n\n",
        reasoning,
        full.slice(0, cut),
        full.slice(cut),
        ": OPENROUTER PROCESSING\n\n",
        finalPacket,
        "data: [DONE]\n\n",
      ]),
    ]);
    const stream = s.client.aiStream({ ...base, siteId: "s1" });
    expect(await collect(stream)).toEqual(["Bon", "jour é"]);
    const result = await stream.result();
    expect(result.text).toBe("Bonjour é");
    expect(result.truncated).toBe(false);
    expect(result.usage).toEqual({ inputTokens: 500, outputTokens: 50, cachedTokens: 100, costUsd: 0.0002, costSource: "reported" });
    expect(s.ledger.records).toHaveLength(1);
    expect(s.ledger.records[0]).toMatchObject({ costSource: "reported", generationId: "gen-s", siteId: "s1" });
  });

  it("result() seul consomme le flux", async () => {
    const s = setup([sseResponse([chunk("abc"), "data: [DONE]\n\n"])]);
    const result = await s.client.aiStream(base).result();
    expect(result.text).toBe("abc");
    expect(s.ledger.records[0].costSource).toBe("computed");
  });

  it("flux sans paquet usage : coût calculé prudent (entrée estimée, sortie /3)", async () => {
    const s = setup([sseResponse([chunk("a".repeat(30)), "data: [DONE]\n\n"])]);
    await s.client.aiStream(base).result();
    const inputChars = base.system.reduce((n, b) => n + b.text.length, 0) + base.user.length;
    expect(s.ledger.records[0]).toMatchObject({
      costSource: "computed",
      inputTokens: Math.ceil(inputChars / 2.5),
      outputTokens: 10,
      cachedTokens: 0,
    });
  });

  it("finish_reason length : truncated", async () => {
    const packet = `data: ${JSON.stringify({ choices: [{ delta: { content: "x" }, finish_reason: "length" }] })}\n\n`;
    const s = setup([sseResponse([packet, "data: [DONE]\n\n"])]);
    expect((await s.client.aiStream(base).result()).truncated).toBe(true);
  });

  it("limite mangée par le raisonnement : texte vide, motif length et jetons de raisonnement rapportés, dépense enregistrée", async () => {
    const packet = `data: ${JSON.stringify({
      id: "gen-r",
      choices: [{ delta: { content: "" }, finish_reason: "length" }],
      usage: { prompt_tokens: 3000, completion_tokens: 7000, completion_tokens_details: { reasoning_tokens: 7000 }, cost: 0.0028 },
    })}\n\n`;
    const s = setup([sseResponse([": OPENROUTER PROCESSING\n\n", packet, "data: [DONE]\n\n"])]);
    const result = await s.client.aiStream({ ...base, usage: "article" }).result();
    expect(result).toMatchObject({ text: "", truncated: true, finishReason: "length", reasoningTokens: 7000 });
    expect(s.ledger.records).toHaveLength(1);
    expect(s.ledger.records[0]).toMatchObject({ usage: "article", costUsd: 0.0028, costSource: "reported" });
  });

  it("flux sans motif de fin : finishReason nul, pas de jetons de raisonnement", async () => {
    const s = setup([sseResponse([chunk("abc"), "data: [DONE]\n\n"])]);
    const result = await s.client.aiStream(base).result();
    expect(result.finishReason).toBeNull();
    expect("reasoningTokens" in result).toBe(false);
  });

  it("erreur en cours de flux : l'itération échoue avec l'erreur traduite, dépense enregistrée", async () => {
    const err = `data: ${JSON.stringify({ error: { code: 402, message: `plus de crédit ${KEY}` } })}\n\n`;
    const s = setup([sseResponse([chunk("début"), err])]);
    const stream = s.client.aiStream(base);
    const got: string[] = [];
    const thrown = await (async () => {
      try {
        for await (const c of stream) got.push(c);
      } catch (e) {
        return e as AiError;
      }
    })();
    expect(got).toEqual(["début"]);
    expect(thrown).toMatchObject({ code: "credit" });
    await expect(stream.result()).rejects.toMatchObject({ code: "credit" });
    expect(s.ledger.records).toHaveLength(1);
    expect(s.ledger.records[0].costSource).toBe("computed");
  });

  it("annulation par signal : aborted, dépense calculée enregistrée", async () => {
    const ctrl = new AbortController();
    const s = setup([]);
    s.fetch.mockImplementation(async (_url: string, init?: RequestInit) => sseResponse([chunk("un"), chunk("deux")], { hold: true, signal: init?.signal }));
    const stream = s.client.aiStream({ ...base, signal: ctrl.signal });
    const got: string[] = [];
    const run = (async () => {
      for await (const c of stream) {
        got.push(c);
        if (got.length === 2) ctrl.abort();
      }
    })();
    await expect(run).rejects.toMatchObject({ code: "aborted" });
    await expect(stream.result()).rejects.toMatchObject({ code: "aborted" });
    expect(s.ledger.records).toHaveLength(1);
    expect(s.ledger.records[0].costSource).toBe("computed");
  });

  it("arrêt anticipé de l'itération : requête annulée et dépense enregistrée", async () => {
    const s = setup([() => sseResponse([chunk("un"), chunk("deux")], { hold: true })]);
    const stream = s.client.aiStream(base);
    for await (const c of stream) {
      expect(c).toBe("un");
      break;
    }
    const signal = (s.fetch.mock.calls[0][1] as RequestInit).signal as AbortSignal;
    expect(signal.aborted).toBe(true);
    await expect(stream.result()).rejects.toMatchObject({ code: "aborted" });
    expect(s.ledger.records).toHaveLength(1);
  });

  it("erreur HTTP à l'ouverture : nouvel essai sur 429 avant tout octet", async () => {
    const s = setup([errorResponse(429), sseResponse([chunk("ok"), "data: [DONE]\n\n"])]);
    expect((await s.client.aiStream(base).result()).text).toBe("ok");
    expect(s.fetch).toHaveBeenCalledTimes(2);
  });

  it("pas de nouvel essai après des octets de flux reçus", async () => {
    const broken = () => {
      const enc = new TextEncoder();
      let n = 0;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(c) {
            if (n++ === 0) c.enqueue(enc.encode(chunk("un")));
            else c.error(new TypeError("coupure"));
          },
        }),
        { status: 200 },
      );
    };
    const s = setup([broken, completion(GOOD)]);
    await expect(collect(s.client.aiStream(base))).rejects.toMatchObject({ code: "network" });
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("la clé ne fuit jamais", () => {
  it("aucune erreur ni journal ne contient la clé, même répétée par le fournisseur", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const echo = `Clé invalide ${KEY} (Bearer ${KEY})`;
    const scenarios: Array<() => Promise<unknown>> = [];
    for (const status of [400, 401, 402, 403, 408, 429, 500]) {
      scenarios.push(() =>
        setup([errorResponse(status, echo), errorResponse(status, echo), errorResponse(status, echo)]).client.aiComplete(complete),
      );
    }
    scenarios.push(() =>
      setup([new TypeError(`échec ${KEY}`), new TypeError(`échec ${KEY}`), new TypeError(`échec ${KEY}`)]).client.aiComplete(complete),
    );
    scenarios.push(() =>
      collect(setup([sseResponse([`data: ${JSON.stringify({ error: { code: 400, message: echo } })}\n\n`])]).client.aiStream(base)),
    );
    scenarios.push(() => setup([completion(`pas du json ${KEY}`), completion(`encore ${KEY}`)]).client.aiComplete(complete));
    scenarios.push(() => setup([completion(GOOD)], { ledger: new FakeLedger(0, 30, true) }).client.aiComplete(complete));

    let errors = 0;
    for (const run of scenarios) {
      const err = await run().then(
        () => null,
        (e: unknown) => e as Error,
      );
      if (err) {
        errors += 1;
        expect(err.message).not.toContain(KEY);
        expect(err.stack ?? "").not.toContain(KEY);
        expect((err as { cause?: unknown }).cause).toBeUndefined();
        expect(JSON.stringify({ ...err })).not.toContain(KEY);
      }
    }
    expect(errors).toBeGreaterThanOrEqual(10);
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls)).not.toContain(KEY);
  });
});
