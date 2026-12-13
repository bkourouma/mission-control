/** Port IA du chat (OpenRouter avec outils, en flux) : faux `fetch` SSE, faux compteur, aucun réseau. */
import { describe, expect, it, vi } from "vitest";

vi.mock("./spend", () => ({
  createPrismaAiSpendLedger: vi.fn(() => {
    throw new Error("Le compteur réel ne doit pas être utilisé dans ces tests.");
  }),
  getAiSpend: vi.fn(),
  setAiMonthlyCap: vi.fn(),
}));

import { CHAT_MAX_JETONS_SORTIE, type RequeteModele } from "@/lib/seo/chat/moteur-types";
import type { OutilApi } from "@/lib/seo/chat/outils/contrat";
import { AiError } from "./errors";
import { AssembleurAppelsOutils, construireCorps, creerPortIaOpenRouter, messageSysteme, OPENROUTER_URL } from "./outils-client";
import type { AiSpendEntry, AiSpendLedger } from "./types";

const KEY = "sk-or-test-SECRET";
const SONNET = "anthropic/claude-sonnet-5.5";
const AUTRE = "deepseek/deepseek-v4.1-flash-1017";
const NOW = new Date("2026-12-12T10:00:00Z");

class FauxCompteur implements AiSpendLedger {
  enregistrements: AiSpendEntry[] = [];
  constructor(
    public total = 0,
    public plafond = 30,
  ) {}
  async monthTotal(): Promise<number> {
    return this.total;
  }
  async getCap(): Promise<number> {
    return this.plafond;
  }
  async record(entry: AiSpendEntry): Promise<void> {
    this.enregistrements.push(entry);
  }
}

const OUTIL: OutilApi = {
  type: "function",
  function: { name: "lire_positions", description: "Lit les positions.", parameters: { type: "object", properties: {}, required: [], additionalProperties: false }, strict: true },
};

function requete(partiel: Partial<RequeteModele> = {}): RequeteModele {
  return {
    modele: SONNET,
    systeme: [
      { texte: "Règles stables.", stable: true },
      { texte: "Date du jour.", stable: false },
    ],
    messages: [{ role: "user", content: "Bonjour" }],
    outils: [OUTIL],
    sansOutil: false,
    siteId: "site-1",
    ...partiel,
  };
}

const enc = new TextEncoder();
const paquet = (choice: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  `data: ${JSON.stringify({ id: "gen-1", model: SONNET, choices: [choice], ...extra })}\n\n`;
const delta = (d: Record<string, unknown>, finish: string | null = null) => paquet({ delta: d, finish_reason: finish });
const usage = (u: Record<string, unknown>, finish = "stop") => paquet({ delta: {}, finish_reason: finish }, { usage: u });
const FIN = "data: [DONE]\n\n";

function sse(parts: string[], opts: { erreurApres?: boolean; signal?: AbortSignal | null; suspendre?: boolean } = {}): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      opts.signal?.addEventListener("abort", () => controller.error(new DOMException("annulé", "AbortError")));
    },
    pull(controller) {
      if (i < parts.length) controller.enqueue(enc.encode(parts[i++]));
      else if (opts.erreurApres) controller.error(new Error(`coupure ${KEY}`));
      else if (!opts.suspendre) controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const erreurHttp = (status: number, message = "erreur", headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message } }), { status, headers });

type Reponse = Response | Error | (() => Response | Promise<Response>);

function monter(reponses: Reponse[], opts: { env?: Record<string, string | undefined>; compteur?: FauxCompteur } = {}) {
  const file = [...reponses];
  const faux = vi.fn(async (...args: [string, RequestInit?]) => {
    void args;
    const suivante = file.shift();
    if (suivante === undefined) throw new Error("Aucune réponse simulée restante.");
    if (suivante instanceof Error) throw suivante;
    return typeof suivante === "function" ? suivante() : suivante;
  });
  const compteur = opts.compteur ?? new FauxCompteur();
  const sleep = vi.fn(async (...args: [number]) => void args);
  const port = creerPortIaOpenRouter({
    fetch: faux,
    env: opts.env ?? { OPENROUTER_API_KEY: KEY },
    ledger: compteur,
    now: () => NOW,
    sleep,
  });
  return { port, faux, compteur, sleep };
}

