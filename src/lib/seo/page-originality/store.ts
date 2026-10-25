/** Stockage des analyses d'originalité des pages (Prisma paresseux ; un faux store en mémoire sert aux tests du service). */
import type { PageItemRow, PageScanRow } from "./mapper";
import type { PageScanStatus } from "./types";

export const ORPHAN_SCAN_MESSAGE = "Analyse interrompue par un redémarrage du serveur.";

export interface NewPageScan {
  siteId: string;
  origin: "audit" | "sitemap";
  pagesPlanned: number;
  startedAt?: Date;
}

export interface PageScanPatch {
  status?: PageScanStatus;
  pagesRead?: number;
  pagesScored?: number;
  error?: string | null;
  finishedAt?: Date | null;
}

export interface NewPageItem {
  scanId: string;
  url: string;
  title: string | null;
  wordCount: number;
  score: number | null;
  level: string | null;
  contentHash: string | null;
  duplicates: string;
  readError: string | null;
}

export type ItemSort = "score" | "words" | "url";
export type ItemOrder = "asc" | "desc";
/** `error` = pages illisibles (sans note). */
export type ItemLevelFilter = "good" | "watch" | "low" | "error";

export interface ItemQuery {
  sort: ItemSort;
  order: ItemOrder;
  level?: ItemLevelFilter;
  limit: number;
  offset: number;
}

export interface PageScanStore {
  createScan(data: NewPageScan): Promise<PageScanRow>;
  /** Met à jour le scan ; avec `onlyIfStatus`, seulement s'il est encore dans ce statut. Renvoie vrai si une ligne a changé. */
  updateScan(id: string, patch: PageScanPatch, onlyIfStatus?: PageScanStatus): Promise<boolean>;
  createItem(data: NewPageItem): Promise<void>;
  /** Scans du site, les plus récents d'abord. */
  listScans(siteId: string, limit: number): Promise<PageScanRow[]>;
  getScan(siteId: string, scanId: string): Promise<PageScanRow | null>;
  /** Éléments d'un scan (filtre, tri, fenêtre) et nombre total d'éléments correspondant au filtre. */
  listItems(scanId: string, query: ItemQuery): Promise<{ rows: PageItemRow[]; total: number }>;
  /** Passe en FAILED les scans RUNNING du site absents de `activeIds` ; renvoie leur nombre. */
  failOrphans(siteId: string, activeIds: string[], message: string, finishedAt: Date): Promise<number>;
  /** Ne garde que les `keep` scans les plus récents du site (un scan RUNNING n'est jamais supprimé) ; renvoie le nombre supprimé. */
  pruneScans(siteId: string, keep: number): Promise<number>;
}

