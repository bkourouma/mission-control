/**
 * Résolution d'un rapport : chaque bloc est confié à la fonction de sa source, les blocs de mise en page passent tels quels.
 * Une source qui échoue (base indisponible, donnée illisible) ne fait jamais échouer le rapport : son bloc devient un bloc vide
 * avec la mention `UNAVAILABLE_NOTE`, et le détail technique reste dans le journal du serveur.
 */
import type { DataBlock, ReportBlock, ReportSource } from "../types";
import { isDataBlock } from "../types";
import { resolveAiVisibilityBlock } from "./ai-visibility";
import { resolveAlertsBlock } from "./alerts";
import { resolveAuditBlock } from "./audit";
import { resolveBacklinksBlock } from "./backlinks";
import { resolveCompetitorsBlock } from "./competitors";
import { resolveGa4Block } from "./ga4";
import { resolveGscBlock } from "./gsc";
import { UNAVAILABLE_NOTE, emptyDataBlock } from "./helpers";
import { resolveOriginalityBlock } from "./originality";
import { resolveRanksBlock } from "./ranks";
import { resolveSpeedBlock } from "./speed";
import { resolveTasksBlock } from "./tasks";
import type { ResolveContext, ResolvedBlock, ResolvedDataBlock } from "./types";

type SourceResolver = (block: DataBlock, ctx: ResolveContext) => Promise<ResolvedDataBlock>;

const RESOLVERS: Record<ReportSource, SourceResolver> = {
  gsc: resolveGscBlock,
  ga4: resolveGa4Block,
  ranks: resolveRanksBlock,
  audit: resolveAuditBlock,
  speed: resolveSpeedBlock,
  competitors: resolveCompetitorsBlock,
  alerts: resolveAlertsBlock,
  tasks: resolveTasksBlock,
  originality: resolveOriginalityBlock,
  ai_visibility: resolveAiVisibilityBlock,
  backlinks: resolveBacklinksBlock,
};

/**
 * Dernier repli : bloc vide qui ne dépend ni du catalogue des mesures ni des périodes du contrat (mesure ou dimension devenue
 * inconnue, par exemple). Il ne peut pas échouer.
 */
function minimalDataBlock(block: DataBlock, ctx: ResolveContext): ResolvedDataBlock {
  const base = { id: block.id, title: block.title ?? "", source: block.source, period: ctx.period, previousPeriod: null, note: UNAVAILABLE_NOTE };
  const column = (measure: string) => ({ measure, label: measure, unit: "count" as const, lowerIsBetter: false });
  const dimension = (id: string) => ({ id, label: id });
  switch (block.type) {
    case "metric":
      return { ...base, type: "metric", column: column(block.measure), value: null, previous: null, change: null };
    case "table":
      return { ...base, type: "table", dimension: dimension(block.dimension), columns: block.measures.map(column), rows: [] };
    case "line":
      return { ...base, type: "line", series: block.measures.map((m) => ({ column: column(m), points: [], previousPoints: null })) };
    case "bar":
      return { ...base, type: "bar", column: column(block.measure), dimension: dimension(block.dimension), items: [] };
    case "donut":
      return { ...base, type: "donut", column: column(block.measure), dimension: dimension(block.dimension), items: [], total: 0 };
  }
}

/** Résout un bloc de données. Ne lève jamais. */
export async function resolveDataBlock(block: DataBlock, ctx: ResolveContext, resolvers: Record<ReportSource, SourceResolver> = RESOLVERS): Promise<ResolvedDataBlock> {
  try {
    return await resolvers[block.source](block, ctx);
  } catch (err) {
    console.error(`[rapports] lecture du bloc ${block.id} (${block.source}) impossible :`, err instanceof Error ? err.message : "erreur inconnue");
    try {
      return emptyDataBlock(block, ctx, UNAVAILABLE_NOTE);
    } catch {
      return minimalDataBlock(block, ctx);
    }
  }
}

/** Résout tous les blocs d'un rapport, dans l'ordre. */
export async function resolveReportBlocks(
  blocks: readonly ReportBlock[],
  ctx: ResolveContext,
  resolvers: Record<ReportSource, SourceResolver> = RESOLVERS,
): Promise<ResolvedBlock[]> {
  const out: ResolvedBlock[] = [];
  // État partagé : la phrase de fin de données n'apparaît qu'une fois par source, sur le premier bloc concerné.
  const shared: ResolveContext = { ...ctx, dataEnd: { announced: new Set(), cache: new Map() } };
  for (const block of blocks) {
    if (isDataBlock(block)) {
      out.push(await resolveDataBlock(block, shared, resolvers));
    } else if (block.type === "heading") {
      out.push({ type: "heading", id: block.id, text: block.text, level: block.level });
    } else if (block.type === "text") {
      out.push({ type: "text", id: block.id, text: block.text });
    } else if (block.source === "branding_logo") {
      out.push({ type: "image", id: block.id, alt: block.alt, origin: "branding_logo", mime: null, data: null });
    } else {
      out.push({ type: "image", id: block.id, alt: block.alt, origin: "upload", mime: block.mime ?? null, data: block.data ?? null });
    }
  }
  return out;
}
