/**
 * Alertes ouvertes d'un site pour la vue d'ensemble et pour les cartes de la page « Projets ». Lecture directe de `SeoAlert`
 * (index `[siteId, status]`) : une alerte « ouverte » est une alerte au statut OPEN (`countsAsOpen` du contrat).
 * Une ligne illisible (type ou gravité inconnus) ne lève jamais d'exception : elle est ramenée à un repli sûr.
 */
import { prisma } from "@/lib/db";
import { ALERT_SEVERITIES, isAlertKind, type AlertSeverity, type SeoAlertKind } from "@/lib/seo/alerts/types";

/** Nombre d'alertes listées dans le bloc de la vue d'ensemble. */
export const OPEN_ALERTS_LIMIT = 5;

export interface OpenAlertItem {
  id: string;
  kind: SeoAlertKind;
  title: string;
  severity: AlertSeverity;
  /** Dernier constat (ISO complet). */
  lastSeenAt: string;
}

export interface OpenAlertsBlock {
  /** Toutes les alertes OPEN du site (pas seulement celles listées). */
  count: number;
  /** Les plus récentes d'abord, 5 au plus. */
  items: OpenAlertItem[];
}

/** Repli sûr d'une ligne : type inconnu → « custom », gravité inconnue → « warning », titre vide → libellé neutre. */
export function toOpenAlertItem(row: { id: string; kind: string; title: string; severity: string; lastSeenAt: Date }): OpenAlertItem {
  const time = row.lastSeenAt instanceof Date ? row.lastSeenAt.getTime() : Number.NaN;
  return {
    id: row.id,
    kind: isAlertKind(row.kind) ? row.kind : "custom",
    title: typeof row.title === "string" && row.title.trim() ? row.title : "Alerte",
    severity: (ALERT_SEVERITIES as readonly string[]).includes(row.severity) ? (row.severity as AlertSeverity) : "warning",
    lastSeenAt: Number.isNaN(time) ? new Date(0).toISOString() : new Date(time).toISOString(),
  };
}

/** Nombre d'alertes ouvertes et cinq dernières d'un site (deux requêtes indexées). */
export async function loadOpenAlertsBlock(siteId: string): Promise<OpenAlertsBlock> {
  if (!siteId) return { count: 0, items: [] };
  const where = { siteId, status: "OPEN" };
  const [count, rows] = await Promise.all([
    prisma.seoAlert.count({ where }),
    prisma.seoAlert.findMany({
      where,
      select: { id: true, kind: true, title: true, severity: true, lastSeenAt: true },
      orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
      take: OPEN_ALERTS_LIMIT,
    }),
  ]);
  return { count, items: rows.map(toOpenAlertItem) };
}

/** Alertes ouvertes de plusieurs sites en UNE requête groupée ; toutes les clés demandées sont présentes (0 par défaut). */
export async function loadOpenAlertCounts(siteIds: string[]): Promise<Map<string, number>> {
  const ids = [...new Set(siteIds.filter(Boolean))];
  const out = new Map<string, number>(ids.map((id) => [id, 0]));
  if (ids.length === 0) return out;
  const groups = await prisma.seoAlert.groupBy({ by: ["siteId"], where: { siteId: { in: ids }, status: "OPEN" }, _count: { _all: true } });
  for (const g of groups) if (out.has(g.siteId)) out.set(g.siteId, g._count._all);
  return out;
}