const corps = (faux: ReturnType<typeof monter>["faux"], appel = 0) => JSON.parse((faux.mock.calls[appel]![1] as RequestInit).body as string);

async function lire(flux: AsyncIterable<string>): Promise<string[]> {
  const fragments: string[] = [];
  for await (const f of flux) fragments.push(f);
  return fragments;
}

describe("flux : texte", () => {
  it("réponse texte simple, usage et coût rapportés", async () => {
    const { port, compteur } = monter([
      sse([delta({ content: "Bonjour !" }), usage({ prompt_tokens: 1000, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 400 }, cost: 0.0042 }), FIN]),
    ]);
    const flux = port.flux(requete());
    expect(await lire(flux)).toEqual(["Bonjour !"]);
    const r = await flux.result();
    expect(r).toMatchObject({
      texte: "Bonjour !",
      appelsOutils: [],
      finishReason: "stop",
      tronque: false,
      model: SONNET,
      raisonnementDetails: null,
      usage: { inputTokens: 1000, outputTokens: 20, cachedTokens: 400, costUsd: 0.0042 },
    });
    expect(compteur.enregistrements).toHaveLength(1);
  });

  it("plusieurs fragments de texte, bilan lu sans itérer d'abord", async () => {
    const { port } = monter([sse([delta({ content: "Il " }), delta({ content: "fait " }), delta({ content: "beau." }, "stop"), usage({ prompt_tokens: 10, completion_tokens: 3, cost: 0.001 }), FIN])]);
    const flux = port.flux(requete());
    const r = await flux.result();
    expect(r.texte).toBe("Il fait beau.");
  });

  it("coût calculé d'après les jetons quand le fournisseur n'en rapporte pas", async () => {
    const { port, compteur } = monter([sse([delta({ content: "ok" }), usage({ prompt_tokens: 1_000_000, completion_tokens: 100_000, prompt_tokens_details: { cached_tokens: 500_000 } }), FIN])]);
    const r = await port.flux(requete()).result();
    // Sonnet : 2 $ entrée, 0,1 $ cache, 10 $ sortie par million : 0,5 M x 2 + 0,5 M x 0,1 + 0,1 M x 10 = 2,05
    expect(r.usage.costUsd).toBeCloseTo(2.05, 6);
    expect(compteur.enregistrements[0]).toMatchObject({ costSource: "computed", usage: "chat", siteId: "site-1", model: SONNET });
  });

  it("tronqué quand finish_reason vaut length", async () => {
    const { port } = monter([sse([delta({ content: "début" }), usage({ prompt_tokens: 5, completion_tokens: 8000, cost: 0.08 }, "length"), FIN])]);
    const r = await port.flux(requete()).result();
    expect(r).toMatchObject({ tronque: true, finishReason: "length" });
  });
});

