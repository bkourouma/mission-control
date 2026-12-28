import type { YoutubeChannel } from "@/generated/prisma/client";
import { decryptString, encryptString } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import {
  addDays,
  competitorIdeaScore,
  isQuestion,
  LAUNCH_DAYS,
  normalizeContentType,
  outlierScores,
  pacificDay,
  parseReachCsv,
  searchIdeaScore,
} from "@/lib/youtube/core";
import {
  analyticsQuery,
  createApiKeyClient,
  createYoutubeClient,
  downloadReport,
  ensureReachJob,
  fetchChannels,
  fetchRecentComments,
  fetchVideos,
  findChannel,
  listReports,
  listUploadIds,
  tableObjects,
  YoutubeAuthError,
  type ChannelInfo,
  type YoutubeClient,
} from "@/lib/youtube/google";

/**
 * Synchronisation YouTube (appelée par le worker toutes les 5 min, ou à la demande depuis le dashboard).
 *  - toutes les chaînes, toutes les heures : chiffres publics, nouvelles vidéos, et un relevé des vues des vidéos de moins
 *    de 7 jours (courbe de lancement) ; une fois par jour : chiffres de toutes les vidéos + relevé quotidien de la chaîne ;
 *  - chaînes reliées, toutes les 6 h : statistiques détaillées (YouTube Analytics) ; toutes les 12 h : impressions et taux de clic.
 * Quota : ~5 unités par chaîne et par heure sur les 10 000 offertes par jour.
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SYNC_EVERY_MS = HOUR;
const ANALYTICS_EVERY_MS = 6 * HOUR;
const REACH_EVERY_MS = 12 * HOUR;
const LEASE_MS = 10 * 60_000;
const SNAPSHOT_MIN_GAP_MS = 50 * 60_000;
/** Première synchro : 2 ans de statistiques (la période « 12 mois » se compare aux 12 mois d'avant). */
const BACKFILL_DAYS = 730;
const REFRESH_DAYS = 10; // YouTube corrige les derniers jours : on les relit à chaque passage

export const channelLabel = (c: Pick<YoutubeChannel, "title" | "handle">) => c.handle ?? c.title;

export function ownedClientFor(c: Pick<YoutubeChannel, "credentialsEnc">): YoutubeClient {
  if (!c.credentialsEnc) throw new HttpError(400, "Cette chaîne n'est pas reliée à un compte Google.");
  return createYoutubeClient(decryptString(c.credentialsEnc));
}

/**
 * Client pour lire des chiffres PUBLICS (concurrents) : la clé d'API si elle est configurée, sinon le jeton d'une de tes
 * chaînes reliées (lire une chaîne publique avec son propre jeton est autorisé et compte sur le même quota).
 */
export async function publicClient(): Promise<YoutubeClient | null> {
  const key = getEnv().YOUTUBE_API_KEY;
  if (key) return createApiKeyClient(key);
  const owned = await prisma.youtubeChannel.findFirst({ where: { kind: "OWNED", isDemo: false, status: { not: "NEEDS_REAUTH" }, credentialsEnc: { not: null } }, orderBy: { createdAt: "asc" } });
  return owned ? ownedClientFor(owned) : null;
}

const channelData = (info: ChannelInfo) => ({
  title: info.title,
  handle: info.handle,
  thumbnailUrl: info.thumbnailUrl,
  country: info.country,
  publishedAt: info.publishedAt ? new Date(info.publishedAt) : null,
  uploadsPlaylistId: info.uploadsPlaylistId,
  subscriberCount: info.subscriberCount,
  viewCount: info.viewCount,
  videoCount: info.videoCount,
});

