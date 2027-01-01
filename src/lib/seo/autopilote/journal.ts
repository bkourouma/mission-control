import type { AutopilotEvent as EventRow } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { maskAndClip } from "../superviseur/masque";
import {
  AUTOPILOT_EVENT_TYPES,
  AUTOPILOT_RULES,
  EVENT_ACTORS,
  EVENT_DETAIL_MAX_CHARS,
  EVENT_MESSAGE_MAX_CHARS,
  EVENT_SEVERITIES,
  type AutopilotEvent,
  type AutopilotEventInput,
  type AutopilotEventType,
  type AutopilotRule,
  type EventSeverity,
} from "./types";

/**
 * Journal des actions de l'autopilote (table AutopilotEvent). Tout texte est masqué (secrets) puis borné.
 * `recordEvent` ne lève jamais : une panne du journal ne doit pas interrompre un traitement.
 */

function isIn<T extends string>(list: readonly T[], value: string | null, fallback: T): T {
  return value !== null && (list as readonly string[]).includes(value) ? (value as T) : fallback;
}

function toEvent(r: EventRow): AutopilotEvent {
  return {
    id: r.id,
    createdAt: r.createdAt,
    siteId: r.siteId,
    recommendationId: r.recommendationId,
    type: isIn(AUTOPILOT_EVENT_TYPES, r.type, "EVENT_DETECTED"),
    actor: isIn(EVENT_ACTORS, r.actor, "AUTOPILOT"),
    rule: r.rule !== null && (AUTOPILOT_RULES as readonly string[]).includes(r.rule) ? (r.rule as AutopilotRule) : null,
    severity: isIn(EVENT_SEVERITIES, r.severity, "INFO"),
    message: r.message,
    detail: r.detail,
    costUsd: r.costUsd,
    prUrl: r.prUrl,
  };
}

function serializeDetail(detail: unknown): string | null {
  if (detail === undefined || detail === null) return null;
  let text: string | undefined;
  try {
    text = typeof detail === "string" ? detail : JSON.stringify(detail);
  } catch {
    text = String(detail);
  }
  if (text === undefined) return null;
  return maskAndClip(text, EVENT_DETAIL_MAX_CHARS);
}

/** Enregistre un événement. Renvoie null (et trace une erreur masquée) si l'écriture échoue : ne lève jamais. */
export async function recordEvent(input: AutopilotEventInput, now: Date = new Date()): Promise<AutopilotEvent | null> {
  try {
    const row = await prisma.autopilotEvent.create({
      data: {
        createdAt: now,
        siteId: input.siteId ?? null,
        recommendationId: input.recommendationId ?? null,
        type: input.type,
        actor: input.actor ?? "AUTOPILOT",
        rule: input.rule ?? null,
        severity: input.severity ?? "INFO",
        message: maskAndClip(input.message, EVENT_MESSAGE_MAX_CHARS),
        detail: serializeDetail(input.detail),
        costUsd: input.costUsd ?? null,
        prUrl: input.prUrl ? maskAndClip(input.prUrl, 500) : null,
      },
    });
    return toEvent(row);
  } catch (e) {
    try {
      console.error(maskAndClip(`Journal de l'autopilote : écriture impossible (${e instanceof Error ? e.message : String(e)}).`, 300));
    } catch {
      /* rien de plus à faire */
    }
    return null;
  }
}

export interface EventFilter {
  siteId?: string;
  recommendationId?: string;
  types?: AutopilotEventType[];
  severities?: EventSeverity[];
  from?: Date;
  to?: Date;
  /** Curseur : événements strictement antérieurs à cette date. */
  before?: Date;
  /** 1 à 200, 50 par défaut. */
  limit?: number;
}

export async function listEvents(filter: EventFilter = {}): Promise<{ items: AutopilotEvent[]; total: number }> {
  const limit = Math.min(200, Math.max(1, Math.floor(Number.isFinite(filter.limit) ? (filter.limit as number) : 50)));
  const range: { gte?: Date; lte?: Date; lt?: Date } = {};
  if (filter.from) range.gte = filter.from;
  if (filter.to) range.lte = filter.to;
  const where = {
    ...(filter.siteId ? { siteId: filter.siteId } : {}),
    ...(filter.recommendationId ? { recommendationId: filter.recommendationId } : {}),
    ...(filter.types && filter.types.length > 0 ? { type: { in: filter.types } } : {}),
    ...(filter.severities && filter.severities.length > 0 ? { severity: { in: filter.severities } } : {}),
    ...(Object.keys(range).length > 0 ? { createdAt: range } : {}),
  };
  // `before` borne la page, pas le total.
  const pageWhere = filter.before ? { ...where, createdAt: { ...range, lt: filter.before } } : where;
  const [rows, total] = await Promise.all([
    prisma.autopilotEvent.findMany({ where: pageWhere, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit }),
    prisma.autopilotEvent.count({ where }),
  ]);
  return { items: rows.map(toEvent), total };
}

/** Vrai si un événement de ce type (et de cette règle) existe depuis `since` : sert à ne journaliser qu'une fois par jour. */
export async function hasEventSince(filter: { siteId?: string; recommendationId?: string; type: AutopilotEventType; rule?: AutopilotRule; since: Date }): Promise<boolean> {
  const n = await prisma.autopilotEvent.count({
    where: {
      type: filter.type,
      createdAt: { gte: filter.since },
      ...(filter.siteId !== undefined ? { siteId: filter.siteId } : {}),
      ...(filter.recommendationId !== undefined ? { recommendationId: filter.recommendationId } : {}),
      ...(filter.rule !== undefined ? { rule: filter.rule } : {}),
    },
  });
  return n > 0;
}

/** Somme des coûts des événements du mois UTC de `now` ; `siteId` null = tous sites. */
export async function monthlyEventCost(siteId: string | null, now: Date): Promise<number> {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const agg = await prisma.autopilotEvent.aggregate({
    _sum: { costUsd: true },
    where: { createdAt: { gte: start, lt: end }, ...(siteId !== null ? { siteId } : {}) },
  });
  return agg._sum.costUsd ?? 0;
}