describe("flux : appels d'outils", () => {
  it("un appel dont les arguments arrivent en 6 morceaux, nom fragmenté", async () => {
    const morceaux = ['{"si', 'teId"', ":", '"site-', '1","jours"', ":30}"];
    const { port } = monter([
      sse([
        delta({ tool_calls: [{ index: 0, id: "call_abc", type: "function", function: { name: "lire_", arguments: "" } }] }),
        delta({ tool_calls: [{ index: 0, function: { name: "positions" } }] }),
        ...morceaux.map((m) => delta({ tool_calls: [{ index: 0, function: { arguments: m } }] })),
        delta({}, "tool_calls"),
        usage({ prompt_tokens: 50, completion_tokens: 30, cost: 0.002 }, "tool_calls"),
        FIN,
      ]),
    ]);
    const r = await port.flux(requete()).result();
    expect(r.appelsOutils).toEqual([{ id: "call_abc", nom: "lire_positions", arguments: '{"siteId":"site-1","jours":30}' }]);
    expect(r.finishReason).toBe("tool_calls");
    expect(JSON.parse(r.appelsOutils[0]!.arguments)).toEqual({ siteId: "site-1", jours: 30 });
  });

  it("deux appels entrelacés par index", async () => {
    const { port } = monter([
      sse([
        delta({ content: "Je regarde." }),
        delta({ tool_calls: [{ index: 0, id: "a", function: { name: "lire_positions", arguments: '{"x"' } }] }),
        delta({ tool_calls: [{ index: 1, id: "b", function: { name: "lire_liens", arguments: '{"y"' } }] }),
        delta({ tool_calls: [{ index: 0, function: { arguments: ":1}" } }] }),
        delta({ tool_calls: [{ index: 1, function: { arguments: ":2}" } }] }),
        usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0.001 }, "tool_calls"),
        FIN,
      ]),
    ]);
    const r = await port.flux(requete()).result();
    expect(r.texte).toBe("Je regarde.");
    expect(r.appelsOutils).toEqual([
      { id: "a", nom: "lire_positions", arguments: '{"x":1}' },
      { id: "b", nom: "lire_liens", arguments: '{"y":2}' },
    ]);
  });

  it("sans index et sans id : identifiants générés, arguments vides = chaîne vide", async () => {
    const { port } = monter([
      sse([
        delta({ tool_calls: [{ function: { name: "lire_positions" } }] }),
        delta({ tool_calls: [{ function: { arguments: "{}" } }] }),
        delta({ tool_calls: [{ id: "x1", function: { name: "lire_liens" } }] }),
        delta({ tool_calls: [{ id: "x2", function: { name: "lire_audit", arguments: "" } }] }),
        usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0 }, "tool_calls"),
        FIN,
      ]),
    ]);
    const r = await port.flux(requete()).result();
    expect(r.appelsOutils).toEqual([
      { id: "call_1", nom: "lire_positions", arguments: "{}" },
      { id: "x1", nom: "lire_liens", arguments: "" },
      { id: "x2", nom: "lire_audit", arguments: "" },
    ]);
  });

  it("un fournisseur qui réutilise l'index 0 avec de nouveaux id ouvre de nouveaux appels", async () => {
    const { port } = monter([
      sse([
        delta({ tool_calls: [{ index: 0, id: "p", function: { name: "lire_positions", arguments: "{}" } }] }),
        delta({ tool_calls: [{ index: 0, id: "q", function: { name: "lire_liens", arguments: "{}" } }] }),
        usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0 }, "tool_calls"),
        FIN,
      ]),
    ]);
    const r = await port.flux(requete()).result();
    expect(r.appelsOutils.map((a) => [a.id, a.nom])).toEqual([["p", "lire_positions"], ["q", "lire_liens"]]);
  });

  it("identifiants en double rendus uniques", () => {
    const a = new AssembleurAppelsOutils();
    a.ajouter({ index: 0, id: "dup", function: { name: "a", arguments: "{}" } });
    a.ajouter({ index: 1, id: "dup", function: { name: "b", arguments: "{}" } });
    a.ajouter({ index: 2, function: { name: "c" } });
    a.ajouter("n'importe quoi");
    expect(a.resultat().map((x) => x.id)).toEqual(["dup", "dup_2", "call_3"]);
  });

  it("reasoning_details accumulés dans l'ordre, le texte de raisonnement est ignoré", async () => {
    const { port } = monter([
      sse([
        delta({ reasoning: "je réfléchis", reasoning_details: [{ type: "reasoning.text", text: "un", index: 0 }] }),
        delta({ reasoning_details: [{ type: "reasoning.text", text: "deux", index: 0 }, { type: "reasoning.encrypted", data: "zz" }] }),
        delta({ content: "Réponse" }),
        usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0 }),
        FIN,
      ]),
    ]);
    const flux = port.flux(requete());
    expect(await lire(flux)).toEqual(["Réponse"]);
    const r = await flux.result();
    expect(r.texte).toBe("Réponse");
    expect(r.raisonnementDetails).toEqual([
      { type: "reasoning.text", text: "un", index: 0 },
      { type: "reasoning.text", text: "deux", index: 0 },
      { type: "reasoning.encrypted", data: "zz" },
    ]);
  });
});

describe("refus du modèle", () => {
  it("finish_reason content_filter : AiError refused, dépense enregistrée une fois", async () => {
    const { port, compteur } = monter([sse([delta({ content: "…" }), usage({ prompt_tokens: 10, completion_tokens: 1, cost: 0.001 }, "content_filter"), FIN])]);
    const flux = port.flux(requete());
    await expect(lire(flux)).rejects.toMatchObject({ code: "refused" });
    await expect(flux.result()).rejects.toMatchObject({ code: "refused" });
    expect(compteur.enregistrements).toHaveLength(1);
  });

  it("delta.refusal : AiError refused", async () => {
    const { port } = monter([sse([delta({ refusal: "Je ne peux pas." }), usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0 }), FIN])]);
    await expect(port.flux(requete()).result()).rejects.toBeInstanceOf(AiError);
  });
});

