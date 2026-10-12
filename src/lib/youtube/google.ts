import { OAuth2Client } from "google-auth-library";
import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";
import { guessFormat, parseIsoDuration, type VideoFormat } from "@/lib/youtube/core";

/**
 * Client Google pour YouTube — côté serveur uniquement.
 *  - YouTube Data API v3 : chiffres publics (chaînes, vidéos, commentaires) ; sert aussi pour les concurrents.
 *  - YouTube Analytics API v2 : statistiques détaillées d'une chaîne reliée (heures, abonnés gagnés, rétention, sources…).
 *  - YouTube Reporting API v1 : impressions de la miniature et taux de clic (rapports quotidiens « channel_reach_basic_a1 »).
 * Chaque chaîne reliée a son propre refresh token (une connexion Google = une chaîne, y compris les comptes de marque).
 */

export const YT_READ_SCOPES = ["https://www.googleapis.com/auth/youtube.readonly", "https://www.googleapis.com/auth/yt-analytics.readonly"];
/** Nécessaire uniquement pour PUBLIER des titres / descriptions traduits ; demandé à part, quand on en a besoin. */
export const YT_WRITE_SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";
export const YT_OAUTH_COOKIE = "mc_yt_oauth";

const DATA = "https://www.googleapis.com/youtube/v3";
const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";
const REPORTING = "https://youtubereporting.googleapis.com/v1";
const TIMEOUT_MS = 30_000;
export const REACH_REPORT_TYPE = "channel_reach_basic_a1";

export function createYoutubeOAuthClient(): OAuth2Client {
  const env = getEnv();
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET manquants dans .env (voir docs/YOUTUBE.md).");
  }
  return new OAuth2Client({ clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: `${env.APP_URL}/api/oauth/youtube/callback` });
}

export class YoutubeAuthError extends HttpError {
  constructor(message: string) {
    super(502, message);
    this.name = "YoutubeAuthError";
  }
}

/** La réponse de Google, en français, avec la marche à suivre. Jamais de jeton ni de réponse brute. */
export function explainYoutubeError(err: unknown): HttpError {
  const e = err as { code?: number | string; status?: number; message?: string; response?: { status?: number; data?: { error?: { message?: string; status?: string; errors?: { reason?: string }[] } | string; error_description?: string } } };
  const status = Number(e?.response?.status ?? e?.status ?? e?.code);
  const data = e?.response?.data;
  const detail = typeof data === "object" && data ? data.error : undefined;
  const reason = typeof detail === "object" && detail ? `${detail.errors?.[0]?.reason ?? ""} ${detail.status ?? ""} ${detail.message ?? ""}` : `${detail ?? ""}`;
  const text = `${e?.message ?? ""} ${reason}`;

  if (/invalid_grant|token has been expired or revoked|invalid_client|unauthorized_client/i.test(text) || status === 401) {
    return new YoutubeAuthError("Google refuse l'accès à cette chaîne (autorisation retirée ou expirée). Reconnecte la chaîne depuis la page YouTube.");
  }
  if (status === 403 && /accessnotconfigured|service_disabled|has not been used|is disabled/i.test(text)) {
    const api = /analytics/i.test(text) ? "YouTube Analytics API" : /reporting/i.test(text) ? "YouTube Reporting API" : "YouTube Data API v3";
    return new HttpError(502, `L'API « ${api} » n'est pas activée dans le projet Google Cloud : APIs et services → Bibliothèque → ${api} → Activer.`);
  }
  if (status === 403 && /quota/i.test(text)) return new HttpError(429, "Le quota quotidien de l'API YouTube est atteint : les chiffres reviendront demain (minuit, heure du Pacifique).");
  if (status === 403 && /insufficient|scope|permission/i.test(text)) return new HttpError(403, "Cette chaîne n'a pas donné l'autorisation nécessaire : reconnecte-la et coche toutes les cases sur l'écran Google.");
  if (status === 429 || /ratelimit/i.test(text)) return new HttpError(429, "Google limite le nombre de requêtes : réessaie dans une minute.");
  if (status === 404) return new HttpError(404, "YouTube ne trouve pas cet élément (supprimé ou privé ?).");
  if (status === 400) return new HttpError(502, `YouTube a refusé la requête${typeof detail === "object" && detail?.message ? ` : ${detail.message}` : "."}`);
  if (!Number.isFinite(status) && /enotfound|etimedout|econnrefused|econnreset|network|timeout|socket/i.test(`${e?.code ?? ""} ${text}`)) {
    return new HttpError(502, "Google est injoignable depuis le serveur (réseau coupé ou délai dépassé).");
  }
  return new HttpError(502, `YouTube a répondu une erreur${Number.isFinite(status) ? ` (HTTP ${status})` : ""}.`);
}

