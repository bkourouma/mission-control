import type { YoutubeChannel, YoutubeVideo } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { notFound } from "@/lib/http";
import { createTtlCache } from "@/lib/ttl-cache";
import {
  addDays,
  contentSplit,
  dailySeries,
  diagnoseVideo,
  LAUNCH_CHECKPOINTS,
  LAUNCH_DAYS,
  launchBaseline,
  launchCheckpoint,
  launchVerdict,
  languageShares,
  median,
  monetizationTiers,
  netSubscribers,
  outlierScores,
  outlierTier,
  pacificDay,
  parseLanguages,
  parseSubtitles,
  projectMilestones,
  retentionAt,
  retentionDrops,
  sumTotals,
  viewsAtAge,
  weightedCtr,
  ytWindow,
  isQuestion,
  type DayRow,
  type LaunchSubject,
  type RetentionPoint,
  type VideoFormat,
  type YtRange,
} from "@/lib/youtube/core";
import { demoBreakdowns, demoRetention } from "@/lib/youtube/demo";
import {
  AGE_LABEL,
  DEVICE_LABEL,
  TRAFFIC_LABEL,
  type BreakdownsDto,
  type ChannelCardDto,
  type ChannelDetailDto,
  type CommentDto,
  type IdeaDto,
  type LabeledValue,
  type VideoDetailDto,
  type VideoRowDto,
  type YoutubeOverviewDto,
} from "@/lib/youtube/dto";
import { analyticsQuery, fetchRecentComments, tableObjects, YT_WRITE_SCOPE, type YoutubeClient } from "@/lib/youtube/google";
import { ownedClientFor } from "@/lib/youtube/sync";

const DAY = 86_400_000;
const cache = createTtlCache();
const BREAKDOWN_TTL_MS = 30 * 60_000;

// ─────────────────────────────────────────────────────────────
// Cartes de chaînes
// ─────────────────────────────────────────────────────────────

async function cardsFor(channels: YoutubeChannel[], now: number): Promise<ChannelCardDto[]> {
  if (!channels.length) return [];
  const ids = channels.map((c) => c.id);
  const since = pacificDay(now - 31 * DAY);
  const [snaps, videos] = await Promise.all([
    prisma.youtubeChannelSnapshot.findMany({ where: { channelRef: { in: ids }, day: { gte: since } }, orderBy: { day: "asc" } }),
    prisma.youtubeVideo.findMany({ where: { channelRef: { in: ids } }, select: { channelRef: true, videoId: true, title: true, publishedAt: true, views: true }, orderBy: { publishedAt: "desc" } }),
  ]);
  return channels.map((c) => {
    const s = snaps.filter((x) => x.channelRef === c.id);
    const v = videos.filter((x) => x.channelRef === c.id);
    const mature = v.filter((x) => now - x.publishedAt.getTime() >= LAUNCH_DAYS * DAY).slice(0, 30);
    const enoughHistory = s.length >= 2 && Date.parse(`${s[s.length - 1].day}T00:00:00Z`) - Date.parse(`${s[0].day}T00:00:00Z`) >= 7 * DAY;
    return {
      id: c.id,
      kind: c.kind,
      channelId: c.channelId,
      title: c.title,
      handle: c.handle,
      thumbnailUrl: c.thumbnailUrl,
      subscriberCount: c.subscriberCount,
      viewCount: Number(c.viewCount),
      videoCount: c.videoCount,
      status: c.status,
      lastError: c.lastError,
      lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
      isDemo: c.isDemo,
      competitorOfId: c.competitorOfId,
      subs30: enoughHistory ? s[s.length - 1].subscribers - s[0].subscribers : null,
      uploads30: v.filter((x) => now - x.publishedAt.getTime() < 30 * DAY).length,
      medianViews: mature.length >= 3 ? median(mature.map((x) => Number(x.views))) : null,
      lastVideo: v[0] ? { videoId: v[0].videoId, title: v[0].title, publishedAt: v[0].publishedAt.toISOString() } : null,
    };
  });
}

const toIdea = (i: { id: string; source: string; title: string; detail: string | null; url: string | null; score: number; status: string; cardId: string | null; channelRef: string | null; createdAt: Date }): IdeaDto => ({
  ...i,
  source: i.source as IdeaDto["source"],
  status: i.status as IdeaDto["status"],
  createdAt: i.createdAt.toISOString(),
});

