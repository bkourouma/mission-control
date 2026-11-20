import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";

let dir: string;
let db: typeof import("@/lib/db");
let queue: typeof import("./queue");
const now = new Date("2026-11-20T08:00:00Z");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-queue-"));
  const file = join(dir, "test.db");
  writeFileSync(file, "");
  const url = `file:${file.replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(
    process.execPath,
    [
      join(process.cwd(), "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  db = await import("@/lib/db");
  queue = await import("./queue");
}, 60_000);
afterAll(async () => {
  await db?.prisma.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.prisma.seoCollectionJob.deleteMany();
});

describe("persisted collection leases and reservations", () => {
  it.each([
    {
      stage: "DISPATCHING",
      payload: JSON.stringify({
        runId: "visibility-run",
        pendingPair: "prompt\u0000model",
      }),
    },
    {
      stage: "AMBIGUOUS",
      payload: JSON.stringify({ runId: "visibility-run" }),
    },
    {
      stage: "REQUESTED",
      payload: JSON.stringify({
        runId: "visibility-run",
        pendingPair: "prompt\u0000model",
      }),
    },
  ])(
    "preserves a paid AI hold at three exhausted attempts ($stage)",
    async ({ stage, payload }) => {
      const p = db.prisma;
      const queued = await queue.enqueueCollection(
        {
          siteId: "s1",
          kind: "AI_VISIBILITY",
          reservation: { pool: "AI", usd: 6, remainingUsd: 10 },
        },
        p,
        now,
      );
      await p.seoCollectionJob.update({
        where: { id: queued.id },
        data: {
          status: "RUNNING",
          stage,
          payload,
          attempts: 3,
          leaseToken: "dead-owner",
          leaseUntil: new Date(now.getTime() - 1),
        },
      });
      expect(await queue.claimCollection(p, now)).toBeNull();
      const exhausted = await p.seoCollectionJob.findUniqueOrThrow({
        where: { id: queued.id },
      });
      expect(exhausted).toMatchObject({
        status: "FAILED",
        stage: "AMBIGUOUS",
        activeKey: null,
        reservationUsd: 6,
        budgetPool: "AI",
        budgetMonth: "2026-11",
      });
      expect(exhausted.payload).toBe(payload);
      expect(exhausted.leaseToken).toBeNull();
      await expect(
        queue.enqueueCollection(
          {
            siteId: "s2",
            kind: "AI_VISIBILITY",
            reservation: { pool: "AI", usd: 6, remainingUsd: 10 },
          },
          p,
          now,
        ),
      ).rejects.toThrow("réservé");
    },
  );

  it("releases an exhausted AI reservation only when its journal has no unacknowledged call", async () => {
    const p = db.prisma;
    const queued = await queue.enqueueCollection(
      {
        siteId: "s1",
        kind: "AI_VISIBILITY",
        payload: { runId: "visibility-run" },
        reservation: { pool: "AI", usd: 6, remainingUsd: 10 },
      },
      p,
      now,
    );
    await p.seoCollectionJob.update({
      where: { id: queued.id },
      data: {
        status: "RUNNING",
        stage: "REQUESTED",
        attempts: 3,
        leaseToken: "dead-owner",
        leaseUntil: new Date(now.getTime() - 1),
      },
    });
    expect(await queue.claimCollection(p, now)).toBeNull();
    expect(
      (await p.seoCollectionJob.findUniqueOrThrow({ where: { id: queued.id } }))
        .stage,
    ).toBe("FAILED");
    await expect(
      queue.enqueueCollection(
        {
          siteId: "s2",
          kind: "AI_VISIBILITY",
          reservation: { pool: "AI", usd: 6, remainingUsd: 10 },
        },
        p,
        now,
      ),
    ).resolves.toMatchObject({ status: "QUEUED" });
  });
  it("does not acknowledge an unrelated URL as the inspection requested by another caller", async () => {
    const first = await queue.enqueueCollection(
      {
        siteId: "s1",
        kind: "URL_INSPECTION",
        payload: { url: "https://example.com/a" },
      },
      db.prisma,
      now,
    );
    const same = await queue.enqueueCollection(
      {
        siteId: "s1",
        kind: "URL_INSPECTION",
        payload: { url: "https://example.com/a" },
      },
      db.prisma,
      now,
    );
    expect(same.id).toBe(first.id);
    await expect(
      queue.enqueueCollection(
        {
          siteId: "s1",
          kind: "URL_INSPECTION",
          payload: { url: "https://example.com/b" },
        },
        db.prisma,
        now,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(await db.prisma.seoCollectionJob.count()).toBe(1);
  });
  it("deduplicates active work and reserves simultaneous pool budgets", async () => {
    const p = db.prisma;
    const first = await queue.enqueueCollection(
      {
        siteId: "s1",
        kind: "BACKLINKS",
        reservation: { pool: "DATAFORSEO", usd: 6, remainingUsd: 10 },
      },
      p,
      now,
    );
    const duplicate = await queue.enqueueCollection(
      { siteId: "s1", kind: "BACKLINKS" },
      p,
      now,
    );
    expect(duplicate.id).toBe(first.id);
    await expect(
      queue.enqueueCollection(
        {
          siteId: "s2",
          kind: "BACKLINKS",
          reservation: { pool: "DATAFORSEO", usd: 6, remainingUsd: 10 },
        },
        p,
        now,
      ),
    ).rejects.toThrow("réservé");
    expect(await p.seoCollectionJob.count()).toBe(1);
  });

  it("only one of two claimants obtains a job and rejects a stale owner's result", async () => {
    const p = db.prisma;
    await queue.enqueueCollection({ siteId: "s1", kind: "AUDIT" }, p, now);
    const [a, b] = await Promise.all([
      queue.claimCollection(p, now),
      queue.claimCollection(p, now),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    const first = a ?? b;
    const recovered = await queue.claimCollection(
      p,
      new Date(now.getTime() + queue.COLLECTION_LEASE_MS + 1),
    );
    expect(recovered?.id).toBe(first!.id);
    expect(recovered?.leaseToken).not.toBe(first!.leaseToken);
    expect(
      await queue.finishCollection(
        first!,
        { status: "DONE", stage: "MEASURED" },
        p,
        now,
      ),
    ).toBe(false);
    expect(
      await queue.finishCollection(
        recovered!,
        { status: "DONE", stage: "MEASURED" },
        p,
        now,
      ),
    ).toBe(true);
  });

  it("keeps a queued request pending until the actual measurement exists", async () => {
    const p = db.prisma;
    await queue.enqueueCollection({ siteId: "s1", kind: "AUDIT" }, p, now);
    const job = await queue.claimCollection(p, now);
    await queue.finishCollection(
      job!,
      { status: "WAITING", stage: "REQUESTED", payload: { auditId: "a1" } },
      p,
      now,
    );
    const saved = await p.seoCollectionJob.findUniqueOrThrow({
      where: { id: job!.id },
    });
    expect(saved.finishedAt).toBeNull();
    expect(saved.activeKey).toBe("s1:AUDIT");
    expect(await queue.claimCollection(p, now)).toBeNull();
    const next = await queue.claimCollection(
      p,
      new Date(now.getTime() + 60_001),
    );
    expect(next?.attempts).toBe(1);
    expect(next?.payload).toContain("a1");
  });

  it("does not re-submit an ambiguous paid backlinks call after a crash", async () => {
    const p = db.prisma;
    await queue.enqueueCollection(
      {
        siteId: "s1",
        kind: "BACKLINKS",
        reservation: { pool: "DATAFORSEO", usd: 6, remainingUsd: 10 },
      },
      p,
      now,
    );
    const job = await queue.claimCollection(p, now);
    await p.seoCollectionJob.update({
      where: { id: job!.id },
      data: { stage: "DISPATCHING" },
    });
    expect(
      await queue.claimCollection(
        p,
        new Date(now.getTime() + queue.COLLECTION_LEASE_MS + 1),
      ),
    ).toBeNull();
    const saved = await p.seoCollectionJob.findUniqueOrThrow({
      where: { id: job!.id },
    });
    expect(saved.status).toBe("FAILED");
    expect(saved.stage).toBe("AMBIGUOUS");
    await expect(
      queue.enqueueCollection(
        {
          siteId: "s2",
          kind: "BACKLINKS",
          reservation: { pool: "DATAFORSEO", usd: 6, remainingUsd: 10 },
        },
        p,
        now,
      ),
    ).rejects.toThrow("réservé");
  });

  it("keeps a web-created visibility run durable and cancellable without a web task", async () => {
    const p = db.prisma;
    const site = await p.site.create({
      data: {
        name: "Durable",
        domain: "durable.example",
        scopeValue: "durable.example",
      },
    });
    await p.seoAiPrompt.create({
      data: { siteId: site.id, text: "Quel logiciel de gestion ?" },
    });
    const service = await import("../ai-visibility/service");
    const deps = {
      getAiState: () => ({
        configured: true,
        model: "perplexity/sonar",
        message: null,
      }),
      remainingUsd: async () => 10,
      models: () => ["perplexity/sonar"],
    };
    const run = await service.startRun(site.id, { maxCostUsd: 1 }, deps);
    expect(run.state).toBe("RUNNING");
    expect(run.cancellable).toBe(true);
    expect(service.isRunActive(run.id)).toBe(false);
    expect(
      await p.seoCollectionJob.count({
        where: { siteId: site.id, status: "QUEUED" },
      }),
    ).toBe(1);
    await expect(service.startRun(site.id, {}, deps)).rejects.toThrow(
      "déjà en cours",
    );
    expect((await service.cancelRun(site.id, run.id)).state).toBe("STOPPED");
    expect(
      await p.seoCollectionJob.count({
        where: { siteId: site.id, status: "CANCELLED" },
      }),
    ).toBe(1);
  });

  it("deduplicates a replayed nginx batch atomically with minimized aggregates", async () => {
    const site = await db.prisma.site.create({
      data: {
        name: "Robot",
        domain: "robot.example",
        scopeValue: "robot.example",
      },
    });
    const { ingestRobotEvents } = await import("./collectes-indexation");
    const value = {
      siteId: site.id,
      batchId: "a".repeat(64),
      events: [
        {
          ip: "66.249.66.1",
          userAgent: "Googlebot/2.1",
          url: "https://robot.example/article?email=private",
          at: now.toISOString(),
          status: 200,
        },
      ],
    };
    const dns = {
      reverse: async () => ["crawl-66-249-66-1.googlebot.com"],
      resolve4: async () => ["66.249.66.1"],
      resolve6: async () => [],
    };
    expect(await ingestRobotEvents(value, now, dns)).toMatchObject({
      accepted: 1,
      duplicate: false,
    });
    expect(await ingestRobotEvents(value, now, dns)).toMatchObject({
      accepted: 1,
      duplicate: true,
    });
    const rows = await db.prisma.seoCollectionRobotDay.findMany({
      where: { siteId: site.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(1);
    expect(rows[0].path).toBe("/article");
    expect(JSON.stringify(rows)).not.toContain("66.249");
    expect(JSON.stringify(rows)).not.toContain("private");
    expect(
      await db.prisma.seoCollectionRobotReceipt.count({
        where: { siteId: site.id },
      }),
    ).toBe(1);
  });
});
