/**
 * Client DataForSEO : relevés SERP (file standard, task_post / tasks_ready / task_get), Labs (domaines, mots-clés classés,
 * intersections), métriques de mots-clés, lieux.
 *
 * Choix des métriques de mots-clés : DataForSEO Labs « keyword_overview/live » (volume, difficulté, intention, CPC,
 * densité concurrentielle, tendance mensuelle ; ~0,012 $ + 0,00012 $ par mot-clé) est retenu, car Keywords Data
 * « search_volume » ne donne ni difficulté ni intention.
 *
 * Plafond mensuel : avant chaque appel facturé, la dépense du mois + l'estimation ne doit pas dépasser le plafond, sinon
 * DataForSeoCapReachedError est levée sans rien envoyer. Après chaque appel, le coût RÉEL (champ `cost`) est enregistré.
 * Les appels gratuits (tasks_ready, task_get, locations) ne sont ni bloqués ni enregistrés.
 */
import { avecCoutFacture } from "./cout-facture";
import {
  DEFAULT_MONTHLY_CAP_USD,
  KEYWORD_OVERVIEW_MAX_KEYWORDS,
  BACKLINKS_MAX_ROWS_PER_REQUEST,
  BACKLINKS_SPEND_SERVICE,
  SERP_DEFAULT_DEPTH,
  SERP_MAX_TASKS_PER_POST,
  SERP_STANDARD_PRIORITY,
  estimateBacklinksCost,
  estimateLabsCost,
  estimateSerpTasksCost,
  loadCredentials,
  roundUsd,
  type EnvLike,
} from "./config";
import {
  parseAnchors,
  parseBacklinksList,
  parseBacklinksSummary,
  looksLikeHistoryPoint,
  parseHistory,
  parseReferringDomains,
} from "./backlinks-parse";
import type { BacklinksBilled, BacklinksClient, BacklinksListParams } from "./backlinks-types";
import { normalizeDomain } from "./domain";
import {
  BACKLINKS_SUBSCRIPTION_TEXT,
  DATAFORSEO_NO_SEARCH_RESULTS_CODE,
  DATAFORSEO_PARTIAL_RESULTS_CODE,
  DataForSeoApiError,
  DataForSeoCapReachedError,
  DataForSeoNotConfiguredError,
  translateApiError,
  unexpectedResponseError,
} from "./errors";
import {
  parseDomainIntersection,
  parseDomainRankOverview,
  parseKeywordOverview,
  parseRankedKeywords,
  type DomainRankOverview,
  type IntersectionItem,
  type KeywordMetricResult,
  type RankedKeywordItem,
} from "./labs-parse";
import { seDomainForLocationCode, type DataForSeoLocation } from "./locations";
import { parseSerpTask, type ParsedSerp } from "./serp-parse";
import { monthKey, type SpendLedger } from "./spend";
import { createFetchTransport, type Transport } from "./transport";
import { asArray, asRecord, chunk, num, str } from "./util";
import type { RankDevice } from "@/lib/seo/rank-types";

// ─────────────────────────────────────────────────────────────
// Types publics
// ─────────────────────────────────────────────────────────────

export interface SerpTaskInput {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: RankDevice;
  /** Domaine Google local forcé (ex. `"google.ci"`). Déduit de `locationCode` par défaut si omis. */
  seDomain?: string;
  /** Profondeur (défaut 100). */
  depth?: number;
  tag?: string;
}

export interface PostedSerpTask {
  id: string;
  keyword: string;
  device: RankDevice;
  locationCode: number;
  languageCode: string;
  tag: string | null;
  costUsd: number;
}

export interface FailedSerpTask {
  task: SerpTaskInput;
  /** Message français, sans identifiant. */
  message: string;
}

export interface PostTasksResult {
  posted: PostedSerpTask[];
  /** Tâches non envoyées faute de budget (plafond mensuel). */
  notPosted: SerpTaskInput[];
  capReached: boolean;
  /** Tâches refusées individuellement par DataForSEO. */
  failed: FailedSerpTask[];
  /**
   * Tâches dont la création est INCERTAINE : la requête a échoué (réseau, délai, écriture du compteur) sans réponse exploitable,
   * donc DataForSEO a peut-être créé et facturé ces tâches. À retrouver via `listReady()` grâce à leur `tag` (donnez-en toujours un).
   */
  uncertain: SerpTaskInput[];
  /** Présent quand l'envoi a été interrompu par une erreur après des envois déjà facturés : `posted` est alors un résultat PARTIEL, rien n'est perdu. */
  interruption?: { message: string; retryable: boolean };
}

