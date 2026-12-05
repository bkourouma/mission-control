import { prisma } from "@/lib/db";
import { HttpError, notFound } from "@/lib/http";
import type { AnnotationCreateInput, AnnotationPatchInput } from "./schema";
import { ANNOTATION_LIST_MAX, AUTO_ID_PREFIX, isAnnotationType, type AnnotationScope, type ChartAnnotationDto } from "./types";

export interface DateRange {
  from: string;
  to: string;
}

type Row = { id: string; siteId: string | null; date: string; type: string; label: string; url: string | null; source: string };

export function toDto(row: Row): ChartAnnotationDto {
  const manual = row.source === "manual";
  return {
    id: row.id,
    date: row.date,
    type: isAnnotationType(row.type) ? row.type : "manual",
    label: row.label,
    url: row.url,
    scope: row.siteId === null ? "all" : "site",
    source: manual ? "manual" : "autopilot",
    editable: manual,
  };
}

/** Annotations de la table pour le site (les siennes et celles de « tous les sites »), plus récentes d'abord. */
export async function listManualAnnotations(siteId: string, range?: Partial<DateRange>): Promise<ChartAnnotationDto[]> {
  const date: { gte?: string; lte?: string } = {};
  if (range?.from) date.gte = range.from;
  if (range?.to) date.lte = range.to;
  const rows = await prisma.seoChartAnnotation.findMany({
    where: { OR: [{ siteId }, { siteId: null }], ...(Object.keys(date).length ? { date } : {}) },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: ANNOTATION_LIST_MAX,
  });
  return rows.map(toDto);
}

export async function createAnnotation(siteId: string, input: AnnotationCreateInput): Promise<ChartAnnotationDto> {
  const row = await prisma.seoChartAnnotation.create({
    data: { siteId: input.scope === "all" ? null : siteId, date: input.date, type: input.type, label: input.label, url: input.url ?? null, source: "manual" },
  });
  return toDto(row);
}

/**
 * Annotation modifiable depuis ce site : 404 si elle n'existe pas ou appartient à un autre site, 403 si elle n'est pas manuelle
 * (autopilote ou événement automatique). Une annotation « tous les sites » est accessible depuis n'importe quel site.
 */
async function loadEditable(siteId: string, annotationId: string): Promise<Row> {
  if (annotationId.startsWith(AUTO_ID_PREFIX)) throw new HttpError(403, "Cet événement est ajouté automatiquement : il ne peut pas être modifié ici.");
  const row = await prisma.seoChartAnnotation.findFirst({ where: { id: annotationId, OR: [{ siteId }, { siteId: null }] } });
  if (!row) throw notFound("Annotation");
  if (row.source !== "manual") throw new HttpError(403, "Cette annotation a été ajoutée automatiquement : elle ne peut pas être modifiée ici.");
  return row;
}

export async function updateAnnotation(siteId: string, annotationId: string, patch: AnnotationPatchInput): Promise<ChartAnnotationDto> {
  const current = await loadEditable(siteId, annotationId);
  const scope: AnnotationScope | undefined = patch.scope;
  const row = await prisma.seoChartAnnotation.update({
    where: { id: current.id },
    data: {
      ...(patch.date !== undefined ? { date: patch.date } : {}),
      ...(patch.type !== undefined ? { type: patch.type } : {}),
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.url !== undefined ? { url: patch.url } : {}),
      ...(scope !== undefined ? { siteId: scope === "all" ? null : siteId } : {}),
    },
  });
  return toDto(row);
}

export async function deleteAnnotation(siteId: string, annotationId: string): Promise<{ id: string }> {
  const current = await loadEditable(siteId, annotationId);
  await prisma.seoChartAnnotation.delete({ where: { id: current.id } });
  return { id: current.id };
}
