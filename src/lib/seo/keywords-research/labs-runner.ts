/**
 * Appel DataForSEO facturé de la recherche de mots-clés : même transport, même compteur et même plafond que le
 * client DataForSEO existant (`billedLive`, non exporté, dont la logique est reprise ici).
 *
 * Règles :
 *  - avant l'envoi, dépense du mois + estimation > plafond mensuel : `DataForSeoCapReachedError`, rien n'est envoyé ;
 *  - le coût RÉEL (`tasks[0].cost`) est enregistré dans le compteur ; sans coût dans une réponse réussie, l'estimation
 *    est comptée (prudent) ; un échec de tâche avec un coût strictement positif est quand même enregistré ;
 *  - sans identifiants ni transport injecté : `DataForSeoNotConfiguredError` à l'appel, jamais d'accès réseau ;
 *  - aucun message d'erreur ne contient d'identifiant ni de jeton.
 */
import { DEFAULT_MONTHLY_CAP_USD, loadCredentials, roundUsd, type EnvLike } from "@/lib/dataforseo/config";
import {
  DataForSeoApiError,
  DataForSeoCapReachedError,
  DataForSeoNotConfiguredError,
  translateApiError,
  unexpectedResponseError,
} from "@/lib/dataforseo/errors";
import { monthKey, type SpendLedger } from "@/lib/dataforseo/spend";
import { createFetchTransport, type Transport, type TransportResponse } from "@/lib/dataforseo/transport";
import { asArray, asRecord, num, str } from "@/lib/dataforseo/util";
import type { LabsCallRequest, LabsCallResponse, LabsRunner } from "./engine-types";

export interface LabsRunnerOptions {
  transport?: Transport;
  ledger: SpendLedger;
  env?: EnvLike;
  monthlyCapUsd?: number;
  now?: () => Date;
}

interface TaskEnvelope {
  id: string | null;
  statusCode: number | null;
  cost: number | null;
  result: unknown[];
}

/** Vérifie le statut HTTP et le code racine (20000) ; renvoie les tâches. */
function readEnvelope(res: TransportResponse): TaskEnvelope[] {
  const root = asRecord(res.json);
  const rootCode = num(root?.status_code);
  if (res.status < 200 || res.status >= 300) throw translateApiError(res.status, rootCode);
  if (!root) throw unexpectedResponseError();
  if (rootCode !== 20000) {
    if (rootCode === null) throw unexpectedResponseError();
    throw translateApiError(null, rootCode);
  }
  if (!Array.isArray(root.tasks)) throw unexpectedResponseError();
  return root.tasks.map((raw) => {
    const t = asRecord(raw);
    return { id: str(t?.id), statusCode: num(t?.status_code), cost: num(t?.cost), result: asArray(t?.result) };
  });
}

export function createLabsRunner(options: LabsRunnerOptions): LabsRunner {
  const { ledger } = options;
  const capUsd = options.monthlyCapUsd ?? DEFAULT_MONTHLY_CAP_USD;
  const now = options.now ?? (() => new Date());

  function resolveTransport(): Transport {
    if (options.transport) return options.transport;
    const credentials = loadCredentials(options.env);
    if (!credentials) throw new DataForSeoNotConfiguredError();
    return createFetchTransport(credentials);
  }

  return {
    async call(request: LabsCallRequest): Promise<LabsCallResponse> {
      const send = resolveTransport();

      const month = monthKey(now());
      const spentUsd = roundUsd(await ledger.monthSpentUsd(month));
      if (roundUsd(spentUsd + request.estimatedUsd) > capUsd) {
        throw new DataForSeoCapReachedError({ spentUsd, capUsd, estimatedUsd: request.estimatedUsd, month });
      }

      let res: TransportResponse;
      try {
        res = await send({ method: "POST", path: request.path, body: [request.body] });
      } catch (err) {
        if (err instanceof DataForSeoApiError) throw err;
        throw new DataForSeoApiError("network", "DataForSEO est injoignable depuis le serveur (réseau coupé).", { retryable: true });
      }

      const task = readEnvelope(res)[0];
      const cost = task?.cost ?? 0;
      if (cost > 0) await ledger.record({ service: request.service, costUsd: cost, taskId: task?.id ?? null, at: now() });
      if (!task || task.statusCode === null) throw unexpectedResponseError();
      if (task.statusCode !== 20000) throw translateApiError(null, task.statusCode);
      // Sans coût dans la réponse d'une requête réussie, on compte l'estimation (prudent).
      let costUsd = cost;
      if (!(cost > 0)) {
        costUsd = request.estimatedUsd;
        await ledger.record({ service: request.service, costUsd, taskId: task.id, at: now() });
      }
      return { result: task.result[0], costUsd, taskId: task.id };
    },
  };
}