export interface ReadySerpTask {
  id: string;
  tag: string | null;
  datePosted: Date | null;
}

export interface DataForSeoClientOptions {
  env?: EnvLike;
  transport?: Transport;
  ledger: SpendLedger;
  monthlyCapUsd?: number;
  now?: () => Date;
}

export interface DataForSeoClient {
  serp: {
    postTasks(tasks: SerpTaskInput[]): Promise<PostTasksResult>;
    listReady(): Promise<ReadySerpTask[]>;
    getTask(id: string): Promise<ParsedSerp>;
  };
  labs: {
    domainRankOverview(p: { target: string; locationCode: number; languageCode: string }): Promise<DomainRankOverview>;
    rankedKeywords(p: {
      target: string;
      locationCode: number;
      languageCode: string;
      limit?: number;
      offset?: number;
      orderBy?: string[];
      /** Types de résultats (`item_types`), par exemple `["organic"]` ; absent = défaut de l'API (`organic` et `paid`). */
      itemTypes?: string[];
    }): Promise<{ total: number; items: RankedKeywordItem[] }>;
    /**
     * Plus aucun appelant en production (l'écart de mots-clés lit `rankedKeywords` par domaine) ; gardé pour un usage futur.
     * Labs `domain_intersection` : compare EXACTEMENT deux domaines (`target1`, `target2`, documentation v3). Avec
     * `intersections: true` (défaut), mots-clés où les deux sont classés ; avec `false`, ceux où le premier est classé
     * et pas le second. `mode` (ancien paramètre) : « intersect » = `intersections: true` ; « union » n'existe pas dans
     * Labs et est refusé avant tout envoi.
     */
    domainIntersection(p: {
      targets: string[];
      locationCode: number;
      languageCode: string;
      limit?: number;
      offset?: number;
      mode?: "intersect" | "union";
      orderBy?: string[];
      intersections?: boolean;
    }): Promise<{ total: number; items: IntersectionItem[] }>;
  };
  keywords: {
    overview(p: { keywords: string[]; locationCode: number; languageCode: string }): Promise<KeywordMetricResult[]>;
  };
  locations: {
    list(countryIsoCode?: string): Promise<DataForSeoLocation[]>;
  };
  backlinks: BacklinksClient;
}

// ─────────────────────────────────────────────────────────────
// Lecture des enveloppes
// ─────────────────────────────────────────────────────────────

interface TaskEnvelope {
  id: string | null;
  statusCode: number | null;
  cost: number | null;
  /** Texte d'état de la tâche : sert seulement à détecter une souscription manquante, jamais cité. */
  statusMessage: string | null;
  result: unknown[];
  data: Record<string, unknown> | null;
}

/** Vérifie le statut HTTP et le code racine (20000) ; renvoie les tâches. */
function readEnvelope(res: { status: number; json: unknown }): TaskEnvelope[] {
  const root = asRecord(res.json);
  const rootCode = num(root?.status_code);
  const rootMessage = str(root?.status_message);
  if (res.status < 200 || res.status >= 300) throw translateApiError(res.status, rootCode, rootMessage);
  if (!root) throw unexpectedResponseError();
  if (rootCode !== 20000) {
    if (rootCode === null) throw unexpectedResponseError();
    throw translateApiError(null, rootCode, rootMessage);
  }
  if (!Array.isArray(root.tasks)) throw unexpectedResponseError();
  return root.tasks.map((raw) => {
    const t = asRecord(raw);
    return {
      id: str(t?.id),
      statusCode: num(t?.status_code),
      cost: num(t?.cost),
      statusMessage: str(t?.status_message),
      result: asArray(t?.result),
      data: asRecord(t?.data),
    };
  });
}

function requireOk(task: TaskEnvelope | undefined, okCodes: number[]): TaskEnvelope {
  if (!task || task.statusCode === null) throw unexpectedResponseError();
  if (!okCodes.includes(task.statusCode)) throw translateApiError(null, task.statusCode, task.statusMessage);
  return task;
}

// ─────────────────────────────────────────────────────────────
// Fabrique
// ─────────────────────────────────────────────────────────────

