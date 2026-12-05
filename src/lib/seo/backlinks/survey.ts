/**
 * Exécution d'un relevé de backlinks : cache d'abord (30 jours), sinon appel DataForSEO, écrit dans le cache DÈS la
 * réponse (un échec plus loin ne fait jamais repayer ce qui l'a déjà été). Aucune dépendance Prisma ni Next : le client
 * (`BacklinksClient`) et le cache (`KeywordCacheStore`) sont injectés.
 */
import type {
  BacklinksClient,
  BacklinksList,
  BacklinksSummary,
  HistoryPoint,
} from "@/lib/dataforseo/backlinks-types";
import { roundUsd } from "@/lib/dataforseo/config";
import { avecCoutFacture, coutFactureDe } from "@/lib/dataforseo/cout-facture";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { isKeywordCacheFresh, shareInFlight } from "@/lib/seo/keywords-research/cache";
import type { KeywordCacheStore } from "@/lib/seo/keywords-research/engine-types";
import { backlinksTarget, surveyPlan } from "./cost";
import {
  BACKLINKS_CACHE_KINDS,
  BACKLINKS_CACHE_LANGUAGE_CODE,
  BACKLINKS_CACHE_LOCATION_CODE,
  HISTORY_MONTHS,
  SURVEY_LIMITS,
  type SurveyCallId,
  type SurveyData,
} from "./types";

export interface SurveyDeps {
  client: BacklinksClient;
  cache: KeywordCacheStore;
  now?: () => Date;
}

type Limits = typeof SURVEY_LIMITS;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Valide la forme minimale de la charge utile `{ v: 1, data }` d'un appel ; renvoie `data` ou null. */
function readPayload(id: SurveyCallId, payload: unknown): unknown | null {
  if (!isRecord(payload) || payload.v !== 1) return null;
  const data = payload.data;
  if (id === "history") return Array.isArray(data) ? data : null;
  if (!isRecord(data)) return null;
  if (id === "summary") return typeof data.target === "string" ? data : null;
  return Array.isArray(data.items) && typeof data.total === "number" ? data : null;
}

function itemCountOf(id: SurveyCallId, data: unknown): number {
  if (id === "summary") return 1;
  if (id === "history") return (data as unknown[]).length;
  return (data as BacklinksList<unknown>).items.length;
}

async function readFresh(
  cache: KeywordCacheStore,
  id: SurveyCallId,
  domain: string,
  now: Date,
  limits: Limits,
): Promise<{ data: unknown; collectedAt: Date } | null> {
  const entry = await cache.get(
    BACKLINKS_CACHE_KINDS[id],
    backlinksTarget(id, domain, limits),
    BACKLINKS_CACHE_LOCATION_CODE,
    BACKLINKS_CACHE_LANGUAGE_CODE,
  );
  if (!entry || !isKeywordCacheFresh(entry, now)) return null;
  const data = readPayload(id, entry.payload);
  return data === null ? null : { data, collectedAt: entry.collectedAt };
}

/** Date de collecte des appels dont le cache est valide (moins de 30 jours, charge utile lisible) ; null sinon. */
export async function cachedSurveyState(
  cache: KeywordCacheStore,
  domain: string,
  now: Date,
  limits: Limits = SURVEY_LIMITS,
): Promise<Partial<Record<SurveyCallId, Date | null>>> {
  const d = normalizeDomain(domain);
  const state: Partial<Record<SurveyCallId, Date | null>> = {};
  for (const { id } of surveyPlan(limits)) {
    state[id] = d ? ((await readFresh(cache, id, d, now, limits))?.collectedAt ?? null) : null;
  }
  return state;
}

/** Résumé en cache valide (comparaison avec les concurrents), sans aucun appel. */
export async function cachedSummary(
  cache: KeywordCacheStore,
  domain: string,
  now: Date,
): Promise<{ summary: BacklinksSummary; collectedAt: string } | null> {
  const d = normalizeDomain(domain);
  if (!d) return null;
  const hit = await readFresh(cache, "summary", d, now, SURVEY_LIMITS);
  return hit ? { summary: hit.data as BacklinksSummary, collectedAt: hit.collectedAt.toISOString() } : null;
}

interface CallResult {
  data: unknown;
  collectedAt: Date;
  costUsd: number;
  fromCache: boolean;
}

/**
 * Un appel du relevé : cache valide (sauf `refresh`), sinon `fetcher`, puis écriture immédiate dans le cache.
 * Un appel identique déjà en vol est rejoint (jamais relancé) : celui qui le rejoint ne paie rien.
 */