/** Enregistre (ou met à jour) une chaîne reliée par OAuth. */
export async function upsertOwnedChannel(info: ChannelInfo, refreshToken: string, scopes: string): Promise<YoutubeChannel> {
  const credentialsEnc = encryptString(refreshToken);
  return prisma.youtubeChannel.upsert({
    where: { kind_channelId: { kind: "OWNED", channelId: info.channelId } },
    create: { kind: "OWNED", channelId: info.channelId, ...channelData(info), credentialsEnc, scopes },
    update: { ...channelData(info), credentialsEnc, scopes, status: "ACTIVE", lastError: null, failCount: 0 },
  });
}

/** Ajoute une chaîne à la veille d'après son @pseudo, son adresse ou son identifiant. */
export async function addCompetitor(input: string, competitorOfId: string | null): Promise<YoutubeChannel> {
  const client = await publicClient();
  if (!client) throw new HttpError(400, "Reliez d'abord une de vos chaînes (ou renseignez la clé d'API YouTube dans les réglages du serveur) : il faut un accès à l'API YouTube pour lire les chaînes concurrentes.");
  const info = await findChannel(client, input);
  if (!info) throw new HttpError(404, "Aucune chaîne YouTube trouvée : collez son @pseudo (ex. @machaine) ou l'adresse de sa page.");
  const owned = await prisma.youtubeChannel.findFirst({ where: { kind: "OWNED", channelId: info.channelId } });
  if (owned) throw new HttpError(400, "C'est une de vos chaînes : elle est déjà suivie.");
  const channel = await prisma.youtubeChannel.upsert({
    where: { kind_channelId: { kind: "COMPETITOR", channelId: info.channelId } },
    create: { kind: "COMPETITOR", channelId: info.channelId, ...channelData(info), competitorOfId },
    update: { ...channelData(info), competitorOfId },
  });
  return channel;
}

// ─────────────────────────────────────────────────────────────
// Chiffres publics + vidéos
// ─────────────────────────────────────────────────────────────

async function syncPublic(channel: YoutubeChannel, client: YoutubeClient, now: Date): Promise<void> {
  const [info] = await fetchChannels(client, [channel.channelId]);
  if (!info) throw new HttpError(404, "YouTube ne trouve plus cette chaîne (supprimée ou masquée).");
  await prisma.youtubeChannel.update({ where: { id: channel.id }, data: channelData(info) });
  const day = pacificDay(now.getTime());
  await prisma.youtubeChannelSnapshot.upsert({
    where: { channelRef_day: { channelRef: channel.id, day } },
    create: { channelRef: channel.id, day, subscribers: info.subscriberCount, views: info.viewCount, videos: info.videoCount },
    update: { subscribers: info.subscriberCount, views: info.viewCount, videos: info.videoCount },
  });

  const known = await prisma.youtubeVideo.count({ where: { channelRef: channel.id } });
  const first = known === 0;
  const uploads = info.uploadsPlaylistId ? await listUploadIds(client, info.uploadsPlaylistId, first ? (channel.kind === "OWNED" ? 500 : 100) : 50) : [];

  // Vidéos dont on relit les chiffres : les dernières publiées + celles de moins de 8 jours + celles non relues depuis 24 h.
  const stale = await prisma.youtubeVideo.findMany({
    where: { channelRef: channel.id, OR: [{ statsAt: null }, { statsAt: { lt: new Date(now.getTime() - DAY) } }, { publishedAt: { gte: new Date(now.getTime() - (LAUNCH_DAYS + 1) * DAY) } }] },
    select: { videoId: true },
    take: 500,
  });
  const ids = [...new Set([...uploads, ...stale.map((v) => v.videoId)])];
  const videos = await fetchVideos(client, ids);
  const existing = new Map((await prisma.youtubeVideo.findMany({ where: { videoId: { in: videos.map((v) => v.videoId) } }, select: { id: true, videoId: true, format: true, analyticsAt: true } })).map((v) => [v.videoId, v]));

  for (const v of videos) {
    if (v.channelId && v.channelId !== channel.channelId) continue;
    const prev = existing.get(v.videoId);
    const data = {
      title: v.title,
      description: v.description,
      publishedAt: new Date(v.publishedAt),
      durationSec: v.durationSec,
      thumbnailUrl: v.thumbnailUrl,
      views: v.views,
      likes: v.likes,
      comments: v.comments,
      statsAt: now,
      defaultLanguage: v.defaultLanguage,
      // Pour une chaîne reliée, le format exact vient de YouTube Analytics : on ne l'écrase pas avec la déduction.
      ...(prev?.analyticsAt ? {} : { format: v.format }),
    };
    const row = prev
      ? await prisma.youtubeVideo.update({ where: { id: prev.id }, data })
      : await prisma.youtubeVideo.create({ data: { videoId: v.videoId, channelRef: channel.id, ...data, format: v.format } });

    const age = now.getTime() - row.publishedAt.getTime();
    if (!v.upcoming && age >= 0 && age < (LAUNCH_DAYS + 1) * DAY) {
      const last = await prisma.youtubeVideoSnapshot.findFirst({ where: { videoRef: row.id }, orderBy: { at: "desc" } });
      if (!last || now.getTime() - last.at.getTime() >= SNAPSHOT_MIN_GAP_MS) {
        await prisma.youtubeVideoSnapshot.create({ data: { videoRef: row.id, at: now, views: v.views, likes: v.likes, comments: v.comments } });
      }
    }
  }

  if (channel.kind === "COMPETITOR") await refreshCompetitorIdeas(channel, now);
}

