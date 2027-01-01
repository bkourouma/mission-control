import type { PrismaClient } from "@/generated/prisma/client";
import { estimateSerpTasksCost, isDataForSeoConfigured, type EnvLike } from "@/lib/dataforseo/config";
import { getSpendStatus } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { HttpError } from "@/lib/http";
import { getCollectionStatus, PENDING_SERVICE, type CollectionStatus } from "@/lib/seo/rank-collect";
import { parseRankTag } from "@/lib/seo/rank-collect-logic";
import { loadOpenWeeklyFailures, loadRankEvents, type StoredFailure } from "@/lib/seo/rank-events";
import { READABLE_CHECK } from "@/lib/seo/rank-measure";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { locationCodeForCountry } from "@/lib/dataforseo/locations";
import { countryLabelFor } from "@/lib/seo/keyword-location";
import { hasOwnPlace, keywordPlacePhrase } from "@/lib/seo/rank-keyword-place";
import {
  ON_DEMAND_TAG_SUFFIX,
  RUNS_SHOWN,
  type BudgetInfo,
  type ItemState,
  type KeywordOption,
  type ReleveRun,
  type ReleveRunItem,
  type RelevesState,
  type RunStatus,
  type StoredRankEvent,
  type WeeklyState,
  type WeeklyStatus,
} from "@/lib/seo/rank-releve-types";
import { RANK_DEPTH, RANK_DEVICES, type RankDevice } from "@/lib/seo/rank-types";

/**
 * État des relevés de positions d'un site (écran « Relevés ») : mots-clés relevables, demandes à la demande récentes et relevé
 * hebdomadaire. `loadRelevesState` lit la base ; la résolution (demandes, hebdomadaire) est faite par des fonctions PURES.
 */

/** Une demande sans marqueur ni événement est « en cours » pendant ce délai, puis considérée perdue. */
export const RUN_GRACE_MS = 2 * 60_000;
export const LOST_MESSAGE = "Le relevé est introuvable (il a peut-être été perdu).";
export const MAX_WEEKLY_FAILURES = 5;
const IN_CHUNK = 500;

type RequestEvent = Extract<StoredRankEvent, { type: "request" }>;
type DoneEvent = Extract<StoredRankEvent, { type: "done" }>;
type FailureEvent = Extract<StoredRankEvent, { type: "failure" }>;

// ─────────────────────────────────────────────────────────────
// Fonctions pures
// ─────────────────────────────────────────────────────────────

function stripPeriod(text: string): string {
  return text.replace(/[.\s]+$/, "");
}

/** Plus récent d'abord (date puis identifiant de ligne) : vrai si `a` est postérieur à `b`. */
function isAfter(a: { at: string; id: number }, b: { at: string; id: number }): boolean {
  const d = new Date(a.at).getTime() - new Date(b.at).getTime();
  return d !== 0 ? d > 0 : a.id > b.id;
}

function plural(n: number, singular: string, pluralForm: string): string {
  return n > 1 ? pluralForm : singular;
}

export interface ResolveRunsInput {
  /** Demandes à résoudre, la plus récente d'abord. */
  requests: RequestEvent[];
  /** Tous les événements `done` / `failure` utiles (autres types ignorés). */
  events: StoredRankEvent[];
  /** Étiquettes `:od` qui ont encore un marqueur « en cours ». */
  pendingTags: ReadonlySet<string>;
  /** Intitulé des mots-clés par identifiant. */
  queries: ReadonlyMap<string, string>;
  now: Date;
}