export type YtTransport = (method: "GET" | "POST" | "PUT", url: string, body?: unknown, responseType?: "json" | "text") => Promise<unknown>;

export interface YoutubeClient {
  request<T>(method: "GET" | "POST" | "PUT", url: string, body?: unknown): Promise<T>;
  text(url: string): Promise<string>;
}

/** Client lié au refresh token d'une chaîne. `transport` n'est fourni que par les tests. */
export function createYoutubeClient(refreshToken: string, transport?: YtTransport): YoutubeClient {
  const send: YtTransport =
    transport ??
    (() => {
      const auth = createYoutubeOAuthClient();
      auth.setCredentials({ refresh_token: refreshToken });
      return async (method, url, body, responseType = "json") => (await auth.request({ url, method, data: body, timeout: TIMEOUT_MS, responseType })).data;
    })();
  const wrap = async <T>(p: Promise<unknown>): Promise<T> => {
    try {
      return (await p) as T;
    } catch (err) {
      console.error("[youtube]", (err as Error)?.message ?? err); // le détail technique reste dans les logs serveur
      throw explainYoutubeError(err);
    }
  };
  return {
    request: <T>(method: "GET" | "POST" | "PUT", url: string, body?: unknown) => wrap<T>(send(method, url, body)),
    text: (url: string) => wrap<string>(send("GET", url, undefined, "text")),
  };
}

/** Client en lecture publique avec une simple clé d'API (chaînes concurrentes) : pas de jeton, pas de données privées. */
export function createApiKeyClient(apiKey: string): YoutubeClient {
  return createYoutubeClient("", async (method, url, body, responseType = "json") => {
    const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}key=${encodeURIComponent(apiKey)}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = responseType === "text" ? await res.text() : await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { response: { status: res.status, data } });
    return data;
  });
}

const qs = (params: Record<string, string | number | undefined>) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

// ─────────────────────────────────────────────────────────────
// Data API — chaînes et vidéos (chiffres publics)
// ─────────────────────────────────────────────────────────────

export interface ChannelInfo {
  channelId: string;
  title: string;
  handle: string | null;
  thumbnailUrl: string | null;
  country: string | null;
  publishedAt: string | null;
  uploadsPlaylistId: string | null;
  subscriberCount: number;
  viewCount: bigint;
  videoCount: number;
}

interface ApiChannel {
  id: string;
  snippet?: { title?: string; customUrl?: string; publishedAt?: string; country?: string; thumbnails?: Record<string, { url?: string }> };
  statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
}

const thumb = (t: Record<string, { url?: string }> | undefined) => t?.medium?.url ?? t?.high?.url ?? t?.default?.url ?? null;

function toChannelInfo(c: ApiChannel): ChannelInfo {
  const handle = c.snippet?.customUrl ?? null;
  return {
    channelId: c.id,
    title: c.snippet?.title ?? c.id,
    handle: handle ? (handle.startsWith("@") ? handle : `@${handle}`) : null,
    thumbnailUrl: thumb(c.snippet?.thumbnails),
    country: c.snippet?.country ?? null,
    publishedAt: c.snippet?.publishedAt ?? null,
    uploadsPlaylistId: c.contentDetails?.relatedPlaylists?.uploads ?? null,
    subscriberCount: Number(c.statistics?.subscriberCount ?? 0),
    viewCount: BigInt(c.statistics?.viewCount ?? 0),
    videoCount: Number(c.statistics?.videoCount ?? 0),
  };
}

const CHANNEL_PARTS = "snippet,statistics,contentDetails";

/** La chaîne rattachée à ce jeton (celle choisie sur l'écran Google). */
export async function fetchMyChannel(client: YoutubeClient): Promise<ChannelInfo> {
  const res = await client.request<{ items?: ApiChannel[] }>("GET", `${DATA}/channels?${qs({ part: CHANNEL_PARTS, mine: "true" })}`);
  const c = res.items?.[0];
  if (!c) throw new HttpError(400, "Ce compte Google n'a pas de chaîne YouTube. Sur l'écran Google, choisis le compte (ou le compte de marque) qui possède la chaîne.");
  return toChannelInfo(c);
}

export async function fetchChannels(client: YoutubeClient, ids: string[]): Promise<ChannelInfo[]> {
  const out: ChannelInfo[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const res = await client.request<{ items?: ApiChannel[] }>("GET", `${DATA}/channels?${qs({ part: CHANNEL_PARTS, id: ids.slice(i, i + 50).join(","), maxResults: 50 })}`);
    out.push(...(res.items ?? []).map(toChannelInfo));
  }
  return out;
}