/** Les vidéos d'un concurrent qui font ×3 ou plus par rapport à ses habitudes, publiées depuis moins de 90 jours : des sujets à étudier. */
async function refreshCompetitorIdeas(channel: YoutubeChannel, now: Date): Promise<void> {
  const videos = await prisma.youtubeVideo.findMany({ where: { channelRef: channel.id }, select: { id: true, videoId: true, title: true, format: true, views: true, publishedAt: true } });
  const scores = outlierScores(videos.map((v) => ({ id: v.id, format: v.format as "SHORT" | "VIDEO" | "LIVE", views: Number(v.views), publishedAt: v.publishedAt.toISOString() })), now.getTime());
  for (const v of videos) {
    const score = scores.get(v.id);
    const ageDays = (now.getTime() - v.publishedAt.getTime()) / DAY;
    if (!score || score < 3 || ageDays > 90) continue;
    const ideaScore = competitorIdeaScore(score, ageDays);
    await upsertIdea({
      dedupKey: `competitor:${v.videoId}`,
      source: "COMPETITOR",
      title: v.title,
      detail: `${channelLabel(channel)} · ×${String(score).replace(".", ",")} par rapport à ses vidéos habituelles · ${Number(v.views).toLocaleString("fr-FR")} vues`,
      url: `https://www.youtube.com/watch?v=${v.videoId}`,
      score: ideaScore,
      channelRef: channel.competitorOfId,
    });
  }
}

/** Crée l'idée, ou met à jour son score tant qu'elle n'a pas été traitée (une idée écartée ne revient jamais). */
async function upsertIdea(i: { dedupKey: string; source: string; title: string; detail: string; url: string | null; score: number; channelRef: string | null }): Promise<void> {
  const existing = await prisma.youtubeIdea.findUnique({ where: { dedupKey: i.dedupKey } });
  if (!existing) await prisma.youtubeIdea.create({ data: i });
  else if (existing.status === "NEW") await prisma.youtubeIdea.update({ where: { id: existing.id }, data: { score: i.score, detail: i.detail } });
}

// ─────────────────────────────────────────────────────────────
// Statistiques détaillées (chaîne reliée)
// ─────────────────────────────────────────────────────────────

const num = (v: string | number | undefined) => Number(v ?? 0) || 0;

