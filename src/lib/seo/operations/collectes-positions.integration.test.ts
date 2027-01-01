import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SeoCollectionJob } from "@/generated/prisma/client";

vi.mock("@/lib/dataforseo/client", async (original) => ({
  ...(await original<typeof import("@/lib/dataforseo/client")>()),
  tryCreateDataForSeoClient: () => ({}),
}));

/** Collecte POSITIONS : un relevé payé mais illisible ne laisse pas la tâche en attente jusqu'à son délai de 48 h. */
let dir: string;
let prisma: typeof import("@/lib/db").prisma;
let runCollection: typeof import("./collectes").runCollection;
let recordRankEvent: typeof import("../rank-events").recordRankEvent;
const REQUESTED = new Date("2026-10-21T10:00:00Z");
const after = (minutes: number) => new Date(REQUESTED.getTime() + minutes * 60_000);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-collecte-positions-"));
  process.env.DATABASE_URL = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env }, stdio: "pipe" });
  ({ prisma } = await import("@/lib/db"));
  ({ runCollection } = await import("./collectes"));
  ({ recordRankEvent } = await import("../rank-events"));
  await prisma.site.create({ data: { id: "s", name: "s", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
  for (const id of ["k1", "k2"]) await prisma.seoKeyword.create({ data: { id, siteId: "s", seoSiteId: "s", siteDomain: "exemple.com", query: id, status: "TRACKED" } });
}, 90_000);
afterAll(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await prisma.seoRankCheck.deleteMany();
  await prisma.dataForSeoSpend.deleteMany();
});

const run = () =>
  runCollection(
    { id: "job", siteId: "s", kind: "POSITIONS", createdAt: new Date(), payload: JSON.stringify({ requestedAt: REQUESTED.toISOString(), keywordIds: ["k1", "k2"] }) } as SeoCollectionJob,
    new AbortController().signal,
  );
const check = (keywordId: string, checkedAt: Date) =>
  prisma.seoRankCheck.create({ data: { siteId: "s", keywordId, device: "mobile", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", checkedAt, position: 4, results: '[[4,"exemple.com"]]' } });
const tagOf = (k: string) => `acc:${k}:m:2384:2026-10-19:od`;
const unreadable = (k: string) =>
  recordRankEvent(prisma, { type: "failure", siteId: "s", at: after(5).toISOString(), source: "ingest", tag: tagOf(k), message: "illisible", onDemand: true });

describe("collecte des positions", () => {
  it("attend tant qu'un relevé n'est ni lu ni perdu", async () => {
    await check("k1", after(5));
    expect(await run()).toMatchObject({ status: "WAITING", stage: "REQUESTED" });
    await unreadable("k2");
    await prisma.dataForSeoSpend.create({ data: { month: "2026-10", service: "serp_pending", costUsd: 0, taskId: tagOf("k2") } });
    expect((await run()).status).toBe("WAITING");
  });

  it("se termine quand le dernier relevé est illisible, ou date de moins d'une heure avant la demande", async () => {
    await check("k1", after(-20));
    await unreadable("k2");
    expect(await run()).toMatchObject({ status: "DONE", stage: "MEASURED", result: { measured: 1, expected: 2 } });
  });

  it("chute relevée mais position de la semaine conservée : relevé obtenu, pas un échec", async () => {
    await check("k1", after(-600));
    await check("k2", after(5));
    await recordRankEvent(prisma, { type: "done", siteId: "s", at: after(5).toISOString(), tag: tagOf("k1"), checkedAt: after(4).toISOString(), message: "Chute à confirmer." });
    expect(await run()).toMatchObject({ status: "DONE", stage: "MEASURED", result: { measured: 2, expected: 2 } });
  });

  it("aucun relevé exploitable : échec dit comme tel", async () => {
    await unreadable("k1");
    await unreadable("k2");
    await expect(run()).rejects.toThrow("Aucun relevé de positions exploitable");
  });
});
