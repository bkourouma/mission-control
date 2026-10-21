import { DEFAULT_MONTHLY_CAP_USD, isDataForSeoConfigured, roundUsd, type EnvLike } from "./config";
import type { SpendStatus } from "@/lib/seo/rank-types";

/** Compteur de dépense DataForSEO (plafond mensuel appliqué par le dashboard). */

export interface SpendEntry {
  service: string;
  costUsd: number;
  taskId?: string | null;
  at?: Date;
}

export interface SpendLedger {
  /** Dépense du mois (AAAA-MM, UTC), en dollars. */
  monthSpentUsd(month: string): Promise<number>;
  record(entry: SpendEntry): Promise<void>;
}

/** Mois AAAA-MM en UTC. */
export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export interface MemorySpendLedger extends SpendLedger {
  readonly entries: Array<{ service: string; costUsd: number; taskId: string | null; at: Date }>;
}

/** Compteur en mémoire (tests). */
export function createMemorySpendLedger(initial: SpendEntry[] = []): MemorySpendLedger {
  const entries: MemorySpendLedger["entries"] = [];
  const add = (e: SpendEntry) => {
    entries.push({ service: e.service, costUsd: e.costUsd, taskId: e.taskId ?? null, at: e.at ?? new Date() });
  };
  initial.forEach(add);
  return {
    entries,
    async monthSpentUsd(month) {
      return roundUsd(entries.filter((e) => monthKey(e.at) === month).reduce((s, e) => s + e.costUsd, 0));
    },
    async record(entry) {
      add(entry);
    },
  };
}

/** État du compteur ; fonctionne sans identifiants (affichage). `paused` = plafond atteint. */
export async function getSpendStatus(opts: {
  ledger: SpendLedger;
  env?: EnvLike;
  capUsd?: number;
  now?: () => Date;
}): Promise<SpendStatus> {
  const capUsd = opts.capUsd ?? DEFAULT_MONTHLY_CAP_USD;
  const month = monthKey((opts.now ?? (() => new Date()))());
  const spentUsd = roundUsd(await opts.ledger.monthSpentUsd(month));
  return {
    month,
    spentUsd,
    capUsd,
    remainingUsd: roundUsd(Math.max(0, capUsd - spentUsd)),
    paused: spentUsd >= capUsd,
    configured: isDataForSeoConfigured(opts.env),
  };
}
