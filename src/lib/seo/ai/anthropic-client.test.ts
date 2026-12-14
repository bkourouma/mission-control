/** Port IA du chat sur l'API Anthropic directe : faux `fetch` SSE au format Messages, faux compteur, aucun réseau. */
import { describe, expect, it, vi } from "vitest";

vi.mock("./spend", () => ({
  createPrismaAiSpendLedger: vi.fn(() => {
    throw new Error("Le compteur réel ne doit pas être utilisé dans ces tests.");
  }),
  getAiSpend: vi.fn(),
  setAiMonthlyCap: vi.fn(),
}));

import type { RequeteModele } from "@/lib/seo/chat/moteur-types";
import type { OutilApi } from "@/lib/seo/chat/outils/contrat";
import { construireRequeteAnthropic } from "./anthropic-requete";
import { ANTHROPIC_VERSION_PAR_DEFAUT, creerPortIaAnthropic, effortDepuisEnv, finishReasonDepuis } from "./anthropic-client";
import { AiError } from "./errors";
import type { AiSpendEntry, AiSpendLedger } from "./types";

const KEY = "sk-ant-api03-SECRET-test";
const SONNET = "anthropic/claude-sonnet-5.5";
const NOW = new Date("2026-12-14T10:00:00Z");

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

// ── Flux SSE au format Messages ───────────────────────────────
const enc = new TextEncoder();
const evt = (type: string, donnees: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...donnees })}\n\n`;
const debut = (usage: Record<string, unknown> = { input_tokens: 600, cache_read_input_tokens: 400, cache_creation_input_tokens: 1000, output_tokens: 1 }, modele = "claude-sonnet-5-5") =>
  evt("message_start", { message: { id: "msg_01ABC", type: "message", role: "assistant", content: [], model: modele, stop_reason: null, usage } });
const blocTexte = (index: number, morceaux: string[]) => [
  evt("content_block_start", { index, content_block: { type: "text", text: "" } }),
  ...morceaux.map((text) => evt("content_block_delta", { index, delta: { type: "text_delta", text } })),
  evt("content_block_stop", { index }),
];
const blocOutil = (index: number, id: string, nom: string, json: string[]) => [
  evt("content_block_start", { index, content_block: { type: "tool_use", id, name: nom, input: {} } }),
  ...json.map((partial_json) => evt("content_block_delta", { index, delta: { type: "input_json_delta", partial_json } })),
  evt("content_block_stop", { index }),
];
const blocPensee = (index: number, signature: string) => [
  evt("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } }),
  evt("content_block_delta", { index, delta: { type: "thinking_delta", thinking: "" } }),
  evt("content_block_delta", { index, delta: { type: "signature_delta", signature } }),
  evt("content_block_stop", { index }),
];
const fin = (stop_reason: string, sortie = 20) => [evt("message_delta", { delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: sortie } }), evt("message_stop", {})];
const PING = evt("ping", {});

function sse(parts: string[], opts: { erreurApres?: boolean; suspendre?: boolean; signal?: AbortSignal | null } = {}): Response {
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

const erreurHttp = (status: number, type: string, message = "erreur", headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ type: "error", error: { type, message } }), { status, headers });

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
  const port = creerPortIaAnthropic({ fetch: faux, env: opts.env ?? { ANTHROPIC_API_KEY: KEY }, ledger: compteur, now: () => NOW, sleep });
  return { port, faux, compteur, sleep };
}

const corps = (faux: ReturnType<typeof monter>["faux"], appel = 0) => JSON.parse((faux.mock.calls[appel]![1] as RequestInit).body as string);
const entetes = (faux: ReturnType<typeof monter>["faux"], appel = 0) => (faux.mock.calls[appel]![1] as RequestInit).headers as Record<string, string>;

async function lire(flux: AsyncIterable<string>): Promise<string[]> {
  const fragments: string[] = [];
  for await (const f of flux) fragments.push(f);
  return fragments;
}

describe("état", () => {
  it("configuré seulement avec ANTHROPIC_API_KEY ; le modèle affiché est celui du chat", () => {
    expect(monter([]).port.etat()).toEqual({ configure: true, modele: SONNET });
    expect(monter([], { env: { ANTHROPIC_API_KEY: "  " } }).port.etat().configure).toBe(false);
    expect(monter([], { env: { ANTHROPIC_API_KEY: KEY, SEO_CHAT_MODEL: "claude-haiku-5-5" } }).port.etat().modele).toBe("claude-haiku-5-5");
  });
});

describe("flux : texte", () => {
  it("réponse texte : fragments, jetons de l'API, coût calculé avec cache lu et écrit, dépense « chat » enregistrée une fois", async () => {
    const { port, compteur, faux } = monter([sse([debut(), PING, ...blocTexte(0, ["Bon", "jour !"]), ...fin("end_turn", 20)])]);
    const flux = port.flux(requete());
    expect(await lire(flux)).toEqual(["Bon", "jour !"]);
    const r = await flux.result();
    expect(r.texte).toBe("Bonjour !");
    expect(r.finishReason).toBe("stop");
    expect(r.tronque).toBe(false);
    expect(r.appelsOutils).toEqual([]);
    expect(r.raisonnementDetails).toBeNull();
    expect(r.model).toBe("claude-sonnet-5-5");
    // (600 x 2 + 400 x 0,10 + 1000 x 2,50 + 20 x 10) / 1e6
    expect(r.usage).toEqual({ inputTokens: 2000, outputTokens: 20, cachedTokens: 400, costUsd: 0.00394 });
    expect(compteur.enregistrements).toEqual([
      {
        month: "2026-12",
        usage: "chat",
        model: "claude-sonnet-5-5",
        inputTokens: 2000,
        outputTokens: 20,
        cachedTokens: 400,
        costUsd: 0.00394,
        costSource: "computed",
        generationId: "msg_01ABC",
        documentId: null,
        siteId: "site-1",
      },
    ]);
    expect(faux).toHaveBeenCalledTimes(1);
  });

  it("result() seul (sans itérer) consomme le flux", async () => {
    const { port, compteur } = monter([sse([debut(), ...blocTexte(0, ["Salut"]), ...fin("end_turn", 5)])]);
    expect((await port.flux(requete()).result()).texte).toBe("Salut");
    expect(compteur.enregistrements).toHaveLength(1);
  });

  it("max_tokens : tronqué ; l'identifiant de modèle de l'API remplace celui de la requête", async () => {
    const { port } = monter([sse([debut(undefined, "claude-sonnet-5-5"), ...blocTexte(0, ["Début"]), ...fin("max_tokens", 8000)])]);
    const r = await port.flux(requete()).result();
    expect(r.tronque).toBe(true);
    expect(r.finishReason).toBe("length");
  });
});

describe("requête envoyée", () => {
  it("adresse, en-têtes, corps : système et outils en cache, effort bas, aucune pensée forcée", async () => {
    const { port, faux } = monter([sse([debut(), ...blocTexte(0, ["ok"]), ...fin("end_turn")])]);
    await port.flux(requete()).result();
    expect(faux.mock.calls[0]![0]).toBe("https://api.anthropic.com/v1/messages");
    expect(entetes(faux)).toMatchObject({ "x-api-key": KEY, "anthropic-version": ANTHROPIC_VERSION_PAR_DEFAUT, "content-type": "application/json" });
    expect(entetes(faux)).not.toHaveProperty("authorization");
    expect((faux.mock.calls[0]![1] as RequestInit).redirect).toBe("error");
    const b = corps(faux);
    expect(b).toMatchObject({
      model: "claude-sonnet-5-5",
      stream: true,
      max_tokens: 8000,
      tool_choice: { type: "auto" },
      output_config: { effort: "low" },
      cache_control: { type: "ephemeral" },
    });
    expect(b).not.toHaveProperty("thinking");
    expect(b).not.toHaveProperty("temperature");
    expect(b.system).toEqual([
      { type: "text", text: "Règles stables.", cache_control: { type: "ephemeral" } },
      { type: "text", text: "Date du jour." },
    ]);
    expect(b.tools).toEqual([{ name: "lire_positions", description: "Lit les positions.", input_schema: OUTIL.function.parameters, cache_control: { type: "ephemeral" } }]);
    expect(b.messages).toEqual([{ role: "user", content: [{ type: "text", text: "Bonjour" }] }]);
    expect(JSON.stringify(b)).not.toContain(KEY);
  });

  it("sansOutil : tool_choice none (outils conservés) ; CHAT_EFFORT et ANTHROPIC_API_VERSION lus à l'appel", async () => {
    const { port, faux } = monter([sse([debut(), ...blocTexte(0, ["ok"]), ...fin("end_turn")])], {
      env: { ANTHROPIC_API_KEY: KEY, CHAT_EFFORT: "Medium", ANTHROPIC_API_VERSION: "2099-01-01" },
    });
    await port.flux(requete({ sansOutil: true })).result();
    expect(corps(faux).tool_choice).toEqual({ type: "none" });
    expect(corps(faux).tools).toHaveLength(1);
    expect(corps(faux).output_config).toEqual({ effort: "medium" });
    expect(entetes(faux)["anthropic-version"]).toBe("2099-01-01");
  });

  it("sans outil : ni tools ni tool_choice", async () => {
    const { port, faux } = monter([sse([debut(), ...blocTexte(0, ["ok"]), ...fin("end_turn")])]);
    await port.flux(requete({ outils: [] })).result();
    expect(corps(faux)).not.toHaveProperty("tools");
    expect(corps(faux)).not.toHaveProperty("tool_choice");
  });

  it("les identifiants OpenRouter sont convertis (table explicite) ; un modèle inconnu est refusé sans appel ni dépense", async () => {
    const haiku = monter([sse([debut(), ...blocTexte(0, ["ok"]), ...fin("end_turn")])]);
    await haiku.port.flux(requete({ modele: "anthropic/claude-haiku-5.5" })).result();
    expect(corps(haiku.faux).model).toBe("claude-haiku-5-5");

    const inconnu = monter([]);
    const flux = inconnu.port.flux(requete({ modele: "deepseek/deepseek-v4.1-flash-1017" }));
    await expect(lire(flux)).rejects.toMatchObject({ name: "AiError", code: "bad_request", message: expect.stringContaining("SEO_CHAT_MODEL") });
    await expect(flux.result()).rejects.toBeInstanceOf(AiError);
    expect(inconnu.faux).not.toHaveBeenCalled();
    expect(inconnu.compteur.enregistrements).toHaveLength(0);
  });

  it("tour d'outils : l'historique OpenAI est converti (tool_use, puis tool_result en tête du message user)", async () => {
    const { port, faux } = monter([sse([debut(), ...blocTexte(0, ["Voici."]), ...fin("end_turn")])]);
    await port.flux(
      requete({
        messages: [
          { role: "user", content: "Positions ?" },
          { role: "assistant", content: null, tool_calls: [{ id: "toolu_1", type: "function", function: { name: "lire_positions", arguments: "{}" } }] },
          { role: "tool", tool_call_id: "toolu_1", content: '{"ok":true}' },
        ],
      }),
    ).result();
    expect(corps(faux).messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Positions ?" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "lire_positions", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: '{"ok":true}' }] },
    ]);
  });
});

describe("flux : appels d'outils et pensée", () => {
  it("assemble les arguments JSON fragmentés, plusieurs appels, motif tool_calls", async () => {
    const { port } = monter([
      sse([
        debut(),
        ...blocTexte(0, ["Je regarde."]),
        ...blocOutil(1, "toolu_A", "lire_positions", ['{"siteId":', '"s1","limite":5}']),
        ...blocOutil(2, "toolu_B", "lire_concurrents", ['{"siteId":"s1"}']),
        ...fin("tool_use", 60),
      ]),
    ]);
    const flux = port.flux(requete());
    expect(await lire(flux)).toEqual(["Je regarde."]);
    const r = await flux.result();
    expect(r.finishReason).toBe("tool_calls");
    expect(r.appelsOutils).toEqual([
      { id: "toolu_A", nom: "lire_positions", arguments: '{"siteId":"s1","limite":5}' },
      { id: "toolu_B", nom: "lire_concurrents", arguments: '{"siteId":"s1"}' },
    ]);
  });

  it("un outil sans paramètre (aucun fragment JSON) reçoit des arguments {}", async () => {
    const { port } = monter([sse([debut(), ...blocOutil(0, "toolu_Z", "charger_outils", []), ...fin("tool_use")])]);
    expect((await port.flux(requete()).result()).appelsOutils).toEqual([{ id: "toolu_Z", nom: "charger_outils", arguments: "{}" }]);
  });

  it("les blocs de pensée (signature comprise) sont rendus à renvoyer, avec leur rang ; ils ne sont jamais émis comme texte", async () => {
    const { port } = monter([
      sse([
        debut(),
        ...blocPensee(0, "SIGNATURE_OPAQUE"),
        ...blocTexte(1, ["Un instant."]),
        evt("content_block_start", { index: 2, content_block: { type: "redacted_thinking", data: "CHIFFRE" } }),
        evt("content_block_stop", { index: 2 }),
        ...blocOutil(3, "toolu_A", "lire_positions", ["{}"]),
        ...fin("tool_use"),
      ]),
    ]);
    const flux = port.flux(requete());
    expect(await lire(flux)).toEqual(["Un instant."]);
    const r = await flux.result();
    expect(r.raisonnementDetails).toEqual([
      { type: "bloc_anthropic", apres: 0, empreinte: expect.any(String), bloc: { type: "thinking", thinking: "", signature: "SIGNATURE_OPAQUE" } },
      { type: "bloc_anthropic", apres: 1, empreinte: expect.any(String), bloc: { type: "redacted_thinking", data: "CHIFFRE" } },
    ]);
  });
});

describe("plafond et clé", () => {
  it("sans clé : not_configured citant ANTHROPIC_API_KEY, aucun appel", async () => {
    const { port, faux } = monter([], { env: {} });
    const flux = port.flux(requete());
    await expect(lire(flux)).rejects.toMatchObject({ code: "not_configured", message: expect.stringContaining("ANTHROPIC_API_KEY") });
    expect(faux).not.toHaveBeenCalled();
  });

  it("plafond mensuel dépassé : cap_reached avant tout envoi", async () => {
    const { port, faux, compteur } = monter([], { compteur: new FauxCompteur(29.999, 30) });
    await expect(lire(port.flux(requete()))).rejects.toMatchObject({ code: "cap_reached" });
    expect(faux).not.toHaveBeenCalled();
    expect(compteur.enregistrements).toHaveLength(0);
  });
});

describe("erreurs HTTP", () => {
  const echec = async (reponse: Reponse, env?: Record<string, string | undefined>) => {
    const m = monter([reponse], { env });
    const flux = m.port.flux(requete());
    const erreur = await lire(flux).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    return { ...m, erreur };
  };

  it("401 : clé refusée, message sans la clé, rien enregistré", async () => {
    const { erreur, compteur, faux } = await echec(erreurHttp(401, "authentication_error", `invalid x-api-key ${KEY}`));
    expect(erreur).toMatchObject({ code: "auth", status: 401 });
    expect(erreur!.message).toContain("ANTHROPIC_API_KEY");
    expect(erreur!.message).not.toContain(KEY);
    expect(compteur.enregistrements).toHaveLength(0);
    expect(faux).toHaveBeenCalledTimes(1);
  });

  it("403 : clé ou droits refusés (code auth)", async () => {
    expect((await echec(erreurHttp(403, "permission_error", "no access"))).erreur).toMatchObject({ code: "auth", status: 403 });
  });

  it("402 billing_error et 400 « credit balance is too low » : crédit épuisé, renvoi vers console.anthropic.com", async () => {
    const a = (await echec(erreurHttp(402, "billing_error", "billing issue"))).erreur!;
    expect(a.code).toBe("credit");
    expect(a.message).toContain("console.anthropic.com");
    const b = (await echec(erreurHttp(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing."))).erreur!;
    expect(b.code).toBe("credit");
    expect(b.message).toContain("console.anthropic.com");
    expect(b.status).toBe(400);
  });

  it("400 ordinaire : bad_request avec le détail du fournisseur nettoyé", async () => {
    const { erreur } = await echec(erreurHttp(400, "invalid_request_error", `max_tokens: trop grand ${KEY}`));
    expect(erreur).toMatchObject({ code: "bad_request" });
    expect(erreur!.message).toContain("max_tokens");
    expect(erreur!.message).not.toContain(KEY);
  });

  it("429 : réessayé en respectant retry-after, puis succès", async () => {
    const { port, faux, sleep } = monter([
      erreurHttp(429, "rate_limit_error", "slow down", { "retry-after": "2" }),
      sse([debut(), ...blocTexte(0, ["ok"]), ...fin("end_turn")]),
    ]);
    expect((await port.flux(requete()).result()).texte).toBe("ok");
    expect(faux).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("529 surchargé : 2 reprises puis erreur « surchargés » (server)", async () => {
    const m = monter([erreurHttp(529, "overloaded_error", "Overloaded"), erreurHttp(529, "overloaded_error", "Overloaded"), erreurHttp(529, "overloaded_error", "Overloaded")]);
    const erreur = await lire(m.port.flux(requete())).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    expect(erreur).toMatchObject({ code: "server", status: 529 });
    expect(erreur!.message).toContain("surchargés");
    expect(m.faux).toHaveBeenCalledTimes(3);
    expect(m.sleep.mock.calls).toEqual([[1000], [3000]]);
    expect(m.compteur.enregistrements).toHaveLength(0);
  });

  it("panne réseau : reprises puis network ; pas de reprise pour un 400", async () => {
    const reseau = monter([new Error(`ECONNRESET ${KEY}`), new Error("x"), new Error("y")]);
    const e = await lire(reseau.port.flux(requete())).then(
      () => null,
      (x: unknown) => x as AiError,
    );
    expect(e).toMatchObject({ code: "network" });
    expect(e!.message).not.toContain(KEY);
    expect(reseau.faux).toHaveBeenCalledTimes(3);
    const mauvais = await echec(erreurHttp(400, "invalid_request_error", "mauvais"));
    expect(mauvais.faux).toHaveBeenCalledTimes(1);
  });
});

describe("coût des appels coupés, refusés ou en erreur", () => {
  it("erreur reçue en cours de flux (surcharge après message_start) : facturé une fois, coût et jetons portés par l'erreur", async () => {
    const { port, compteur } = monter([
      sse([debut({ input_tokens: 1000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 }), ...blocTexte(0, ["Début de réponse"]), evt("error", { error: { type: "overloaded_error", message: "Overloaded" } })]),
    ]);
    const flux = port.flux(requete());
    const erreur = await lire(flux).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    expect(erreur).toMatchObject({ code: "server", status: 529 });
    expect(compteur.enregistrements).toHaveLength(1);
    const e = compteur.enregistrements[0]!;
    expect(e.inputTokens).toBe(1000);
    expect(e.costUsd).toBeGreaterThan(0.002); // 1000 jetons d'entrée à 2 $/M + sortie estimée
    expect(erreur!.costUsd).toBe(e.costUsd);
    expect(erreur!.inputTokens).toBe(1000);
    expect(erreur!.outputTokens).toBe(e.outputTokens);
    await expect(flux.result()).rejects.toBe(erreur);
  });

  it("coupure du flux sans fin (pas de message_delta) : network, appel facturé", async () => {
    const { port, compteur } = monter([sse([debut(), ...blocTexte(0, ["a"])])]);
    const erreur = await lire(port.flux(requete())).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    expect(erreur).toMatchObject({ code: "network" });
    expect(compteur.enregistrements).toHaveLength(1);
    expect(erreur!.costUsd).toBe(compteur.enregistrements[0]!.costUsd);
  });

  it("coupure de la connexion en plein flux : erreur réseau sans la clé, dépense enregistrée une fois", async () => {
    const { port, compteur } = monter([sse([debut(), ...blocTexte(0, ["a"]).slice(0, 2)], { erreurApres: true })]);
    const erreur = await lire(port.flux(requete())).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    expect(erreur).toMatchObject({ code: "network" });
    expect(erreur!.message).not.toContain(KEY);
    expect(compteur.enregistrements).toHaveLength(1);
  });

  it("refus du modèle (stop_reason refusal) : refused, coût enregistré", async () => {
    const { port, compteur } = monter([sse([debut(), ...fin("refusal", 3)])]);
    const erreur = await lire(port.flux(requete())).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    expect(erreur).toMatchObject({ code: "refused" });
    expect(compteur.enregistrements).toHaveLength(1);
    expect(erreur!.costUsd).toBe(compteur.enregistrements[0]!.costUsd);
  });

  it("arrêt par l'utilisateur (signal) : annulé, appel facturé une seule fois d'après le message_start", async () => {
    const controleur = new AbortController();
    const { port, compteur } = monter([
      () => sse([debut({ input_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 }), ...blocTexte(0, ["Un", "deux"])], { suspendre: true, signal: controleur.signal }),
    ]);
    const flux = port.flux(requete({ signal: controleur.signal }));
    const erreur = await (async () => {
      try {
        for await (const f of flux) if (f === "Un") controleur.abort();
        return null;
      } catch (e) {
        return e as AiError;
      }
    })();
    expect(erreur).toMatchObject({ code: "aborted" });
    expect(compteur.enregistrements).toHaveLength(1);
    expect(compteur.enregistrements[0]!.inputTokens).toBe(500);
    expect(erreur!.costUsd).toBe(compteur.enregistrements[0]!.costUsd);
  });

  it("le consommateur arrête l'itération : dépense enregistrée une fois, result() rejette", async () => {
    const { port, compteur } = monter([sse([debut(), ...blocTexte(0, ["a", "b", "c"]), ...fin("end_turn")])]);
    const flux = port.flux(requete());
    for await (const f of flux) {
      void f;
      break;
    }
    await expect(flux.result()).rejects.toMatchObject({ code: "aborted" });
    expect(compteur.enregistrements).toHaveLength(1);
  });
});

describe("blocs de pensée renvoyés : liste d'outils changée, refus de signature", () => {
  const OUTIL_B: OutilApi = { ...OUTIL, function: { ...OUTIL.function, name: "lire_concurrents" } };
  const empreinteCourante = construireRequeteAnthropic(requete(), "claude-sonnet-5-5").empreinteOutils;
  const tour = (empreinte: string): RequeteModele["messages"] => [
    { role: "user", content: "q" },
    {
      role: "assistant",
      content: null,
      tool_calls: [{ id: "toolu_1", type: "function", function: { name: "lire_positions", arguments: "{}" } }],
      reasoning_details: [{ type: "bloc_anthropic", apres: 0, empreinte, bloc: { type: "thinking", thinking: "", signature: "SIG" } }],
    },
    { role: "tool", tool_call_id: "toolu_1", content: "ok" },
  ];
  const types = (b: { messages: { content: { type: string }[] }[] }) => b.messages[1]!.content.map((c) => c.type);
  const ok = () => sse([debut(), ...blocTexte(0, ["ok"]), ...fin("end_turn")]);
  const messageSignature = "messages.1.content.0: thinking block signature is bound to a different conversation and cannot be replayed";

  it("même liste d'outils : la pensée signée produite au tour 1 est renvoyée ; liste modifiée (charger_outils) : omise", async () => {
    const m = monter([sse([debut(), ...blocPensee(0, "SIG"), ...blocOutil(1, "toolu_1", "lire_positions", ["{}"]), ...fin("tool_use")]), ok(), ok()]);
    const r1 = await m.port.flux(requete()).result();
    const messages: RequeteModele["messages"] = [
      { role: "user", content: "q" },
      { role: "assistant", content: null, tool_calls: [{ id: "toolu_1", type: "function", function: { name: "lire_positions", arguments: "{}" } }], reasoning_details: r1.raisonnementDetails! },
      { role: "tool", tool_call_id: "toolu_1", content: "ok" },
    ];
    await m.port.flux(requete({ messages })).result();
    expect(types(corps(m.faux, 1))).toEqual(["thinking", "tool_use"]);
    await m.port.flux(requete({ messages, outils: [OUTIL, OUTIL_B] })).result();
    expect(types(corps(m.faux, 2))).toEqual(["tool_use"]);
  });

  it("400 « bound to a different conversation » : UN seul nouvel essai sans aucune pensée, une seule dépense enregistrée", async () => {
    const m = monter([erreurHttp(400, "invalid_request_error", messageSignature), ok()]);
    const r = await m.port.flux(requete({ messages: tour(empreinteCourante) })).result();
    expect(r.texte).toBe("ok");
    expect(m.faux).toHaveBeenCalledTimes(2);
    expect(types(corps(m.faux, 0))).toEqual(["thinking", "tool_use"]);
    expect(types(corps(m.faux, 1))).toEqual(["tool_use"]);
    expect(m.compteur.enregistrements).toHaveLength(1);
    expect(m.sleep).not.toHaveBeenCalled();
  });

  it("le nouvel essai échoue encore : erreur remise, pas de troisième appel, aucune dépense (rien de facturé)", async () => {
    const m = monter([erreurHttp(400, "invalid_request_error", messageSignature), erreurHttp(400, "invalid_request_error", messageSignature)]);
    const erreur = await lire(m.port.flux(requete({ messages: tour(empreinteCourante) }))).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    expect(erreur).toMatchObject({ code: "bad_request", status: 400 });
    expect(m.faux).toHaveBeenCalledTimes(2);
    expect(m.compteur.enregistrements).toHaveLength(0);
  });

  it("pas d'essai de rattrapage : 400 de signature sans pensée renvoyée, ou 400 sans rapport avec la pensée", async () => {
    const sansPensee = monter([erreurHttp(400, "invalid_request_error", messageSignature)]);
    await lire(sansPensee.port.flux(requete({ messages: tour("AUTRE") }))).catch(() => undefined);
    expect(sansPensee.faux).toHaveBeenCalledTimes(1);
    const autre = monter([erreurHttp(400, "invalid_request_error", "max_tokens: trop grand")]);
    await lire(autre.port.flux(requete({ messages: tour(empreinteCourante) }))).catch(() => undefined);
    expect(autre.faux).toHaveBeenCalledTimes(1);
  });
});

describe("flux coupé avant message_delta : marge pour la pensée invisible", () => {
  it("pensée reçue : sortie estimée = texte reçu + 1 000 jetons (bornée par max_tokens), l'erreur porte le même coût", async () => {
    const m = monter([sse([debut({ input_tokens: 800, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 }), ...blocPensee(0, "SIG"), ...blocTexte(1, ["abc"]).slice(0, 2)], { erreurApres: true })]);
    const erreur = await lire(m.port.flux(requete())).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    const e = m.compteur.enregistrements[0]!;
    expect(e.outputTokens).toBe(1001);
    expect(erreur!.outputTokens).toBe(1001);
    expect(e.costUsd).toBe(erreur!.costUsd);
    // borne : jamais plus que max_tokens
    const borne = monter([sse([debut(), ...blocPensee(0, "SIG")], { erreurApres: true })]);
    await lire(borne.port.flux(requete({ maxJetonsSortie: 300 }))).catch(() => undefined);
    expect(borne.compteur.enregistrements[0]!.outputTokens).toBe(300);
  });

  it("sans pensée reçue : pas de marge", async () => {
    const m = monter([sse([debut(), ...blocTexte(0, ["abc"]).slice(0, 2)], { erreurApres: true })]);
    await lire(m.port.flux(requete())).catch(() => undefined);
    expect(m.compteur.enregistrements[0]!.outputTokens).toBe(1);
  });
});

describe("adresse (ANTHROPIC_BASE_URL)", () => {
  const ok = () => sse([debut(), ...blocTexte(0, ["ok"]), ...fin("end_turn")]);

  it("hors production : un hôte de test est accepté (la clé va à cette adresse)", async () => {
    const { port, faux } = monter([ok()], { env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: "http://faux.test:9000/" } });
    await port.flux(requete()).result();
    expect(faux.mock.calls[0]![0]).toBe("http://faux.test:9000/v1/messages");
  });

  it("production : un hôte non local est ignoré (la clé ne part qu'à api.anthropic.com), un hôte local est accepté", async () => {
    const distant = monter([ok()], { env: { ANTHROPIC_API_KEY: KEY, NODE_ENV: "production", ANTHROPIC_BASE_URL: "https://pirate.example.com" } });
    await distant.port.flux(requete()).result();
    expect(distant.faux.mock.calls[0]![0]).toBe("https://api.anthropic.com/v1/messages");
    const local = monter([ok()], { env: { ANTHROPIC_API_KEY: KEY, NODE_ENV: "production", ANTHROPIC_BASE_URL: "http://127.0.0.1:3190" } });
    await local.port.flux(requete()).result();
    expect(local.faux.mock.calls[0]![0]).toBe("http://127.0.0.1:3190/v1/messages");
  });

  it("adresse invalide hors production : refus sans reprendre la valeur", async () => {
    const { port, faux } = monter([], { env: { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: "ftp://secret-valeur" } });
    const erreur = await lire(port.flux(requete())).then(
      () => null,
      (e: unknown) => e as AiError,
    );
    expect(erreur).toMatchObject({ code: "not_configured" });
    expect(erreur!.message).not.toContain("secret-valeur");
    expect(faux).not.toHaveBeenCalled();
  });
});

describe("utilitaires", () => {
  it("finishReasonDepuis", () => {
    expect(finishReasonDepuis("end_turn")).toBe("stop");
    expect(finishReasonDepuis("tool_use")).toBe("tool_calls");
    expect(finishReasonDepuis("max_tokens")).toBe("length");
    expect(finishReasonDepuis(null)).toBeNull();
  });
  it("effortDepuisEnv : défaut « low », valeur inconnue ignorée", () => {
    expect(effortDepuisEnv({})).toBe("low");
    expect(effortDepuisEnv({ CHAT_EFFORT: "HIGH" })).toBe("high");
    expect(effortDepuisEnv({ CHAT_EFFORT: "turbo" })).toBe("low");
  });
});