/** Comme createDataForSeoClient, mais renvoie null si les identifiants manquent (et qu'aucun transport n'est injecté). */
export function tryCreateDataForSeoClient(options: DataForSeoClientOptions): DataForSeoClient | null {
  try {
    return createDataForSeoClient(options);
  } catch (err) {
    if (err instanceof DataForSeoNotConfiguredError) return null;
    throw err;
  }
}

export function createDataForSeoClient(options: DataForSeoClientOptions): DataForSeoClient {
  let transport = options.transport;
  if (!transport) {
    const credentials = loadCredentials(options.env);
    if (!credentials) throw new DataForSeoNotConfiguredError();
    transport = createFetchTransport(credentials);
  }
  const send = transport;
  const { ledger } = options;
  const capUsd = options.monthlyCapUsd ?? DEFAULT_MONTHLY_CAP_USD;
  const now = options.now ?? (() => new Date());

  async function request(method: "GET" | "POST", path: string, body?: unknown) {
    try {
      return await send({ method, path, body });
    } catch (err) {
      if (err instanceof DataForSeoApiError) throw err;
      throw new DataForSeoApiError("network", "DataForSEO est injoignable depuis le serveur (réseau coupé).", { retryable: true });
    }
  }

  /** Dépense du mois + marge restante. */
  async function budget() {
    const month = monthKey(now());
    const spentUsd = roundUsd(await ledger.monthSpentUsd(month));
    return { month, spentUsd, remainingUsd: roundUsd(capUsd - spentUsd) };
  }

  async function assertBudget(estimatedUsd: number): Promise<void> {
    const b = await budget();
    if (roundUsd(b.spentUsd + estimatedUsd) > capUsd) {
      throw new DataForSeoCapReachedError({ spentUsd: b.spentUsd, capUsd, estimatedUsd, month: b.month });
    }
  }

  /** Appel facturé : plafond, envoi, coût réel enregistré, résultat de la tâche et coût (réel, sinon l'estimation). */
  async function billedLiveWithCost(
    service: string,
    path: string,
    item: unknown,
    estimatedUsd: number,
  ): Promise<{ result: unknown; allResults: unknown[]; costUsd: number }> {
    await assertBudget(estimatedUsd);
    const tasks = readEnvelope(await request("POST", path, [item]));
    const task = tasks[0];
    const cost = task?.cost ?? 0;
    if (cost > 0) await ledger.record({ service, costUsd: cost, taskId: task?.id ?? null, at: now() });
    const ok = requireOk(task, [20000]);
    // Sans coût dans la réponse d'une requête réussie, on compte l'estimation (prudent).
    if (!(cost > 0)) await ledger.record({ service, costUsd: estimatedUsd, taskId: ok.id, at: now() });
    return { result: ok.result[0], allResults: ok.result, costUsd: cost > 0 ? cost : estimatedUsd };
  }

  /** Appel Labs / métriques facturé : renvoie seulement le résultat de la tâche. */
  async function billedLive(service: string, path: string, item: unknown, estimatedUsd: number): Promise<unknown> {
    return (await billedLiveWithCost(service, path, item, estimatedUsd)).result;
  }

  // ───────────── Backlinks ─────────────

  const HISTORY_ESTIMATED_ROWS = 24;

  function clampLimit(limit: number): number {
    const n = Number.isFinite(limit) ? Math.floor(limit) : 1;
    return Math.min(BACKLINKS_MAX_ROWS_PER_REQUEST, Math.max(1, n));
  }

  async function backlinksCall<T>(
    endpoint: string,
    body: Record<string, unknown>,
    estimatedUsd: number,
    parse: (result: unknown, allResults: unknown[]) => T | null,
  ): Promise<BacklinksBilled<T>> {
    let billed: Awaited<ReturnType<typeof billedLiveWithCost>>;
    try {
      billed = await billedLiveWithCost(BACKLINKS_SPEND_SERVICE, `/backlinks/${endpoint}/live`, body, estimatedUsd);
    } catch (err) {
      // Le message « souscription » ne concerne que l'API Backlinks.
      if (err instanceof DataForSeoApiError && err.code === "subscription") {
        throw new DataForSeoApiError("subscription", BACKLINKS_SUBSCRIPTION_TEXT, { retryable: false, httpStatus: err.httpStatus, apiCode: err.apiCode });
      }
      throw err;
    }
    const data = parse(billed.result, billed.allResults);
    if (data === null) {
      // Trace de la forme reçue (tronquée) dans les journaux du serveur, pour corriger l'analyse sans repayer un appel.
      console.warn(
        `[dataforseo] réponse backlinks/${endpoint} non reconnue : ${JSON.stringify(billed.allResults)?.slice(0, 2000) ?? "(vide)"}`,
      );
      // La réponse est déjà payée et enregistrée au compteur : on le dit, pour ne pas relancer à l'aveugle.
      throw avecCoutFacture(new DataForSeoApiError(
        "unexpected",
        `DataForSEO a répondu et l'appel a été facturé (${billed.costUsd.toFixed(4).replace(".", ",")} $), mais le format de la réponse n'est pas reconnu. Inutile de relancer le relevé : chaque essai serait facturé de nouveau. Signalez le problème pour que l'analyse soit corrigée.`,
      ), billed.costUsd);
    }
    return { data, costUsd: billed.costUsd };
  }

  function listBody(p: BacklinksListParams, limit: number): Record<string, unknown> {
    return {
      target: normalizeDomain(p.target),
      limit,
      offset: Math.max(0, Math.floor(p.offset ?? 0)),
      ...(p.orderBy && p.orderBy.length > 0 ? { order_by: p.orderBy } : {}),
      backlinks_status_type: p.status ?? "live",
      include_subdomains: true,
    };
  }

  const backlinks: BacklinksClient = {
    summary({ target }) {
      const t = normalizeDomain(target);
      return backlinksCall("summary", { target: t, include_subdomains: true }, estimateBacklinksCost(0), (r) => parseBacklinksSummary(r, t));
    },
    referringDomains(p) {
      const limit = clampLimit(p.limit);
      return backlinksCall("referring_domains", listBody(p, limit), estimateBacklinksCost(limit), parseReferringDomains);
    },
    backlinks(p) {
      const limit = clampLimit(p.limit);
      return backlinksCall("backlinks", { ...listBody(p, limit), mode: p.mode ?? "as_is" }, estimateBacklinksCost(limit), parseBacklinksList);
    },
    anchors(p) {
      const limit = clampLimit(p.limit);
      return backlinksCall("anchors", listBody(p, limit), estimateBacklinksCost(limit), parseAnchors);
    },
    history({ target, dateFrom, dateTo }) {
      return backlinksCall(
        "history",
        { target: normalizeDomain(target), ...(dateFrom ? { date_from: dateFrom } : {}), ...(dateTo ? { date_to: dateTo } : {}) },
        estimateBacklinksCost(HISTORY_ESTIMATED_ROWS),
        (first, all) => parseHistory(looksLikeHistoryPoint(first) ? all : first),
      );
    },
  };

  // ───────────── SERP ─────────────

  function describeInterruption(err: unknown): { message: string; retryable: boolean } {
    if (err instanceof DataForSeoApiError) return { message: err.message, retryable: err.retryable };
    return { message: "L'envoi des relevés a été interrompu avant la fin.", retryable: true };
  }

  async function postTasks(tasks: SerpTaskInput[]): Promise<PostTasksResult> {
    const out: PostTasksResult = { posted: [], notPosted: [], capReached: false, failed: [], uncertain: [] };
    let attempted = 0;
    const batches = chunk(tasks, SERP_MAX_TASKS_PER_POST);
    for (let bi = 0; bi < batches.length; bi++) {
      const batch = batches[bi]!;
      if (out.capReached || out.interruption) {
        out.notPosted.push(...batch);
        continue;
      }
      const b = await budget();
      let fit = 0;
      let cumulative = 0;
      for (const t of batch) {
        const c = estimateSerpTasksCost(1, t.depth ?? SERP_DEFAULT_DEPTH);
        if (roundUsd(cumulative + c) > b.remainingUsd) break;
        cumulative = roundUsd(cumulative + c);
        fit++;
      }
      if (fit === 0) {
        if (attempted === 0) {
          throw new DataForSeoCapReachedError({
            spentUsd: b.spentUsd,
            capUsd,
            estimatedUsd: estimateSerpTasksCost(1, batch[0]?.depth ?? SERP_DEFAULT_DEPTH),
            month: b.month,
          });
        }
        out.capReached = true;
        out.notPosted.push(...batch);
        continue;
      }
      if (fit < batch.length) {
        out.capReached = true;
        out.notPosted.push(...batch.slice(fit));
      }
      const sent = batch.slice(0, fit);
      attempted += sent.length;

      const body = sent.map((t) => {
        const seDomain = t.seDomain ?? seDomainForLocationCode(t.locationCode);
        return {
          keyword: t.keyword,
          location_code: t.locationCode,
          language_code: t.languageCode,
          ...(seDomain ? { se_domain: seDomain } : {}),
          device: t.device,
          os: t.device === "mobile" ? "android" : "windows",
          depth: t.depth ?? SERP_DEFAULT_DEPTH,
          priority: SERP_STANDARD_PRIORITY,
          resolve_goto_urls: true,
          resolve_poisoned_results: true,
          ...(t.tag ? { tag: t.tag } : {}),
        };
      });
      let created: ReturnType<typeof readEnvelope>;
      try {
        created = readEnvelope(await request("POST", "/serp/google/organic/task_post", body));
      } catch (err) {
        // Erreur sans réponse exploitable : si des tâches ont déjà été envoyées (et facturées), on les rend au lieu de les perdre.
        if (err instanceof DataForSeoCapReachedError || (out.posted.length === 0 && out.failed.length === 0)) throw err;
        out.uncertain.push(...sent);
        out.interruption = describeInterruption(err);
        continue;
      }
      for (let i = 0; i < sent.length; i++) {
        const input = sent[i]!;
        const task = created[i];
        if (!task || task.statusCode === null) {
          out.failed.push({ task: input, message: "DataForSEO n'a pas confirmé la création de cette tâche." });
          continue;
        }
        if (task.statusCode !== 20100 && task.statusCode !== 20000) {
          out.failed.push({ task: input, message: translateApiError(null, task.statusCode).message });
          continue;
        }
        if (!task.id) {
          out.failed.push({ task: input, message: unexpectedResponseError().message });
          continue;
        }
        const costUsd = task.cost ?? estimateSerpTasksCost(1, input.depth ?? SERP_DEFAULT_DEPTH);
        // La tâche existe déjà chez DataForSEO : on la garde dans le résultat AVANT d'écrire le compteur.
        out.posted.push({
          id: task.id,
          keyword: input.keyword,
          device: input.device,
          locationCode: input.locationCode,
          languageCode: input.languageCode,
          tag: input.tag ?? null,
          costUsd,
        });
        try {
          await ledger.record({ service: "serp_task_post", costUsd, taskId: task.id, at: now() });
        } catch (err) {
          out.interruption = describeInterruption(err);
          out.uncertain.push(...sent.slice(i + 1));
          break;
        }
      }
    }
    return out;
  }

  async function listReady(): Promise<ReadySerpTask[]> {
    const tasks = readEnvelope(await request("GET", "/serp/google/organic/tasks_ready"));
    const ok = requireOk(tasks[0], [20000]);
    const ready: ReadySerpTask[] = [];
    for (const raw of ok.result) {
      const r = asRecord(raw);
      const id = str(r?.id);
      if (!id) continue;
      const posted = str(r?.date_posted);
      const date = posted ? new Date(posted.replace(" +00:00", "Z").replace(" ", "T")) : null;
      ready.push({ id, tag: str(r?.tag), datePosted: date && !Number.isNaN(date.getTime()) ? date : null });
    }
    return ready;
  }

  async function getTask(id: string): Promise<ParsedSerp> {
    const tasks = readEnvelope(await request("GET", `/serp/google/organic/task_get/advanced/${encodeURIComponent(id)}`));
    const ok = requireOk(tasks[0], [20000, DATAFORSEO_NO_SEARCH_RESULTS_CODE, DATAFORSEO_PARTIAL_RESULTS_CODE]);
    const parsed = parseSerpTask({ id: ok.id ?? id, status_code: ok.statusCode, result: ok.result, data: ok.data }, now());
    if (parsed) return { ...parsed, taskId: parsed.taskId || id };
    if (ok.statusCode === DATAFORSEO_NO_SEARCH_RESULTS_CODE || ok.statusCode === DATAFORSEO_PARTIAL_RESULTS_CODE) {
      const data = ok.data;
      return {
        taskId: ok.id ?? id,
        keyword: str(data?.keyword) ?? "",
        locationCode: num(data?.location_code) ?? 0,
        languageCode: str(data?.language_code) ?? "",
        device: (str(data?.device) ?? "desktop").toLowerCase() === "mobile" ? "mobile" : "desktop",
        checkedAt: now(),
        organic: [],
        features: [],
        featureDomains: {},
        totalResults: 0,
        resolvedOrganicCount: 0,
        gotoCount: 0,
        gotoRatio: 0,
        statusCode: ok.statusCode,
      };
    }
    throw unexpectedResponseError();
  }

  // ───────────── Labs ─────────────

  const DEFAULT_LIMIT = 100;

  return {
    serp: { postTasks, listReady, getTask },
    labs: {
      async domainRankOverview({ target, locationCode, languageCode }) {
        const t = normalizeDomain(target);
        const result = await billedLive(
          "labs_domain_rank_overview",
          "/dataforseo_labs/google/domain_rank_overview/live",
          { target: t, location_code: locationCode, language_code: languageCode },
          estimateLabsCost(1),
        );
        const parsed = parseDomainRankOverview(result, t);
        if (!parsed) throw unexpectedResponseError();
        return parsed;
      },
      async rankedKeywords({ target, locationCode, languageCode, limit = DEFAULT_LIMIT, offset = 0, orderBy, itemTypes }) {
        const result = await billedLive(
          "labs_ranked_keywords",
          "/dataforseo_labs/google/ranked_keywords/live",
          {
            target: normalizeDomain(target),
            location_code: locationCode,
            language_code: languageCode,
            limit,
            offset,
            ...(orderBy && orderBy.length > 0 ? { order_by: orderBy } : {}),
            ...(itemTypes && itemTypes.length > 0 ? { item_types: itemTypes } : {}),
          },
          estimateLabsCost(limit),
        );
        const parsed = parseRankedKeywords(result);
        if (!parsed) throw unexpectedResponseError();
        return parsed;
      },
      async domainIntersection({ targets, locationCode, languageCode, limit = DEFAULT_LIMIT, offset = 0, mode = "intersect", orderBy, intersections }) {
        const domains = [...new Set(targets.map(normalizeDomain).filter(Boolean))];
        // Documentation v3 : `target1` et `target2` seulement (ni objet `targets`, ni `intersection_mode`).
        if (domains.length !== 2) {
          throw new DataForSeoApiError(
            "invalid_param",
            "DataForSEO Labs (domain_intersection) ne compare que deux domaines à la fois : indiquez exactement deux domaines différents.",
          );
        }
        if (intersections === undefined && mode === "union") {
          throw new DataForSeoApiError(
            "invalid_param",
            "DataForSEO Labs (domain_intersection) ne propose pas de mode « union » : pour comparer plusieurs domaines, lisez les mots-clés classés de chacun.",
          );
        }
        const result = await billedLive(
          "labs_domain_intersection",
          "/dataforseo_labs/google/domain_intersection/live",
          {
            target1: domains[0],
            target2: domains[1],
            location_code: locationCode,
            language_code: languageCode,
            intersections: intersections ?? true,
            limit,
            offset,
            ...(orderBy && orderBy.length > 0 ? { order_by: orderBy } : {}),
          },
          estimateLabsCost(limit),
        );
        const parsed = parseDomainIntersection(result, domains);
        if (!parsed) throw unexpectedResponseError();
        return parsed;
      },
    },
    keywords: {
      /** Une requête Labs par lot de 700 mots-clés au plus. Au-delà de ce nombre, passez plusieurs appels. */
      async overview({ keywords, locationCode, languageCode }) {
        const results: KeywordMetricResult[] = [];
        for (const batch of chunk(keywords, KEYWORD_OVERVIEW_MAX_KEYWORDS)) {
          const result = await billedLive(
            "labs_keyword_overview",
            "/dataforseo_labs/google/keyword_overview/live",
            { keywords: batch, location_code: locationCode, language_code: languageCode },
            estimateLabsCost(batch.length),
          );
          if (!asRecord(result)) throw unexpectedResponseError();
          results.push(...parseKeywordOverview(result, batch));
        }
        return results;
      },
    },
    backlinks,
    locations: {
      async list(countryIsoCode) {
        const suffix = countryIsoCode ? `/${encodeURIComponent(countryIsoCode.trim().toLowerCase())}` : "";
        const tasks = readEnvelope(await request("GET", `/serp/google/locations${suffix}`));
        const ok = requireOk(tasks[0], [20000]);
        const out: DataForSeoLocation[] = [];
        for (const raw of ok.result) {
          const r = asRecord(raw);
          const code = num(r?.location_code);
          const name = str(r?.location_name);
          if (code === null || !name) continue;
          out.push({ code, name, countryIso: str(r?.country_iso_code), type: str(r?.location_type) });
        }
        return out;
      },
    },
  };
}
