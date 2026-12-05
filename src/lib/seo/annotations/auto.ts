import { prisma } from "@/lib/db";
import { shiftDays } from "@/lib/seo/period";
import type { DateRange } from "./store";
import { ANNOTATION_LABEL_MAX, ANNOTATION_LIST_MAX, AUTO_ID_PREFIX, type ChartAnnotationDto } from "./types";

/**
 * Événements automatiques, lus (jamais écrits dans la table des annotations) :
 *  - publication réussie : `SeoPublication.status = "VERIFIED"` (publiée sur le site puis relue), à la date `publishedAt` ;
 *  - déploiement observé : `SeoDeploymentObservation.state = "VERIFIED"` (le site en ligne correspond au commit attendu), à la date `checkedAt`.
 * Les autres états (préparée, en cours, à revoir, retirée, échec, régression…) ne sont pas des mises en ligne réussies : ignorés.
 */
export const PUBLICATION_DONE_STATUS = "VERIFIED";
export const DEPLOYMENT_DONE_STATE = "VERIFIED";

const FALLBACK_PUBLICATION_LABEL = "Article publié";

const clip = (text: string) => (text.length > ANNOTATION_LABEL_MAX ? `${text.slice(0, ANNOTATION_LABEL_MAX - 1).trimEnd()}…` : text);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const startOf = (day: string) => new Date(`${day}T00:00:00.000Z`);
const endOf = (day: string) => new Date(`${shiftDays(day, 1)}T00:00:00.000Z`);

/** Événements automatiques du site dans la plage (bornes incluses). Lève en cas d'erreur : voir `loadAutomaticAnnotations`. */
export async function readAutomaticAnnotations(siteId: string, range: DateRange): Promise<ChartAnnotationDto[]> {
  const window = { gte: startOf(range.from), lt: endOf(range.to) };
  const [publications, deployments] = await Promise.all([
    prisma.seoPublication.findMany({
      where: { siteId, status: PUBLICATION_DONE_STATUS, publishedAt: window },
      select: { id: true, documentId: true, publishedAt: true },
      orderBy: { publishedAt: "desc" },
      take: ANNOTATION_LIST_MAX,
    }),
    prisma.seoDeploymentObservation.findMany({
      where: { siteId, state: DEPLOYMENT_DONE_STATE, checkedAt: window },
      select: { id: true, commitSha: true, runUrl: true, checkedAt: true },
      orderBy: { checkedAt: "desc" },
      take: ANNOTATION_LIST_MAX,
    }),
  ]);
  const documents = publications.length
    ? await prisma.seoWritingDocument.findMany({ where: { id: { in: publications.map((p) => p.documentId) } }, select: { id: true, title: true } })
    : [];
  const byDoc = new Map(documents.map((d) => [d.id, d] as const));

  const out: ChartAnnotationDto[] = [];
  for (const p of publications) {
    if (!p.publishedAt) continue;
    const doc = byDoc.get(p.documentId);
    const title = doc?.title.replace(/\s+/g, " ").trim();
    out.push({
      id: `${AUTO_ID_PREFIX}publication:${p.id}`,
      date: isoDay(p.publishedAt),
      type: "content",
      label: clip(title || FALLBACK_PUBLICATION_LABEL),
      url: null,
      scope: "site",
      source: "automatic",
      editable: false,
    });
  }
  for (const d of deployments) {
    if (!d.checkedAt) continue;
    out.push({
      id: `${AUTO_ID_PREFIX}deploiement:${d.id}`,
      date: isoDay(d.checkedAt),
      type: "deploy",
      label: clip(`Déploiement vérifié (${d.commitSha.slice(0, 7)})`),
      url: /^https?:\/\//i.test(d.runUrl) ? d.runUrl : null,
      scope: "site",
      source: "automatic",
      editable: false,
    });
  }
  return out;
}

/** Lecture jamais bloquante : une erreur donne une liste vide (journalisée). */
export async function loadAutomaticAnnotations(siteId: string, range: DateRange): Promise<ChartAnnotationDto[]> {
  try {
    return await readAutomaticAnnotations(siteId, range);
  } catch (error) {
    console.error("[seo] événements automatiques des courbes illisibles", error);
    return [];
  }
}