/** Résout les demandes à la demande en `ReleveRun` (état par mot-clé, synthèse). Pure. */
export function resolveRuns(input: ResolveRunsInput): ReleveRun[] {
  const { requests, events, pendingTags, queries, now } = input;
  const dones: DoneEvent[] = events.filter((e): e is DoneEvent => e.type === "done");
  const failures: FailureEvent[] = events.filter((e): e is FailureEvent => e.type === "failure");

  return requests.map((req) => {
    const requestedAt = new Date(req.at).getTime();
    // Une demande suivante de la même étiquette ferme la fenêtre des événements de celle-ci.
    const windowEnd = (tag: string): number => {
      let end = Number.POSITIVE_INFINITY;
      for (const other of requests) {
        if (other === req || !other.tags.includes(tag)) continue;
        const t = new Date(other.at).getTime();
        if (t > requestedAt || (t === requestedAt && other.id > req.id)) end = Math.min(end, t);
      }
      return end;
    };

    const items: ReleveRunItem[] = [];
    const eventDates: number[] = [];
    for (const tag of req.tags) {
      const keywordId = parseRankTag(tag)?.keywordId ?? tag;
      const query = queries.get(keywordId) ?? "Mot-clé supprimé";
      const end = windowEnd(tag);
      const inWindow = (e: { at: string }) => {
        const t = new Date(e.at).getTime();
        return t >= requestedAt && t < end;
      };
      const lastDone = dones.filter((e) => e.tag === tag && inWindow(e)).reduce<DoneEvent | null>((a, e) => (!a || isAfter(e, a) ? e : a), null);
      const lastFailure = failures.filter((e) => e.tag === tag && inWindow(e)).reduce<FailureEvent | null>((a, e) => (!a || isAfter(e, a) ? e : a), null);

      let state: ItemState;
      let checkedAt: string | null = null;
      let message: string | null = null;
      if (pendingTags.has(tag)) {
        state = "running";
        if (lastFailure) {
          message =
            lastFailure.source === "ingest"
              ? `Dernière tentative en échec : ${stripPeriod(lastFailure.message)}. Nouvelle tentative automatique.`
              : lastFailure.message;
        }
      } else if (lastFailure && (!lastDone || isAfter(lastFailure, lastDone))) {
        state = "failed";
        message = lastFailure.message;
        eventDates.push(new Date(lastFailure.at).getTime());
      } else if (lastDone) {
        state = "done";
        checkedAt = lastDone.checkedAt;
        message = lastDone.message ?? null;
        eventDates.push(new Date(lastDone.at).getTime());
      } else if (now.getTime() - requestedAt < RUN_GRACE_MS) {
        state = "running";
      } else {
        state = "failed";
        message = LOST_MESSAGE;
      }
      items.push({ keywordId, query, state, checkedAt, message });
    }

    const n = items.length;
    const done = items.filter((i) => i.state === "done").length;
    const failed = items.filter((i) => i.state === "failed");
    const running = items.some((i) => i.state === "running");
    const failureText = [...new Set(failed.map((i) => stripPeriod(i.message ?? LOST_MESSAGE)))].join(" ; ");

    let status: RunStatus;
    let message: string;
    if (running) {
      status = "running";
      message = `en cours : ${done} sur ${n} ${plural(done, "terminé", "terminés")}`;
    } else if (failed.length === 0) {
      status = "success";
      message = `${n} ${plural(n, "relevé", "relevés")} sur ${n} ${plural(n, "terminé", "terminés")}`;
    } else if (failed.length === n) {
      status = "failed";
      message = `échec : ${failureText}`;
    } else {
      status = "partial";
      message = `partiel : ${done} sur ${n} ${plural(done, "terminé", "terminés")}, échec : ${failureText}`;
    }
    const finishedMs = eventDates.length > 0 ? Math.max(...eventDates) : requestedAt + RUN_GRACE_MS;
    return {
      id: String(req.id),
      requestedAt: req.at,
      device: req.device,
      estimatedUsd: req.estimatedUsd,
      status,
      finishedAt: status === "running" ? null : new Date(finishedMs).toISOString(),
      items,
      message,
    };
  });
}

/** État du relevé hebdomadaire. Pure. */
export function resolveWeekly(input: { status: CollectionStatus; failures: StoredFailure[]; queries: ReadonlyMap<string, string> }): WeeklyState {
  const { status, failures, queries } = input;
  let weeklyStatus: WeeklyStatus;
  if (!status.configured || status.expected === 0) weeklyStatus = "idle";
  else if (status.missing === 0 && status.pending === 0) weeklyStatus = !status.unreadable ? "success" : status.collected === 0 ? "failed" : "partial";
  else if (failures.length > 0 && status.collected === 0) weeklyStatus = "failed";
  else if (failures.length > 0) weeklyStatus = "partial";
  else weeklyStatus = "running";
  return {
    status: weeklyStatus,
    weekStart: status.weekStart,
    expected: status.expected,
    collected: status.collected,
    pending: status.pending,
    missing: status.missing,
    lastCheckedAt: status.lastCheckedAt,
    failures: failures.slice(0, MAX_WEEKLY_FAILURES).map((f) => {
      const keywordId = f.tag ? parseRankTag(f.tag)?.keywordId : undefined;
      return { at: f.at, query: keywordId ? (queries.get(keywordId) ?? null) : null, message: f.message };
    }),
    message: status.message,
  };
}

// ─────────────────────────────────────────────────────────────
// Lecture de la base
// ─────────────────────────────────────────────────────────────

export interface RelevesStateOptions {
  siteId: string;
  /** Si renseigné, seules les demandes de cet appareil sont listées. */
  device?: RankDevice;
  prisma?: PrismaClient;
  now?: Date;
  env?: EnvLike;
  monthlyCapUsd?: number;
}

async function defaultPrisma(): Promise<PrismaClient> {
  return (await import("@/lib/db")).prisma as unknown as PrismaClient;
}

