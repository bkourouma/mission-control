import type { PrismaClient } from "@/generated/prisma/client";
import { monthKey } from "@/lib/dataforseo/spend";
import { READABLE_CHECK } from "@/lib/seo/rank-measure";
import { parseRankTag, baseRankTag } from "@/lib/seo/rank-collect-logic";
import {
  FAILURE_RECENT_MS,
  RANK_EVENT_RETENTION_DAYS,
  RANK_EVENT_SERVICE,
  type RankEvent,
  type StoredRankEvent,
} from "@/lib/seo/rank-releve-types";

/**
 * Journal des relevés de positions (demandes, réussites, échecs) dans `DataForSeoSpend` : service « serp_event », coût 0, sans
 * migration. Une ligne = un événement :
 *   - `createdAt` = date de l'événement, `month` = mois UTC de cette date, `costUsd` = 0 (le journal ne compte jamais dans la dépense) ;
 *   - `taskId` = `<type>|<siteId ou "-">|<JSON de l'événement>` : un préfixe `type|siteId|` permet de filtrer par site et par type
 *     directement en base ; le JSON est l'événement tel que défini dans rank-releve-types.ts (sans `id`, qui est celui de la ligne).
 * Les messages sont en français, tronqués à MESSAGE_MAX caractères, sans identifiant technique ni clé (responsabilité de l'appelant).
 */

export const MESSAGE_MAX = 300;
/** Un échec sans étiquette (liste illisible, envoi) n'est « ouvert » que pendant ce délai. */
export const UNTAGGED_FAILURE_OPEN_MS = 2 * 3_600_000;

const ALL_TYPES: RankEvent["type"][] = ["request", "done", "failure"];
const IN_CHUNK = 500;

export type StoredFailure = Extract<StoredRankEvent, { type: "failure" }>;