export async function listIdeas(o: { status?: string; channelRef?: string; take?: number } = {}): Promise<IdeaDto[]> {
  const rows = await prisma.youtubeIdea.findMany({
    where: { status: o.status ?? "NEW", ...(o.channelRef ? { OR: [{ channelRef: o.channelRef }, { channelRef: null }] } : {}) },
    orderBy: [{ score: "desc" }, { createdAt: "desc" }],
    take: o.take ?? 50,
  });
  return rows.map(toIdea);
}

export async function getYoutubeOverview(now = Date.now()): Promise<YoutubeOverviewDto> {
  const env = getEnv();
  const channels = await prisma.youtubeChannel.findMany({ orderBy: [{ kind: "asc" }, { subscriberCount: "desc" }] });
  const cards = await cardsFor(channels, now);
  return {
    oauthReady: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    apiKey: Boolean(env.YOUTUBE_API_KEY),
    owned: cards.filter((c) => c.kind === "OWNED"),
    competitors: cards.filter((c) => c.kind === "COMPETITOR"),
    ideas: await listIdeas({ take: 8 }),
  };
}

// ─────────────────────────────────────────────────────────────
// Vidéos : score outlier, impressions, lancement, diagnostic
// ─────────────────────────────────────────────────────────────

type VideoWithSnaps = YoutubeVideo & { snapshots: { at: Date; views: bigint }[] };

const subjectOf = (v: VideoWithSnaps): LaunchSubject => ({ publishedAt: v.publishedAt.toISOString(), snapshots: v.snapshots.map((s) => ({ at: s.at.toISOString(), views: Number(s.views) })) });

/** Les 10 vidéos précédentes du même format qui ont été relevées pendant leur lancement. */
function peersOf(v: VideoWithSnaps, all: VideoWithSnaps[]): LaunchSubject[] {
  return all
    .filter((p) => p.id !== v.id && p.format === v.format && p.publishedAt < v.publishedAt && p.snapshots.length > 0)
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())
    .slice(0, 10)
    .map(subjectOf);
}

interface ChannelNorms {
  ctr: number | null;
  avgViewPercent: number | null;
  impressions: number | null;
  subsPer1000: number | null;
}

type ReachByVideo = Map<string, { impressions: number; ctr: number | null }>;

async function reachByVideo(channelRef: string, videoIds?: string[]): Promise<ReachByVideo> {
  const rows = await prisma.youtubeReachDay.findMany({ where: { channelRef, ...(videoIds ? { videoId: { in: videoIds } } : {}) } });
  const grouped = new Map<string, { impressions: number; ctr: number }[]>();
  for (const r of rows) grouped.set(r.videoId, [...(grouped.get(r.videoId) ?? []), r]);
  return new Map([...grouped].map(([id, list]) => [id, { impressions: list.reduce((s, r) => s + r.impressions, 0), ctr: weightedCtr(list) }]));
}

function normsOf(videos: YoutubeVideo[], reach: ReachByVideo, format: VideoFormat, now: number): ChannelNorms {
  const mature = videos.filter((v) => v.format === format && now - v.publishedAt.getTime() >= LAUNCH_DAYS * DAY).slice(0, 30);
  const r = mature.map((v) => reach.get(v.videoId)).filter((x): x is { impressions: number; ctr: number | null } => Boolean(x));
  const per1000 = mature.filter((v) => v.subscribersGained !== null && Number(v.views) >= 100).map((v) => ((v.subscribersGained ?? 0) / Number(v.views)) * 1000);
  return {
    ctr: median(r.map((x) => x.ctr).filter((x): x is number => x !== null)),
    impressions: median(r.map((x) => x.impressions)),
    avgViewPercent: median(mature.map((v) => v.avgViewPercent).filter((x): x is number => x !== null)),
    subsPer1000: median(per1000),
  };
}

