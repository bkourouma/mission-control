/**
 * Client IA du dashboard : appels à OpenRouter (API compatible OpenAI) avec compteur de dépense et plafond mensuel.
 *
 * Formes de requête et de réponse = API compatible OpenAI d'OpenRouter, à confirmer au premier appel réel.
 *
 * Principes :
 * - la clé `OPENROUTER_API_KEY` est lue dans l'environnement à chaque appel, jamais figée à l'import, et n'apparaît
 *   dans aucun message d'erreur, journal, URL ni objet d'erreur ;
 * - le plafond mensuel est vérifié AVANT l'envoi (dépense du mois + coût maximal estimé), la dépense réelle est
 *   enregistrée APRÈS (coût rapporté par OpenRouter, sinon coût calculé d'après les jetons) ;
 * - routage par défaut d'OpenRouter : aucun paramètre `provider` n'est envoyé ;
 * - le message `system` place les blocs stables en tête, sans valeur variable : le cache automatique du fournisseur
 *   repose sur un préfixe identique d'un appel à l'autre (aucun `cache_control`) ;
 * - les schémas de sortie structurée utilisent `.nullable()` plutôt que `.optional()` : le mode strict du fournisseur
 *   exige que toutes les propriétés soient requises (voir `assertStrictCompatible`).
 */
import { z } from "zod";
import { OPENROUTER_BASE_URL_ENV } from "@/lib/seo/chat/moteur-types";
import { AiError, aiErrorFromHttp, aiErrorFromStreamPayload, scrubSecrets } from "./errors";
import { callInputChars, computeCostUsd, estimateInputTokens, estimateMaxCostUsd } from "./pricing";
import { resolveReasoning, sameReasoning, type ReasoningRequest } from "./reasoning";
import { parseSse } from "./sse";
import { extractWebCitations } from "./web-citations";
import { createPrismaAiSpendLedger } from "./spend";
import {
  AI_COMPLETE_MAX_ATTEMPTS,
  DEFAULT_AI_MODEL,
  type AiCallOptions,
  type AiCompleteOptions,
  type AiCompleteResult,
  type AiSearchOptions,
  type AiSearchResult,
  type AiSpendEntry,
  type AiSpendLedger,
  type AiState,
  type AiStreamResult,
  type AiTextStream,
  type AiUsage,
  type AiUsageReport,
} from "./types";

export * from "./types";
export { AiError } from "./errors";
export { getAiSpend, setAiMonthlyCap } from "./spend";

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const OPENROUTER_URL = `${OPENROUTER_BASE_URL}/chat/completions`;

const DEFAULT_COMPLETE_MAX_TOKENS = 8000;
const DEFAULT_STREAM_MAX_TOKENS = 16000;
const DEFAULT_COMPLETE_TIMEOUT_MS = 120_000;
const DEFAULT_STREAM_TIMEOUT_MS = 300_000;
const ERROR_BODY_MAX_BYTES = 64 * 1024;
const RETRY_DELAYS_MS = [1000, 3000];
const RETRY_AFTER_MAX_MS = 10_000;
/** Caractères par jeton retenus pour estimer la sortie reçue d'un flux interrompu (prudent). */
const STREAM_CHARS_PER_TOKEN = 3;

const NOT_CONFIGURED_MESSAGE =
  "L'IA n'est pas configurée : ajoutez la clé OPENROUTER_API_KEY dans le fichier .env du serveur, puis redémarrez l'application.";

type EnvLike = Record<string, string | undefined>;
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AiClientDeps {
  fetch?: FetchLike;
  env?: EnvLike;
  ledger?: AiSpendLedger;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  requestTimeoutMs?: { complete?: number; stream?: number };
}

/**
 * Vérifie qu'un schéma JSON est compatible avec le mode strict : tout objet est fermé (`additionalProperties: false`)
 * et toutes ses propriétés sont requises. Lève une erreur de développement claire sinon.
 */
