import type { AutopilotEvent as EventRow } from "@/generated/prisma/client";
import type { JournalEventDto, JournalSiteDto } from "@/components/seo/autopilote/journal/types";
import { prisma } from "@/lib/db";
import { maskAndClip } from "@/lib/seo/superviseur/masque";
import {
  AUTOPILOT_EVENT_TYPES,
  AUTOPILOT_RULES,
  EVENT_ACTORS,
  EVENT_DETAIL_MAX_CHARS,
  EVENT_MESSAGE_MAX_CHARS,
  EVENT_SEVERITIES,
  type AutopilotEventType,
  type AutopilotRule,
  type EventActor,
  type EventSeverity,
} from "@/lib/seo/autopilote/types";
import { construireCurseur, type CurseurEvenement, type FiltresEvenements } from "./filtres";

/** Lecture du journal et conversion en DTO : seuls les champs affichés sortent, les textes sont re-masqués par précaution. */

function parmi<T extends string>(liste: readonly T[], valeur: string | null, defaut: T): T {
  return valeur !== null && (liste as readonly string[]).includes(valeur) ? (valeur as T) : defaut;
}

/** Seules les adresses http(s) sont renvoyées (jamais `javascript:` ou autre). */
export function adresseSure(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? maskAndClip(u.toString(), 500) : null;
  } catch {
    return null;
  }
}

export function toEventDto(r: EventRow, nomsDesSites: ReadonlyMap<string, string>): JournalEventDto {
  return {
    id: r.id,
    createdAt: r.createdAt.toISOString(),
    siteId: r.siteId,
    siteName: r.siteId ? (nomsDesSites.get(r.siteId) ?? null) : null,
    recommendationId: r.recommendationId,
    type: parmi<AutopilotEventType>(AUTOPILOT_EVENT_TYPES, r.type, "EVENT_DETECTED"),
    actor: parmi<EventActor>(EVENT_ACTORS, r.actor, "AUTOPILOT"),
    rule: r.rule !== null && (AUTOPILOT_RULES as readonly string[]).includes(r.rule) ? (r.rule as AutopilotRule) : null,
    severity: parmi<EventSeverity>(EVENT_SEVERITIES, r.severity, "INFO"),
    message: maskAndClip(r.message, EVENT_MESSAGE_MAX_CHARS),
    detail: r.detail === null ? null : maskAndClip(r.detail, EVENT_DETAIL_MAX_CHARS),
    costUsd: r.costUsd,
    prUrl: adresseSure(r.prUrl),
  };
}

/** Sites non archivés (filtre de l'écran), triés par nom, et noms de tous les sites (pour les événements d'un site archivé). */
export async function lireSites(): Promise<{ proposes: JournalSiteDto[]; noms: Map<string, string> }> {
  const rows = await prisma.site.findMany({ select: { id: true, name: true, domain: true, archivedAt: true }, orderBy: { name: "asc" } });
  return {
    proposes: rows.filter((s) => s.archivedAt === null).map((s) => ({ id: s.id, name: s.name, domain: s.domain })),
    noms: new Map(rows.map((s) => [s.id, s.name])),
  };
}

function conditionsDeBase(f: FiltresEvenements) {
  const plage: { gte?: Date; lte?: Date } = {};
  if (f.from) plage.gte = f.from;
  if (f.to) plage.lte = f.to;
  return {
    ...(f.siteId ? { siteId: f.siteId } : {}),
    ...(f.types ? { type: { in: f.types } } : {}),
    ...(f.severities ? { severity: { in: f.severities } } : {}),
    ...(f.from || f.to ? { createdAt: plage } : {}),
  };
}

/** Condition « strictement après le curseur » dans l'ordre (date décroissante, identifiant décroissant). */
function apresCurseur(c: CurseurEvenement, base: ReturnType<typeof conditionsDeBase>) {
  if (c.id === null) return { ...base, createdAt: { ...(base.createdAt ?? {}), lt: c.createdAt } };
  return { AND: [base, { OR: [{ createdAt: { lt: c.createdAt } }, { createdAt: c.createdAt, id: { lt: c.id } }] }] };
}

/** Une page d'événements (plus récent d'abord), le total hors curseur et le curseur de la page suivante. */
export async function lirePage(f: FiltresEvenements): Promise<{ rows: EventRow[]; total: number; nextBefore: string | null }> {
  const base = conditionsDeBase(f);
  const where = f.before ? apresCurseur(f.before, base) : base;
  const [rows, total] = await Promise.all([
    prisma.autopilotEvent.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: f.limit + 1 }),
    prisma.autopilotEvent.count({ where: base }),
  ]);
  const page = rows.slice(0, f.limit);
  const last = page[page.length - 1];
  return { rows: page, total, nextBefore: rows.length > f.limit && last ? construireCurseur(last) : null };
}