function rowsFor(videos: VideoWithSnaps[], reach: ReachByVideo, now: number): VideoRowDto[] {
  const scores = outlierScores(videos.map((v) => ({ id: v.id, format: v.format as VideoFormat, views: Number(v.views), publishedAt: v.publishedAt.toISOString() })), now);
  const norms = new Map<string, ChannelNorms>();
  const normFor = (f: VideoFormat) => norms.get(f) ?? (norms.set(f, normsOf(videos, reach, f, now)), norms.get(f)!);

  return videos.map((v) => {
    const format = v.format as VideoFormat;
    const r = reach.get(v.videoId) ?? null;
    const outlier = scores.get(v.id) ?? null;
    const young = now - v.publishedAt.getTime() < (LAUNCH_DAYS + 1) * DAY;
    const launch = young && v.snapshots.length ? launchCheckpoint(subjectOf(v), peersOf(v, videos), now) : null;
    const curve = parseRetention(v.retentionJson);
    const findings = diagnoseVideo({
      format,
      durationSec: v.durationSec,
      views: Number(v.views),
      impressions: r?.impressions ?? null,
      ctr: r?.ctr ?? null,
      avgViewPercent: v.avgViewPercent,
      retention30s: curve ? retentionAt(curve, v.durationSec, hookSeconds(format, v.durationSec)) : null,
      subscribersGained: v.subscribersGained,
      outlier,
      channel: normFor(format),
    });
    return {
      id: v.id,
      videoId: v.videoId,
      title: v.title,
      thumbnailUrl: v.thumbnailUrl,
      publishedAt: v.publishedAt.toISOString(),
      format,
      durationSec: v.durationSec,
      views: Number(v.views),
      likes: v.likes,
      comments: v.comments,
      outlier,
      tier: outlierTier(outlier),
      impressions: r?.impressions ?? null,
      ctr: r?.ctr ?? null,
      avgViewPercent: v.avgViewPercent,
      subscribersGained: v.subscribersGained,
      launch: launch && { ageHours: Math.round(launch.ageHours), checkpoint: launch.checkpoint, verdict: launch.verdict, ratio: launch.ratio },
      issues: findings.filter((f) => f.level === "bad").length,
    };
  });
}

/** L'accroche se juge à 30 s pour une vidéo, à 3 s pour un Short (jamais au-delà du quart de la vidéo). */
const hookSeconds = (format: VideoFormat, durationSec: number) => Math.min(format === "SHORT" ? 3 : 30, Math.max(1, durationSec / 4));