export function assertStrictCompatible(schema: unknown, path = "#"): void {
  if (!schema || typeof schema !== "object") return;
  if (Array.isArray(schema)) {
    schema.forEach((item, i) => assertStrictCompatible(item, `${path}/${i}`));
    return;
  }
  const node = schema as Record<string, unknown>;
  const props = node.properties;
  if (props && typeof props === "object") {
    const required = Array.isArray(node.required) ? (node.required as string[]) : [];
    for (const name of Object.keys(props)) {
      if (!required.includes(name)) {
        throw new Error(
          `Schéma IA incompatible avec le mode strict : la propriété « ${name} » (${path}) est facultative. Utilisez .nullable() à la place de .optional().`,
        );
      }
    }
    if (node.additionalProperties !== false) {
      throw new Error(`Schéma IA incompatible avec le mode strict : l'objet ${path} doit refuser les propriétés supplémentaires (additionalProperties: false).`);
    }
    for (const [name, child] of Object.entries(props)) assertStrictCompatible(child, `${path}/properties/${name}`);
  }
  for (const [name, child] of Object.entries(node)) {
    if (name === "properties") continue;
    if (child && typeof child === "object") assertStrictCompatible(child, `${path}/${name}`);
  }
}

/** Schéma JSON d'une sortie structurée (zod 4), sans `$schema`, vérifié pour le mode strict. */
export function buildJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = { ...(z.toJSONSchema(schema) as Record<string, unknown>) };
  delete json.$schema;
  assertStrictCompatible(json);
  return json;
}

function utcMonth(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Retire d'éventuelles clôtures de code autour d'un JSON. */
export function stripJsonFences(text: string): string {
  const match = /^\s*```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```\s*$/i.exec(text);
  return (match ? match[1] : text).trim();
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/** Jetons de raisonnement d'un paquet `usage` (`completion_tokens_details.reasoning_tokens`), s'ils sont rapportés. */
function reasoningTokensOf(usage: unknown): number | undefined {
  if (!isRecord(usage) || !isRecord(usage.completion_tokens_details)) return undefined;
  return num(usage.completion_tokens_details.reasoning_tokens);
}

/** Lit au plus `maxBytes` octets du corps (le reste est abandonné). */
export async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // flux déjà fermé
    }
  }
  const all = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, Math.max(0, all.length - offset));
    all.set(part, offset);
    offset += part.length;
  }
  return new TextDecoder().decode(all);
}

/** Raisonnement demandé par un appel : `reasoning` (« off », « lowest ») l'emporte sur `effort` (« medium » à défaut). */
function reasoningRequestOf(options: Pick<AiCallOptions, "effort" | "reasoning">): ReasoningRequest {
  return options.reasoning ?? options.effort ?? "medium";
}

/**
 * Paramètre `reasoning` envoyé à OpenRouter pour ce modèle, d'après sa table de capacités (`reasoning.ts`, sans réseau).
 * Les jetons de raisonnement comptent dans `max_tokens` et sont facturés même avec `exclude: true` : un modèle qui raisonne trop
 * épuise la limite avant d'écrire (`finish_reason: "length"`, contenu vide).
 */
export function reasoningParam(options: Pick<AiCallOptions, "effort" | "reasoning">, model: string): Record<string, unknown> {
  return resolveReasoning(model, reasoningRequestOf(options)).param;
}

interface Prepared {
  key: string;
  model: string;
  body: Record<string, unknown>;
  inputChars: number;
  maxTokens: number;
}

interface RequestSignals {
  signal: AbortSignal;
  timeout: AbortSignal;
  caller?: AbortSignal;
  controller: AbortController;
}

