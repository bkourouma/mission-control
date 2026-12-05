/**
 * Lectures en base de l'état d'indexation. AUCUNE inspection n'est déclenchée ici (quota Google) : on lit seulement les
 * inspections déjà enregistrées (`SeoCollectionJob` URL_INSPECTION, statut DONE). Les calculs sont dans `status.ts`.
 */
import { prisma } from "@/lib/db";
import { notFound } from "@/lib/http";
import { selectProbePages } from "@/lib/seo/alerts/probe";
import type { IsoDate } from "@/lib/seo/types";
import { summarizeIndexation, type SiteIndexationStatus } from "./status";

/** Inspections lues au plus pour un site (les plus récentes). */
export const MAX_INSPECTIONS_PER_SITE = 200;
/** Lecture groupée (page Projets) : fenêtre et plafond, quel que soit le nombre de sites. */
export const BATCH_WINDOW_DAYS = 180;
export const MAX_BATCH_INSPECTIONS = 5000;

export interface IndexationReadOptions {
  now?: Date;
  staleAfterDays?: number;
}

/**
 * État d'indexation d'un site actif ou archivé : accueil et pages importantes (accueil puis pages cibles des mots-clés
 * suivis, 20 au plus, comme la sonde des pages). Lève 404 si le site n'existe pas.
 */
export async function getSiteIndexationStatus(siteId: string, opts: IndexationReadOptions = {}): Promise<SiteIndexationStatus> {
  const now = opts.now ?? new Date();
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true } });
  if (!site) throw notFound("Site");
  const [inspections, keywords] = await Promise.all([
    prisma.seoCollectionJob.findMany({
      where: { siteId, kind: "URL_INSPECTION", status: "DONE" },
      select: { result: true, finishedAt: true },
      orderBy: { finishedAt: "desc" },
      take: MAX_INSPECTIONS_PER_SITE,
    }),
    prisma.seoKeyword.findMany({
      where: { seoSiteId: siteId, status: "TRACKED", page: { not: null } },
      select: { page: true },
      orderBy: { query: "asc" },
    }),
  ]);
  const importantUrls = selectProbePages(site, keywords.map((k) => k.page));
  return summarizeIndexation({ siteId: site.id, domain: site.domain, inspections, importantUrls, now, staleAfterDays: opts.staleAfterDays });
}

/**
 * État d'indexation de l'ACCUEIL de plusieurs sites en UNE lecture (page Projets, aucun N+1). Inspections des
 * `BATCH_WINDOW_DAYS` derniers jours seulement (au plus `MAX_BATCH_INSPECTIONS`) : un site sans inspection dans la fenêtre
 * est « inconnu ». Clé = Site.id.
 */
export async function getHomeIndexationBatch(
  sites: readonly { id: string; domain: string }[],
  opts: IndexationReadOptions = {},
): Promise<Map<string, SiteIndexationStatus>> {
  const now = opts.now ?? new Date();
  const out = new Map<string, SiteIndexationStatus>();
  if (sites.length === 0) return out;
  const rows = await prisma.seoCollectionJob.findMany({
    where: {
      siteId: { in: sites.map((s) => s.id) },
      kind: "URL_INSPECTION",
      status: "DONE",
      finishedAt: { gte: new Date(now.getTime() - BATCH_WINDOW_DAYS * 86_400_000) },
    },
    select: { siteId: true, result: true, finishedAt: true },
    orderBy: { finishedAt: "desc" },
    take: MAX_BATCH_INSPECTIONS,
  });
  const bySite = new Map<string, { result: string | null; finishedAt: Date | null }[]>();
  for (const r of rows) {
    const list = bySite.get(r.siteId) ?? [];
    list.push(r);
    bySite.set(r.siteId, list);
  }
  for (const s of sites) {
    out.set(s.id, summarizeIndexation({ siteId: s.id, domain: s.domain, inspections: bySite.get(s.id) ?? [], now, staleAfterDays: opts.staleAfterDays }));
  }
  return out;
}

/** Dernier jour (AAAA-MM-JJ) avec au moins une impression Search Console (totaux « ALL ») ; null si aucun. */
export async function getLastImpressionDay(siteId: string): Promise<IsoDate | null> {
  const agg = await prisma.gscDay.aggregate({ where: { siteId, device: "ALL", impressions: { gt: 0 } }, _max: { date: true } });
  return agg._max.date ?? null;
}