function parseRetention(json: string | null): RetentionPoint[] | null {
  if (!json) return null;
  try {
    const v = JSON.parse(json) as RetentionPoint[];
    return Array.isArray(v) && v.length ? v : null;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────
// Fiche d'une chaîne
// ─────────────────────────────────────────────────────────────

async function loadChannel(id: string): Promise<YoutubeChannel> {
  const c = await prisma.youtubeChannel.findUnique({ where: { id } });
  if (!c) throw notFound("Chaîne");
  return c;
}

const canPublish = (c: Pick<YoutubeChannel, "kind" | "scopes" | "isDemo">) => c.kind === "OWNED" && !c.isDemo && (c.scopes ?? "").split(" ").includes(YT_WRITE_SCOPE);

export async function getChannelDetail(id: string, range: YtRange, now = Date.now()): Promise<ChannelDetailDto> {
  const channel = await loadChannel(id);
  const [card] = await cardsFor([channel], now);
  const [days, snaps, videos, reach] = await Promise.all([
    prisma.youtubeChannelDay.findMany({ where: { channelRef: id }, orderBy: { day: "asc" } }),
    prisma.youtubeChannelSnapshot.findMany({ where: { channelRef: id, day: { gte: pacificDay(now - 400 * DAY) } }, orderBy: { day: "asc" } }),
    prisma.youtubeVideo.findMany({
      where: { channelRef: id },
      include: { snapshots: { select: { at: true, views: true }, orderBy: { at: "asc" } } },
      orderBy: { publishedAt: "desc" },
      take: 300,
    }),
    reachByVideo(id),
  ]);

  const rows: DayRow[] = days;
  const lastDay = [...rows].reverse().find((r) => r.contentType === "ALL")?.day ?? null;
  const w = lastDay ? ytWindow(range, lastDay) : null;
  const totals = w ? sumTotals(rows, w.start, w.end) : null;
  const previous = w ? sumTotals(rows, w.prevStart, w.prevEnd) : null;

  let reachSummary: ChannelDetailDto["reach"] = null;
  if (w) {
    const reachRows = await prisma.youtubeReachDay.findMany({ where: { channelRef: id, day: { gte: w.prevStart } } });
    const cur = reachRows.filter((r) => r.day >= w.start && r.day <= w.end);
    const prev = reachRows.filter((r) => r.day >= w.prevStart && r.day <= w.prevEnd);
    const first = await prisma.youtubeReachDay.findFirst({ where: { channelRef: id }, orderBy: { day: "asc" }, select: { day: true } });
    if (first) {
      reachSummary = {
        impressions: cur.reduce((s, r) => s + r.impressions, 0),
        ctr: weightedCtr(cur),
        previousImpressions: prev.reduce((s, r) => s + r.impressions, 0),
        previousCtr: weightedCtr(prev),
        since: first.day,
      };
    }
  }

  // Rythme : abonnés nets par jour sur la période (YouTube Analytics), sinon d'après les relevés publics.
  const today = pacificDay(now);
  let perDay = totals && w ? netSubscribers(totals) / w.days : 0;
  if (!totals && snaps.length >= 2) {
    const a = snaps[Math.max(0, snaps.length - 31)];
    const b = snaps[snaps.length - 1];
    const span = Math.max(1, (Date.parse(`${b.day}T00:00:00Z`) - Date.parse(`${a.day}T00:00:00Z`)) / DAY);
    perDay = (b.subscribers - a.subscribers) / span;
  }

  let monetization: ChannelDetailDto["monetization"] = null;
  if (channel.kind === "OWNED" && lastDay) {
    const longMinutes = rows.filter((r) => (r.contentType === "VIDEO_ON_DEMAND" || r.contentType === "LIVE_STREAM") && r.day > addDays(lastDay, -365)).reduce((s, r) => s + r.minutesWatched, 0);
    const hasSplit = rows.some((r) => r.contentType !== "ALL");
    monetization = monetizationTiers({
      subscribers: channel.subscriberCount,
      longWatchHours365: (hasSplit ? longMinutes : sumTotals(rows, addDays(lastDay, -364), lastDay).minutesWatched) / 60,
      shortsViews90: sumTotals(rows, addDays(lastDay, -89), lastDay, "SHORTS").views,
      uploads90: videos.filter((v) => now - v.publishedAt.getTime() < 90 * DAY && v.format !== "SHORT").length,
    });
  }

  const compare = channel.kind === "OWNED" ? await compareRows(channel, card, now) : [];

  return {
    channel: { ...card, canPublish: canPublish(channel), lastAnalyticsAt: channel.lastAnalyticsAt?.toISOString() ?? null, lastReachAt: channel.lastReachAt?.toISOString() ?? null },
    range,
    window: w,
    totals,
    previous,
    series: w ? dailySeries(rows, w.start, w.end) : [],
    split: w ? contentSplit(rows, w) : [],
    reach: reachSummary,
    projections: projectMilestones(channel.subscriberCount, perDay, today),
    monetization,
    subscriberSeries: snaps.map((s) => ({ day: s.day, subscribers: s.subscribers })),
    videos: rowsFor(videos, reach, now),
    compare,
    fetchedAt: new Date(now).toISOString(),
  };
}

/** Ta chaîne face à sa veille : abonnés, croissance sur 30 jours, rythme de publication, vues médianes. */
async function compareRows(channel: YoutubeChannel, you: ChannelCardDto, now: number): Promise<ChannelDetailDto["compare"]> {
  const competitors = await prisma.youtubeChannel.findMany({ where: { kind: "COMPETITOR", OR: [{ competitorOfId: channel.id }, { competitorOfId: null }] } });
  const cards = await cardsFor(competitors, now);
  return [you, ...cards]
    .map((c) => ({ id: c.id, title: c.title, handle: c.handle, thumbnailUrl: c.thumbnailUrl, subscriberCount: c.subscriberCount, subs30: c.subs30, uploads30: c.uploads30, medianViews: c.medianViews, isYou: c.id === channel.id }))
    .sort((a, b) => b.subscriberCount - a.subscriberCount);
}

// ─────────────────────────────────────────────────────────────
// Provenance des vues (YouTube Analytics, à la demande)
// ─────────────────────────────────────────────────────────────

const labeled = (rows: Record<string, string | number>[], key: string, labels?: Record<string, string>): LabeledValue[] =>
  rows.map((r) => {
    const k = String(r[key] ?? "");
    return { key: k, label: labels?.[k] ?? k, views: Number(r.views ?? 0), minutes: r.estimatedMinutesWatched === undefined ? undefined : Number(r.estimatedMinutesWatched) };
  });

const REGION = new Intl.DisplayNames(["fr"], { type: "region" });
const countryName = (code: string) => {
  try {
    return REGION.of(code) ?? code;
  } catch {
    return code;
  }
};

async function fetchBreakdowns(client: YoutubeClient, start: string, end: string, videoId?: string): Promise<BreakdownsDto> {
  const errors: string[] = [];
  const base = { startDate: start, endDate: end, ...(videoId ? { filters: `video==${videoId}` } : {}) };
  const withFilter = (f: string) => ({ ...base, filters: videoId ? `video==${videoId};${f}` : f });
  const run = async (label: string, q: Parameters<typeof analyticsQuery>[1]) => {
    try {
      return tableObjects(await analyticsQuery(client, q));
    } catch (err) {
      errors.push(`${label} : ${(err as Error).message}`);
      return [];
    }
  };

  const [traffic, search, related, external, countries, devices, demo, subscribed] = await Promise.all([
    run("Sources", { ...base, dimensions: "insightTrafficSourceType", metrics: "views,estimatedMinutesWatched", sort: "-views" }),
    run("Recherches", { ...withFilter("insightTrafficSourceType==YT_SEARCH"), dimensions: "insightTrafficSourceDetail", metrics: "views", sort: "-views", maxResults: 25 }),
    run("Vidéos suggérées", { ...withFilter("insightTrafficSourceType==RELATED_VIDEO"), dimensions: "insightTrafficSourceDetail", metrics: "views", sort: "-views", maxResults: 10 }),
    run("Sites externes", { ...withFilter("insightTrafficSourceType==EXT_URL"), dimensions: "insightTrafficSourceDetail", metrics: "views", sort: "-views", maxResults: 10 }),
    run("Pays", { ...base, dimensions: "country", metrics: "views,estimatedMinutesWatched", sort: "-views", maxResults: 50 }),
    videoId ? Promise.resolve([]) : run("Appareils", { ...base, dimensions: "deviceType", metrics: "views,estimatedMinutesWatched", sort: "-views" }),
    videoId ? Promise.resolve([]) : run("Âge et genre", { ...base, dimensions: "ageGroup,gender", metrics: "viewerPercentage", sort: "ageGroup" }),
    videoId ? Promise.resolve([]) : run("Abonnés", { ...base, dimensions: "subscribedStatus", metrics: "views" }),
  ]);

  // Titres des vidéos (les tiennes ou d'autres chaînes) qui te recommandent.
  const relatedIds = related.map((r) => String(r.insightTrafficSourceDetail ?? "")).filter(Boolean);
  const titles = new Map((await prisma.youtubeVideo.findMany({ where: { videoId: { in: relatedIds } }, select: { videoId: true, title: true } })).map((v) => [v.videoId, v.title]));

  const ages = [...new Set(demo.map((r) => String(r.ageGroup)))];
  const countryRows = labeled(countries, "country").map((c) => ({ ...c, label: countryName(c.key) }));

  return {
    traffic: labeled(traffic, "insightTrafficSourceType", TRAFFIC_LABEL),
    searchTerms: labeled(search, "insightTrafficSourceDetail"),
    suggestedBy: labeled(related, "insightTrafficSourceDetail").map((r) => ({ ...r, label: titles.get(r.key) ?? `Vidéo ${r.key}` })),
    external: labeled(external, "insightTrafficSourceDetail"),
    countries: countryRows.slice(0, 15),
    devices: labeled(devices, "deviceType", DEVICE_LABEL),
    demographics: ages.map((age) => {
      const pick = (g: string) => demo.filter((r) => String(r.ageGroup) === age && String(r.gender) === g).reduce((s, r) => s + Number(r.viewerPercentage ?? 0), 0);
      return { age: AGE_LABEL[age] ?? age, female: pick("female"), male: pick("male"), other: pick("user_specified") };
    }),
    subscribed: subscribed.length
      ? { subscribed: subscribed.filter((r) => r.subscribedStatus === "SUBSCRIBED").reduce((s, r) => s + Number(r.views ?? 0), 0), notSubscribed: subscribed.filter((r) => r.subscribedStatus !== "SUBSCRIBED").reduce((s, r) => s + Number(r.views ?? 0), 0) }
      : null,
    languageShares: languageShares(countryRows.map((c) => ({ country: c.key, views: c.views }))),
    errors,
    fetchedAt: new Date().toISOString(),
  };
}

export async function getBreakdowns(id: string, range: YtRange): Promise<BreakdownsDto | null> {
  const channel = await loadChannel(id);
  if (channel.kind !== "OWNED") return null;
  const last = await prisma.youtubeChannelDay.findFirst({ where: { channelRef: id, contentType: "ALL" }, orderBy: { day: "desc" }, select: { day: true } });
  if (!last) return null;
  const w = ytWindow(range, last.day);
  if (channel.isDemo) return demoBreakdowns();
  return cache.get(`breakdowns:${id}:${range}:${w.end}`, BREAKDOWN_TTL_MS, () => fetchBreakdowns(ownedClientFor(channel), w.start, w.end));
}

// ─────────────────────────────────────────────────────────────
// Fiche d'une vidéo
// ─────────────────────────────────────────────────────────────

const LAUNCH_POINTS = [1, 2, 3, 6, 9, 12, 18, 24, 36, 48, 72, 96, 120, 144, 168];

/** Rétention relue au plus une fois par jour (elle bouge peu une fois la vidéo installée). */
async function ensureRetention(v: YoutubeVideo, channel: YoutubeChannel, now: number): Promise<YoutubeVideo> {
  if (channel.kind !== "OWNED") return v;
  if (v.retentionAt && now - v.retentionAt.getTime() < DAY) return v;
  if (channel.isDemo) {
    return prisma.youtubeVideo.update({ where: { id: v.id }, data: { retentionJson: JSON.stringify(demoRetention(v.videoId)), retentionAt: new Date(now) } });
  }
  try {
    const t = tableObjects(
      await analyticsQuery(ownedClientFor(channel), {
        startDate: pacificDay(v.publishedAt.getTime()),
        endDate: pacificDay(now),
        dimensions: "elapsedVideoTimeRatio",
        metrics: "audienceWatchRatio,relativeRetentionPerformance",
        filters: `video==${v.videoId};audienceType==ORGANIC`,
        sort: "elapsedVideoTimeRatio",
      }),
    );
    const curve: RetentionPoint[] = t.map((r) => [Number(r.elapsedVideoTimeRatio), Number(r.audienceWatchRatio), Number(r.relativeRetentionPerformance)]);
    return prisma.youtubeVideo.update({ where: { id: v.id }, data: { retentionJson: curve.length ? JSON.stringify(curve) : v.retentionJson, retentionAt: new Date(now) } });
  } catch (err) {
    console.error("[youtube] rétention :", (err as Error).message);
    return v;
  }
}

export async function getVideoDetail(videoId: string, now = Date.now()): Promise<VideoDetailDto> {
  const found = await prisma.youtubeVideo.findUnique({ where: { videoId }, include: { channel: true } });
  if (!found) throw notFound("Vidéo");
  const channel = found.channel;
  const v = await ensureRetention(found, channel, now);

  const all = await prisma.youtubeVideo.findMany({
    where: { channelRef: channel.id },
    include: { snapshots: { select: { at: true, views: true }, orderBy: { at: "asc" } } },
    orderBy: { publishedAt: "desc" },
    take: 300,
  });
  const reach = await reachByVideo(channel.id);
  const rows = rowsFor(all, reach, now);
  const row = rows.find((r) => r.videoId === videoId)!;
  const self = all.find((x) => x.videoId === videoId)!;

  // Courbe de lancement : cette vidéo et la normale de ses 10 aînées du même format, heure par heure.
  let launch: VideoDetailDto["launch"] = null;
  if (self.snapshots.length) {
    const subject = subjectOf(self);
    const peers = peersOf(self, all);
    const ageHours = (now - self.publishedAt.getTime()) / 3_600_000;
    launch = {
      peers: peers.length,
      points: LAUNCH_POINTS.map((h) => ({ hours: h, views: h <= ageHours ? viewsAtAge(subject.snapshots, subject.publishedAt, h) : null, baseline: launchBaseline(peers, h).views })),
      checkpoints: LAUNCH_CHECKPOINTS.map((h) => {
        const views = h <= ageHours ? viewsAtAge(subject.snapshots, subject.publishedAt, h) : null;
        const baseline = launchBaseline(peers, h).views;
        const verdict = views === null ? null : launchVerdict(views, baseline);
        return { hours: h, views, baseline, verdict: verdict?.verdict ?? null, ratio: verdict?.ratio ?? null };
      }),
    };
  }

  const curve = parseRetention(v.retentionJson);
  const cues = v.transcript ? parseSubtitles(v.transcript) : [];
  const format = v.format as VideoFormat;
  const hookAt = hookSeconds(format, v.durationSec);
  const retention = curve ? { curve, drops: retentionDrops(curve, v.durationSec, cues), hook: retentionAt(curve, v.durationSec, hookAt), hookAt, fetchedAt: v.retentionAt?.toISOString() ?? null } : null;

  const mature = all.filter((x) => x.format === v.format && now - x.publishedAt.getTime() >= LAUNCH_DAYS * DAY).slice(0, 30);
  const r = reach.get(videoId) ?? null;
  const norms = normsOf(mature, reach, format, now);
  const diagnosis = diagnoseVideo({
    format,
    durationSec: v.durationSec,
    views: Number(v.views),
    impressions: r?.impressions ?? null,
    ctr: r?.ctr ?? null,
    avgViewPercent: v.avgViewPercent,
    retention30s: retention?.hook ?? null,
    subscribersGained: v.subscribersGained,
    outlier: row.outlier,
    channel: norms,
  });

  let breakdowns: VideoDetailDto["breakdowns"] = null;
  if (channel.kind === "OWNED") {
    if (channel.isDemo) {
      const d = demoBreakdowns();
      breakdowns = { traffic: d.traffic, countries: d.countries, searchTerms: d.searchTerms, languageShares: d.languageShares, errors: [] };
    } else {
      const start = pacificDay(v.publishedAt.getTime());
      const d = await cache.get(`video:${videoId}:${pacificDay(now)}`, BREAKDOWN_TTL_MS, () => fetchBreakdowns(ownedClientFor(channel), start, pacificDay(now), videoId)).catch((err) => ({ errors: [(err as Error).message] }) as BreakdownsDto);
      breakdowns = { traffic: d.traffic ?? [], countries: d.countries ?? [], searchTerms: d.searchTerms ?? [], languageShares: d.languageShares ?? { en: 0, es: 0, hi: 0 }, errors: d.errors ?? [] };
    }
  }

  const reachSeries = (await prisma.youtubeReachDay.findMany({ where: { channelRef: channel.id, videoId }, orderBy: { day: "asc" } })).map((x) => ({ day: x.day, impressions: x.impressions, ctr: x.ctr }));
  let localizations: Record<string, { title?: string; description?: string }> = {};
  try {
    localizations = v.localizationsJson ? JSON.parse(v.localizationsJson) : {};
  } catch {
    /* illisible : on repart de zéro */
  }

  return {
    video: {
      ...row,
      description: v.description,
      minutesWatched: v.minutesWatched,
      avgViewDurationSec: v.avgViewDurationSec,
      shares: v.shares,
      hasTranscript: cues.length > 0,
      transcriptCues: cues.length,
      dubbedLanguages: parseLanguages(v.dubbedLanguages),
      defaultLanguage: v.defaultLanguage,
      localizations,
    },
    channel: { id: channel.id, title: channel.title, handle: channel.handle, kind: channel.kind, canPublish: canPublish(channel), isDemo: channel.isDemo },
    launch,
    retention,
    reachSeries,
    diagnosis,
    breakdowns,
  };
}

// ─────────────────────────────────────────────────────────────
// Commentaires
// ─────────────────────────────────────────────────────────────

export async function getComments(id: string): Promise<CommentDto[]> {
  const channel = await loadChannel(id);
  if (channel.kind !== "OWNED" || channel.isDemo) return [];
  const comments = await cache.get(`comments:${id}`, 10 * 60_000, () => fetchRecentComments(ownedClientFor(channel), channel.channelId, 200));
  const titles = new Map((await prisma.youtubeVideo.findMany({ where: { videoId: { in: [...new Set(comments.map((c) => c.videoId))] } }, select: { videoId: true, title: true } })).map((v) => [v.videoId, v.title]));
  return comments
    .filter((c) => c.authorChannelId !== channel.channelId)
    .map((c) => ({ id: c.id, videoId: c.videoId, videoTitle: titles.get(c.videoId) ?? null, author: c.author, text: c.text, likes: c.likes, replies: c.replies, publishedAt: c.publishedAt, isQuestion: isQuestion(c.text) }));
}

export function resetYoutubeCache(): void {
  cache.clear();
}