async function syncAnalytics(channel: YoutubeChannel, client: YoutubeClient, now: Date): Promise<void> {
  const today = pacificDay(now.getTime());
  const hasHistory = (await prisma.youtubeChannelDay.count({ where: { channelRef: channel.id } })) > 0;
  const startDate = addDays(today, -(hasHistory ? REFRESH_DAYS : BACKFILL_DAYS));

  const totals = tableObjects(
    await analyticsQuery(client, { startDate, endDate: today, dimensions: "day", metrics: "views,estimatedMinutesWatched,subscribersGained,subscribersLost,likes,comments,shares", sort: "day" }),
  );
  // Répartition Shorts / vidéos longues / lives : si YouTube refuse cette combinaison, on garde les totaux.
  const byType = await analyticsQuery(client, { startDate, endDate: today, dimensions: "day,creatorContentType", metrics: "views,estimatedMinutesWatched,subscribersGained,subscribersLost", sort: "day" })
    .then(tableObjects)
    .catch((err) => {
      console.error("[youtube] répartition par format indisponible :", (err as Error).message);
      return [];
    });

  const rows = [
    ...totals.map((r) => ({ day: String(r.day), contentType: "ALL", views: num(r.views), minutesWatched: num(r.estimatedMinutesWatched), subscribersGained: num(r.subscribersGained), subscribersLost: num(r.subscribersLost), likes: num(r.likes), comments: num(r.comments), shares: num(r.shares) })),
    ...byType.map((r) => ({ day: String(r.day), contentType: normalizeContentType(r.creatorContentType), views: num(r.views), minutesWatched: num(r.estimatedMinutesWatched), subscribersGained: num(r.subscribersGained), subscribersLost: num(r.subscribersLost), likes: 0, comments: 0, shares: 0 })),
  ].map((r) => ({ ...r, channelRef: channel.id }));

  if (rows.length) {
    const days = [...new Set(rows.map((r) => r.day))];
    await prisma.$transaction([prisma.youtubeChannelDay.deleteMany({ where: { channelRef: channel.id, day: { in: days } } }), prisma.youtubeChannelDay.createMany({ data: rows })]);
  }

  // Cumul de chaque vidéo depuis sa publication (les 200 plus vues : limite de l'API pour la dimension « video »).
  const since = channel.publishedAt ? pacificDay(channel.publishedAt.getTime()) : "2005-04-23";
  const perVideo = tableObjects(
    await analyticsQuery(client, { startDate: since, endDate: today, dimensions: "video", metrics: "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,shares", sort: "-views", maxResults: 200 }),
  );
  const formats = await analyticsQuery(client, { startDate: since, endDate: today, dimensions: "video,creatorContentType", metrics: "views", sort: "-views", maxResults: 200 })
    .then(tableObjects)
    .catch(() => []);
  const formatOf = new Map(formats.map((r) => [String(r.video), normalizeContentType(r.creatorContentType)]));
  for (const r of perVideo) {
    const type = formatOf.get(String(r.video));
    const format = type === "SHORTS" ? "SHORT" : type === "LIVE_STREAM" ? "LIVE" : type === "VIDEO_ON_DEMAND" ? "VIDEO" : undefined;
    await prisma.youtubeVideo.updateMany({
      where: { videoId: String(r.video), channelRef: channel.id },
      data: { minutesWatched: num(r.estimatedMinutesWatched), avgViewDurationSec: num(r.averageViewDuration), avgViewPercent: num(r.averageViewPercentage), subscribersGained: num(r.subscribersGained), shares: num(r.shares), analyticsAt: now, ...(format ? { format } : {}) },
    });
  }

  await refreshOwnedIdeas(channel, client, today);
  await prisma.youtubeChannel.update({ where: { id: channel.id }, data: { lastAnalyticsAt: now } });
}