describe("dépense", () => {
  it("flux coupé en erreur : une seule dépense (estimation prudente), erreur sans clé", async () => {
    const { port, compteur } = monter([sse([delta({ content: "abcdef" }), delta({ tool_calls: [{ index: 0, id: "a", function: { name: "lire_positions", arguments: "x".repeat(300) } }] })], { erreurApres: true })]);
    const flux = port.flux(requete());
    let erreur: unknown;
    try {
      await lire(flux);
    } catch (e) {
      erreur = e;
    }
    expect(erreur).toBeInstanceOf(AiError);
    expect(JSON.stringify(erreur) + String((erreur as Error).message)).not.toContain(KEY);
    await expect(flux.result()).rejects.toBeInstanceOf(AiError);
    expect(compteur.enregistrements).toHaveLength(1);
    const e = compteur.enregistrements[0]!;
    expect(e).toMatchObject({ usage: "chat", siteId: "site-1", costSource: "computed" });
    expect(e.outputTokens).toBe(Math.ceil((6 + 300 + "lire_positions".length) / 3));
    expect(e.inputTokens).toBeGreaterThan(0);
    // L'erreur porte exactement l'usage enregistré (itération ET result()).
    expect(erreur).toMatchObject({ costUsd: e.costUsd, inputTokens: e.inputTokens, outputTokens: e.outputTokens });
    expect(e.costUsd).toBeGreaterThan(0);
    await expect(flux.result()).rejects.toMatchObject({ costUsd: e.costUsd, inputTokens: e.inputTokens, outputTokens: e.outputTokens });
  });

  it("flux interrompu par signal : aborted, une seule dépense", async () => {
    const controle = new AbortController();
    const { port, compteur, faux } = monter([() => sse([delta({ content: "début" })], { suspendre: true, signal: controle.signal })]);
    const flux = port.flux(requete({ signal: controle.signal }));
    const it = flux[Symbol.asyncIterator]();
    expect((await it.next()).value).toBe("début");
    controle.abort();
    await expect(it.next()).rejects.toMatchObject({ code: "aborted" });
    await expect(flux.result()).rejects.toMatchObject({ code: "aborted" });
    expect(compteur.enregistrements).toHaveLength(1);
    const enregistre = compteur.enregistrements[0]!;
    expect(enregistre.costUsd).toBeGreaterThan(0);
    await expect(flux.result()).rejects.toMatchObject({
      costUsd: enregistre.costUsd,
      inputTokens: enregistre.inputTokens,
      outputTokens: enregistre.outputTokens,
    });
    expect(faux).toHaveBeenCalledTimes(1);
  });

  it("arrêt de la lecture par le consommateur : une seule dépense", async () => {
    const { port, compteur } = monter([() => sse([delta({ content: "a" }), delta({ content: "b" })], { suspendre: true })]);
    const flux = port.flux(requete());
    for await (const f of flux) {
      void f;
      break;
    }
    expect(compteur.enregistrements).toHaveLength(1);
  });

  it("une dépense par appel, pour deux appels", async () => {
    const ok = () => sse([delta({ content: "ok" }), usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0.001 }), FIN]);
    const { port, compteur } = monter([ok(), ok()]);
    await port.flux(requete()).result();
    await port.flux(requete({ siteId: null })).result();
    expect(compteur.enregistrements.map((e) => e.siteId)).toEqual(["site-1", null]);
  });
});

