/**
 * Client autonome de l'appel FACTURÉ « intersection de domaines » de l'API Backlinks de DataForSEO
 * (`POST /v3/backlinks/domain_intersection/live`), qui sert l'écart de liens avec les concurrents.
 *
 * À FAIRE : ce client devrait rejoindre `client.ts` (membre `backlinks`, lot 2) plus tard ; il en est séparé seulement
 * parce que `client.ts` appartient à un autre lot. Il reproduit À L'IDENTIQUE les garde-fous de `billedLiveWithCost` et
 * `backlinksCall` de `client.ts` :
 *  - plafond mensuel vérifié AVANT l'envoi (dépense du mois + estimation > plafond → `DataForSeoCapReachedError`, rien
 *    n'est envoyé) ;
 *  - enveloppe vérifiée : statut HTTP, `status_code` 20000 à la racine puis dans la tâche (`translateApiError`,
 *    `unexpectedResponseError`) ;
 *  - coût RÉEL (`task.cost`) enregistré au compteur dès la réponse, sinon l'estimation (prudent) ;
 *  - souscription Backlinks absente → `DataForSeoApiError("subscription", BACKLINKS_SUBSCRIPTION_TEXT)` ;
 *  - réponse payée mais illisible → erreur « appel facturé, format non reconnu, inutile de relancer ».
 * Même service de dépense que les autres appels Backlinks (`BACKLINKS_SPEND_SERVICE`), même tarif (`estimateBacklinksCost`).
 *
 * Forme de la requête et de la réponse d'après la documentation DataForSEO, à confirmer au premier appel réel (voir
 * `backlinks-intersection-parse.ts`). L'API renvoie les domaines qui font un lien vers TOUTES les cibles de `targets` :
 * pour « au moins un concurrent », l'appelant fait un appel par concurrent.
 */
import type { BacklinksBilled, BacklinksList } from "./backlinks-types";
import { parseBacklinksIntersection, type LinkGapSourceItem } from "./backlinks-intersection-parse";
import {
  BACKLINKS_MAX_ROWS_PER_REQUEST,
  BACKLINKS_SPEND_SERVICE,
  DEFAULT_MONTHLY_CAP_USD,
  estimateBacklinksCost,
  loadCredentials,
  roundUsd,
  type EnvLike,
} from "./config";
import { normalizeDomain } from "./domain";
import {
  BACKLINKS_SUBSCRIPTION_TEXT,
  DataForSeoApiError,
  DataForSeoCapReachedError,
  translateApiError,
  unexpectedResponseError,
} from "./errors";
import { monthKey, type SpendLedger } from "./spend";
import { createFetchTransport, type Transport, type TransportResponse } from "./transport";
import { asArray, asRecord, num, str } from "./util";

export type { LinkGapSourceItem };

/** Chemin de l'appel (sous `/v3`). */
export const BACKLINKS_INTERSECTION_PATH = "/backlinks/domain_intersection/live";

/** Tri par défaut : rang du domaine source décroissant (clé « 1 » = première cible). */
export const BACKLINKS_INTERSECTION_DEFAULT_ORDER = ["1.rank,desc"] as const;

/** Domaines exclus au plus par requête (prudence : la limite exacte de DataForSEO est à confirmer). */
export const BACKLINKS_INTERSECTION_MAX_EXCLUDED = 10;

export interface BacklinksIntersectionParams {
  /** Le concurrent (domaine vers lequel les domaines sources font un lien). */
  target: string;
  /** Domaines vers lesquels les domaines sources NE doivent PAS faire de lien (le site). */
  excludeTargets: string[];
  /** 1 à 1000 (limite DataForSEO), borné. */
  limit: number;
  /** Tri DataForSEO ; défaut `["1.rank,desc"]`. */
  orderBy?: string[];
}

export interface BacklinksIntersectionClient {
  domainIntersection(p: BacklinksIntersectionParams): Promise<BacklinksBilled<BacklinksList<LinkGapSourceItem>>>;
}

export interface BacklinksIntersectionClientOptions {
  ledger: SpendLedger;
  env?: EnvLike;
  /** Transport injecté (tests) : le client est alors créé même sans identifiants. */
  transport?: Transport;
  /** Plafond mensuel en dollars (défaut : `DEFAULT_MONTHLY_CAP_USD`). */
  capUsd?: number;
  now?: () => Date;
}

// ─────────────────────────────────────────────────────────────
// Enveloppe (copie fidèle de `readEnvelope` / `requireOk` de client.ts)
// ─────────────────────────────────────────────────────────────

interface TaskEnvelope {
  id: string | null;
  statusCode: number | null;
  cost: number | null;
  /** Texte d'état : sert seulement à détecter une souscription manquante, jamais cité. */
  statusMessage: string | null;
  result: unknown[];
}

function readEnvelope(res: TransportResponse): TaskEnvelope[] {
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
    };
  });
}

function requireOk(task: TaskEnvelope | undefined): TaskEnvelope {
  if (!task || task.statusCode === null) throw unexpectedResponseError();
  if (task.statusCode !== 20000) throw translateApiError(null, task.statusCode, task.statusMessage);
  return task;
}

