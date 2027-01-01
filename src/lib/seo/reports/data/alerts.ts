/**
 * Résolution des blocs de la source « Alertes » (SeoAlert). Les utilitaires partagés (jours locaux, fenêtres, assemblage)
 * sont dans `./common`.
 *
 * Règles de la source :
 *  - `count` : alertes apparues dans la fenêtre, à la même date que la carte de l'alerte (`appearedAtOf`) ;
 *  - `open` : alertes ouvertes (OPEN ou SEEN) à la FIN de la fenêtre : apparues avant la fin, et non résolues ou résolues
 *    après la fin ;
 *  - `resolved` : alertes résolues dans la fenêtre (resolvedAt) ;
 *  - les récapitulatifs hebdomadaires (type « digest ») ne sont jamais comptés ;
 *  - du champ `detail`, seule la date d'apparition d'origine est lue : le reste ne sort pas du serveur ;
 *  - une alerte « résolue » sans date de résolution est écartée de `open` et de `resolved` (date inconnue) ;
 *  - un zéro est une vraie valeur ici (aucune alerte = 0 alerte) ; l'absence d'alerte sur la période est signalée par la note.
 *
 * Jour calendaire d'un instant : le jour LOCAL du serveur (même règle que `periodFor` du contrat).
 */
import { prisma } from "@/lib/db";
import { ALERT_KIND_LABELS, ALERT_SEVERITY_LABELS, ALERT_STATUS_LABELS, appearedAtOf, type AlertSeverity, type AlertStatus, type SeoAlertKind } from "@/lib/seo/alerts/types";
import type { DataBlock } from "../types";
import { resolveEventBlock, type DayWindow, type EventSpec } from "./common";
import type { ResolveContext, ResolvedDataBlock } from "./types";

// ─────────────────────────────────────────────────────────────
// Alertes
// ─────────────────────────────────────────────────────────────

/** Ce qui est gardé d'une alerte : jamais `detail`, ni le titre, ni le sujet. */
export interface AlertItem {
  kind: string;
  severity: string;
  status: string;
  /** Date d'apparition affichée (celle d'origine, même si l'alerte a été réarmée pour un nouveau message). */
  appearedAt: Date;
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
      if (inWindow(a.appearedAt, w)) n++;
    } else if (measure === "resolved") {
      if (resolved && inWindow(a.resolvedAt, w)) n++;
    } else if (measure === "open") {
      if (a.appearedAt >= w.end) continue;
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
    const rows = await prisma.seoAlert.findMany({
      where: {
        siteId: ctx.siteId,
        kind: { not: "digest" },
        // `firstSeenAt` repart à chaque nouveau message : une alerte réarmée après la fenêtre a pu apparaître pendant.
        AND: [{ OR: [{ firstSeenAt: { lt: maxEnd } }, { detail: { contains: '"appearedAt"' } }] }],
        // Une alerte résolue avant le début de toutes les fenêtres ne peut plus compter.
        OR: [{ status: { not: "RESOLVED" } }, { resolvedAt: null }, { resolvedAt: { gte: minStart } }],
      },
      select: { kind: true, severity: true, status: true, firstSeenAt: true, resolvedAt: true, detail: true },
    });
    return rows.map((r) => ({ kind: r.kind, severity: r.severity, status: r.status, appearedAt: appearedAtOf(r), resolvedAt: r.resolvedAt }));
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
