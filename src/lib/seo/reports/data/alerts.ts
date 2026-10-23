/**
 * Résolution des blocs de la source « Alertes » (SeoAlert). Les utilitaires partagés (jours locaux, fenêtres, assemblage)
 * sont dans `./common`.
 *
 * Règles de la source :
 *  - `count` : alertes apparues dans la fenêtre (firstSeenAt) ;
 *  - `open` : alertes ouvertes (OPEN ou SEEN) à la FIN de la fenêtre : apparues avant la fin, et non résolues ou résolues
 *    après la fin ;
 *  - `resolved` : alertes résolues dans la fenêtre (resolvedAt) ;
 *  - les récapitulatifs hebdomadaires (type « digest ») ne sont jamais comptés ;
 *  - le champ `detail` n'est jamais lu : il ne sort donc pas du serveur ;
 *  - une alerte « résolue » sans date de résolution est écartée de `open` et de `resolved` (date inconnue) ;
 *  - un zéro est une vraie valeur ici (aucune alerte = 0 alerte) ; l'absence d'alerte sur la période est signalée par la note.
 *
 * Jour calendaire d'un instant : le jour LOCAL du serveur (même règle que `periodFor` du contrat).
 */
import { prisma } from "@/lib/db";
import { ALERT_KIND_LABELS, ALERT_SEVERITY_LABELS, ALERT_STATUS_LABELS, type AlertSeverity, type AlertStatus, type SeoAlertKind } from "@/lib/seo/alerts/types";
import type { DataBlock } from "../types";
import { resolveEventBlock, type DayWindow, type EventSpec } from "./common";
import type { ResolveContext, ResolvedDataBlock } from "./types";

// ─────────────────────────────────────────────────────────────
// Alertes
// ─────────────────────────────────────────────────────────────

/** Ce qui est lu d'une alerte : jamais `detail`, ni le titre, ni le sujet. */
export interface AlertItem {
  kind: string;
  severity: string;
  status: string;
  firstSeenAt: Date;
  resolvedAt: Date | null;
}

const inWindow = (d: Date | null, w: DayWindow): boolean => d !== null && d >= w.start && d < w.end;

/** Valeur d'une mesure d'alertes pour ces alertes sur cette fenêtre (fonction pure). */
export function alertMeasure(measure: string, items: AlertItem[], w: DayWindow): number {
  let n = 0;
  for (const a of items) {
    if (a.kind === "digest") continue;
    const resolved = a.status === "RESOLVED";
    if (measure === "count") {
      if (inWindow(a.firstSeenAt, w)) n++;
    } else if (measure === "resolved") {
      if (resolved && inWindow(a.resolvedAt, w)) n++;
    } else if (measure === "open") {
      if (a.firstSeenAt >= w.end) continue;
      if (!resolved) n++;
      else if (a.resolvedAt !== null && a.resolvedAt >= w.end) n++;
    }
  }
  return n;
}

const alertSpec: EventSpec<AlertItem> = {
  emptyNote: "Aucune alerte sur cette période.",
  async load(ctx, windows) {
    const minStart = new Date(Math.min(...windows.map((w) => w.start.getTime())));
    const maxEnd = new Date(Math.max(...windows.map((w) => w.end.getTime())));
    return prisma.seoAlert.findMany({
      where: {
        siteId: ctx.siteId,
        kind: { not: "digest" },
        firstSeenAt: { lt: maxEnd },
        // Une alerte résolue avant le début de toutes les fenêtres ne peut plus compter.
        OR: [{ status: { not: "RESOLVED" } }, { resolvedAt: null }, { resolvedAt: { gte: minStart } }],
      },
      select: { kind: true, severity: true, status: true, firstSeenAt: true, resolvedAt: true },
    });
  },
  measure: (measure, items, w) => alertMeasure(measure, items, w),
  groupLabel(dimension, item) {
    if (dimension === "kind") return ALERT_KIND_LABELS[item.kind as SeoAlertKind] ?? item.kind;
    if (dimension === "severity") return ALERT_SEVERITY_LABELS[item.severity as AlertSeverity] ?? item.severity;
    return ALERT_STATUS_LABELS[item.status as AlertStatus] ?? item.status;
  },
};

export async function resolveAlertsBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  return resolveEventBlock(block, ctx, alertSpec);
}