export function createAiClient(deps: AiClientDeps = {}) {
  const fetchImpl: FetchLike = deps.fetch ?? ((input, init) => fetch(input, init));
  const getEnv = (): EnvLike => deps.env ?? process.env;
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const completeTimeoutMs = deps.requestTimeoutMs?.complete ?? DEFAULT_COMPLETE_TIMEOUT_MS;
  const streamTimeoutMs = deps.requestTimeoutMs?.stream ?? DEFAULT_STREAM_TIMEOUT_MS;
  let lazyLedger: AiSpendLedger | undefined;
  const getLedger = (): AiSpendLedger => deps.ledger ?? (lazyLedger ??= createPrismaAiSpendLedger());

  function readKey(): string {
    return (getEnv().OPENROUTER_API_KEY ?? "").trim();
  }

  function resolveModel(explicit?: string): string {
    return explicit?.trim() || getEnv().SEO_AI_MODEL?.trim() || DEFAULT_AI_MODEL;
  }

  function getAiState(): AiState {
    const configured = readKey().length > 0;
    return { configured, model: resolveModel(), message: configured ? null : NOT_CONFIGURED_MESSAGE };
  }

  function buildBody(options: AiCallOptions, model: string, maxTokens: number): Record<string, unknown> {
    const ordered = [...options.system.filter((b) => b.stable), ...options.system.filter((b) => !b.stable)];
    return {
      model,
      messages: [
        { role: "system", content: ordered.map((b) => b.text).join("\n\n") },
        { role: "user", content: options.user },
      ],
      max_tokens: maxTokens,
      reasoning: reasoningParam(options, model),
      usage: { include: true },
    };
  }

  /** Étapes 1 et 2 : clé présente, puis plafond mensuel (aucune requête n'est envoyée en cas d'échec). */
  async function prepare(options: AiCallOptions, defaultMaxTokens: number): Promise<Prepared> {
    const key = readKey();
    if (!key) throw new AiError("not_configured", NOT_CONFIGURED_MESSAGE);
    const model = resolveModel(options.model);
    const maxTokens = options.maxOutputTokens && options.maxOutputTokens > 0 ? Math.floor(options.maxOutputTokens) : defaultMaxTokens;
    const body = buildBody(options, model, maxTokens);
    const inputChars = callInputChars(options);

    const prepared = { key, model, body, inputChars, maxTokens };
    await assertWithinCap(prepared);
    return prepared;
  }

  /** Refuse l'appel si la dépense du mois, plus le coût maximal estimé de l'appel, dépasse le plafond. */
  async function assertWithinCap(prepared: Pick<Prepared, "model" | "inputChars" | "maxTokens">): Promise<void> {
    const ledger = getLedger();
    const month = utcMonth(now());
    const [spent, cap] = await Promise.all([ledger.monthTotal(month), ledger.getCap()]);
    const estimated = estimateMaxCostUsd(prepared.model, { inputChars: prepared.inputChars, maxOutputTokens: prepared.maxTokens });
    if (spent + estimated > cap) {
      throw new AiError(
        "cap_reached",
        `Le plafond mensuel d'IA ne permet pas cet appel : ${spent.toFixed(2)} $ dépensés en ${month} sur un plafond de ${cap.toFixed(2)} $ (coût maximal estimé de l'appel : ${estimated.toFixed(2)} $). Relevez le plafond dans Paramètres › IA ou attendez le mois suivant.`,
      );
    }
  }

  function makeSignals(caller: AbortSignal | undefined, timeoutMs: number): RequestSignals {
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(timeoutMs);
    const signals = [controller.signal, timeout, ...(caller ? [caller] : [])];
    return { signal: AbortSignal.any(signals), timeout, caller, controller };
  }

  /** Traduit une exception de `fetch` ou de lecture du corps, sans jamais reprendre son message ni sa cause. */
  function translateTransportError(signals: RequestSignals): AiError {
    if (signals.caller?.aborted || signals.controller.signal.aborted) {
      return new AiError("aborted", "La requête à l'IA a été annulée.");
    }
    if (signals.timeout.aborted) {
      return new AiError("timeout", "Le fournisseur d'IA n'a pas répondu à temps : réessayez dans un instant.");
    }
    return new AiError("network", "Le fournisseur d'IA est injoignable depuis le serveur (réseau coupé ou service indisponible).");
  }

  async function httpError(res: Response, key: string): Promise<AiError> {
    let providerMessage: string | null = null;
    try {
      const text = await readBoundedText(res, ERROR_BODY_MAX_BYTES);
      try {
        const parsed: unknown = JSON.parse(text);
        const message = isRecord(parsed) && isRecord(parsed.error) ? parsed.error.message : undefined;
        providerMessage = typeof message === "string" ? message : null;
      } catch {
        providerMessage = text ? scrubSecrets(text, key).slice(0, 400) : null;
      }
    } catch {
      providerMessage = null;
    }
    return aiErrorFromHttp(res.status, { retryAfter: res.headers.get("retry-after"), providerMessage, key });
  }

  /**
   * Adresse réellement appelée, lue À L'APPEL : `OPENROUTER_BASE_URL` (RÉSERVÉE AUX ESSAIS : faux modèle local) ou l'adresse
   * d'OpenRouter. En production (`NODE_ENV`), elle est ignorée sauf si l'hôte est
   * localhost, 127.0.0.1 ou [::1]. Seules les adresses http(s) sont acceptées ; le message d'erreur ne reprend jamais la valeur lue.
   */
  function endpoint(): string {
    const raw = getEnv()[OPENROUTER_BASE_URL_ENV]?.trim();
    if (!raw) return OPENROUTER_URL;
    let valid = false;
    let local = false;
    try {
      const url = new URL(raw);
      valid = url.protocol === "http:" || url.protocol === "https:";
      local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
    } catch {
      valid = false;
    }
    // En production, l'adresse n'est jamais détournée vers un autre hôte que la machine elle-même : la clé ne part que chez OpenRouter.
    if (getEnv().NODE_ENV === "production" && !local) return OPENROUTER_URL;
    if (!valid) {
      throw new AiError("not_configured", `La variable ${OPENROUTER_BASE_URL_ENV} du fichier .env du serveur n'est pas une adresse http(s) valide : corrigez-la ou retirez-la.`);
    }
    return `${raw.replace(/\/+$/, "")}/chat/completions`;
  }

  /** Envoie la requête ; au plus 2 nouveaux essais (429, 5xx, réseau), jamais après réception d'un octet de flux. */
  async function send(prepared: Prepared, signals: RequestSignals, extra: Record<string, unknown>, retryTransientErrors = true): Promise<Response> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${prepared.key}`,
      "Content-Type": "application/json",
      "X-Title": "Mission Control",
    };
    const referer = getEnv().APP_URL?.trim();
    if (referer) headers["HTTP-Referer"] = referer;
    const payload = JSON.stringify({ ...prepared.body, ...extra });
    const url = endpoint();

    for (let attempt = 0; ; attempt += 1) {
      if (signals.signal.aborted) throw translateTransportError(signals);
      let error: AiError;
      try {
        const res = await fetchImpl(url, { method: "POST", headers, body: payload, signal: signals.signal });
        if (res.ok) return res;
        error = await httpError(res, prepared.key);
      } catch (err) {
        if (err instanceof AiError) throw err;
        error = translateTransportError(signals);
      }
      const retryable = error.code === "rate_limited" || error.code === "server" || error.code === "network";
      if (!retryTransientErrors || !retryable || attempt >= RETRY_DELAYS_MS.length) throw error;
      const advised = error.retryAfterSeconds !== undefined ? Math.min(error.retryAfterSeconds * 1000, RETRY_AFTER_MAX_MS) : undefined;
      await sleep(advised ?? RETRY_DELAYS_MS[attempt]);
    }
  }

  async function recordSpend(entry: AiSpendEntry): Promise<void> {
    try {
      await getLedger().record(entry);
    } catch {
      console.error("[IA] La dépense de cet appel n'a pas pu être enregistrée dans le compteur.");
    }
  }

  /** Jetons et coût d'une réponse : coût rapporté si fini, sinon calculé ; repli prudent si l'usage est absent. */
  function buildUsage(model: string, usage: unknown, fallback: { inputTokens: number; outputTokens: number }): AiUsageReport {
    const u = isRecord(usage) ? usage : {};
    const details = isRecord(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
    const inputTokens = num(u.prompt_tokens) ?? fallback.inputTokens;
    const outputTokens = num(u.completion_tokens) ?? fallback.outputTokens;
    const cachedTokens = Math.min(num(details.cached_tokens) ?? 0, inputTokens);
    const reported = num(u.cost);
    if (reported !== undefined) return { inputTokens, outputTokens, cachedTokens, costUsd: reported, costSource: "reported" };
    return { inputTokens, outputTokens, cachedTokens, costUsd: computeCostUsd(model, { inputTokens, outputTokens, cachedTokens }), costSource: "computed" };
  }

  function entryFor(options: Pick<AiCallOptions, "usage" | "documentId" | "siteId">, model: string, usage: AiUsageReport, generationId: string | null): AiSpendEntry {
    return {
      month: utcMonth(now()),
      usage: options.usage,
      model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cachedTokens: usage.cachedTokens,
      costUsd: usage.costUsd,
      costSource: usage.costSource,
      generationId,
      documentId: options.documentId ?? null,
      siteId: options.siteId ?? null,
    };
  }

  async function aiComplete<T>(options: AiCompleteOptions<T>): Promise<AiCompleteResult<T>> {
    const prepared = await prepare(options, DEFAULT_COMPLETE_MAX_TOKENS);
    const jsonSchema = buildJsonSchema(options.schema);
    const extra = {
      response_format: { type: "json_schema", json_schema: { name: options.schemaName, strict: true, schema: jsonSchema } },
    };
    let lastTruncated = false;
    // Réglage de la seconde tentative après une réponse TRONQUÉE : raisonnement coupé (ou effort le plus bas s'il est obligatoire).
    const firstReasoning = resolveReasoning(prepared.model, reasoningRequestOf(options));
    const cutReasoning = resolveReasoning(prepared.model, "off");
    let current = prepared;

    for (let attempt = 0; attempt < AI_COMPLETE_MAX_ATTEMPTS; attempt += 1) {
      // La première tentative a déjà passé le contrôle dans `prepare` ; la seconde est un nouvel appel payant, dont le coût de la
      // première est désormais enregistré : le plafond est revérifié (même limite de jetons, donc même coût maximal estimé).
      if (attempt > 0) await assertWithinCap(current);
      const signals = makeSignals(options.signal, completeTimeoutMs);
      const res = await send(current, signals, extra);
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        // Le corps est illisible mais l'appel a probablement été facturé : dépense estimée sur les jetons d'entrée, comme pour un flux sans bilan.
        await recordSpend(
          entryFor(options, prepared.model, buildUsage(prepared.model, undefined, { inputTokens: estimateInputTokens(prepared.inputChars), outputTokens: 0 }), null),
        );
        throw translateTransportError(signals);
      }
      const root = isRecord(json) ? json : {};
      const choice = Array.isArray(root.choices) && isRecord(root.choices[0]) ? root.choices[0] : {};
      const message = isRecord(choice.message) ? choice.message : {};
      const content = typeof message.content === "string" ? message.content : "";

      const usage = buildUsage(prepared.model, root.usage, {
        inputTokens: estimateInputTokens(prepared.inputChars),
        outputTokens: Math.ceil(content.length / STREAM_CHARS_PER_TOKEN),
      });
      await recordSpend(entryFor(options, prepared.model, usage, typeof root.id === "string" ? root.id : null));

      const finish = typeof choice.finish_reason === "string" ? choice.finish_reason : null;
      const refusal = typeof message.refusal === "string" && message.refusal.trim() !== "";
      if (finish === "content_filter" || refusal) {
        throw new AiError("refused", "Le modèle a refusé de répondre à cette demande (filtre de contenu) : reformulez-la ou modifiez le texte fourni.");
      }
      lastTruncated = finish === "length";

      let parsed: z.ZodSafeParseResult<T> | null = null;
      try {
        parsed = options.schema.safeParse(JSON.parse(stripJsonFences(content)));
      } catch {
        parsed = null;
      }
      if (parsed?.success) {
        return {
          data: parsed.data,
          usage,
          model: typeof root.model === "string" ? root.model : prepared.model,
          truncated: lastTruncated,
        };
      }
      if (lastTruncated) {
        // Le raisonnement compte dans la limite : la seconde tentative le coupe (ou le ramène au plus bas). Si la première tournait
        // déjà avec ce réglage, la même demande donnerait la même réponse tronquée : inutile de payer une seconde fois.
        if (attempt > 0 || sameReasoning(firstReasoning, cutReasoning)) break;
        current = { ...prepared, body: { ...prepared.body, reasoning: cutReasoning.param } };
      }
    }

    throw new AiError(
      "invalid_output",
      lastTruncated
        ? "La réponse de l'IA a été tronquée (limite de longueur atteinte) et n'est pas exploitable : réduisez la demande ou réessayez."
        : "La réponse de l'IA n'a pas le format attendu, même après une nouvelle tentative : réessayez dans un instant.",
    );
  }

  /**
   * Appel texte non streamé pour un modèle « à recherche web » : texte libre (sans `response_format`) et sources citées.
   * Le coût rapporté (`usage.cost`) inclut les frais de recherche web et est enregistré au compteur.
   */
  async function aiSearch(options: AiSearchOptions): Promise<AiSearchResult> {
    const prepared = await prepare(options, DEFAULT_COMPLETE_MAX_TOKENS);
    const signals = makeSignals(options.signal, completeTimeoutMs);
    const res = await send(prepared, signals, {}, options.retryTransientErrors !== false);
    const floor = options.minCostUsd !== undefined && Number.isFinite(options.minCostUsd) && options.minCostUsd >= 0 ? options.minCostUsd : undefined;
    const withFloor = (usage: AiUsageReport): AiUsageReport =>
      floor !== undefined && usage.costSource === "computed" ? { ...usage, costUsd: Math.max(usage.costUsd, floor) } : usage;
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      const unreadable = withFloor(
        buildUsage(prepared.model, undefined, { inputTokens: estimateInputTokens(prepared.inputChars), outputTokens: 0 }),
      );
      await recordSpend(entryFor(options, prepared.model, unreadable, null));
      const base = translateTransportError(signals);
      throw new AiError(base.code, base.message, { costUsd: unreadable.costUsd });
    }
    const root = isRecord(json) ? json : {};
    const choice = Array.isArray(root.choices) && isRecord(root.choices[0]) ? root.choices[0] : {};
    const message = isRecord(choice.message) ? choice.message : {};
    let text = "";
    if (typeof message.content === "string") {
      text = message.content;
    } else if (Array.isArray(message.content)) {
      text = message.content
        .map((part) => (typeof part === "string" ? part : isRecord(part) && typeof part.text === "string" ? part.text : ""))
        .join("");
    }

    const usage = withFloor(
      buildUsage(prepared.model, root.usage, {
        inputTokens: estimateInputTokens(prepared.inputChars),
        outputTokens: Math.ceil(text.length / STREAM_CHARS_PER_TOKEN),
      }),
    );
    await recordSpend(entryFor(options, prepared.model, usage, typeof root.id === "string" ? root.id : null));

    const finish = typeof choice.finish_reason === "string" ? choice.finish_reason : null;
    const refusal = typeof message.refusal === "string" && message.refusal.trim() !== "";
    if (finish === "content_filter" || refusal) {
      throw new AiError("refused", "Le modèle a refusé de répondre à cette demande (filtre de contenu) : reformulez-la ou modifiez le texte fourni.", {
        costUsd: usage.costUsd,
      });
    }
    return {
      text,
      citations: extractWebCitations(root),
      usage,
      model: typeof root.model === "string" ? root.model : prepared.model,
      truncated: finish === "length",
    };
  }

  /**
   * Cœur commun des flux : envoi, lecture des paquets SSE, bilan et dépense (enregistrée UNE fois, même flux coupé).
   * `hooks.onDelta` voit le `delta` de chaque paquet (appels d'outils, raisonnement) ; `hooks.extraOutputChars` ajoute leur taille
   * à l'estimation prudente de la sortie quand le fournisseur n'a pas envoyé le paquet d'usage.
   */
  function streamCore(
    prepareCall: () => Promise<Prepared>,
    entryOptions: Pick<AiCallOptions, "usage" | "documentId" | "siteId" | "signal">,
    hooks: { onDelta?: (delta: Record<string, unknown>) => void; extraOutputChars?: () => number } = {},
  ): AiTextStream {
    let started = false;
    let settle!: { resolve: (r: AiStreamResult) => void; reject: (e: unknown) => void };
    const resultPromise = new Promise<AiStreamResult>((resolve, reject) => {
      settle = { resolve, reject };
    });
    resultPromise.catch(() => undefined); // l'erreur est aussi levée à l'itération

    async function* produce(): AsyncGenerator<string> {
      let text = "";
      let completed = false;
      let sent = false;
      let recorded = false;
      let signals: RequestSignals | undefined;
      let prepared: Prepared | undefined;
      let finalUsage: unknown;
      let generationId: string | null = null;
      let model = "";
      let finish: string | null = null;
      let refused = false;
      try {
        prepared = await prepareCall();
        model = prepared.model;
        signals = makeSignals(entryOptions.signal, streamTimeoutMs);
        const res = await send(prepared, signals, { stream: true });
        sent = true;
        if (!res.body) throw new AiError("network", "Le fournisseur d'IA n'a envoyé aucune réponse.");
        try {
          for await (const data of parseSse(res.body)) {
            let payload: unknown;
            try {
              payload = JSON.parse(data);
            } catch {
              continue;
            }
            if (!isRecord(payload)) continue;
            if (payload.error !== undefined) throw aiErrorFromStreamPayload(payload, prepared.key);
            if (typeof payload.id === "string") generationId = payload.id;
            if (typeof payload.model === "string") model = payload.model;
            if (payload.usage !== undefined && payload.usage !== null) finalUsage = payload.usage;
            const choice = Array.isArray(payload.choices) && isRecord(payload.choices[0]) ? payload.choices[0] : undefined;
            if (!choice) continue;
            if (typeof choice.finish_reason === "string") finish = choice.finish_reason;
            const delta = isRecord(choice.delta) ? choice.delta : {};
            hooks.onDelta?.(delta);
            if (typeof delta.refusal === "string" && delta.refusal) refused = true;
            if (typeof delta.content === "string" && delta.content) {
              text += delta.content;
              yield delta.content;
            }
          }
        } catch (err) {
          if (err instanceof AiError) throw err;
          throw translateTransportError(signals);
        }
        if (signals.signal.aborted) throw translateTransportError(signals);
        if (finish === "content_filter" || refused) {
          throw new AiError("refused", "Le modèle a refusé de répondre à cette demande (filtre de contenu) : reformulez-la ou modifiez le texte fourni.");
        }
        const usage = buildUsage(prepared.model, finalUsage, {
          inputTokens: estimateInputTokens(prepared.inputChars),
          outputTokens: Math.ceil((text.length + (hooks.extraOutputChars?.() ?? 0)) / STREAM_CHARS_PER_TOKEN),
        });
        // Sans paquet d'usage (flux interrompu), buildUsage retombe sur l'estimation prudente (coût « calculé »).
        recorded = true;
        await recordSpend(entryFor(entryOptions, prepared.model, usage, generationId));
        completed = true;
        const reasoningTokens = reasoningTokensOf(finalUsage);
        settle.resolve({
          text,
          usage,
          model,
          truncated: finish === "length",
          finishReason: finish,
          ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
        });
      } catch (err) {
        // Échec APRÈS l'envoi (arrêt, coupure, paquet d'erreur, refus) : l'appel est facturé. La dépense est enregistrée ici, une seule
        // fois, et l'erreur remise au consommateur porte exactement le même usage que le registre. Avant l'envoi : rien n'est facturé.
        let failure = err;
        if (sent && prepared && !recorded) {
          recorded = true;
          const usage = buildUsage(prepared.model, finalUsage, {
            inputTokens: estimateInputTokens(prepared.inputChars),
            outputTokens: Math.ceil((text.length + (hooks.extraOutputChars?.() ?? 0)) / STREAM_CHARS_PER_TOKEN),
          });
          await recordSpend(entryFor(entryOptions, prepared.model, usage, generationId));
          if (err instanceof AiError) {
            failure = new AiError(err.code, err.message, {
              status: err.status,
              retryAfterSeconds: err.retryAfterSeconds,
              costUsd: usage.costUsd,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
            });
          }
        }
        settle.reject(failure);
        throw failure;
      } finally {
        if (!completed) {
          signals?.controller.abort();
          if (sent && prepared && !recorded) {
            recorded = true;
            const usage = buildUsage(prepared.model, finalUsage, {
              inputTokens: estimateInputTokens(prepared.inputChars),
              outputTokens: Math.ceil((text.length + (hooks.extraOutputChars?.() ?? 0)) / STREAM_CHARS_PER_TOKEN),
            });
            await recordSpend(entryFor(entryOptions, prepared.model, usage, generationId));
          }
          // Arrêt anticipé du consommateur : personne n'a encore réglé le bilan.
          settle.reject(new AiError("aborted", "La requête à l'IA a été annulée."));
        }
      }
    }

    const iterator = produce();
    return {
      [Symbol.asyncIterator]() {
        started = true;
        return iterator;
      },
      async result(): Promise<AiStreamResult> {
        if (!started) {
          started = true;
          try {
            for await (const chunk of iterator) void chunk;
          } catch {
            // l'erreur est portée par resultPromise
          }
        }
        return resultPromise;
      },
    };
  }

  function aiStream(options: AiCallOptions): AiTextStream {
    return streamCore(() => prepare(options, DEFAULT_STREAM_MAX_TOKENS), options);
  }

  /** Paramètres d'un appel au modèle AVEC outils : le corps est déjà construit (voir `outils-client.ts`). */
  interface AiToolStreamParams {
    model: string;
    /** Corps complet de la requête (messages, outils, `max_tokens`, `reasoning`…) ; `stream` et `usage` y sont ajoutés si absents. */
    body: Record<string, unknown>;
    /** Taille d'entrée estimée en caractères (messages, outils, système) : sert au contrôle du plafond. */
    inputChars: number;
    maxTokens: number;
    usage: AiUsage;
    siteId?: string | null;
    signal?: AbortSignal;
    onDelta: (delta: Record<string, unknown>) => void;
    extraOutputChars: () => number;
  }

  /**
   * Flux d'un appel avec outils : mêmes contrôles (clé, plafond global), mêmes reprises et même enregistrement de la dépense
   * que `aiStream` ; le texte est émis, les autres fragments (appels d'outils, raisonnement) vont à `onDelta`.
   */
  function aiToolStream(params: AiToolStreamParams): AiTextStream {
    const prepareCall = async (): Promise<Prepared> => {
      const key = readKey();
      if (!key) throw new AiError("not_configured", NOT_CONFIGURED_MESSAGE);
      const prepared: Prepared = {
        key,
        model: params.model,
        body: { stream: true, usage: { include: true }, ...params.body },
        inputChars: params.inputChars,
        maxTokens: params.maxTokens,
      };
      await assertWithinCap(prepared);
      return prepared;
    };
    return streamCore(prepareCall, { usage: params.usage, siteId: params.siteId ?? undefined, signal: params.signal }, { onDelta: params.onDelta, extraOutputChars: params.extraOutputChars });
  }

  return { getAiState, aiComplete, aiStream, aiSearch, aiToolStream };
}

export const { getAiState, aiComplete, aiStream, aiSearch } = createAiClient();

