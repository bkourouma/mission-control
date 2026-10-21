import { describe, expect, it } from "vitest";
import { createPrismaSpendLedger, type PrismaLike } from "./spend-prisma";

function fakePrisma() {
  const rows: Array<{ month: string; createdAt: Date; service: string; costUsd: number; taskId: string | null }> = [];
  const prisma: PrismaLike = {
    dataForSeoSpend: {
      async aggregate({ where }) {
        const sel = rows.filter((r) => r.month === where.month);
        return { _sum: { costUsd: sel.length ? sel.reduce((s, r) => s + r.costUsd, 0) : null } };
      },
      async create({ data }) {
        rows.push(data);
        return data;
      },
    },
  };
  return { prisma, rows };
}

describe("createPrismaSpendLedger", () => {
  it("écrit une ligne par appel avec le mois UTC et lit le total du mois", async () => {
    const { prisma, rows } = fakePrisma();
    const ledger = createPrismaSpendLedger(prisma);
    await ledger.record({ service: "serp_task_post", costUsd: 0.006, taskId: "t1", at: new Date("2026-10-31T23:30:00Z") });
    await ledger.record({ service: "labs_ranked_keywords", costUsd: 0.1, at: new Date("2026-10-02T00:00:00Z") });
    await ledger.record({ service: "serp_task_post", costUsd: 0.006, taskId: "t2", at: new Date("2026-11-01T00:00:00Z") });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ month: "2026-10", service: "serp_task_post", costUsd: 0.006, taskId: "t1" });
    expect(rows[1]!.taskId).toBeNull();
    expect(await ledger.monthSpentUsd("2026-10")).toBe(0.106);
    expect(await ledger.monthSpentUsd("2026-11")).toBe(0.006);
    expect(await ledger.monthSpentUsd("2026-12")).toBe(0);
  });
});
