import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Compteur de dépense DataForSEO contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-spend-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("createPrismaSpendLedger (base réelle)", () => {
  it("cumule les lignes du mois, sépare les mois et enregistre l'identifiant de tâche", async () => {
    const { createPrismaSpendLedger } = await import("./spend-prisma");
    const ledger = createPrismaSpendLedger();
    expect(await ledger.monthSpentUsd("2026-10")).toBe(0);
    await ledger.record({ service: "serp_task_post", costUsd: 0.006, taskId: "t1", at: new Date("2026-10-05T10:00:00Z") });
    await ledger.record({ service: "serp_task_post", costUsd: 0.006, taskId: "t2", at: new Date("2026-10-06T10:00:00Z") });
    await ledger.record({ service: "labs_domain_rank_overview", costUsd: 0.0122, at: new Date("2026-11-01T00:00:00Z") });
    expect(await ledger.monthSpentUsd("2026-10")).toBeCloseTo(0.012, 6);
    expect(await ledger.monthSpentUsd("2026-11")).toBeCloseTo(0.0122, 6);
    const rows = await db.prisma.dataForSeoSpend.findMany({ orderBy: { id: "asc" } });
    expect(rows.map((r) => [r.month, r.taskId])).toEqual([["2026-10", "t1"], ["2026-10", "t2"], ["2026-11", null]]);
  });
});