describe("coût d'un appel en erreur", () => {
  it("paquet d'usage reçu avant la coupure : l'erreur porte le coût rapporté", async () => {
    const { port, compteur } = monter([
      sse([delta({ content: "a" }), usage({ prompt_tokens: 120, completion_tokens: 7, cost: 0.0042 }, "stop")], { erreurApres: true }),
    ]);
    const flux = port.flux(requete());
    await expect(lire(flux)).rejects.toMatchObject({ costUsd: 0.0042, inputTokens: 120, outputTokens: 7 });
    expect(compteur.enregistrements).toHaveLength(1);
    expect(compteur.enregistrements[0]).toMatchObject({ costUsd: 0.0042, costSource: "reported" });
  });

  it("refus content_filter : dépense enregistrée une fois, erreur avec coût", async () => {
    const { port, compteur } = monter([sse([delta({ content: "x" }), usage({ prompt_tokens: 10, completion_tokens: 1, cost: 0.001 }, "content_filter"), FIN])]);
    await expect(port.flux(requete()).result()).rejects.toMatchObject({ code: "refused", costUsd: 0.001, inputTokens: 10, outputTokens: 1 });
    expect(compteur.enregistrements).toHaveLength(1);
  });

  it("erreur avant l'envoi : ni coût sur l'erreur, ni dépense", async () => {
    const { port, compteur } = monter([erreurHttp(401)]);
    const erreur = await port.flux(requete()).result().catch((e: unknown) => e);
    expect(erreur).toMatchObject({ code: "auth", status: 401 });
    expect((erreur as AiError).costUsd).toBeUndefined();
    expect(compteur.enregistrements).toHaveLength(0);
  });

  it("le code, le message et le statut de l'erreur d'origine sont conservés", async () => {
    const paquetErreur = `data: ${JSON.stringify({ error: { code: 429, message: "trop vite" } })}\n\n`;
    const { port } = monter([sse([delta({ content: "a" }), paquetErreur])]);
    await expect(port.flux(requete()).result()).rejects.toMatchObject({ code: "rate_limited", status: 429, costUsd: expect.any(Number) });
  });
});

describe("erreurs avant le flux", () => {
  it("401 : auth, aucune dépense", async () => {
    const { port, compteur } = monter([erreurHttp(401, `clé ${KEY} refusée`)]);
    const flux = port.flux(requete());
    const erreur = await lire(flux).catch((e: unknown) => e);
    expect(erreur).toMatchObject({ code: "auth", status: 401 });
    expect(String((erreur as Error).message)).not.toContain(KEY);
    expect(compteur.enregistrements).toHaveLength(0);
  });

  it("402 : crédit épuisé", async () => {
    const { port } = monter([erreurHttp(402)]);
    await expect(port.flux(requete()).result()).rejects.toMatchObject({ code: "credit" });
  });

  it("429 puis succès : reprise, une seule dépense", async () => {
    const { port, faux, sleep, compteur } = monter([
      erreurHttp(429, "trop vite", { "retry-after": "2" }),
      sse([delta({ content: "ok" }), usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0.001 }), FIN]),
    ]);
    const r = await port.flux(requete()).result();
    expect(r.texte).toBe("ok");
    expect(faux).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(compteur.enregistrements).toHaveLength(1);
  });

  it("pas de reprise après le premier octet de flux", async () => {
    const { port, faux } = monter([sse([delta({ content: "a" })], { erreurApres: true })]);
    await expect(port.flux(requete()).result()).rejects.toBeInstanceOf(AiError);
    expect(faux).toHaveBeenCalledTimes(1);
  });

  it("clé absente : not_configured, aucun appel", async () => {
    const { port, faux } = monter([], { env: {} });
    expect(port.etat().configure).toBe(false);
    await expect(port.flux(requete()).result()).rejects.toMatchObject({ code: "not_configured" });
    expect(faux).not.toHaveBeenCalled();
  });

  it("plafond IA global atteint : cap_reached, aucun appel, aucune dépense", async () => {
    const compteur = new FauxCompteur(29.99, 30);
    const { port, faux } = monter([], { compteur });
    const flux = port.flux(requete());
    await expect(lire(flux)).rejects.toMatchObject({ code: "cap_reached" });
    expect(faux).not.toHaveBeenCalled();
    expect(compteur.enregistrements).toHaveLength(0);
  });
});