function clampLimit(limit: number): number {
  const n = Number.isFinite(limit) ? Math.floor(limit) : 1;
  return Math.min(BACKLINKS_MAX_ROWS_PER_REQUEST, Math.max(1, n));
}

/** Coût estimé d'un appel demandant `limit` lignes (même tarif que les autres appels Backlinks). */
export function estimateIntersectionCost(limit: number): number {
  return estimateBacklinksCost(clampLimit(limit));
}

// ─────────────────────────────────────────────────────────────
// Fabrique
// ─────────────────────────────────────────────────────────────

/** Client de l'intersection de domaines ; null si les identifiants manquent et qu'aucun transport n'est injecté. */
export function createBacklinksIntersectionClient(options: BacklinksIntersectionClientOptions): BacklinksIntersectionClient | null {
  let transport = options.transport;
  if (!transport) {
    const credentials = loadCredentials(options.env);
    if (!credentials) return null;
    transport = createFetchTransport(credentials);
  }
  const send = transport;
  const { ledger } = options;
  const capUsd = options.capUsd ?? DEFAULT_MONTHLY_CAP_USD;
  const now = options.now ?? (() => new Date());

  async function request(body: unknown): Promise<TransportResponse> {
    try {
      return await send({ method: "POST", path: BACKLINKS_INTERSECTION_PATH, body });
    } catch (err) {
      if (err instanceof DataForSeoApiError) throw err;
      throw new DataForSeoApiError("network", "DataForSEO est injoignable depuis le serveur (réseau coupé).", { retryable: true });
    }
  }

  async function assertBudget(estimatedUsd: number): Promise<void> {
    const month = monthKey(now());
    const spentUsd = roundUsd(await ledger.monthSpentUsd(month));
    if (roundUsd(spentUsd + estimatedUsd) > capUsd) {
      throw new DataForSeoCapReachedError({ spentUsd, capUsd, estimatedUsd, month });
    }
  }

  /** Appel facturé : plafond, envoi, coût réel enregistré, résultat de la tâche et coût (réel, sinon l'estimation). */
  async function billedLiveWithCost(item: unknown, estimatedUsd: number): Promise<{ result: unknown; costUsd: number }> {
    await assertBudget(estimatedUsd);
    const tasks = readEnvelope(await request([item]));
    const task = tasks[0];
    const cost = task?.cost ?? 0;
    if (cost > 0) await ledger.record({ service: BACKLINKS_SPEND_SERVICE, costUsd: cost, taskId: task?.id ?? null, at: now() });
    const ok = requireOk(task);
    // Sans coût dans la réponse d'une requête réussie, on compte l'estimation (prudent).
    if (!(cost > 0)) await ledger.record({ service: BACKLINKS_SPEND_SERVICE, costUsd: estimatedUsd, taskId: ok.id, at: now() });
    return { result: ok.result[0], costUsd: cost > 0 ? cost : estimatedUsd };
  }

  return {
    async domainIntersection(p) {
      const target = normalizeDomain(p.target);
      if (!target) {
        throw new DataForSeoApiError("invalid_param", "Indiquez le domaine du concurrent à analyser (par exemple « exemple.com »).");
      }
      const excluded = [...new Set(p.excludeTargets.map((d) => normalizeDomain(d)).filter((d) => d && d !== target))].slice(
        0,
        BACKLINKS_INTERSECTION_MAX_EXCLUDED,
      );
      const limit = clampLimit(p.limit);
      const body = {
        targets: { "1": target },
        ...(excluded.length > 0 ? { exclude_targets: excluded } : {}),
        limit,
        order_by: p.orderBy && p.orderBy.length > 0 ? p.orderBy : [...BACKLINKS_INTERSECTION_DEFAULT_ORDER],
        include_subdomains: true,
        exclude_internal_backlinks: true,
      };

      let billed: { result: unknown; costUsd: number };
      try {
        billed = await billedLiveWithCost(body, estimateBacklinksCost(limit));
      } catch (err) {
        // Le message « souscription » ne concerne que l'API Backlinks.
        if (err instanceof DataForSeoApiError && err.code === "subscription") {
          throw new DataForSeoApiError("subscription", BACKLINKS_SUBSCRIPTION_TEXT, { retryable: false, httpStatus: err.httpStatus, apiCode: err.apiCode });
        }
        throw err;
      }
      const data = parseBacklinksIntersection(billed.result, [target]);
      if (data === null) {
        // La réponse est déjà payée et enregistrée au compteur : on le dit, pour ne pas relancer à l'aveugle.
        throw new DataForSeoApiError(
          "unexpected",
          `DataForSEO a répondu et l'appel a été facturé (${billed.costUsd.toFixed(4).replace(".", ",")} $), mais le format de la réponse n'est pas reconnu. Inutile de relancer l'analyse : chaque essai serait facturé de nouveau. Signalez le problème pour que l'analyse soit corrigée.`,
        );
      }
      return { data, costUsd: billed.costUsd };
    },
  };
}
