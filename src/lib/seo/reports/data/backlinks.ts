/**
 * Résolution des blocs de la source « Liens entrants » (SeoBacklinkSnapshot, SeoReferringDomain). Lecture seule : le module des
 * liens entrants n'est pas appelé.
 *
 * Règles :
 *  - la valeur d'une période est celle du DERNIER relevé daté au plus tard le dernier jour de la période (date AAAA-MM-JJ, puis
 *    création la plus récente) ; la période précédente (bloc « nombre » avec comparaison) suit la même règle ;
 *  - mesures : liens entrants, domaines référents, liens dofollow et nofollow, tels qu'enregistrés dans le relevé ;
 *  - dimension « domaine » : les domaines référents de ce relevé, du plus fort au plus faible ; la mesure « liens entrants » vaut
 *    le nombre de liens du domaine, « domaines référents » vaut 1, les autres mesures sont vides (inconnues par domaine) ;
 *  - dimension « relevé » (et courbe) : un point par relevé daté de la période du bloc (un seul par jour, le plus récent) ;
 *  - aucun relevé : valeurs null (jamais 0), listes vides, note explicative.
 */
import { prisma } from "@/lib/db";
import type { BarBlock, DataBlock, DonutBlock, LineBlock, MetricBlock, ReportPeriod, TableBlock } from "../types";
import { dayLabel, finishGrouped, finishLine, finishMetric, type GroupRow } from "./common";
import { UNAVAILABLE_NOTE, blockPeriods, emptyDataBlock } from "./helpers";
import type { ResolveContext, ResolvedDataBlock, ResolvedSeriesPoint } from "./types";

export const NO_BACKLINK_NOTE = "Donnée non disponible : aucun relevé de liens entrants n'a encore été fait.";
export const NO_BACKLINK_IN_PERIOD_NOTE = "Aucun relevé de liens entrants n'avait été fait à la fin de cette période.";
export const NO_BACKLINK_POINT_NOTE = "Aucun relevé de liens entrants sur cette période.";
const MAX_DOMAINS = 50;

/** Ce qui est lu d'un relevé. */
export interface BacklinkSnap {
  id: string;
  date: string;
  totalBacklinks: number;
  referringDomains: number;
  dofollow: number;
  nofollow: number;
}

const SNAP_SELECT = { id: true, date: true, totalBacklinks: true, referringDomains: true, dofollow: true, nofollow: true } as const;

/** Valeur d'une mesure pour un relevé (fonction pure). Null sans relevé. */
export function backlinkMeasure(measure: string, snap: BacklinkSnap | null): number | null {
  if (!snap) return null;
  switch (measure) {
    case "total_backlinks":
      return snap.totalBacklinks;
    case "referring_domains":
      return snap.referringDomains;
    case "dofollow":
      return snap.dofollow;
    case "nofollow":
      return snap.nofollow;
    default:
      return null;
  }
}

/** Valeur d'une mesure pour un domaine référent (fonction pure) : seules les mesures connues par domaine sont renseignées. */
export function domainMeasure(measure: string, backlinks: number): number | null {
  if (measure === "total_backlinks") return backlinks;
  if (measure === "referring_domains") return 1;
  return null;
}

/** Un relevé par jour (le dernier créé), du plus ancien au plus récent. Les relevés sont reçus triés par date puis création croissantes. */
export function onePerDay<T extends { date: string }>(snaps: readonly T[]): T[] {
  const byDay = new Map<string, T>();
  for (const s of snaps) byDay.set(s.date, s);
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const latestUntil = (siteId: string, end: string): Promise<BacklinkSnap | null> =>
  prisma.seoBacklinkSnapshot.findFirst({ where: { siteId, date: { lte: end } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }], select: SNAP_SELECT });

async function snapsIn(siteId: string, period: ReportPeriod): Promise<BacklinkSnap[]> {
  const rows = await prisma.seoBacklinkSnapshot.findMany({
    where: { siteId, date: { gte: period.start, lte: period.end } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: SNAP_SELECT,
  });
  return onePerDay(rows);
}

const points = (snaps: readonly BacklinkSnap[], measure: string): ResolvedSeriesPoint[] => snaps.map((s) => ({ date: s.date, value: backlinkMeasure(measure, s) }));

export async function resolveBacklinksBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  try {
    const exists = (await prisma.seoBacklinkSnapshot.count({ where: { siteId: ctx.siteId } })) > 0;
    if (!exists) return emptyDataBlock(block, ctx, NO_BACKLINK_NOTE);
    if (block.type === "metric") return await metric(block, ctx, current, previous);
    if (block.type === "line") return await line(block, ctx, current, previous);
    return await grouped(block, ctx, current);
  } catch (err) {
    console.error("[rapports] lecture impossible", block.source, err instanceof Error ? err.message : "erreur inconnue");
    return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  }
}

async function metric(block: MetricBlock, ctx: ResolveContext, current: ReportPeriod, previous: ReportPeriod | null): Promise<ResolvedDataBlock> {
  const snap = await latestUntil(ctx.siteId, current.end);
  const prev = previous ? await latestUntil(ctx.siteId, previous.end) : null;
  return finishMetric(block, ctx, backlinkMeasure(block.measure, snap), backlinkMeasure(block.measure, prev), snap ? null : NO_BACKLINK_IN_PERIOD_NOTE);
}

async function line(block: LineBlock, ctx: ResolveContext, current: ReportPeriod, previous: ReportPeriod | null): Promise<ResolvedDataBlock> {
  const snaps = await snapsIn(ctx.siteId, current);
  const prevSnaps = previous ? await snapsIn(ctx.siteId, previous) : null;
  const series = block.measures.map((m) => ({ points: points(snaps, m), previousPoints: prevSnaps ? points(prevSnaps, m) : null }));
  return finishLine(block, ctx, series, snaps.length === 0 ? NO_BACKLINK_POINT_NOTE : null);
}

async function grouped(block: TableBlock | BarBlock | DonutBlock, ctx: ResolveContext, current: ReportPeriod): Promise<ResolvedDataBlock> {
  const measures = block.type === "table" ? block.measures : [block.measure];
  let groups: GroupRow[];
  let empty = NO_BACKLINK_IN_PERIOD_NOTE;
  if (block.dimension === "date") {
    const snaps = await snapsIn(ctx.siteId, current);
    empty = NO_BACKLINK_POINT_NOTE;
    groups = snaps.map((s) => ({ label: dayLabel(s.date), values: Object.fromEntries(measures.map((m) => [m, backlinkMeasure(m, s)])) }));
  } else {
    const snap = await latestUntil(ctx.siteId, current.end);
    const domains = snap
      ? await prisma.seoReferringDomain.findMany({
          where: { snapshotId: snap.id },
          orderBy: [{ backlinks: "desc" }, { domain: "asc" }],
          select: { domain: true, backlinks: true },
          take: MAX_DOMAINS,
        })
      : [];
    groups = domains.map((d) => ({ label: d.domain, values: Object.fromEntries(measures.map((m) => [m, domainMeasure(m, d.backlinks)])) }));
  }
  return finishGrouped(block, ctx, groups, groups.length === 0 ? empty : null);
}