describe("corps de la requête", () => {
  const reponseOk = () => sse([delta({ content: "ok" }), usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0 }), FIN]);

  it("Anthropic : blocs system avec cache_control sur les stables, cache automatique, reasoning au plus bas", async () => {
    const { port, faux } = monter([reponseOk()]);
    await port.flux(requete()).result();
    const [url, init] = faux.mock.calls[0]!;
    expect(url).toBe(OPENROUTER_URL);
    expect((init as RequestInit).headers).toMatchObject({ Authorization: `Bearer ${KEY}` });
    const c = corps(faux);
    expect(c).toMatchObject({
      model: SONNET,
      stream: true,
      usage: { include: true },
      max_tokens: CHAT_MAX_JETONS_SORTIE,
      reasoning: { effort: "low", exclude: true },
      cache_control: { type: "ephemeral" },
      tools: [OUTIL],
      tool_choice: "auto",
    });
    expect(c.messages[0]).toEqual({
      role: "system",
      content: [
        { type: "text", text: "Règles stables.", cache_control: { type: "ephemeral" } },
        { type: "text", text: "Date du jour." },
      ],
    });
    expect(c.messages[1]).toEqual({ role: "user", content: "Bonjour" });
  });

  it("autre modèle : system en chaîne simple, stables d'abord, aucun cache_control", async () => {
    const { port, faux } = monter([reponseOk()]);
    await port.flux(requete({ modele: AUTRE, systeme: [{ texte: "Dyn.", stable: false }, { texte: "Stable.", stable: true }] })).result();
    const c = corps(faux);
    expect(c.messages[0]).toEqual({ role: "system", content: "Stable.\n\nDyn." });
    expect(JSON.stringify(c)).not.toContain("cache_control");
    expect(c.reasoning).toEqual({ effort: "low", exclude: true });
  });

  it("sansOutil : tool_choice none, outils conservés", async () => {
    const { port, faux } = monter([reponseOk()]);
    await port.flux(requete({ sansOutil: true })).result();
    expect(corps(faux)).toMatchObject({ tool_choice: "none", tools: [OUTIL] });
  });

  it("sans outils : ni tools ni tool_choice ; maxJetonsSortie respecté ; historique d'outils transmis", async () => {
    const { port, faux } = monter([reponseOk()]);
    await port
      .flux(
        requete({
          outils: [],
          maxJetonsSortie: 500,
          messages: [
            { role: "user", content: "a" },
            { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "lire_positions", arguments: "{}" } }], reasoning_details: [{ t: 1 }] },
            { role: "tool", tool_call_id: "c1", content: "{}" },
          ],
        }),
      )
      .result();
    const c = corps(faux);
    expect(c).not.toHaveProperty("tools");
    expect(c).not.toHaveProperty("tool_choice");
    expect(c.max_tokens).toBe(500);
    expect(c.messages[2]).toMatchObject({ role: "assistant", content: null, reasoning_details: [{ t: 1 }] });
    expect(c.messages[3]).toEqual({ role: "tool", tool_call_id: "c1", content: "{}" });
  });

  it("plafond de jetons trop bas : le plafond global est contrôlé avec max_tokens", async () => {
    const compteur = new FauxCompteur(29.9, 30);
    const { port } = monter([], { compteur });
    // 8000 jetons de sortie à 10 $/M = 0,08 $ : dépasse le reste (0,10 $) avec l'entrée.
    await expect(port.flux(requete({ maxJetonsSortie: 20_000 })).result()).rejects.toMatchObject({ code: "cap_reached" });
  });
});

describe("OPENROUTER_BASE_URL", () => {
  const ok = () => sse([delta({ content: "ok" }), usage({ prompt_tokens: 1, completion_tokens: 1, cost: 0 }), FIN]);

  it("surchargée, sans / final, lue à l'appel", async () => {
    const env: Record<string, string | undefined> = { OPENROUTER_API_KEY: KEY, OPENROUTER_BASE_URL: "http://127.0.0.1:4010/v1/" };
    const { port, faux } = monter([ok(), ok()], { env });
    await port.flux(requete()).result();
    expect(faux.mock.calls[0]![0]).toBe("http://127.0.0.1:4010/v1/chat/completions");
    env.OPENROUTER_BASE_URL = undefined;
    await port.flux(requete()).result();
    expect(faux.mock.calls[1]![0]).toBe(OPENROUTER_URL);
  });

  it("en production : ignorée sauf hôte local (la clé ne part que chez OpenRouter)", async () => {
    for (const [valeur, attendu] of [
      ["https://exemple.test/v1", OPENROUTER_URL],
      ["http://10.0.0.5:4010/v1", OPENROUTER_URL],
      ["texte-invalide", OPENROUTER_URL],
      ["http://127.0.0.1:4010/v1", "http://127.0.0.1:4010/v1/chat/completions"],
      ["http://localhost:4010/v1", "http://localhost:4010/v1/chat/completions"],
      ["http://[::1]:4010/v1", "http://[::1]:4010/v1/chat/completions"],
    ] as const) {
      const { port, faux } = monter([ok()], { env: { OPENROUTER_API_KEY: KEY, OPENROUTER_BASE_URL: valeur, NODE_ENV: "production" } });
      await port.flux(requete()).result();
      expect(faux.mock.calls[0]![0]).toBe(attendu);
    }
  });

  it("refusée si ce n'est pas du http(s), sans reprendre la valeur ni appeler le réseau", async () => {
    for (const valeur of ["file:///etc/passwd", "ftp://hote", "texte-invalide", "javascript:alert(1)"]) {
      const { port, faux, compteur } = monter([], { env: { OPENROUTER_API_KEY: KEY, OPENROUTER_BASE_URL: valeur } });
      const erreur = await port.flux(requete()).result().catch((e: unknown) => e);
      expect(erreur).toBeInstanceOf(AiError);
      expect((erreur as Error).message).toContain("OPENROUTER_BASE_URL");
      expect((erreur as Error).message).not.toContain(valeur);
      expect(faux).not.toHaveBeenCalled();
      expect(compteur.enregistrements).toHaveLength(0);
    }
  });
});

