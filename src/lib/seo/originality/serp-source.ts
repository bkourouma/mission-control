/**
 * Source « concurrents » du score d'originalité : le top 10 Google du mot-clé, lu dans le cache sans rien dépenser
 * (`peekSerpTop10`) ou relevé au besoin (`fetchSerpRows`, dépense étiquetée « originality_serp »).
 */
import { loadCredentials, type EnvLike } from "@/lib/dataforseo/config";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";
import type { SpendLedger } from "@/lib/dataforseo/spend";
import type { Transport } from "@/lib/dataforseo/transport";
import { asRecord, num, str } from "@/lib/dataforseo/util";
import { keywordCacheTarget } from "@/lib/seo/keywords-research/cost";
import { normalizeKeyword } from "@/lib/seo/keywords-research/types";
import { isLabsCacheFresh } from "@/lib/seo/rank-types";
import {
  createPrismaSerpTopCache,
  getSerpTop10,
  type SerpTop10Deps,
  type SerpTop10Result,
  type SerpTopCache,
  type SerpTopRow,
} from "@/lib/seo/writing/serp-top10";
import { ORIGINALITY_SERVICE } from "./types";

/** Même cible de cache que `getSerpTop10` (sa constante n'est pas exportée) ; un test verrouille la cohérence. */
export function serpCacheTarget(keyword: string): string {
  return keywordCacheTarget(keyword, { format: "brief-top10" });
}

/** Valide la charge utile `{ v: 1, rows: [...] }` comme le fait `getSerpTop10`. */
function rowsFromPayload(payload: unknown): SerpTopRow[] | null {
  const rec = asRecord(payload);
  if (!rec || rec.v !== 1 || !Array.isArray(rec.rows)) return null;
  const rows: SerpTopRow[] = [];
  for (const raw of rec.rows) {
    const r = asRecord(raw);
    const position = num(r?.position);
    const url = str(r?.url);
    if (!r || position === null || !url || typeof r.domain !== "string" || typeof r.title !== "string") return null;
    if (r.description !== null && typeof r.description !== "string") return null;
    rows.push({ position, url, domain: r.domain, title: r.title, description: r.description as string | null });
  }
  return rows;
}

/** Relevé en cache s'il est frais et lisible, sinon null. Aucun appel réseau, aucun compteur, aucune écriture. */
export async function peekSerpTop10(
  p: { keyword: string; locationCode: number; languageCode: string },
  deps: { cache?: SerpTopCache; now?: () => Date } = {},
): Promise<SerpTop10Result | null> {
  const keyword = normalizeKeyword(p.keyword ?? "");
  if (!keyword) return null;
  const cache = deps.cache ?? createPrismaSerpTopCache();
  const now = (deps.now ?? (() => new Date()))();
  const hit = await cache.get(serpCacheTarget(keyword), p.locationCode, p.languageCode);
  if (!hit || !isLabsCacheFresh(hit.collectedAt, now)) return null;
  const rows = rowsFromPayload(hit.payload);
  if (!rows) return null;
  return {
    keyword,
    locationCode: p.locationCode,
    languageCode: p.languageCode,
    rows,
    collectedAt: hit.collectedAt.toISOString(),
    fromCache: true,
    costUsd: 0,
  };
}

/** Compteur dont les dépenses sont rangées sous le service « originality_serp ». */
export function createOriginalityLedger(base: SpendLedger): SpendLedger {
  return {
    monthSpentUsd: (month) => base.monthSpentUsd(month),
    record: (entry) => base.record({ ...entry, service: ORIGINALITY_SERVICE }),
  };
}

/** Vrai si un relevé direct est possible (transport fourni ou identifiants DataForSEO présents). */
export function isSerpConfigured(deps: { transport?: Transport; env?: EnvLike } = {}): boolean {
  return Boolean(deps.transport) || loadCredentials(deps.env) !== null;
}

/**
 * Top 10 du mot-clé : le cache frais d'abord (sans exiger d'identifiants), sinon un relevé direct.
 * Les erreurs DataForSEO (non configuré, plafond atteint…) sont relayées telles quelles.
 */
export async function fetchSerpRows(
  p: { keyword: string; locationCode: number; languageCode: string },
  deps: SerpTop10Deps = {},
): Promise<SerpTop10Result> {
  const cached = await peekSerpTop10(p, { cache: deps.cache, now: deps.now });
  if (cached) return cached;
  const result = await getSerpTop10(p, {
    transport: deps.transport,
    cache: deps.cache,
    now: deps.now,
    env: deps.env,
    monthlyCapUsd: deps.monthlyCapUsd,
    ledger: createOriginalityLedger(deps.ledger ?? createPrismaSpendLedger()),
  });
  // Deux appels simultanés partagent le même relevé (et une seule dépense) : seul le premier à le recevoir en porte le coût.
  if (result.costUsd > 0) {
    if (paidResults.has(result)) return { ...result, fromCache: true, costUsd: 0 };
    paidResults.add(result);
  }
  return result;
}

/** Relevés payants déjà attribués à un appelant (identité de l'objet partagé par `getSerpTop10`). */
const paidResults = new WeakSet<object>();
