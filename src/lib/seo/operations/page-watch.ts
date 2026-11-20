import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient, SeoPageWatch } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
const HOUR = 3600000;
const DAY = 24 * HOUR;
export const PAGE_WATCH_BATCH = 5;
export const PAGE_WATCH_DAILY_LIMIT = 20;
export const PAGE_WATCH_LEASE_MS = 10 * 60000;
export const PAGE_WATCH_RETENTION_DAYS = 90;
const MAX_WATCHED = 500;
type WatchDb = Pick<
  PrismaClient,
  "seoPageWatch" | "seoPageProbeDay" | "$transaction"
>;
export type PageWatchClaim = SeoPageWatch & {
  claimedAt: Date;
};
export interface WatchObservation {
  url: string;
  status?: number;
  skipped?: string;
  error?: string;
  findings?: string[];
  htmlFacts?: unknown;
  renderedFacts?: unknown;
  finalUrl?: string;
  mobileExperience?: unknown;
}
/** Query strings are deliberately excluded: no search terms, tokens or personal URL parameters are persisted. */
export function watchedSiteUrl(domain: string, raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw, `https://${domain}/`);
  } catch {
    throw new HttpError(400, "URL illisible.");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hostname.replace(/^www\./, "") !== domain.replace(/^www\./, "") ||
    /\.(?:js|css|png|jpe?g|gif|webp|svg|ico|woff2?|pdf|zip)$/i.test(
      url.pathname,
    )
  )
    throw new HttpError(
      400,
      "Une page HTTPS du site sans paramètres est requise.",
    );
  url.hash = "";
  url.hostname = domain.toLowerCase();
  return url;
}
export function nextPageWatchCheck(
  row: Pick<
    SeoPageWatch,
    "importance" | "stableChecks" | "consecutiveErrors" | "contentFingerprint"
  >,
  result: WatchObservation,
  now: Date,
) {
  const failed = Boolean(
    result.error ||
      result.skipped ||
      (result.status ?? 0) >= 400 ||
      (result.findings?.length ?? 0),
  );
  const fingerprint =
    result.status && !result.skipped && !result.error
      ? createHash("sha256")
          .update(
            JSON.stringify({
              status: result.status,
              finalUrl: result.finalUrl,
              html: result.htmlFacts,
              rendered: result.renderedFacts,
              mobile: result.mobileExperience,
            }),
          )
          .digest("hex")
      : null;
  const stableChecks =
    !failed && fingerprint && fingerprint === row.contentFingerprint
      ? row.stableChecks + 1
      : 0;
  const consecutiveErrors = failed ? row.consecutiveErrors + 1 : 0;
  const hours = result.skipped?.startsWith("ROBOTS")
    ? 24
    : failed
      ? Math.min(6, 2 ** Math.min(consecutiveErrors - 1, 3))
      : (row.importance >= 80 ? 12 : row.importance >= 40 ? 24 : 48) *
        2 ** Math.min(stableChecks, 4);
  return {
    nextCheckAt: new Date(
      now.getTime() + Math.min(hours, row.importance >= 80 ? 168 : 672) * HOUR,
    ),
    stableChecks,
    consecutiveErrors,
    contentFingerprint: fingerprint,
  };
}
/** Sources contain only a kind/reference/date, never HTML, query parameters or analytics user identifiers. */
export async function registerWatchedPages(
  site: {
    id: string;
    domain: string;
  },
  pages: {
    url: string;
    importance: number;
    source: string;
    observedAt: Date;
    changedAt?: Date;
  }[],
  now = new Date(),
  db: WatchDb = prisma,
) {
  let added = 0;
  for (const item of pages.slice(0, 200)) {
    if (
      !Number.isFinite(item.observedAt.getTime()) ||
      item.observedAt > now ||
      item.observedAt.getTime() <
        now.getTime() - PAGE_WATCH_RETENTION_DAYS * DAY ||
      (item.changedAt && item.changedAt > now)
    )
      continue;
    let url: string;
    try {
      url = watchedSiteUrl(site.domain, item.url).href;
    } catch {
      continue;
    }
    const existing = await db.seoPageWatch.findUnique({
      where: { siteId_url: { siteId: site.id, url } },
    });
    if (
      !existing &&
      (await db.seoPageWatch.count({ where: { siteId: site.id } })) >=
        MAX_WATCHED
    )
      continue;
    let sources: {
      source: string;
      observedAt: string;
    }[] = [];
    try {
      const parsed: unknown = JSON.parse(existing?.sources ?? "[]");
      if (Array.isArray(parsed))
        sources = parsed
          .filter(
            (
              x,
            ): x is {
              source: string;
              observedAt: string;
            } =>
              Boolean(
                x &&
                  typeof x === "object" &&
                  typeof x.source === "string" &&
                  typeof x.observedAt === "string",
              ),
          )
          .slice(-7);
    } catch {
      /* retain a usable catalogue after a malformed old record */
    }
    sources = sources.filter((s) => s.source !== item.source);
    sources.push({
      source: item.source.slice(0, 160),
      observedAt: item.observedAt.toISOString(),
    });
    const changed =
      item.changedAt &&
      (!existing?.lastChangedAt || item.changedAt > existing.lastChangedAt);
    await db.seoPageWatch.upsert({
      where: { siteId_url: { siteId: site.id, url } },
      create: {
        siteId: site.id,
        url,
        importance: item.importance,
        sources: JSON.stringify(sources),
        lastSeenAt: now,
        nextCheckAt: now,
        lastChangedAt: item.changedAt,
      },
      update: {
        importance: Math.max(existing?.importance ?? 0, item.importance),
        sources: JSON.stringify(sources),
        lastSeenAt: now,
        ...(changed
          ? { lastChangedAt: item.changedAt, nextCheckAt: now, stableChecks: 0 }
          : {}),
      },
    });
    added++;
  }
  await db.seoPageWatch.deleteMany({
    where: {
      siteId: site.id,
      lastSeenAt: {
        lt: new Date(now.getTime() - PAGE_WATCH_RETENTION_DAYS * DAY),
      },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
    },
  });
  await db.seoPageProbeDay.deleteMany({
    where: {
      siteId: site.id,
      day: {
        lt: new Date(now.getTime() - PAGE_WATCH_RETENTION_DAYS * DAY)
          .toISOString()
          .slice(0, 10),
      },
    },
  });
  return added;
}
/** Enumerates only already-observed pages and explicit strategic pages; it never invents routes from filenames. */
export async function seedWatchedPages(
  site: {
    id: string;
    domain: string;
  },
  supplied: string[],
  now = new Date(),
) {
  const { loadEffectivePolicy } = await import("../autopilote/politique");
  const since = new Date(now.getTime() - 30 * DAY);
  const [policy, gsc, audit, changed] = await Promise.all([
    loadEffectivePolicy(site.id),
    prisma.gscPageDay.groupBy({
      by: ["page"],
      where: {
        siteId: site.id,
        date: {
          gte: since.toISOString().slice(0, 10),
          lte: now.toISOString().slice(0, 10),
        },
      },
      _sum: { clicks: true, impressions: true },
      _max: { date: true },
      orderBy: { _sum: { clicks: "desc" } },
      take: 50,
    }),
    prisma.siteAudit.findFirst({
      where: {
        siteId: site.id,
        status: "SUCCESS",
        finishedAt: { gte: since, lte: now },
      },
      orderBy: { finishedAt: "desc" },
      select: {
        id: true,
        pages: {
          where: { blockedByRobots: false },
          orderBy: { inlinks: "desc" },
          take: 100,
          select: { url: true, crawledAt: true, inlinks: true },
        },
      },
    }),
    prisma.seoRecommendation.findMany({
      where: {
        siteId: site.id,
        status: "DONE",
        kind: "CODE",
        pageUrl: { not: null },
        autopilotState: {
          postDeployState: "PASSED",
          postDeployAt: { gte: since, lte: now },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: {
        id: true,
        pageUrl: true,
        autopilotState: { select: { postDeployAt: true } },
      },
    }),
  ]);
  const pages = [
    ...changed
      .filter((row) => row.pageUrl && row.autopilotState?.postDeployAt)
      .map((row) => ({
        url: row.pageUrl!,
        importance: 100,
        source: `DEPLOYED_RECOMMENDATION:${row.id}`,
        observedAt: row.autopilotState!.postDeployAt!,
        changedAt: row.autopilotState!.postDeployAt!,
      })),
    ...policy.keyPages.map((url) => ({
      url,
      importance: 100,
      source: "POLICY_KEY_PAGE",
      observedAt: now,
    })),
    ...supplied.slice(0, 50).map((url) => ({
      url,
      importance: 90,
      source: "REQUESTED_PAGE",
      observedAt: now,
    })),
    ...gsc
      .filter((row) => row._max.date)
      .map((row) => ({
        url: row.page,
        importance: (row._sum.clicks ?? 0) > 0 ? 80 : 40,
        source: "GSC_PAGE",
        observedAt: new Date(row._max.date + "T00:00:00Z"),
      })),
    ...(audit?.pages ?? []).map((row) => ({
      url: row.url,
      importance: row.inlinks > 5 ? 50 : 10,
      source: `AUDIT:${audit!.id}`,
      observedAt: row.crawledAt,
    })),
  ];
  return registerWatchedPages(site, pages, now);
}
export async function markWatchedPagesChanged(
  siteId: string,
  urls: string[],
  source: string,
  now = new Date(),
) {
  const site = await prisma.site.findFirst({
    where: { id: siteId, archivedAt: null },
    select: { id: true, domain: true },
  });
  if (!site) return 0;
  const count = await registerWatchedPages(
    site,
    urls.map((url) => ({
      url,
      importance: 100,
      source,
      observedAt: now,
      changedAt: now,
    })),
    now,
  );
  await prisma.seoCollectionSchedule.updateMany({
    where: {
      siteId,
      kind: "PAGE_PROBE",
      enabled: true,
      nextRunAt: { gt: now },
    },
    data: { nextRunAt: now },
  });
  return count;
}
function urgency(row: SeoPageWatch) {
  if (
    row.lastChangedAt &&
    (!row.lastCheckedAt || row.lastChangedAt > row.lastCheckedAt)
  )
    return 2;
  return row.consecutiveErrors ? 1 : 0;
}
export function orderPageWatches(rows: SeoPageWatch[]) {
  return [...rows].sort(
    (a, b) =>
      urgency(b) - urgency(a) ||
      a.nextCheckAt.getTime() - b.nextCheckAt.getTime() ||
      b.importance - a.importance ||
      a.url.localeCompare(b.url),
  );
}
/** Keep capacity for overdue ordinary pages even while a few broken pages stay urgent. */
function fairBatchOrder(rows: SeoPageWatch[], available: number) {
  const ordered = orderPageWatches(rows);
  const modified = ordered.filter((row) => urgency(row) === 2);
  const errors = ordered.filter((row) => urgency(row) === 1);
  const ordinaryPages = ordered.filter((row) => urgency(row) === 0);
  if (
    available >= 3 &&
    modified.length &&
    errors.length &&
    ordinaryPages.length
  ) {
    const first = [modified[0], errors[0], ordinaryPages[0]];
    const chosen = new Set(first.map((row) => row.id));
    const rest = ordered
      .filter((row) => !chosen.has(row.id))
      .sort(
        (a, b) =>
          a.nextCheckAt.getTime() - b.nextCheckAt.getTime() ||
          b.importance - a.importance ||
          a.url.localeCompare(b.url),
      );
    return [...first, ...rest];
  }
  const urgent = ordered.filter((row) => urgency(row) > 0);
  const ordinary = ordered.filter((row) => urgency(row) === 0);
  if (!urgent.length || !ordinary.length || available < 2) return ordered;
  const urgentSlots = Math.max(1, Math.floor(available / 2));
  const first = [
    ...urgent.slice(0, urgentSlots),
    ...ordinary.slice(0, available - urgentSlots),
  ];
  const chosen = new Set(first.map((row) => row.id));
  return [...first, ...ordered.filter((row) => !chosen.has(row.id))];
}
/** A single transaction reserves the site/day quota and owns each URL by CAS. A crashed reservation is not refunded. */
export async function claimWatchedPages(
  siteId: string,
  now = new Date(),
  db: WatchDb = prisma,
  limit = PAGE_WATCH_BATCH,
): Promise<PageWatchClaim[]> {
  const day = now.toISOString().slice(0, 10);
  return db.$transaction(async (tx) => {
    const candidates = await tx.seoPageWatch.findMany({
      where: {
        siteId,
        nextCheckAt: { lte: now },
        OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
      },
      take: MAX_WATCHED,
    });
    const quota = await tx.seoPageProbeDay.upsert({
      where: { siteId_day: { siteId, day } },
      create: { siteId, day, claimed: 0 },
      update: {},
    });
    const available = Math.min(
      Math.max(0, PAGE_WATCH_DAILY_LIMIT - quota.claimed),
      Math.max(0, Math.min(limit, PAGE_WATCH_BATCH)),
    );
    if (!available) return [];
    const rows: PageWatchClaim[] = [];
    for (const row of fairBatchOrder(candidates, available)) {
      if (rows.length >= available) break;
      const leaseToken = randomUUID();
      const leaseUntil = new Date(now.getTime() + PAGE_WATCH_LEASE_MS);
      const owned = await tx.seoPageWatch.updateMany({
        where: {
          id: row.id,
          nextCheckAt: { lte: now },
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
        },
        data: { leaseToken, leaseUntil },
      });
      if (owned.count)
        rows.push({ ...row, leaseToken, leaseUntil, claimedAt: now });
    }
    const reserved = await tx.seoPageProbeDay.updateMany({
      where: { siteId, day, claimed: quota.claimed },
      data: { claimed: { increment: rows.length } },
    });
    if (!reserved.count)
      throw new Error(
        "Le quota de surveillance a changé ; aucun appel envoyé.",
      );
    return rows;
  });
}
export async function recordWatchedPage(
  claim: PageWatchClaim,
  observation: WatchObservation,
  now = new Date(),
  db: WatchDb = prisma,
) {
  const current = await db.seoPageWatch.findFirst({
    where: {
      id: claim.id,
      leaseToken: claim.leaseToken,
      leaseUntil: { gt: now },
    },
  });
  if (!current) return false;
  const timing = nextPageWatchCheck(current, observation, now);
  const modifiedDuringProbe =
    current.lastChangedAt && current.lastChangedAt > claim.claimedAt;
  const saved = await db.seoPageWatch.updateMany({
    where: {
      id: claim.id,
      leaseToken: claim.leaseToken,
      leaseUntil: { gt: now },
    },
    data: {
      ...timing,
      ...(modifiedDuringProbe ? { nextCheckAt: now, stableChecks: 0 } : {}),
      lastCheckedAt: now,
      lastStatus: observation.status ?? null,
      lastResult: JSON.stringify({
        status: observation.status ?? null,
        skipped: observation.skipped ?? null,
        error: observation.error ? "Lecture de la page impossible." : null,
        findings: observation.findings ?? [],
        observedAt: now.toISOString(),
      }).slice(0, 4000),
      leaseToken: null,
      leaseUntil: null,
    },
  });
  return Boolean(saved.count);
}
export async function releaseWatchedPages(
  claims: PageWatchClaim[],
  db: WatchDb = prisma,
) {
  for (const claim of claims)
    await db.seoPageWatch.updateMany({
      where: { id: claim.id, leaseToken: claim.leaseToken },
      data: { leaseToken: null, leaseUntil: null },
    });
}
/** Used by the collection planner, job completion and UI. Quota exhaustion waits for the next UTC day. */
export async function nextWatchedPageRun(
  siteId: string,
  now = new Date(),
  db: WatchDb = prisma,
) {
  const quota = await db.seoPageProbeDay.findUnique({
    where: { siteId_day: { siteId, day: now.toISOString().slice(0, 10) } },
  });
  if ((quota?.claimed ?? 0) >= PAGE_WATCH_DAILY_LIMIT)
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
    );
  const next = await db.seoPageWatch.findFirst({
    where: { siteId },
    orderBy: { nextCheckAt: "asc" },
    select: { nextCheckAt: true },
  });
  return new Date(
    Math.max(
      now.getTime() + 60000,
      next?.nextCheckAt.getTime() ?? now.getTime() + 24 * HOUR,
    ),
  );
}
export async function reschedulePageWatch(siteId: string, now = new Date()) {
  const nextRunAt = await nextWatchedPageRun(siteId, now);
  await prisma.seoCollectionSchedule.updateMany({
    where: { siteId, kind: "PAGE_PROBE", enabled: true },
    data: { nextRunAt },
  });
  return nextRunAt;
}
export async function emptyPageProbeReason(siteId: string, now = new Date()) {
  const quota = await prisma.seoPageProbeDay.findUnique({
    where: { siteId_day: { siteId, day: now.toISOString().slice(0, 10) } },
  });
  if ((quota?.claimed ?? 0) >= PAGE_WATCH_DAILY_LIMIT) return "QUOTA_EXHAUSTED";
  const leased = await prisma.seoPageWatch.count({
    where: { siteId, nextCheckAt: { lte: now }, leaseUntil: { gt: now } },
  });
  return leased ? "PAGES_LEASED" : "NO_DUE_PAGES";
}
export async function pageWatchOverview(siteId: string, now = new Date()) {
  const [pages, quota, total] = await Promise.all([
    prisma.seoPageWatch.findMany({
      where: { siteId },
      orderBy: [{ nextCheckAt: "asc" }, { importance: "desc" }],
      take: 100,
    }),
    prisma.seoPageProbeDay.findUnique({
      where: { siteId_day: { siteId, day: now.toISOString().slice(0, 10) } },
    }),
    prisma.seoPageWatch.count({ where: { siteId } }),
  ]);
  return {
    total,
    dailyLimit: PAGE_WATCH_DAILY_LIMIT,
    claimedToday: quota?.claimed ?? 0,
    pages,
  };
}