/**
 * Retrouve une chaîne d'après ce que l'utilisateur colle : « @pseudo », l'adresse de la chaîne (/@pseudo, /channel/UC…)
 * ou l'identifiant UC…. 1 unité de quota (pas de recherche à 100 unités).
 */
export function parseChannelRef(input: string): { id: string } | { handle: string } | null {
  const t = input.trim();
  const uc = /(UC[\w-]{22})/.exec(t);
  if (uc) return { id: uc[1] };
  const h = /(?:youtube\.com\/)?@([\w.-]{3,30})/i.exec(t) ?? /^([\w.-]{3,30})$/.exec(t);
  return h ? { handle: `@${h[1]}` } : null;
}

export async function findChannel(client: YoutubeClient, input: string): Promise<ChannelInfo | null> {
  const ref = parseChannelRef(input);
  if (!ref) return null;
  const params = "id" in ref ? { id: ref.id } : { forHandle: ref.handle };
  const res = await client.request<{ items?: ApiChannel[] }>("GET", `${DATA}/channels?${qs({ part: CHANNEL_PARTS, ...params })}`);
  return res.items?.[0] ? toChannelInfo(res.items[0]) : null;
}

/** Identifiants des vidéos les plus récentes de la chaîne (liste « uploads », 50 par page, du plus récent au plus ancien). */
export async function listUploadIds(client: YoutubeClient, playlistId: string, max = 50): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const res = await client.request<{ items?: { contentDetails?: { videoId?: string } }[]; nextPageToken?: string }>(
      "GET",
      `${DATA}/playlistItems?${qs({ part: "contentDetails", playlistId, maxResults: 50, pageToken })}`,
    );
    for (const it of res.items ?? []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    pageToken = res.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

export interface VideoInfo {
  videoId: string;
  channelId: string;
  title: string;
  description: string;
  publishedAt: string;
  durationSec: number;
  format: VideoFormat;
  thumbnailUrl: string | null;
  views: bigint;
  likes: number;
  comments: number;
  defaultLanguage: string | null;
  localizations: Record<string, { title?: string; description?: string }> | null;
  /** Vidéo programmée / live à venir : pas encore de vues. */
  upcoming: boolean;
}

interface ApiVideo {
  id: string;
  snippet?: { channelId?: string; title?: string; description?: string; publishedAt?: string; thumbnails?: Record<string, { url?: string }>; liveBroadcastContent?: string; defaultLanguage?: string };
  contentDetails?: { duration?: string };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
  liveStreamingDetails?: unknown;
  localizations?: Record<string, { title?: string; description?: string }>;
  status?: { privacyStatus?: string };
}

export async function fetchVideos(client: YoutubeClient, ids: string[], withLocalizations = false): Promise<VideoInfo[]> {
  const out: VideoInfo[] = [];
  const part = `snippet,contentDetails,statistics,liveStreamingDetails${withLocalizations ? ",localizations" : ""}`;
  for (let i = 0; i < ids.length; i += 50) {
    const res = await client.request<{ items?: ApiVideo[] }>("GET", `${DATA}/videos?${qs({ part, id: ids.slice(i, i + 50).join(","), maxResults: 50 })}`);
    for (const v of res.items ?? []) {
      const durationSec = parseIsoDuration(v.contentDetails?.duration);
      out.push({
        videoId: v.id,
        channelId: v.snippet?.channelId ?? "",
        title: v.snippet?.title ?? v.id,
        description: (v.snippet?.description ?? "").slice(0, 5000),
        publishedAt: v.snippet?.publishedAt ?? new Date().toISOString(),
        durationSec,
        format: guessFormat({ durationSec, isLive: Boolean(v.liveStreamingDetails) }),
        thumbnailUrl: thumb(v.snippet?.thumbnails),
        views: BigInt(v.statistics?.viewCount ?? 0),
        likes: Number(v.statistics?.likeCount ?? 0),
        comments: Number(v.statistics?.commentCount ?? 0),
        defaultLanguage: v.snippet?.defaultLanguage ?? null,
        localizations: v.localizations ?? null,
        upcoming: v.snippet?.liveBroadcastContent === "upcoming",
      });
    }
  }
  return out;
}

/**
 * Publie des titres / descriptions traduits (les spectateurs les voient dans leur langue). Il faut renvoyer le snippet
 * complet (titre, catégorie…) : on relit la vidéo juste avant pour ne rien écraser.
 */
export async function updateLocalizations(client: YoutubeClient, videoId: string, defaultLanguage: string, localizations: Record<string, { title: string; description: string }>): Promise<void> {
  const res = await client.request<{ items?: (ApiVideo & { snippet?: Record<string, unknown> })[] }>("GET", `${DATA}/videos?${qs({ part: "snippet,localizations", id: videoId })}`);
  const current = res.items?.[0];
  if (!current?.snippet) throw new HttpError(404, "YouTube ne trouve pas cette vidéo.");
  const { title, description, categoryId, tags } = current.snippet as { title?: string; description?: string; categoryId?: string; tags?: string[] };
  await client.request("PUT", `${DATA}/videos?part=snippet,localizations`, {
    id: videoId,
    snippet: { title, description, categoryId, tags, defaultLanguage: (current.snippet as { defaultLanguage?: string }).defaultLanguage ?? defaultLanguage },
    localizations: { ...(current.localizations ?? {}), ...localizations },
  });
}

export interface CommentInfo {
  id: string;
  videoId: string;
  author: string;
  authorChannelId: string | null;
  text: string;
  likes: number;
  replies: number;
  publishedAt: string;
}

/** Derniers commentaires de toute la chaîne (1 unité par page de 100). */
export async function fetchRecentComments(client: YoutubeClient, channelId: string, max = 200): Promise<CommentInfo[]> {
  const out: CommentInfo[] = [];
  let pageToken: string | undefined;
  do {
    const res = await client.request<{
      items?: { id: string; snippet?: { videoId?: string; totalReplyCount?: number; topLevelComment?: { snippet?: { authorDisplayName?: string; authorChannelId?: { value?: string }; textOriginal?: string; likeCount?: number; publishedAt?: string } } } }[];
      nextPageToken?: string;
    }>("GET", `${DATA}/commentThreads?${qs({ part: "snippet", allThreadsRelatedToChannelId: channelId, maxResults: 100, order: "time", textFormat: "plainText", pageToken })}`);
    for (const t of res.items ?? []) {
      const s = t.snippet?.topLevelComment?.snippet;
      out.push({
        id: t.id,
        videoId: t.snippet?.videoId ?? "",
        author: s?.authorDisplayName ?? "",
        authorChannelId: s?.authorChannelId?.value ?? null,
        text: (s?.textOriginal ?? "").slice(0, 2000),
        likes: s?.likeCount ?? 0,
        replies: t.snippet?.totalReplyCount ?? 0,
        publishedAt: s?.publishedAt ?? "",
      });
    }
    pageToken = res.nextPageToken;
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

// ─────────────────────────────────────────────────────────────
// Analytics API — statistiques détaillées (chaîne reliée)
// ─────────────────────────────────────────────────────────────

export interface AnalyticsTable {
  headers: string[];
  rows: (string | number)[][];
}

export async function analyticsQuery(
  client: YoutubeClient,
  q: { startDate: string; endDate: string; metrics: string; dimensions?: string; filters?: string; sort?: string; maxResults?: number },
): Promise<AnalyticsTable> {
  const res = await client.request<{ columnHeaders?: { name: string }[]; rows?: (string | number)[][] }>("GET", `${ANALYTICS}?${qs({ ids: "channel==MINE", ...q })}`);
  return { headers: (res.columnHeaders ?? []).map((h) => h.name), rows: res.rows ?? [] };
}

/** Lignes d'un tableau Analytics → objets { colonne: valeur }. */
export function tableObjects(t: AnalyticsTable): Record<string, string | number>[] {
  return t.rows.map((r) => Object.fromEntries(t.headers.map((h, i) => [h, r[i]])));
}

// ─────────────────────────────────────────────────────────────
// Reporting API — impressions et taux de clic
// ─────────────────────────────────────────────────────────────

/** Tâche de rapport « impressions » de la chaîne : réutilise celle qui existe, sinon la crée (Google produit alors 30 jours d'historique). */
export async function ensureReachJob(client: YoutubeClient): Promise<string> {
  const res = await client.request<{ jobs?: { id: string; reportTypeId: string }[] }>("GET", `${REPORTING}/jobs`);
  const existing = res.jobs?.find((j) => j.reportTypeId === REACH_REPORT_TYPE);
  if (existing) return existing.id;
  const job = await client.request<{ id: string }>("POST", `${REPORTING}/jobs`, { reportTypeId: REACH_REPORT_TYPE, name: "Mission Control — impressions" });
  return job.id;
}

export interface ReportFile {
  id: string;
  startTime: string;
  createTime: string;
  downloadUrl: string;
}

export async function listReports(client: YoutubeClient, jobId: string, createdAfter?: string): Promise<ReportFile[]> {
  const out: ReportFile[] = [];
  let pageToken: string | undefined;
  do {
    const res = await client.request<{ reports?: ReportFile[]; nextPageToken?: string }>("GET", `${REPORTING}/jobs/${jobId}/reports?${qs({ createdAfter, pageToken })}`);
    out.push(...(res.reports ?? []));
    pageToken = res.nextPageToken;
  } while (pageToken);
  return out;
}

export const downloadReport = (client: YoutubeClient, url: string) => client.text(url);