/** Idées tirées de TA chaîne : recherches YouTube qui t'amènent déjà des vues, questions des commentaires qui plaisent. */
async function refreshOwnedIdeas(channel: YoutubeChannel, client: YoutubeClient, today: string): Promise<void> {
  const terms = await analyticsQuery(client, { startDate: addDays(today, -27), endDate: today, dimensions: "insightTrafficSourceDetail", filters: "insightTrafficSourceType==YT_SEARCH", metrics: "views", sort: "-views", maxResults: 25 })
    .then(tableObjects)
    .catch(() => []);
  const max = Math.max(0, ...terms.map((t) => num(t.views)));
  for (const t of terms) {
    const term = String(t.insightTrafficSourceDetail ?? "").trim();
    if (!term || num(t.views) < 5) continue;
    await upsertIdea({
      dedupKey: `search:${channel.id}:${term.toLowerCase()}`,
      source: "SEARCH",
      title: `Une vidéo dédiée à « ${term} »`,
      detail: `Cette recherche YouTube vous a amené ${num(t.views).toLocaleString("fr-FR")} vues en 28 jours sans vidéo pensée pour elle : un titre qui la reprend mot pour mot peut capter plus de monde.`,
      url: `https://www.youtube.com/results?search_query=${encodeURIComponent(term)}`,
      score: searchIdeaScore(num(t.views), max),
      channelRef: channel.id,
    });
  }

  const comments = await fetchRecentComments(client, channel.channelId, 200).catch(() => []);
  for (const c of comments) {
    if (c.authorChannelId === channel.channelId || c.likes < 2 || !isQuestion(c.text)) continue;
    await upsertIdea({
      dedupKey: `comment:${c.id}`,
      source: "COMMENT",
      title: c.text.length > 140 ? `${c.text.slice(0, 139)}…` : c.text,
      detail: `Question de ${c.author} (${c.likes} j'aime) : si plusieurs personnes la partagent, elle mérite une vidéo.`,
      url: `https://www.youtube.com/watch?v=${c.videoId}&lc=${c.id}`,
      score: Math.min(90, 30 + c.likes * 5),
      channelRef: channel.id,
    });
  }
}

// ─────────────────────────────────────────────────────────────
// Impressions et taux de clic (Reporting API)
// ─────────────────────────────────────────────────────────────

async function syncReach(channel: YoutubeChannel, client: YoutubeClient, now: Date): Promise<void> {
  const jobId = channel.reportingJobId ?? (await ensureReachJob(client));
  if (jobId !== channel.reportingJobId) await prisma.youtubeChannel.update({ where: { id: channel.id }, data: { reportingJobId: jobId } });

  // On relit les rapports créés depuis le dernier passage (moins 1 jour : un rapport « de rattrapage » peut corriger un jour passé).
  const createdAfter = channel.lastReachAt ? new Date(channel.lastReachAt.getTime() - DAY).toISOString() : undefined;
  const reports = (await listReports(client, jobId, createdAfter)).sort((a, b) => a.createTime.localeCompare(b.createTime));
  for (const report of reports) {
    const rows = parseReachCsv(await downloadReport(client, report.downloadUrl));
    if (!rows.length) continue;
    const days = [...new Set(rows.map((r) => r.day))];
    await prisma.$transaction([
      prisma.youtubeReachDay.deleteMany({ where: { channelRef: channel.id, day: { in: days } } }),
      prisma.youtubeReachDay.createMany({ data: rows.map((r) => ({ channelRef: channel.id, videoId: r.videoId, day: r.day, impressions: r.impressions, ctr: r.ctr })) }),
    ]);
  }
  await prisma.youtubeChannel.update({ where: { id: channel.id }, data: { lastReachAt: now } });
}

// ─────────────────────────────────────────────────────────────
// Point d'entrée
// ─────────────────────────────────────────────────────────────

export interface YtSyncResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

