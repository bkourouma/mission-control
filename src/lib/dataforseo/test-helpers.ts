import { createDataForSeoClient, type DataForSeoClientOptions } from "./client";
import { createMemorySpendLedger } from "./spend";
import type { Transport, TransportRequest, TransportResponse } from "./transport";

/** Utilitaires partagés par les tests (transport simulé, aucun réseau). */

export const FAKE_LOGIN = "login-secret-xyz";
export const FAKE_PASSWORD = "mot-de-passe-secret-abc";

export type Handler = (req: TransportRequest, index: number) => TransportResponse | Promise<TransportResponse>;

export function mockTransport(handler: Handler): Transport & { calls: TransportRequest[] } {
  const calls: TransportRequest[] = [];
  const fn = (async (req: TransportRequest) => {
    calls.push(req);
    return handler(req, calls.length - 1);
  }) as Transport & { calls: TransportRequest[] };
  fn.calls = calls;
  return fn;
}

/** Enveloppe DataForSEO réussie. */
export function envelope(tasks: unknown[], statusCode = 20000, httpStatus = 200): TransportResponse {
  return { status: httpStatus, json: { version: "0.1", status_code: statusCode, status_message: "Ok.", tasks } };
}

export function okTask(result: unknown[], extra: Record<string, unknown> = {}) {
  return { id: "11111111-aaaa-bbbb-cccc-000000000001", status_code: 20000, status_message: "Ok.", cost: 0.012, result, ...extra };
}

export const NOW = new Date("2026-10-21T10:00:00Z");

export function makeClient(transport: Transport, extra: Partial<DataForSeoClientOptions> = {}) {
  const ledger = extra.ledger ?? createMemorySpendLedger();
  const client = createDataForSeoClient({ transport, ledger, now: () => NOW, ...extra });
  return { client, ledger: ledger as ReturnType<typeof createMemorySpendLedger> };
}