export async function loadRelevesState(opts: RelevesStateOptions): Promise<RelevesState> {
  const now = opts.now ?? new Date();
  const db = opts.prisma ?? (await defaultPrisma());
  const site = await db.site.findUnique({ where: { id: opts.siteId }, select: { id: true, country: true, language: true } });
  if (!site) throw new HttpError(404, "Site introuvable.");

  const spend = await getSpendStatus({ ledger: createPrismaSpendLedger(db as unknown as PrismaLike), env: opts.env, capUsd: opts.monthlyCapUsd, now: () => now });
  const budget: BudgetInfo = { month: spend.month, spentUsd: spend.spentUsd, capUsd: spend.capUsd, remainingUsd: spend.remainingUsd, paused: spend.paused };

  // Mots-clés relevables + dernier relevé par appareil (une seule lecture groupée).
  const keywordRows = await db.seoKeyword.findMany({
    where: { seoSiteId: site.id, status: "TRACKED" },
    select: { id: true, query: true, locationCode: true, locationLabel: true, languageCode: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  // Libellé affiché : la requête, et son lieu propre entre parenthèses (une requête peut être suivie dans plusieurs lieux).
  const sitePlace = { country: site.country, countryLabel: countryLabelFor(site.country), locationCode: locationCodeForCountry(site.country) ?? null };
  const labelOf = (k: (typeof keywordRows)[number]) => (hasOwnPlace(k, sitePlace) ? `${k.query} (${keywordPlacePhrase(k, sitePlace)})` : k.query);
  const lastChecks = await db.seoRankCheck.groupBy({
    by: ["keywordId", "device"],
    where: { siteId: site.id, source: "dataforseo", ...READABLE_CHECK },
    _max: { checkedAt: true },
  });
  const lastByKeyword = new Map<string, Record<RankDevice, string | null>>();
  for (const row of lastChecks) {
    const device = row.device as RankDevice;
    if (!RANK_DEVICES.includes(device) || !row._max.checkedAt) continue;
    const entry = lastByKeyword.get(row.keywordId) ?? { desktop: null, mobile: null };
    entry[device] = row._max.checkedAt.toISOString();
    lastByKeyword.set(row.keywordId, entry);
  }
  const keywords: KeywordOption[] = keywordRows.map((k) => ({
    id: k.id,
    query: labelOf(k),
    hasPlace: resolveKeywordPlace(k, site) !== null,
    lastCheckedAt: lastByKeyword.get(k.id) ?? { desktop: null, mobile: null },
  }));
  const queries = new Map(keywordRows.map((k) => [k.id, labelOf(k)]));

  // Demandes à la demande récentes.
  const allRequests = await loadRankEvents(db, { siteId: site.id, types: ["request"] });
  const requests = allRequests
    .filter((e): e is Extract<StoredRankEvent, { type: "request" }> => e.type === "request" && (!opts.device || e.device === opts.device))
    .slice(0, RUNS_SHOWN);
  let runs: ReleveRun[] = [];
  const weeklyFailures = await loadOpenWeeklyFailures(db, { siteId: site.id, now });
  const status = await getCollectionStatus({ siteId: site.id, prisma: db, now, env: opts.env, monthlyCapUsd: opts.monthlyCapUsd });
  if (requests.length > 0) {
    const since = new Date(Math.min(...requests.map((r) => new Date(r.at).getTime())));
    const events = await loadRankEvents(db, { siteId: site.id, types: ["done", "failure"], since });
    const tags = [...new Set(requests.flatMap((r) => r.tags))];
    const pendingTags = new Set<string>();
    for (let i = 0; i < tags.length; i += IN_CHUNK) {
      const markers = await db.dataForSeoSpend.findMany({
        where: { service: PENDING_SERVICE, taskId: { in: tags.slice(i, i + IN_CHUNK).filter((t) => t.endsWith(ON_DEMAND_TAG_SUFFIX)) } },
        select: { taskId: true },
      });
      for (const m of markers) if (m.taskId) pendingTags.add(m.taskId);
    }
    // Mots-clés cités par les demandes mais plus suivis : intitulés relus à part.
    const missing = [...new Set(tags.flatMap((t) => (parseRankTag(t)?.keywordId ? [parseRankTag(t)!.keywordId] : [])))].filter((id) => !queries.has(id));
    if (missing.length > 0) {
      const extra = await db.seoKeyword.findMany({ where: { id: { in: missing } }, select: { id: true, query: true } });
      for (const k of extra) queries.set(k.id, k.query);
    }
    runs = resolveRuns({ requests, events, pendingTags, queries, now });
  }

  // Mots-clés cités par les échecs hebdomadaires mais non suivis.
  const failureIds = [...new Set(weeklyFailures.flatMap((f) => (f.tag && parseRankTag(f.tag) ? [parseRankTag(f.tag)!.keywordId] : [])))].filter((id) => !queries.has(id));
  if (failureIds.length > 0) {
    const extra = await db.seoKeyword.findMany({ where: { id: { in: failureIds } }, select: { id: true, query: true } });
    for (const k of extra) queries.set(k.id, k.query);
  }

  return {
    configured: isDataForSeoConfigured(opts.env),
    budget,
    unitCostUsd: estimateSerpTasksCost(1, RANK_DEPTH),
    keywords,
    runs,
    weekly: resolveWeekly({ status, failures: weeklyFailures, queries }),
  };
}