export async function syncChannel(id: string, o: { force?: boolean; now?: Date } = {}): Promise<YtSyncResult> {
  const now = o.now ?? new Date();
  // Verrou souple : deux synchros simultanées de la même chaîne (worker + bouton) se marcheraient dessus.
  const lease = await prisma.youtubeChannel.updateMany({
    where: { id, isDemo: false, OR: [{ syncLeaseUntil: null }, { syncLeaseUntil: { lt: now } }] },
    data: { syncLeaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  if (!lease.count) return { ok: true, skipped: true };
  const channel = await prisma.youtubeChannel.findUniqueOrThrow({ where: { id } });

  try {
    const client = channel.kind === "OWNED" ? ownedClientFor(channel) : await publicClient();
    if (!client) throw new HttpError(400, "Aucun accès à l'API YouTube : reliez une de vos chaînes ou renseignez la clé d'API YouTube dans les réglages du serveur.");
    await syncPublic(channel, client, now);
    if (channel.kind === "OWNED") {
      if (o.force || !channel.lastAnalyticsAt || now.getTime() - channel.lastAnalyticsAt.getTime() >= ANALYTICS_EVERY_MS) await syncAnalytics(channel, client, now);
      if (o.force || !channel.lastReachAt || now.getTime() - channel.lastReachAt.getTime() >= REACH_EVERY_MS) {
        // Les impressions ne doivent pas bloquer le reste : la Reporting API peut ne pas être activée.
        await syncReach(channel, client, now).catch(async (err) => {
          await prisma.youtubeChannel.update({ where: { id }, data: { lastError: `Impressions : ${(err as Error).message}` } });
        });
      }
    }
    await prisma.youtubeChannel.update({ where: { id }, data: { lastSyncAt: now, status: "ACTIVE", failCount: 0, syncLeaseUntil: null, ...(channel.lastError?.startsWith("Impressions") ? {} : { lastError: null }) } });
    return { ok: true };
  } catch (err) {
    const message = (err as Error).message;
    const reauth = err instanceof YoutubeAuthError && channel.kind === "OWNED";
    await prisma.youtubeChannel.update({ where: { id }, data: { status: reauth ? "NEEDS_REAUTH" : "ERROR", lastError: message, failCount: { increment: 1 }, syncLeaseUntil: null, lastSyncAt: now } });
    return { ok: false, error: message };
  }
}

/** Chaînes à synchroniser maintenant : toutes les heures, avec un recul progressif après des échecs (1 h, 2 h, 4 h… plafonné à 12 h). */
export async function listDueChannels(now = new Date()): Promise<Pick<YoutubeChannel, "id" | "title" | "handle">[]> {
  const channels = await prisma.youtubeChannel.findMany({ where: { isDemo: false, status: { not: "NEEDS_REAUTH" } }, select: { id: true, title: true, handle: true, lastSyncAt: true, failCount: true } });
  return channels.filter((c) => !c.lastSyncAt || now.getTime() - c.lastSyncAt.getTime() >= Math.min(12 * HOUR, SYNC_EVERY_MS * 2 ** Math.min(4, c.failCount)) - 60_000);
}

/** Les relevés horaires ne servent qu'à la courbe de lancement : au-delà de 60 jours, on ne garde qu'un relevé par jour. */
export async function pruneVideoSnapshots(now = new Date()): Promise<number> {
  const old = await prisma.youtubeVideoSnapshot.findMany({ where: { at: { lt: new Date(now.getTime() - 60 * DAY) } }, select: { id: true, videoRef: true, at: true }, orderBy: { at: "asc" } });
  const keep = new Set<string>();
  const seen = new Set<string>();
  for (const s of old) {
    const k = `${s.videoRef}:${s.at.toISOString().slice(0, 10)}`;
    if (!seen.has(k)) {
      seen.add(k);
      keep.add(s.id);
    }
  }
  const drop = old.filter((s) => !keep.has(s.id)).map((s) => s.id);
  if (drop.length) await prisma.youtubeVideoSnapshot.deleteMany({ where: { id: { in: drop } } });
  return drop.length;
}
