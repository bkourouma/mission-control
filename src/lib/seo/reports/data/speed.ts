/**
 * Résolution des blocs de la source « Vitesse » (PageSpeedMeasure).
 *
 * Une mesure = une page + un appareil + un jour. Chaque valeur d'un bloc est la MOYENNE des mesures du groupe sur la période
 * (période entière pour un nombre, jour par jour pour une courbe, page ou appareil pour un tableau). Règle exacte :
 *  - `perf_score` : moyenne du score Lighthouse (labScore), arrondie à 0,1 ;
 *  - `lcp_ms` : pour chaque mesure, la valeur des vrais visiteurs (CrUX) si elle existe, sinon celle du laboratoire ;
 *    moyenne de ces valeurs, arrondie à la milliseconde. Une note signale que certaines valeurs viennent du laboratoire ;
 *  - `cls` : même règle (CrUX, sinon laboratoire), arrondie à 0,001 ;
 *  - `inp_ms` : CrUX seulement (le laboratoire ne le mesure pas) ; sans donnée : null, avec une note ;
 *  - une mesure sans valeur pour un indicateur ne compte pas dans sa moyenne (jamais de 0 inventé) ;
 *  - les deux appareils sont mélangés tant que la dimension « appareil » n'est pas demandée.
 * Dimensions : date (jour), page (adresse mesurée), device (« Ordinateur » / « Mobile »). Tout est calculé en SQL groupé,
 * toujours filtré par site. Les recommandations et le détail des mesures ne sont jamais lus.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { SPEED_DEVICE_LABELS, type SpeedDevice } from "@/lib/seo/audit/types-speed";
import type { DataBlock, ReportPeriod } from "../types";
import { finishGrouped, finishLine, finishMetric, type GroupRow } from "./common";
import { UNAVAILABLE_NOTE, blockPeriods, daysOf, dimensionFor, emptyDataBlock, noDataNote } from "./helpers";
import type { ResolveContext, ResolvedDataBlock } from "./types";

/** Moyennes d'un groupe de mesures. `n` = nombre de mesures du groupe. */
export interface SpeedAverages {
  key: string | null;
  n: number;
  perf_score: number | null;
  lcp_ms: number | null;
  inp_ms: number | null;
  cls: number | null;
  /** Mesures dont le LCP ou le CLS vient du laboratoire faute de données des visiteurs. */
  labFallback: number;
}

type GroupBy = "date" | "page" | "device";
const COLUMN: Record<GroupBy, string> = { date: "date", page: "url", device: "device" };

interface RawRow {
  grp: string | null;
  n: bigint | number;
  perf: number | null;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
  fallback: bigint | number | null;
}

const round = (v: number | null, step: number): number | null => (v === null || !Number.isFinite(v) ? null : Math.round(v / step) * step);
// Arrondi à un nombre de décimales, sans dérive binaire.
const roundTo = (v: number | null, decimals: number): number | null => (v === null || !Number.isFinite(v) ? null : Number(v.toFixed(decimals)));

async function averages(siteId: string, period: ReportPeriod, by: GroupBy | null): Promise<SpeedAverages[]> {
  // La colonne vient d'une liste fermée (COLUMN), jamais d'une valeur extérieure.
  const keyColumn = by ? Prisma.raw(`"${COLUMN[by]}"`) : Prisma.raw("NULL");
  const grouping = by ? Prisma.sql`GROUP BY ${Prisma.raw(`"${COLUMN[by]}"`)}` : Prisma.empty;
  const rows = await prisma.$queryRaw<RawRow[]>`
    SELECT ${keyColumn} AS grp,
           COUNT(*) AS n,
           AVG(labScore) AS perf,
           AVG(COALESCE(cruxLcpMs, labLcpMs)) AS lcp,
           AVG(cruxInpMs) AS inp,
           AVG(COALESCE(cruxCls, labCls)) AS cls,
           SUM(CASE WHEN (cruxLcpMs IS NULL AND labLcpMs IS NOT NULL) OR (cruxCls IS NULL AND labCls IS NOT NULL) THEN 1 ELSE 0 END) AS fallback
    FROM PageSpeedMeasure
    WHERE siteId = ${siteId} AND date >= ${period.start} AND date <= ${period.end}
    ${grouping}`;
  return rows.map((r) => ({
    key: r.grp,
    n: Number(r.n),
    perf_score: roundTo(r.perf, 1),
    lcp_ms: round(r.lcp, 1),
    inp_ms: round(r.inp, 1),
    cls: roundTo(r.cls, 3),
    labFallback: Number(r.fallback ?? 0),
  }));
}

