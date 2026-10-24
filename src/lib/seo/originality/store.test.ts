import { describe, expect, it } from "vitest";
import type { NewStoredRun, StoredRun } from "./ports";
import {
  createMemoryOriginalityStore,
  createPrismaOriginalityStore,
  retentionPruneIds,
  type OriginalityPrismaLike,
} from "./store";

const base = (documentId: string, extra: Partial<NewStoredRun> = {}): NewStoredRun => ({
  documentId,
  contentHash: "h",
  score: 90,
  level: "good",
  costUsd: 0,
  fromCache: false,
  report: "{}",
  ...extra,
});

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n));

describe("retentionPruneIds", () => {
  it("garde les plus récents, égalité : id décroissant", () => {
    const rows = [
      { id: "a", createdAt: at(1) },
      { id: "b", createdAt: at(2) },
      { id: "c", createdAt: at(2) },
      { id: "d", createdAt: at(3) },
    ];
    expect(retentionPruneIds(rows, 2)).toEqual(["b", "a"]);
    expect(retentionPruneIds(rows, 10)).toEqual([]);
  });
  it("keep <= 0 supprime tout", () => {
    const rows = [{ id: "a", createdAt: at(1) }];
    expect(retentionPruneIds(rows, 0)).toEqual(["a"]);
    expect(retentionPruneIds(rows, -3)).toEqual(["a"]);
  });
});

describe("magasin en mémoire", () => {
  it("garde les 10 plus récents sur 12 et laisse les autres documents intacts", async () => {
    const store = createMemoryOriginalityStore();
    for (let i = 1; i <= 12; i++) await store.createRun(base("d1", { createdAt: at(i) }));
    await store.createRun(base("d2"));
    expect(await store.pruneRuns("d1", 10)).toBe(2);
    const kept = await store.listRuns("d1", 50);
    expect(kept).toHaveLength(10);
    expect(kept[0].id).toBe("run12");
    expect(kept[9].id).toBe("run3");
    expect(await store.listRuns("d2", 50)).toHaveLength(1);
    expect(await store.pruneRuns("d1", 10)).toBe(0); // idempotent
  });

  it("ordre strict sans createdAt fourni et limite respectée", async () => {
    const store = createMemoryOriginalityStore();
    for (let i = 0; i < 5; i++) await store.createRun(base("d1"));
    const list = await store.listRuns("d1", 3);
    expect(list.map((r) => r.id)).toEqual(["run5", "run4", "run3"]);
    expect(store.rows).toHaveLength(5);
  });
});

/** Faux client Prisma en mémoire, qui enregistre les arguments reçus. */
function fakePrisma() {
  const rows: StoredRun[] = [];
  const calls: { findMany: unknown[]; deleteMany: unknown[]; create: unknown[] } = { findMany: [], deleteMany: [], create: [] };
  let seq = 0;
  let transactions = 0;
  const client: OriginalityPrismaLike = {
    async $transaction(fn) {
      transactions += 1;
      return fn(client);
    },
    seoOriginalityRun: {
      async findMany(args) {
        calls.findMany.push(args);
        const sorted = rows
          .filter((r) => r.documentId === args.where.documentId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
        return sorted.slice(0, args.take ?? sorted.length);
      },
      async create(args) {
        calls.create.push(args);
        seq += 1;
        const row: StoredRun = { ...args.data, id: `p${seq}`, createdAt: args.data.createdAt ?? at(seq) };
        rows.push(row);
        return row;
      },
      async deleteMany(args) {
        calls.deleteMany.push(args);
        let count = 0;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (args.where.id.in.includes(rows[i].id)) {
            rows.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
  };
  return { client, rows, calls, transactions: () => transactions };
}

describe("magasin Prisma (faux client)", () => {
  it("listRuns demande le bon tri et la bonne limite", async () => {
    const { client, calls } = fakePrisma();
    const store = createPrismaOriginalityStore(client);
    await store.createRun(base("d1"));
    await store.listRuns("d1", 10);
    expect(calls.findMany[0]).toEqual({
      where: { documentId: "d1" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 10,
    });
  });

  it("pruneRuns supprime seulement les plus anciens du document", async () => {
    const { client, rows, calls } = fakePrisma();
    const store = createPrismaOriginalityStore(client);
    for (let i = 1; i <= 12; i++) await store.createRun(base("d1", { createdAt: at(i) }));
    await store.createRun(base("d2", { createdAt: at(1) }));
    expect(await store.pruneRuns("d1", 10)).toBe(2);
    expect(calls.deleteMany[0]).toEqual({ where: { id: { in: ["p2", "p1"] } } });
    expect(rows.filter((r) => r.documentId === "d1")).toHaveLength(10);
    expect(rows.filter((r) => r.documentId === "d2")).toHaveLength(1);
    expect(await store.pruneRuns("d1", 10)).toBe(0);
    expect(calls.deleteMany).toHaveLength(1); // rien à supprimer : pas d'appel
  });

  it("createRunAndPrune : ajout et purge dans une même transaction, 10 relevés au plus", async () => {
    const { client, rows, transactions } = fakePrisma();
    const store = createPrismaOriginalityStore(client);
    for (let i = 1; i <= 10; i++) await store.createRun(base("d1", { createdAt: at(i) }));
    await store.createRunAndPrune(base("d1", { createdAt: at(11) }), 10);
    expect(transactions()).toBe(1);
    const ids = rows.filter((r) => r.documentId === "d1").map((r) => r.createdAt.getTime());
    expect(ids).toHaveLength(10);
    expect(ids).not.toContain(at(1).getTime());
  });

  it("createRunAndPrune (mémoire) : mêmes règles", async () => {
    const store = createMemoryOriginalityStore();
    for (let i = 0; i < 12; i++) await store.createRunAndPrune(base("d1"), 10);
    expect(store.rows).toHaveLength(10);
  });
});
