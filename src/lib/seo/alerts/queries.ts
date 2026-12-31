import type { Prisma, SeoAlert } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import type { AlertListRouteQuery } from "./list-query";
import {
  alertStatusUpdateSchema,
  disabledAlertKinds,
  parseAlertDetail,
  type AlertSeverity,
  type AlertStatus,
  type SeoAlertDto,
  type SeoAlertKind,
} from "./types";

/** Lecture et changement de statut des alertes d'un site. */

const STATUS_RANK: Record<string, number> = { OPEN: 0, SEEN: 1, RESOLVED: 2 };
const SEVERITY_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };
const DAY_MS = 86_400_000;

/** Ligne de base → DTO (aucune donnée interne : ni clé de dédoublonnage, ni état d'envoi autre que la date). */
export function toAlertDto(row: SeoAlert): SeoAlertDto {
  return {
    id: row.id,
    siteId: row.siteId,
    kind: row.kind as SeoAlertKind,
    subject: row.subject,
    title: row.title,
    detail: parseAlertDetail(row.detail),
    severity: row.severity as AlertSeverity,
    status: row.status as AlertStatus,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    notifiedAt: row.notifiedAt ? row.notifiedAt.toISOString() : null,
    autoResolved: row.autoResolved,
    ruleId: row.ruleId,
  };
}

async function assertSiteExists(siteId: string): Promise<void> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
  if (!site) throw notFound("Site");
}

/**
 * Alertes du site, filtrées et paginées. Tri : statut (ouverte, vue, résolue), gravité (critique, à surveiller, information),
 * puis dernière constatation décroissante. Les statuts et gravités sont des textes en base, donc le tri se fait en deux
 * temps : un tri sur des colonnes légères (id, statut, gravité, date) de TOUTES les alertes filtrées du site, puis la lecture
 * complète des seules lignes de la page demandée. Le volume par site reste modeste (alertes dédoublonnées).
 */
export async function listAlerts(siteId: string, query: AlertListRouteQuery): Promise<{ alerts: SeoAlertDto[]; total: number; page: number; pageSize: number }> {
  await assertSiteExists(siteId);
  const where: Prisma.SeoAlertWhereInput = { siteId };
  if (query.status) where.status = query.status;
  if (query.severity) where.severity = query.severity;

  let disabled: SeoAlertKind[] = [];
  if (query.includeDisabled !== true) {
    const settings = await prisma.seoSiteAlertSettings.findUnique({ where: { siteId } });
    if (settings) disabled = disabledAlertKinds(settings);
  }
  if (query.kind) {
    if (disabled.includes(query.kind)) {
      return { alerts: [], total: 0, page: query.page, pageSize: query.limit };
    }
    where.kind = query.kind;
  } else if (disabled.length > 0) {
    where.kind = { notIn: disabled };
  }

  if (query.from || query.to) {
    where.lastSeenAt = {
      ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
      ...(query.to ? { lt: new Date(new Date(`${query.to}T00:00:00.000Z`).getTime() + DAY_MS) } : {}),
    };
  }
  const light = await prisma.seoAlert.findMany({ where, select: { id: true, status: true, severity: true, lastSeenAt: true } });
  light.sort(
    (a, b) =>
      (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) ||
      (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
      b.lastSeenAt.getTime() - a.lastSeenAt.getTime() ||
      (a.id < b.id ? -1 : 1),
  );
  const pageSize = query.limit;
  const ids = light.slice((query.page - 1) * pageSize, query.page * pageSize).map((r) => r.id);
  const rows = await prisma.seoAlert.findMany({ where: { id: { in: ids } } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const alerts = ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [toAlertDto(row)] : [];
  });
  return { alerts, total: light.length, page: query.page, pageSize };
}

/**
 * Change le statut à la main. Résolue : resolvedAt = maintenant, autoResolved = false. Ouverte ou vue : resolvedAt = null,
 * autoResolved = false. 404 si l'alerte n'appartient pas au site.
 */
export async function setAlertStatus(siteId: string, alertId: string, status: AlertStatus): Promise<SeoAlertDto> {
  const { status: next } = alertStatusUpdateSchema.parse({ status });
  const found = await prisma.seoAlert.findFirst({ where: { id: alertId, siteId }, select: { id: true } });
  if (!found) throw notFound("Alerte");
  const row = await prisma.seoAlert.update({
    where: { id: alertId },
    data: { status: next, resolvedAt: next === "RESOLVED" ? new Date() : null, autoResolved: false },
  });
  return toAlertDto(row);
}

/** Nombre d'alertes ouvertes (OPEN) par site, en une seule requête groupée ; 0 pour un site sans alerte. */
export async function countOpenAlerts(siteIds: readonly string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const id of siteIds) out[id] = 0;
  if (siteIds.length === 0) return out;
  const groups = await prisma.seoAlert.groupBy({ by: ["siteId"], where: { siteId: { in: [...siteIds] }, status: "OPEN" }, _count: { _all: true } });
  for (const g of groups) out[g.siteId] = g._count._all;
  return out;
}