function truncate(text: string): string {
  return text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1)}…` : text;
}

function encode(event: RankEvent): string {
  const normalized = event.type === "failure" ? { ...event, message: truncate(event.message) } : event;
  return `${event.type}|${event.siteId ?? "-"}|${JSON.stringify(normalized)}`;
}

function decode(id: number, taskId: string | null): StoredRankEvent | null {
  if (!taskId) return null;
  const first = taskId.indexOf("|");
  const second = first < 0 ? -1 : taskId.indexOf("|", first + 1);
  if (second < 0) return null;
  try {
    const raw: unknown = JSON.parse(taskId.slice(second + 1));
    if (!raw || typeof raw !== "object") return null;
    const e = raw as Record<string, unknown>;
    if (typeof e.at !== "string" || e.type !== taskId.slice(0, first)) return null;
    if (e.type === "request") {
      if (typeof e.siteId !== "string" || !Array.isArray(e.tags) || typeof e.estimatedUsd !== "number") return null;
    } else if (e.type === "done") {
      if (typeof e.tag !== "string" || typeof e.checkedAt !== "string") return null;
    } else if (e.type === "failure") {
      if (typeof e.message !== "string" || typeof e.source !== "string" || typeof e.onDemand !== "boolean") return null;
    } else return null;
    return { ...(e as unknown as RankEvent), id };
  } catch {
    return null;
  }
}

interface LoadOptions {
  siteId?: string;
  types?: RankEvent["type"][];
  since?: Date;
  limit?: number;
}

function whereFor(opts: LoadOptions) {
  const types = opts.types && opts.types.length > 0 ? opts.types : ALL_TYPES;
  return {
    service: RANK_EVENT_SERVICE,
    ...(opts.since ? { createdAt: { gte: opts.since } } : {}),
    OR: types.flatMap((t) => {
      if (!opts.siteId) return [{ taskId: { startsWith: `${t}|` } }];
      const own = { taskId: { startsWith: `${t}|${opts.siteId}|` } };
      // Les échecs globaux (siteId null : liste illisible, mot-clé orphelin expiré) sont stockés sous `failure|-|` : ils sont
      // visibles sur chaque site. Les préfixes sont disjoints, donc aucun doublon.
      return t === "failure" ? [own, { taskId: { startsWith: "failure|-|" } }] : [own];
    }),
  };
}

/** Écrit un événement. Renvoie l'identifiant de la ligne, ou null si un échec identique a déjà été écrit dans la fenêtre `dedupeMs`. */
export async function recordRankEvent(db: PrismaClient, event: RankEvent, opts: { dedupeMs?: number } = {}): Promise<number | null> {
  const at = new Date(event.at);
  if (event.type === "failure" && opts.dedupeMs && opts.dedupeMs > 0) {
    const message = truncate(event.message);
    const rows = await db.dataForSeoSpend.findMany({
      where: {
        service: RANK_EVENT_SERVICE,
        createdAt: { gte: new Date(at.getTime() - opts.dedupeMs) },
        taskId: { startsWith: `failure|${event.siteId ?? "-"}|` },
      },
      select: { id: true, taskId: true },
    });
    for (const row of rows) {
      const old = decode(row.id, row.taskId);
      if (old && old.type === "failure" && old.source === event.source && old.tag === event.tag && old.message === message) return null;
    }
  }
  const row = await db.dataForSeoSpend.create({
    data: { month: monthKey(at), createdAt: at, service: RANK_EVENT_SERVICE, costUsd: 0, taskId: encode(event) },
    select: { id: true },
  });
  return row.id;
}

/** Événements relus, le plus récent d'abord ; les lignes illisibles sont ignorées. */
export async function loadRankEvents(db: PrismaClient, opts: LoadOptions = {}): Promise<StoredRankEvent[]> {
  const rows = await db.dataForSeoSpend.findMany({
    where: whereFor(opts),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, taskId: true },
  });
  const out: StoredRankEvent[] = [];
  for (const row of rows) {
    const e = decode(row.id, row.taskId);
    if (!e) continue;
    out.push(e);
    if (opts.limit !== undefined && out.length >= opts.limit) break;
  }
  return out;
}

/**
 * Relevés à la demande (et quotidiens) revenus depuis `since`, quel qu'en soit le résultat : étiquette `:od` -> le dernier
 * (`noResult` : aucun résultat reçu, tâche en échec ou jamais revenue en 24 h). Un relevé payé dont la page était illisible ne change pas la ligne de la semaine : ce journal
 * est la seule trace de sa date.
 */
export async function loadOnDemandOutcomes(
  db: PrismaClient,
  opts: { siteId: string; since: Date },
): Promise<Map<string, { at: Date; ok: boolean; noResult: boolean }>> {
  const out = new Map<string, { at: Date; ok: boolean; noResult: boolean }>();
  for (const e of await loadRankEvents(db, { siteId: opts.siteId, types: ["done", "failure"], since: opts.since })) {
    if (e.type === "request" || !e.tag || (e.type === "failure" && (!e.onDemand || e.source === "post"))) continue;
    if (!out.has(e.tag)) out.set(e.tag, { at: new Date(e.at), ok: e.type === "done", noResult: e.type === "failure" && (e.source === "expired" || e.source === "task") });
  }
  return out;
}

/** Supprime les événements plus vieux que la durée de conservation. */
export async function pruneRankEvents(db: PrismaClient, now: Date): Promise<number> {
  const res = await db.dataForSeoSpend.deleteMany({
    where: { service: RANK_EVENT_SERVICE, createdAt: { lt: new Date(now.getTime() - RANK_EVENT_RETENTION_DAYS * 86_400_000) } },
  });
  return res.count;
}

/**
 * Échecs du relevé hebdomadaire (onDemand = false) des FAILURE_RECENT_MS dernières heures, le plus récent d'abord, sans ceux dont le
 * relevé a été refait depuis (une ligne SeoRankCheck LISIBLE existe pour la clé de l'étiquette, ou un événement `done` plus récent existe
 * pour la même combinaison). Un échec sans étiquette (liste illisible, envoi) n'est conservé que UNTAGGED_FAILURE_OPEN_MS.
 */
export async function loadOpenWeeklyFailures(db: PrismaClient, opts: { siteId?: string; now: Date }): Promise<StoredFailure[]> {
  const since = new Date(opts.now.getTime() - FAILURE_RECENT_MS);
  const all = await loadRankEvents(db, { siteId: opts.siteId, types: ["failure"], since });
  const failures = all.filter((e): e is StoredFailure => e.type === "failure" && !e.onDemand);
  if (failures.length === 0) return [];

  const keys = failures.flatMap((f) => {
    const key = f.tag ? parseRankTag(f.tag) : null;
    return key ? [key] : [];
  });
  const refreshed = new Set<string>();
  if (keys.length > 0) {
    const weeks = [...new Set(keys.map((k) => k.weekStart))];
    const ids = [...new Set(keys.map((k) => k.keywordId))];
    for (let i = 0; i < ids.length; i += IN_CHUNK) {
      const rows = await db.seoRankCheck.findMany({
        where: { keywordId: { in: ids.slice(i, i + IN_CHUNK) }, weekStart: { in: weeks }, ...READABLE_CHECK },
        select: { keywordId: true, device: true, locationCode: true, weekStart: true },
      });
      for (const r of rows) refreshed.add(`${r.keywordId}|${r.device}|${r.locationCode}|${r.weekStart}`);
    }
  }
  const dones = await loadRankEvents(db, { siteId: opts.siteId, types: ["done"], since });
  const lastDone = new Map<string, number>();
  for (const d of dones) {
    if (d.type !== "done") continue;
    const base = baseRankTag(d.tag);
    const t = new Date(d.at).getTime();
    if (t > (lastDone.get(base) ?? 0)) lastDone.set(base, t);
  }

  return failures.filter((f) => {
    const at = new Date(f.at).getTime();
    if (!f.tag) return at >= opts.now.getTime() - UNTAGGED_FAILURE_OPEN_MS;
    const key = parseRankTag(f.tag);
    if (key && refreshed.has(`${key.keywordId}|${key.device}|${key.locationCode}|${key.weekStart}`)) return false;
    return (lastDone.get(baseRankTag(f.tag)) ?? 0) <= at;
  });
}