/** Compare du plus récent au plus ancien : startedAt décroissant, puis id décroissant. */
export function newestScanFirst(a: { id: string; startedAt: Date }, b: { id: string; startedAt: Date }): number {
  const diff = b.startedAt.getTime() - a.startedAt.getTime();
  if (diff !== 0) return diff;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** Identifiants à supprimer : au-delà des `keep` plus récents, hors scans RUNNING. */
export function scanPruneIds(rows: { id: string; status: string; startedAt: Date }[], keep: number): string[] {
  const kept = Number.isFinite(keep) ? Math.max(0, Math.floor(keep)) : 0;
  return [...rows]
    .sort(newestScanFirst)
    .slice(kept)
    .filter((r) => r.status !== "RUNNING")
    .map((r) => r.id);
}

/** Filtre, trie et découpe les éléments (au plus 100 par scan : tout se fait en mémoire). Les illisibles sont toujours en dernier. */
export function queryItems(all: PageItemRow[], query: ItemQuery): { rows: PageItemRow[]; total: number } {
  const filtered = all.filter((r) => {
    if (!query.level) return true;
    if (query.level === "error") return r.score === null;
    return r.score !== null && r.level === query.level;
  });
  const dir = query.order === "desc" ? -1 : 1;
  const byUrl = (a: PageItemRow, b: PageItemRow) => (a.url < b.url ? -1 : a.url > b.url ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const sorted = [...filtered].sort((a, b) => {
    if (query.sort === "url") return dir * byUrl(a, b);
    if (query.sort === "words") {
      const diff = a.wordCount - b.wordCount;
      return diff !== 0 ? dir * diff : byUrl(a, b);
    }
    if (a.score === null || b.score === null) {
      if (a.score === b.score) return byUrl(a, b);
      return a.score === null ? 1 : -1;
    }
    const diff = a.score - b.score;
    return diff !== 0 ? dir * diff : byUrl(a, b);
  });
  const offset = Math.max(0, query.offset);
  return { rows: sorted.slice(offset, offset + Math.max(0, query.limit)), total: sorted.length };
}

/* ------------------------------ Prisma ------------------------------ */

export interface PageScanPrismaLike {
  seoPageOriginalityScan: {
    create(args: { data: Record<string, unknown> }): Promise<PageScanRow>;
    updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
    findMany(args: Record<string, unknown>): Promise<PageScanRow[]>;
    findFirst(args: Record<string, unknown>): Promise<PageScanRow | null>;
    deleteMany(args: { where: Record<string, unknown> }): Promise<{ count: number }>;
  };
  seoPageOriginality: {
    create(args: { data: Record<string, unknown> }): Promise<unknown>;
    findMany(args: Record<string, unknown>): Promise<PageItemRow[]>;
  };
}

export function createPrismaPageScanStore(prisma?: PageScanPrismaLike): PageScanStore {
  let client = prisma;
  const db = async (): Promise<PageScanPrismaLike> => {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as PageScanPrismaLike;
    return client;
  };

  return {
    async createScan(data) {
      const c = await db();
      return c.seoPageOriginalityScan.create({
        data: {
          siteId: data.siteId,
          status: "RUNNING",
          origin: data.origin,
          pagesPlanned: data.pagesPlanned,
          ...(data.startedAt ? { startedAt: data.startedAt } : {}),
        },
      });
    },
    async updateScan(id, patch, onlyIfStatus) {
      const c = await db();
      const res = await c.seoPageOriginalityScan.updateMany({
        where: { id, ...(onlyIfStatus ? { status: onlyIfStatus } : {}) },
        data: patch as Record<string, unknown>,
      });
      return res.count > 0;
    },
    async createItem(data) {
      const c = await db();
      await c.seoPageOriginality.create({ data: { ...data } });
    },
    async listScans(siteId, limit) {
      const c = await db();
      return c.seoPageOriginalityScan.findMany({
        where: { siteId },
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        take: limit,
      });
    },
    async getScan(siteId, scanId) {
      const c = await db();
      return c.seoPageOriginalityScan.findFirst({ where: { id: scanId, siteId } });
    },
    async listItems(scanId, query) {
      const c = await db();
      const all = await c.seoPageOriginality.findMany({ where: { scanId }, orderBy: [{ id: "asc" }] });
      return queryItems(all, query);
    },
    async failOrphans(siteId, activeIds, message, finishedAt) {
      const c = await db();
      const res = await c.seoPageOriginalityScan.updateMany({
        where: { siteId, status: "RUNNING", ...(activeIds.length > 0 ? { id: { notIn: activeIds } } : {}) },
        data: { status: "FAILED", error: message, finishedAt },
      });
      return res.count;
    },
    async pruneScans(siteId, keep) {
      const c = await db();
      const rows = await c.seoPageOriginalityScan.findMany({
        where: { siteId },
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        select: { id: true, status: true, startedAt: true },
      });
      const ids = scanPruneIds(rows, keep);
      if (ids.length === 0) return 0;
      return (await c.seoPageOriginalityScan.deleteMany({ where: { id: { in: ids } } })).count;
    },
  };
}
