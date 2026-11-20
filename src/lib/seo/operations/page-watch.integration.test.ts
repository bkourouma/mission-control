import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
const { fetchFollow } = vi.hoisted(() => ({ fetchFollow: vi.fn() }));
vi.mock("../audit/fetch-guard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../audit/fetch-guard")>();
  return { ...actual, createGuardedFetcher: () => ({ fetchFollow }) };
});
let dir: string;
let db: typeof import("@/lib/db");
let watch: typeof import("./page-watch");
let probes: typeof import("./collectes-indexation");
let site: {
  id: string;
  domain: string;
};
const now = new Date("2026-11-20T08:00:00Z");
const HOUR = 3600000;
beforeAll(async () => {
  const parent = resolve(".next/implementation");
  mkdirSync(parent, { recursive: true });
  dir = mkdtempSync(join(parent, "page-watch-"));
  const file = join(dir, "data.db");
  writeFileSync(file, "");
  const url = "file:" + file.replace(/\\/g, "/");
  process.env.DATABASE_URL = url;
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url };
  for (const key of Object.keys(env))
    if (key.startsWith("VITEST") || key === "NODE_OPTIONS") delete env[key];
  execFileSync(
    process.execPath,
    [
      join(process.cwd(), "node_modules/prisma/build/index.js"),
      "migrate",
      "deploy",
    ],
    { env, stdio: "pipe" },
  );
  db = await import("@/lib/db");
  watch = await import("./page-watch");
  probes = await import("./collectes-indexation");
}, 120000);
afterAll(async () => {
  await db?.prisma.$disconnect();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.prisma.site.deleteMany();
  site = await db.prisma.site.create({
    data: {
      name: "Page watch",
      domain: "watch.example",
      scopeValue: "watch.example",
    },
  });
  fetchFollow.mockReset();
});
const pages = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    url: `/page-${i}`,
    importance: 10,
    source: "TEST_OBSERVED_ROUTE",
    observedAt: now,
  }));
