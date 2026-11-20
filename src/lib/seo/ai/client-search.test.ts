import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./spend", () => ({
  createPrismaAiSpendLedger: vi.fn(() => {
    throw new Error("Le compteur réel ne doit pas être utilisé dans ces tests.");
  }),
  getAiSpend: vi.fn(),
  setAiMonthlyCap: vi.fn(),
}));

import { createAiClient } from "./client";
import type { AiSpendEntry, AiSpendLedger } from "./types";

const KEY = "sk-or-test-SECRET";
const MODEL = "perplexity/sonar";
const NOW = new Date("2026-10-22T10:00:00Z");

class FakeLedger implements AiSpendLedger {
  records: AiSpendEntry[] = [];
  monthCalls = 0;
  constructor(
    public total = 0,
    public cap = 30,
  ) {}
  async monthTotal(): Promise<number> {
    this.monthCalls += 1;
    return this.total;
  }
  async getCap(): Promise<number> {
    return this.cap;
  }
  async record(entry: AiSpendEntry): Promise<void> {
    this.records.push(entry);
  }
}

function reply(message: Record<string, unknown>, extra: Record<string, unknown> = {}, finish = "stop"): Response {
  return new Response(
    JSON.stringify({
      id: "gen-1",
      model: MODEL,
      choices: [{ finish_reason: finish, message: { role: "assistant", ...message } }],
      usage: { prompt_tokens: 500, completion_tokens: 100, cost: 0.012 },
      ...extra,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

type Reply = Response | Error;

function setup(responses: Reply[], opts: { env?: Record<string, string | undefined>; ledger?: FakeLedger } = {}) {
  const queue = [...responses];
  const fetchMock = vi.fn(async (...args: [string, RequestInit?]) => {
    void args;
    const next = queue.shift();
    if (next === undefined) throw new Error("Aucune réponse simulée restante.");
    if (next instanceof Error) throw next;
    return next;
  });
  const ledger = opts.ledger ?? new FakeLedger();
  const sleep = vi.fn(async (...args: [number]) => void args);
  const client = createAiClient({ fetch: fetchMock, env: opts.env ?? { OPENROUTER_API_KEY: KEY }, ledger, now: () => NOW, sleep });
  return { fetch: fetchMock, ledger, sleep, client };
}

const opts = { usage: "other" as const, system: [{ text: "Sois factuel.", stable: true }], user: "Qui cite le site ?", model: MODEL };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sentBody(s: ReturnType<typeof setup>, call = 0): any {
  return JSON.parse((s.fetch.mock.calls[call][1] as RequestInit).body as string);
}

afterEach(() => vi.restoreAllMocks());

describe("aiSearch", () => {
  it("la file durable peut désactiver les réessais réseau après un envoi payant ambigu", async () => {
    const s = setup([new Error("Network after write"), reply({ content: "Ne doit pas être demandé" })]);
    await expect(s.client.aiSearch({ ...opts, retryTransientErrors: false })).rejects.toMatchObject({ code: "network" });
    expect(s.fetch).toHaveBeenCalledTimes(1);
    expect(s.sleep).not.toHaveBeenCalled();
  });
  it("rend le texte et les sources des annotations url_citation", async () => {
    const s = setup([
      reply({
        content: "Réponse [1]",
        annotations: [{ type: "url_citation", url_citation: { url: "https://a.example/p", title: "Page A", content: "x", start_index: 0, end_index: 2 } }],
      }),
    ]);
    const r = await s.client.aiSearch(opts);
    expect(r.text).toBe("Réponse [1]");
    expect(r.citations).toEqual([{ url: "https://a.example/p", title: "Page A" }]);
    expect(r.model).toBe(MODEL);
    expect(r.truncated).toBe(false);
    expect(r.usage).toMatchObject({ inputTokens: 500, outputTokens: 100, costUsd: 0.012, costSource: "reported" });
  });

  it("rend les citations de forme Perplexity", async () => {
    const s = setup([reply({ content: "ok" }, { citations: ["https://p.example/1", "https://p.example/2", "https://p.example/1"] })]);
    const r = await s.client.aiSearch(opts);
    expect(r.citations.map((c) => c.url)).toEqual(["https://p.example/1", "https://p.example/2"]);
  });

  it("concatène un contenu en parties de texte", async () => {
    const s = setup([
      reply({
        content: [
          { type: "text", text: "Bon" },
          { type: "text", text: "jour" },
        ],
      }),
    ]);
    expect((await s.client.aiSearch(opts)).text).toBe("Bonjour");
  });

  it("n'envoie pas response_format et transmet le modèle :online tel quel", async () => {
    const s = setup([reply({ content: "ok" })]);
    await s.client.aiSearch({ ...opts, model: "google/gemini-2.5-flash:online" });
    const body = sentBody(s);
    expect(body.response_format).toBeUndefined();
    expect(body.model).toBe("google/gemini-2.5-flash:online");
    expect(body.usage).toEqual({ include: true });
  });

  it("sans clé : not_configured, sans réseau ni base", async () => {
    const s = setup([], { env: {} });
    await expect(s.client.aiSearch(opts)).rejects.toMatchObject({ code: "not_configured" });
    expect(s.fetch).not.toHaveBeenCalled();
    expect(s.ledger.monthCalls).toBe(0);
  });

  it("plafond atteint : cap_reached sans appel réseau", async () => {
    const s = setup([], { ledger: new FakeLedger(30, 30) });
    await expect(s.client.aiSearch(opts)).rejects.toMatchObject({ code: "cap_reached" });
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("réessaie après un 429 puis réussit", async () => {
    const s = setup([new Response(JSON.stringify({ error: { message: "trop" } }), { status: 429 }), reply({ content: "ok" })]);
    const r = await s.client.aiSearch(opts);
    expect(r.text).toBe("ok");
    expect(s.fetch).toHaveBeenCalledTimes(2);
    expect(s.sleep).toHaveBeenCalledTimes(1);
  });

  it("refus content_filter : erreur refused, dépense quand même enregistrée", async () => {
    const s = setup([reply({ content: "" }, {}, "content_filter")]);
    await expect(s.client.aiSearch(opts)).rejects.toMatchObject({ code: "refused" });
    expect(s.ledger.records).toHaveLength(1);
  });

  it("corps illisible : dépense estimée enregistrée puis erreur traduite", async () => {
    const s = setup([new Response("pas du json", { status: 200 })]);
    await expect(s.client.aiSearch(opts)).rejects.toMatchObject({ code: "network" });
    expect(s.ledger.records).toHaveLength(1);
    expect(s.ledger.records[0].costSource).toBe("computed");
  });

  it("signale la troncature et renvoie un texte vide sans seconde tentative", async () => {
    const s = setup([reply({ content: null }, {}, "length")]);
    const r = await s.client.aiSearch(opts);
    expect(r.truncated).toBe(true);
    expect(r.text).toBe("");
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });

  it("enregistre le coût rapporté (frais de recherche compris)", async () => {
    const s = setup([reply({ content: "ok" }, { usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.034 } })]);
    await s.client.aiSearch({ ...opts, siteId: "site-1" });
    expect(s.ledger.records).toHaveLength(1);
    expect(s.ledger.records[0]).toMatchObject({ costUsd: 0.034, costSource: "reported", usage: "other", siteId: "site-1", model: MODEL });
  });

  describe("minCostUsd (plancher)", () => {
    const noCost = { usage: { prompt_tokens: 10, completion_tokens: 5 } };

    it("relève le coût calculé au plancher, au compteur et dans usage", async () => {
      const s = setup([reply({ content: "ok" }, noCost)]);
      const r = await s.client.aiSearch({ ...opts, minCostUsd: 0.05 });
      expect(r.usage).toMatchObject({ costUsd: 0.05, costSource: "computed" });
      expect(s.ledger.records).toHaveLength(1);
      expect(s.ledger.records[0].costUsd).toBe(0.05);
    });

    it("ne baisse pas un coût calculé supérieur au plancher", async () => {
      const s = setup([reply({ content: "ok" }, noCost)]);
      const r = await s.client.aiSearch({ ...opts, minCostUsd: 0 });
      expect(r.usage.costUsd).toBeGreaterThanOrEqual(0);
      expect(s.ledger.records[0].costUsd).toBe(r.usage.costUsd);
    });

    it("n'est pas appliqué quand le coût est rapporté", async () => {
      const s = setup([reply({ content: "ok" }, { usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.002 } })]);
      const r = await s.client.aiSearch({ ...opts, minCostUsd: 0.05 });
      expect(r.usage).toMatchObject({ costUsd: 0.002, costSource: "reported" });
      expect(s.ledger.records[0].costUsd).toBe(0.002);
    });

    it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])("ignore la valeur invalide %s", async (bad) => {
      const s = setup([reply({ content: "ok" }, noCost)]);
      const r = await s.client.aiSearch({ ...opts, minCostUsd: bad });
      expect(Number.isFinite(r.usage.costUsd)).toBe(true);
      expect(r.usage.costUsd).toBeLessThan(0.01);
      expect(s.ledger.records[0].costUsd).toBe(r.usage.costUsd);
    });

    it("refus : l'erreur porte le coût enregistré (plancher appliqué si non rapporté)", async () => {
      const s = setup([reply({ content: "" }, noCost, "content_filter")]);
      const err = await s.client.aiSearch({ ...opts, minCostUsd: 0.05 }).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: "refused", costUsd: 0.05 });
      expect(s.ledger.records[0].costUsd).toBe(0.05);
    });

    it("refus avec coût rapporté : costUsd = coût rapporté", async () => {
      const s = setup([reply({ content: "" }, {}, "content_filter")]);
      const err = await s.client.aiSearch({ ...opts, minCostUsd: 0.5 }).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: "refused", costUsd: 0.012 });
    });

    it("corps illisible : l'erreur porte le coût enregistré", async () => {
      const s = setup([new Response("pas du json", { status: 200 })]);
      const err = await s.client.aiSearch({ ...opts, minCostUsd: 0.05 }).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: "network", costUsd: 0.05 });
      expect(s.ledger.records[0].costUsd).toBe(0.05);
    });

    it("erreur réseau avant réponse : pas de costUsd", async () => {
      const s = setup([new Error("x"), new Error("x"), new Error("x")]);
      const err = await s.client.aiSearch({ ...opts, minCostUsd: 0.05 }).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: "network" });
      expect((err as { costUsd?: number }).costUsd).toBeUndefined();
      expect(s.ledger.records).toHaveLength(0);
    });

    it("erreur HTTP 5xx : pas de costUsd", async () => {
      const s = setup([new Response("{}", { status: 500 }), new Response("{}", { status: 500 }), new Response("{}", { status: 500 })]);
      const err = await s.client.aiSearch({ ...opts, minCostUsd: 0.05 }).catch((e: unknown) => e);
      expect((err as { costUsd?: number }).costUsd).toBeUndefined();
    });
  });

  it("la clé n'apparaît jamais dans une erreur", async () => {
    const s = setup([new Response(JSON.stringify({ error: { message: `clé ${KEY} invalide` } }), { status: 401 })]);
    const err = await s.client.aiSearch(opts).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).not.toContain(KEY);
    expect(JSON.stringify(err)).not.toContain(KEY);
  });
});