async function runCall(
  deps: SurveyDeps,
  id: SurveyCallId,
  domain: string,
  limits: Limits,
  refresh: boolean,
  fetcher: () => Promise<{ data: unknown; costUsd: number }>,
): Promise<CallResult> {
  const nowFn = deps.now ?? (() => new Date());
  const target = backlinksTarget(id, domain, limits);
  const kind = BACKLINKS_CACHE_KINDS[id];
  let owner = false;
  const result = await shareInFlight(deps.cache, `${kind}\u0000${target}`, async (): Promise<CallResult> => {
    owner = true;
    if (!refresh) {
      const hit = await readFresh(deps.cache, id, domain, nowFn(), limits);
      if (hit) return { data: hit.data, collectedAt: hit.collectedAt, costUsd: 0, fromCache: true };
    }
    const billed = await fetcher();
    const collectedAt = nowFn();
    await deps.cache.put(kind, target, BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE, {
      payload: { v: 1, data: billed.data },
      itemCount: itemCountOf(id, billed.data),
      collectedAt,
    });
    return { data: billed.data, collectedAt, costUsd: billed.costUsd, fromCache: false };
  });
  // Appel rejoint : la dépense appartient à celui qui l'a lancé.
  return owner ? result : { ...result, costUsd: 0, fromCache: true };
}

function requireDomain(domain: string): string {
  const d = normalizeDomain(domain);
  if (!d) throw new Error("Indiquez un domaine à analyser (par exemple « exemple.com »).");
  return d;
}

/** Résumé d'un domaine : cache d'abord, sinon un appel `summary` (écrit dans le cache). */
export async function fetchSummary(
  deps: SurveyDeps,
  domain: string,
  opts: { refresh?: boolean } = {},
): Promise<{ summary: BacklinksSummary; collectedAt: string; costUsd: number; fromCache: boolean }> {
  const d = requireDomain(domain);
  const r = await runCall(deps, "summary", d, SURVEY_LIMITS, opts.refresh === true, () =>
    deps.client.summary({ target: d }),
  );
  return {
    summary: r.data as BacklinksSummary,
    collectedAt: r.collectedAt.toISOString(),
    costUsd: r.costUsd,
    fromCache: r.fromCache,
  };
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function monthsAgo(now: Date, months: number): Date {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/**
 * Relevé complet : résumé, domaines référents, liens, ancres, puis historique (facultatif). En cas d'échec, l'erreur porte le coût
 * déjà facturé (`coutFactureDe`) : appels réussis avant l'échec + appel payé dont la réponse n'a pas pu être lue.
 */
export async function runSurvey(
  deps: SurveyDeps,
  opts: { domain: string; refresh?: boolean; limits?: Limits; historyFromDate?: string },
): Promise<SurveyData> {
  const paye = { usd: 0 };
  try {
    return await runSurveyCompte(deps, opts, paye);
  } catch (err) {
    throw avecCoutFacture(err, roundUsd(paye.usd + (coutFactureDe(err) ?? 0)));
  }
}

async function runSurveyCompte(
  deps: SurveyDeps,
  opts: { domain: string; refresh?: boolean; limits?: Limits; historyFromDate?: string },
  paye: { usd: number },
): Promise<SurveyData> {
  const domain = requireDomain(opts.domain);
  const limits = opts.limits ?? SURVEY_LIMITS;
  const refresh = opts.refresh === true;
  const now = deps.now ?? (() => new Date());
  const orderRank = ["rank,desc"];

  let costUsd = 0;
  const cachedCalls: SurveyCallId[] = [];
  const dates: Date[] = [];
  const take = (id: SurveyCallId, r: CallResult) => {
    costUsd += r.costUsd;
    paye.usd = costUsd;
    if (r.fromCache) cachedCalls.push(id);
    dates.push(r.collectedAt);
  };

  const summary = await runCall(deps, "summary", domain, limits, refresh, () => deps.client.summary({ target: domain }));
  take("summary", summary);
  const domains = await runCall(deps, "domains", domain, limits, refresh, () =>
    deps.client.referringDomains({ target: domain, limit: limits.domains, status: "live", orderBy: orderRank }),
  );
  take("domains", domains);
  const links = await runCall(deps, "links", domain, limits, refresh, () =>
    deps.client.backlinks({ target: domain, limit: limits.links, status: "live", orderBy: orderRank, mode: "as_is" }),
  );
  take("links", links);
  const anchors = await runCall(deps, "anchors", domain, limits, refresh, () =>
    deps.client.anchors({ target: domain, limit: limits.anchors, status: "live", orderBy: ["backlinks,desc"] }),
  );
  take("anchors", anchors);

  let history: HistoryPoint[] | null = null;
  try {
    const h = await runCall(deps, "history", domain, limits, refresh, () => {
      const today = now();
      return deps.client.history({
        target: domain,
        dateFrom: opts.historyFromDate ?? ymd(monthsAgo(today, HISTORY_MONTHS)),
        dateTo: ymd(today),
      });
    });
    take("history", h);
    history = h.data as HistoryPoint[];
  } catch {
    history = null; // facultatif : le relevé réussit quand même
  }

  const latest = dates.reduce((a, b) => (b.getTime() > a.getTime() ? b : a));
  return {
    domain,
    collectedAt: latest.toISOString(),
    summary: summary.data as BacklinksSummary,
    referringDomains: domains.data as SurveyData["referringDomains"],
    backlinks: links.data as SurveyData["backlinks"],
    anchors: anchors.data as SurveyData["anchors"],
    history,
    costUsd: roundUsd(costUsd),
    cachedCalls,
  };
}
