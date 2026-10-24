/** Stockage des relevés d'originalité (Prisma paresseux + version mémoire pour les tests). */
import type { NewStoredRun, OriginalityStore, StoredRun } from "./ports";

/** Compare du plus récent au plus ancien : createdAt décroissant, puis id décroissant. */
function newestFirst(a: { id: string; createdAt: Date }, b: { id: string; createdAt: Date }): number {
  const diff = b.createdAt.getTime() - a.createdAt.getTime();
  if (diff !== 0) return diff;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Identifiants à supprimer pour ne garder que les `keep` plus récents.
 * `keep` <= 0 (ou non fini) : tout est supprimé. Une valeur non entière est arrondie à l'inférieur.
 */
export function retentionPruneIds(rows: { id: string; createdAt: Date }[], keep: number): string[] {
  const kept = Number.isFinite(keep) ? Math.max(0, Math.floor(keep)) : 0;
  return [...rows].sort(newestFirst).slice(kept).map((r) => r.id);
}

/* ------------------------------ Prisma ------------------------------ */

type RunOrderBy = { createdAt?: "desc" | "asc"; id?: "desc" | "asc" }[];

interface RunDelegate {
  findMany(args: {
    where: { documentId: string };
    orderBy: RunOrderBy;
    take?: number;
    select?: { id: true; createdAt: true };
  }): Promise<StoredRun[]>;
  create(args: { data: NewStoredRun }): Promise<StoredRun>;
  deleteMany(args: { where: { id: { in: string[] } } }): Promise<{ count: number }>;
}

export interface OriginalityPrismaLike {
  seoOriginalityRun: RunDelegate;
  /** Transaction interactive Prisma : `tx` expose les mêmes modèles. */
  $transaction<T>(fn: (tx: { seoOriginalityRun: RunDelegate }) => Promise<T>): Promise<T>;
}

async function pruneWith(delegate: RunDelegate, documentId: string, keep: number): Promise<number> {
  const rows = await delegate.findMany({
    where: { documentId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, createdAt: true },
  });
  const ids = retentionPruneIds(rows, keep);
  if (ids.length === 0) return 0;
  return (await delegate.deleteMany({ where: { id: { in: ids } } })).count;
}

/** Magasin adossé à `SeoOriginalityRun` (client Prisma partagé importé à la première utilisation). */
export function createPrismaOriginalityStore(prisma?: OriginalityPrismaLike): OriginalityStore {
  let client = prisma;
  async function db(): Promise<OriginalityPrismaLike> {
    if (!client) client = (await import("@/lib/db")).prisma as unknown as OriginalityPrismaLike;
    return client;
  }
  return {
    async listRuns(documentId, limit) {
      return (await db()).seoOriginalityRun.findMany({
        where: { documentId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
      });
    },
    async createRun(data) {
      return (await db()).seoOriginalityRun.create({ data });
    },
    async createRunAndPrune(data, keep) {
      return (await db()).$transaction(async (tx) => {
        const created = await tx.seoOriginalityRun.create({ data });
        await pruneWith(tx.seoOriginalityRun, data.documentId, keep);
        return created;
      });
    },
    async pruneRuns(documentId, keep) {
      return (await db()).$transaction((tx) => pruneWith(tx.seoOriginalityRun, documentId, keep));
    },
  };
}

/* ------------------------------ Mémoire ------------------------------ */

/** Magasin en mémoire (tests) : mêmes règles que la version Prisma. */
export function createMemoryOriginalityStore(): OriginalityStore & { rows: StoredRun[] } {
  const rows: StoredRun[] = [];
  let seq = 0;
  let lastTime = 0;
  return {
    rows,
    async listRuns(documentId, limit) {
      return rows
        .filter((r) => r.documentId === documentId)
        .sort(newestFirst)
        .slice(0, Math.max(0, limit))
        .map((r) => ({ ...r }));
    },
    async createRun(data) {
      seq += 1;
      let createdAt = data.createdAt ?? new Date();
      // Ordre strict même si deux relevés tombent à la même milliseconde.
      if (!data.createdAt && createdAt.getTime() <= lastTime) createdAt = new Date(lastTime + 1);
      lastTime = Math.max(lastTime, createdAt.getTime());
      const row: StoredRun = { ...data, id: `run${seq}`, createdAt };
      rows.push(row);
      return { ...row };
    },
    async createRunAndPrune(data, keep) {
      const created = await this.createRun(data);
      await this.pruneRuns(data.documentId, keep);
      return created;
    },
    async pruneRuns(documentId, keep) {
      const own = rows.filter((r) => r.documentId === documentId);
      const drop = new Set(retentionPruneIds(own, keep));
      for (let i = rows.length - 1; i >= 0; i--) if (drop.has(rows[i].id)) rows.splice(i, 1);
      return drop.size;
    },
  };
}
