/**
 * Données des liens à récupérer : dernier instantané du site et ses liens, dernier audit terminé (détail non purgé) et ses
 * pages, indications « cassé » du fournisseur lues dans le cache du dernier relevé (comme `spam-scores.ts`, même périmé).
 *
 * Lecture seule : aucun appel payant, aucun réseau. Dépendances injectables (tests sur une base temporaire).
 */
import { normalizeDomain } from "@/lib/dataforseo/domain";
import { createPrismaKeywordCache } from "@/lib/seo/keywords-research/cache";
import type { KeywordCacheStore } from "@/lib/seo/keywords-research/engine-types";
import { backlinksTarget } from "./cost";
import {
  buildReclaimItems,
  emptyReclaimReport,
  flagKey,
  type ProviderFlag,
  type ReclaimAuditPage,
  type ReclaimReport,
} from "./reclaim";
import { createBacklinksStore, type BacklinksDb, type BacklinksStore } from "./store";
import { BACKLINKS_CACHE_KINDS, BACKLINKS_CACHE_LANGUAGE_CODE, BACKLINKS_CACHE_LOCATION_CODE, SURVEY_LIMITS } from "./types";

/** Pages de l'audit lues au plus (un audit en compte 10 000 au plus). */
export const MAX_AUDIT_PAGES = 20_000;

export interface ReclaimDeps {
  /** Client Prisma (défaut : le client partagé). */
  prisma?: BacklinksDb;
  /** Cache des relevés (défaut : le cache Prisma). */
  cache?: KeywordCacheStore;
  /** Magasin des backlinks (défaut : construit sur `prisma`). */
  store?: BacklinksStore;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Indications « cassé » du cache des liens ; vide si le cache est absent, illisible ou en erreur. */
export async function readProviderFlags(cache: KeywordCacheStore, siteDomain: string): Promise<Map<string, ProviderFlag>> {
  const out = new Map<string, ProviderFlag>();
  const d = normalizeDomain(siteDomain);
  if (!d) return out;
  let items: unknown[] = [];
  try {
    const entry = await cache.get(
      BACKLINKS_CACHE_KINDS.links,
      backlinksTarget("links", d, SURVEY_LIMITS),
      BACKLINKS_CACHE_LOCATION_CODE,
      BACKLINKS_CACHE_LANGUAGE_CODE,
    );
    const payload = entry?.payload;
    if (isRecord(payload) && payload.v === 1 && isRecord(payload.data) && Array.isArray(payload.data.items)) items = payload.data.items;
  } catch {
    return out;
  }
  for (const item of items) {
    if (!isRecord(item) || typeof item.urlFrom !== "string" || typeof item.urlTo !== "string") continue;
    const isBroken = typeof item.isBroken === "boolean" ? item.isBroken : null;
    const code = typeof item.urlToStatusCode === "number" && Number.isFinite(item.urlToStatusCode) ? item.urlToStatusCode : null;
    if (isBroken === null && code === null) continue;
    const key = flagKey(item.urlFrom, item.urlTo);
    if (!out.has(key)) out.set(key, { isBroken, urlToStatusCode: code });
  }
  return out;
}

/** `redirectChain` (JSON) non vide ? Illisible = pas de redirection connue. */
function hasRedirect(json: string | null): boolean {
  if (!json || json === "[]") return false;
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) && parsed.length > 0;
  } catch {
    return false;
  }
}

/** Rapport pour un site déjà chargé (la route a vérifié son existence). */
export async function getReclaimReport(deps: ReclaimDeps, site: { id: string; domain: string }): Promise<ReclaimReport> {
  const prisma = deps.prisma ?? ((await import("@/lib/db")).prisma as unknown as BacklinksDb);
  const store = deps.store ?? createBacklinksStore(prisma);
  const cache = deps.cache ?? createPrismaKeywordCache();

  const snapshot = await store.getSnapshot(site.id);
  if (!snapshot) return emptyReclaimReport("no_snapshot");
  const snapshotDate = snapshot.summary.date;

  const audit = await prisma.siteAudit.findFirst({
    where: { siteId: site.id, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ finishedAt: { sort: "desc", nulls: "last" } }, { startedAt: { sort: "desc", nulls: "last" } }, { queuedAt: "desc" }],
    select: { id: true, finishedAt: true, startedAt: true, queuedAt: true },
  });
  if (!audit) return emptyReclaimReport("no_audit", null, snapshotDate);
  const auditDate = (audit.finishedAt ?? audit.startedAt ?? audit.queuedAt).toISOString();

  const [links, rows, providerFlags] = await Promise.all([
    store.allLinks(site.id, snapshot.summary.id),
    prisma.auditPage.findMany({
      where: { auditId: audit.id },
      select: { url: true, finalUrl: true, statusCode: true, redirectChain: true, title: true, indexable: true, contentType: true },
      orderBy: { id: "asc" },
      take: MAX_AUDIT_PAGES,
    }),
    readProviderFlags(cache, site.domain),
  ]);

  const pages: ReclaimAuditPage[] = rows.map((r) => ({
    url: r.url,
    finalUrl: r.finalUrl,
    statusCode: r.statusCode,
    redirects: hasRedirect(r.redirectChain),
    title: r.title,
    indexable: r.indexable,
    contentType: r.contentType,
  }));

  const { items, totalTargets } = buildReclaimItems({ siteDomain: normalizeDomain(site.domain), links: links ?? [], providerFlags, pages });
  return { status: "ok", auditDate, snapshotDate, items, totalTargets };
}

/**
 * Pour le superviseur : liens à récupérer d'un site, sans appel payant ni réseau.
 * Site inconnu : même réponse que « aucun relevé ».
 */
export async function listReclaimableBacklinks(siteId: string): Promise<ReclaimReport> {
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, domain: true } });
  if (!site) return emptyReclaimReport("no_snapshot");
  return getReclaimReport({}, site);
}