const MEASURE_IDS = ["perf_score", "lcp_ms", "inp_ms", "cls"] as const;
type SpeedMeasure = (typeof MEASURE_IDS)[number];
const isSpeedMeasure = (m: string): m is SpeedMeasure => (MEASURE_IDS as readonly string[]).includes(m);
const valueOf = (a: SpeedAverages | undefined, m: string): number | null => (a && isSpeedMeasure(m) ? a[m] : null);

/** Étiquette d'un groupe : jour, adresse ou appareil. */
function labelOf(by: GroupBy, key: string | null): string {
  if (key === null) return "Inconnu";
  if (by === "device") return SPEED_DEVICE_LABELS[key as SpeedDevice] ?? key;
  return key;
}

/** Note d'un résultat : repli sur le laboratoire, ou absence de données des visiteurs pour la réactivité. */
function notesFor(measures: string[], all: SpeedAverages[]): string | null {
  const notes: string[] = [];
  if (all.length === 0) return noDataNote("de vitesse");
  if (measures.some((m) => m === "lcp_ms" || m === "cls") && all.some((a) => a.labFallback > 0)) {
    notes.push("Quand les données des vrais visiteurs manquent, le LCP et le CLS viennent des mesures de laboratoire.");
  }
  if (measures.includes("inp_ms") && all.every((a) => a.inp_ms === null)) {
    notes.push("La réactivité (INP) n'est connue que par les données des vrais visiteurs, indisponibles sur cette période.");
  }
  if (!notes.length && measures.every((m) => all.every((a) => valueOf(a, m) === null))) notes.push("Aucune valeur disponible pour cette mesure sur cette période.");
  return notes.length ? notes.join(" ") : null;
}

export async function resolveSpeedBlock(block: DataBlock, ctx: ResolveContext): Promise<ResolvedDataBlock> {
  const { current, previous } = blockPeriods(block, ctx);
  try {
    if (block.type === "metric") {
      const [cur] = await averages(ctx.siteId, current, null);
      const prev = previous ? (await averages(ctx.siteId, previous, null))[0] : undefined;
      const hasData = cur !== undefined && cur.n > 0;
      return finishMetric(block, ctx, hasData ? valueOf(cur, block.measure) : null, valueOf(prev, block.measure), hasData ? notesFor([block.measure], [cur]) : noDataNote("de vitesse"));
    }

    if (block.type === "line") {
      const read = async (p: ReportPeriod) => new Map((await averages(ctx.siteId, p, "date")).map((a) => [a.key, a]));
      const cur = await read(current);
      const prev = previous ? await read(previous) : null;
      const pointsOf = (p: ReportPeriod, byDay: Map<string | null, SpeedAverages>, m: string) => daysOf(p).map((date) => ({ date, value: valueOf(byDay.get(date), m) }));
      const series = block.measures.map((m) => ({ points: pointsOf(current, cur, m), previousPoints: previous && prev ? pointsOf(previous, prev, m) : null }));
      return finishLine(block, ctx, series, notesFor(block.measures, [...cur.values()]));
    }

    const by = dimensionFor(block.source, block.dimension).id as GroupBy;
    const measures = block.type === "table" ? block.measures : [block.measure];
    const groups = await averages(ctx.siteId, current, by);
    const rows: GroupRow[] = groups
      .filter((g) => g.key !== null)
      .map((g) => ({ label: labelOf(by, g.key), values: Object.fromEntries(measures.map((m) => [m, valueOf(g, m)])) }));
    return finishGrouped(block, ctx, rows, notesFor(measures, groups));
  } catch (err) {
    console.error("[rapports] lecture de la vitesse impossible", err instanceof Error ? err.message : "erreur inconnue");
    return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
  }
}