describe("etat", () => {
  it("configuré selon la clé, modèle de chatModel()", () => {
    expect(monter([], { env: { OPENROUTER_API_KEY: "  " } }).port.etat()).toEqual({ configure: false, modele: SONNET });
    expect(monter([], { env: { OPENROUTER_API_KEY: KEY, SEO_CHAT_MODEL: "autre/modele" } }).port.etat()).toEqual({ configure: true, modele: "autre/modele" });
  });
});

describe("cache : préfixe stable", () => {
  const sys = (dyn: string) => [
    { texte: "Règles stables A.", stable: true },
    { texte: dyn, stable: false },
    { texte: "Règles stables B.", stable: true },
  ];
  const OUTILS: OutilApi[] = [OUTIL];

  it("Anthropic : tous les blocs stables marqués, bloc dynamique non marqué et placé après", () => {
    const m = messageSysteme(sys("Date : lundi."), SONNET) as { content: Array<Record<string, unknown>> };
    expect(m.content).toEqual([
      { type: "text", text: "Règles stables A.", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Règles stables B.", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Date : lundi." },
    ]);
  });

  it("au plus 3 blocs marqués (le champ de niveau supérieur prend le 4e point d'arrêt)", () => {
    const blocs = Array.from({ length: 6 }, (_, i) => ({ texte: `S${i}`, stable: true }));
    const m = messageSysteme(blocs, SONNET) as { content: Array<Record<string, unknown>> };
    expect(m.content.filter((b) => "cache_control" in b)).toHaveLength(3);
    // ce sont les derniers : le cache couvre le préfixe jusqu'au dernier bloc marqué
    expect(m.content.slice(-3).every((b) => "cache_control" in b)).toBe(true);
  });

  it("cache_control de niveau supérieur seulement pour anthropic/", () => {
    const base = requete({ systeme: sys("d"), outils: OUTILS });
    expect(construireCorps(base).body.cache_control).toEqual({ type: "ephemeral" });
    expect(construireCorps({ ...base, modele: AUTRE }).body).not.toHaveProperty("cache_control");
  });

  it("modèle non Anthropic : message système en chaîne simple", () => {
    const m = messageSysteme(sys("Dyn."), AUTRE);
    expect(m).toEqual({ role: "system", content: "Règles stables A.\n\nRègles stables B.\n\nDyn." });
  });

  it("outils et bloc stable identiques octet pour octet ; seul le bloc dynamique change", () => {
    const a = construireCorps(requete({ systeme: sys("Date : lundi."), outils: OUTILS })).body;
    const b = construireCorps(requete({ systeme: sys("Date : mardi, autre contexte."), outils: OUTILS })).body;
    expect(JSON.stringify(a.tools)).toBe(JSON.stringify(b.tools));
    const ca = ((a.messages as Array<{ content: unknown[] }>)[0]!).content;
    const cb = ((b.messages as Array<{ content: unknown[] }>)[0]!).content;
    expect(JSON.stringify(ca.slice(0, 2))).toBe(JSON.stringify(cb.slice(0, 2)));
    expect(JSON.stringify(ca[2])).not.toBe(JSON.stringify(cb[2]));
  });
});