const ok = (url: string) => ({
  url,
  status: 200,
  finalUrl: url,
  htmlFacts: { title: "Title", h1: "H1", contentHash: "stable-body" },
  findings: [],
});
// These tests use the real persistent scheduler and CAS writes. Only remote HTTP is substituted.
describe("adaptive per-page persisted scheduling", () => {
  it("distinguishes quota, no due pages and robots unavailability from cached measurements", async () => {
    const at = new Date();
    const job = await db.prisma.seoCollectionJob.create({
      data: { siteId: site.id, kind: "PAGE_PROBE", payload: "{}" },
    });
    const collections = await import("./collectes");
    await db.prisma.seoPageProbeDay.create({
      data: {
        siteId: site.id,
        day: at.toISOString().slice(0, 10),
        claimed: 20,
      },
    });
    let result = await collections.runCollection(
      job,
      new AbortController().signal,
    );
    expect(result).toMatchObject({
      stage: "UNAVAILABLE",
      result: { reason: "QUOTA_EXHAUSTED" },
    });
    expect(fetchFollow).not.toHaveBeenCalled();
    await db.prisma.seoPageProbeDay.updateMany({ data: { claimed: 0 } });
    await db.prisma.seoPageWatch.updateMany({
      data: { nextCheckAt: new Date(at.getTime() + 86400000) },
    });
    result = await collections.runCollection(job, new AbortController().signal);
    expect(result).toMatchObject({
      stage: "UNAVAILABLE",
      result: { reason: "NO_DUE_PAGES" },
    });
    await db.prisma.seoPageWatch.updateMany({ data: { nextCheckAt: at } });
    fetchFollow.mockResolvedValue({
      finalUrl: `https://${site.domain}/robots.txt`,
      response: {
        status: 503,
        headers: {},
        body: Buffer.from("unavailable"),
        bodyBytes: 11,
        truncated: false,
      },
    });
    result = await collections.runCollection(job, new AbortController().signal);
    expect(result).toMatchObject({
      stage: "UNAVAILABLE",
      result: { reason: "ROBOTS_UNAVAILABLE" },
    });
    expect(fetchFollow).toHaveBeenCalledTimes(1);
  });
  it("gives every non-empty urgency class a slot so modified pages cannot starve old errors", async () => {
    await watch.registerWatchedPages(site, pages(12), now);
    const rows = await db.prisma.seoPageWatch.findMany({
      where: { siteId: site.id },
      orderBy: { url: "asc" },
    });
    await db.prisma.seoPageWatch.updateMany({
      where: { id: { in: rows.slice(0, 6).map((row) => row.id) } },
      data: { lastChangedAt: now },
    });
    await db.prisma.seoPageWatch.updateMany({
      where: { id: { in: rows.slice(6, 9).map((row) => row.id) } },
      data: { consecutiveErrors: 2 },
    });
    const claims = await watch.claimWatchedPages(site.id, now);
    expect(claims.some((row) => row.lastChangedAt !== null)).toBe(true);
    expect(claims.some((row) => row.consecutiveErrors > 0)).toBe(true);
    expect(
      claims.some(
        (row) => row.lastChangedAt === null && row.consecutiveErrors === 0,
      ),
    ).toBe(true);
  });
  it("rotates twelve URLs over three bounded batches without home or strategic pages monopolising the queue", async () => {
    await watch.registerWatchedPages(site, pages(12), now);
    const visited: string[] = [];
    for (let batch = 0; batch < 3; batch++) {
      const at = new Date(now.getTime() + batch * 60000);
      const claims = await watch.claimWatchedPages(site.id, at);
      expect(claims.length).toBe(batch < 2 ? 5 : 2);
      for (const claim of claims) {
        visited.push(claim.url);
        await watch.recordWatchedPage(claim, ok(claim.url), at);
      }
    }
    expect(new Set(visited).size).toBe(12);
    expect(
      await watch.claimWatchedPages(
        site.id,
        new Date(now.getTime() + 4 * 60000),
      ),
    ).toEqual([]);
  });
  it("spaces unchanged pages and gives a just-modified page priority over stable overdue pages", async () => {
    await watch.registerWatchedPages(site, pages(2), now);
    const first = await watch.claimWatchedPages(site.id, now);
    const item = first[0];
    await watch.recordWatchedPage(item, ok(item.url), now);
    await watch.releaseWatchedPages(first.slice(1));
    const initial = await db.prisma.seoPageWatch.findUniqueOrThrow({
      where: { id: item.id },
    });
    expect(initial.nextCheckAt.getTime() - now.getTime()).toBe(48 * HOUR);
    const later = new Date(initial.nextCheckAt);
    const again = await watch.claimWatchedPages(site.id, later);
    for (const claim of again)
      await watch.recordWatchedPage(claim, ok(claim.url), later);
    const stable = await db.prisma.seoPageWatch.findUniqueOrThrow({
      where: { id: item.id },
    });
    expect(stable.stableChecks).toBe(1);
    expect(stable.nextCheckAt.getTime() - later.getTime()).toBe(96 * HOUR);
    const changedAt = new Date(later.getTime() + HOUR);
    await watch.registerWatchedPages(
      site,
      [{ ...pages(1)[0], url: item.url, changedAt }],
      changedAt,
    );
    await db.prisma.seoPageWatch.updateMany({
      where: { siteId: site.id, id: { not: item.id } },
      data: { nextCheckAt: now },
    });
    expect(
      (await watch.claimWatchedPages(site.id, changedAt, db.prisma, 1))[0].id,
    ).toBe(item.id);
  });
  it("keeps a change arriving during a leased probe due instead of clearing the trigger", async () => {
    await watch.registerWatchedPages(site, pages(1), now);
    const [claim] = await watch.claimWatchedPages(site.id, now);
    const changedAt = new Date(now.getTime() + 1000);
    await watch.registerWatchedPages(
      site,
      [{ ...pages(1)[0], changedAt }],
      changedAt,
    );
    await watch.recordWatchedPage(
      claim,
      ok(claim.url),
      new Date(changedAt.getTime() + 1000),
    );
    const row = await db.prisma.seoPageWatch.findUniqueOrThrow({
      where: { id: claim.id },
    });
    expect(row.nextCheckAt.getTime()).toBe(now.getTime() + 2000);
    expect(row.stableChecks).toBe(0);
  });
  it("reserves slots for ordinary pages while several old errors stay urgent", async () => {
    await watch.registerWatchedPages(site, pages(12), now);
    const urgent = await db.prisma.seoPageWatch.findMany({
      where: { siteId: site.id },
      orderBy: { url: "asc" },
      take: 5,
    });
    await db.prisma.seoPageWatch.updateMany({
      where: { id: { in: urgent.map((row) => row.id) } },
      data: { consecutiveErrors: 3 },
    });
    const claims = await watch.claimWatchedPages(site.id, now);
    expect(claims.filter((row) => row.consecutiveErrors > 0)).toHaveLength(2);
    expect(claims.filter((row) => row.consecutiveErrors === 0)).toHaveLength(3);
  });
  it("reserves the day quota atomically and never hands the same URL to simultaneous owners", async () => {
    await watch.registerWatchedPages(site, pages(30), now);
    const [a, b] = await Promise.all([
      watch.claimWatchedPages(site.id, now),
      watch.claimWatchedPages(site.id, now),
    ]);
    expect(a.length + b.length).toBe(10);
    expect(new Set([...a, ...b].map((c) => c.id)).size).toBe(10);
    await watch.claimWatchedPages(site.id, now);
    await watch.claimWatchedPages(site.id, now);
    expect(await watch.claimWatchedPages(site.id, now)).toEqual([]);
    expect(
      (
        await db.prisma.seoPageProbeDay.findUniqueOrThrow({
          where: { siteId_day: { siteId: site.id, day: "2026-11-20" } },
        })
      ).claimed,
    ).toBe(20);
    expect((await watch.nextWatchedPageRun(site.id, now)).toISOString()).toBe(
      "2026-11-21T00:00:00.000Z",
    );
  });
  it("recovers an expired lease, rejects the old owner and retains a conservative reservation", async () => {
    await watch.registerWatchedPages(site, pages(1), now);
    const [dead] = await watch.claimWatchedPages(site.id, now);
    const resumedAt = new Date(now.getTime() + watch.PAGE_WATCH_LEASE_MS + 1);
    const [owner] = await watch.claimWatchedPages(site.id, resumedAt);
    expect(owner.id).toBe(dead.id);
    expect(owner.leaseToken).not.toBe(dead.leaseToken);
    expect(await watch.recordWatchedPage(dead, ok(dead.url), resumedAt)).toBe(
      false,
    );
    expect(await watch.recordWatchedPage(owner, ok(owner.url), resumedAt)).toBe(
      true,
    );
    expect(
      (
        await db.prisma.seoPageProbeDay.findUniqueOrThrow({
          where: { siteId_day: { siteId: site.id, day: "2026-11-20" } },
        })
      ).claimed,
    ).toBe(2);
  });
  it("rechecks failures sooner than stable pages and never treats robots refusal as an obtained page", async () => {
    const base = {
      importance: 10,
      stableChecks: 4,
      consecutiveErrors: 0,
      contentFingerprint: null,
    };
    const failure = watch.nextPageWatchCheck(
      base,
      { url: "/", status: 503 },
      now,
    );
    expect(failure.nextCheckAt.getTime() - now.getTime()).toBe(HOUR);
    const blocked = watch.nextPageWatchCheck(
      base,
      { url: "/", skipped: "ROBOTS_DISALLOW" },
      now,
    );
    expect(blocked.contentFingerprint).toBeNull();
    expect(blocked.stableChecks).toBe(0);
    expect(blocked.nextCheckAt.getTime() - now.getTime()).toBe(24 * HOUR);
  });
  it("seeds actual GSC/audit URLs, rejects external/query/asset URLs and expires unreferenced state", async () => {
    for (let i = 0; i < 12; i++)
      await db.prisma.gscPageDay.create({
        data: {
          siteId: site.id,
          date: "2026-11-19",
          page: `https://${site.domain}/gsc-${i}`,
          clicks: 1,
          impressions: 10,
          positionSum: 30,
        },
      });
    await watch.seedWatchedPages(site, [], now);
    expect(
      await db.prisma.seoPageWatch.count({ where: { siteId: site.id } }),
    ).toBe(13);
    await watch.registerWatchedPages(
      site,
      [
        { ...pages(1)[0], url: "https://wrong.example/x" },
        { ...pages(1)[0], url: "/search?email=private@example.test" },
        { ...pages(1)[0], url: "/bundle.js" },
      ],
      now,
    );
    expect(
      await db.prisma.seoPageWatch.count({ where: { siteId: site.id } }),
    ).toBe(13);
    await db.prisma.seoPageWatch.create({
      data: {
        siteId: site.id,
        url: `https://${site.domain}/removed`,
        lastSeenAt: new Date("2026-01-01"),
      },
    });
    await watch.registerWatchedPages(site, [], now);
    expect(
      await db.prisma.seoPageWatch.findUnique({
        where: {
          siteId_url: {
            siteId: site.id,
            url: `https://${site.domain}/removed`,
          },
        },
      }),
    ).toBeNull();
  });
  it("runs the real probe selection beyond five URLs while honoring robots and rendering no false measurements", async () => {
    const actualNow = new Date();
    const audit = await db.prisma.siteAudit.create({
      data: {
        siteId: site.id,
        status: "SUCCESS",
        trigger: "MANUAL",
        finishedAt: actualNow,
      },
    });
    for (let i = 0; i < 12; i++)
      await db.prisma.auditPage.create({
        data: {
          auditId: audit.id,
          url: `https://${site.domain}/real-${i}`,
          crawledAt: actualNow,
          inlinks: 2,
        },
      });
    fetchFollow.mockImplementation(async ({ url }: { url: string }) => {
      const robots = url.endsWith("/robots.txt");
      const body = Buffer.from(
        robots
          ? "User-agent: *\nDisallow: /real-0"
          : '<html lang="fr"><head><title>Test</title></head><body><h1>Page</h1></body></html>',
      );
      return {
        finalUrl: url,
        response: {
          status: 200,
          headers: { "content-type": robots ? "text/plain" : "text/html" },
          body,
          bodyBytes: body.length,
          truncated: false,
        },
        chain: [],
        leftDomain: false,
      };
    });
    const results = [];
    // Avoid wall-clock crawl waits only; real storage, robots parser and page extraction remain in use.
    for (let i = 0; i < 3; i++)
      results.push(
        await probes.probeTrackedPages(site, {}, new AbortController().signal, {
          sleep: async () => {},
        }),
      );
    const observed = results.flatMap((r) => r.pages);
    expect(new Set(observed.map((r) => r.url)).size).toBe(13);
    expect(observed.find((r) => r.url.endsWith("/real-0"))).toMatchObject({
      skipped: "ROBOTS_DISALLOW",
    });
    expect(
      fetchFollow.mock.calls.some(([r]) => r.url.endsWith("/real-0")),
    ).toBe(false);
    expect(results.every((r) => r.pages.length <= 5)).toBe(true);
  });
});
