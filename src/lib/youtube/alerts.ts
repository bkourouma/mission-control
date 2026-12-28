import type { AlertSettings } from "@/generated/prisma/client";
import type { PendingAlert } from "@/lib/alerts/rules";
import { isDigestDue, isoWeekKey } from "@/lib/alerts/rules";
import { prisma } from "@/lib/db";
import {
  addDays,
  diagnoseVideo,
  formatBig,
  formatHours,
  formatRatio,
  LAUNCH_CHECKPOINTS,
  launchBaseline,
  launchVerdict,
  netSubscribers,
  pctChange,
  sumTotals,
  viewsAtAge,
  type LaunchSubject,
  type LaunchVerdict,
  type VideoFormat,
} from "@/lib/youtube/core";

/**
 * Alertes WhatsApp YouTube (intégrées au moteur d'alertes : heures calmes, regroupement et dédoublonnage communs).
 *  - lancement d'une de TES vidéos, à 1 h (seulement si elle décolle), 6 h, 24 h et 48 h, comparée à tes 10 vidéos précédentes ;
 *  - vidéo d'un concurrent qui fait ×3 à 24 h ou 48 h : un sujet à étudier vite ;
 *  - le point YouTube du lundi, à l'heure du résumé du matin.
 */

const HOUR = 3_600_000;
/** Un repère reste « signalable » 6 h (une alerte retardée par les heures calmes garde son sens). */
const CHECKPOINT_WINDOW_H = 6;

const link = (appUrl: string, path: string) => `${appUrl.replace(/\/+$/, "")}${path}`;

const OWNED_TIPS: Partial<Record<LaunchVerdict, string>> = {
  rocket: "Profitez de la vague : épinglez un commentaire avec une question, répondez vite aux premiers commentaires et partagez-la (communauté, WhatsApp, LinkedIn).",
  above: "Bon départ : répondez aux commentaires pour entretenir l'élan.",
  below: "Départ timide : vérifiez le taux de clic dans YouTube Studio et lancez « Tester et comparer » avec une autre miniature ou un autre titre.",
  stalled: "La vidéo cale : changez la miniature et le titre maintenant (les premières 48 h comptent le plus), puis partagez-la à votre communauté.",
};

export function launchAlertText(o: { kind: "OWNED" | "COMPETITOR"; channel: string; title: string; videoId: string; hours: number; views: number; baseline: number; verdict: LaunchVerdict; ratio: number; appUrl: string }): string {
  const head = o.kind === "OWNED"
    ? o.verdict === "rocket" || o.verdict === "above"
      ? `🚀 « ${o.title} » décolle : ${formatBig(o.views)} vues en ${o.hours} h (${formatRatio(o.ratio)} votre normale de ${formatBig(Math.round(o.baseline))})`
      : `📉 « ${o.title} » cale : ${formatBig(o.views)} vues en ${o.hours} h (${formatRatio(o.ratio)} votre normale de ${formatBig(Math.round(o.baseline))})`
    : `👀 ${o.channel} : « ${o.title} » explose — ${formatBig(o.views)} vues en ${o.hours} h (${formatRatio(o.ratio)} sa normale)`;
  const tip = o.kind === "OWNED" ? OWNED_TIPS[o.verdict] : "Sujet à étudier : il est ajouté à votre réserve d'idées.";
  return [head, tip, link(o.appUrl, `/youtube/videos/${o.videoId}`)].filter(Boolean).join("\n");
}

/** Faut-il signaler ce repère ? Les tiennes : tout sauf « dans la normale » (et à 1 h, seulement un décollage). Les concurrents : un vrai succès, à 24 h ou 48 h. */
export function shouldAlert(kind: "OWNED" | "COMPETITOR", hours: number, verdict: LaunchVerdict): boolean {
  if (kind === "COMPETITOR") return hours >= 24 && verdict === "rocket";
  if (verdict === "normal") return false;
  if (hours === 1) return verdict === "rocket";
  return true;
}

async function launchAlerts(now: Date, since: Date, appUrl: string): Promise<PendingAlert[]> {
  const recent = await prisma.youtubeVideo.findMany({
    where: { publishedAt: { gte: new Date(now.getTime() - (48 + CHECKPOINT_WINDOW_H) * HOUR), lte: now }, channel: { isDemo: false } },
    include: { channel: { select: { id: true, kind: true, title: true, handle: true } }, snapshots: { select: { at: true, views: true }, orderBy: { at: "asc" } } },
  });
  const out: PendingAlert[] = [];
  for (const v of recent) {
    const ageH = (now.getTime() - v.publishedAt.getTime()) / HOUR;
    const checkpoint = LAUNCH_CHECKPOINTS.find((h) => ageH >= h && ageH < h + CHECKPOINT_WINDOW_H);
    // Le repère doit tomber APRÈS l'activation des alertes : pas de rattrapage d'anciennes situations.
    if (!checkpoint || v.publishedAt.getTime() + checkpoint * HOUR < since.getTime()) continue;
    const subject: LaunchSubject = { publishedAt: v.publishedAt.toISOString(), snapshots: v.snapshots.map((s) => ({ at: s.at.toISOString(), views: Number(s.views) })) };
    const views = viewsAtAge(subject.snapshots, subject.publishedAt, checkpoint);
    if (views === null) continue;

    const peers = await prisma.youtubeVideo.findMany({
      where: { channelRef: v.channelRef, format: v.format, publishedAt: { lt: v.publishedAt }, snapshots: { some: {} } },
      include: { snapshots: { select: { at: true, views: true }, orderBy: { at: "asc" } } },
      orderBy: { publishedAt: "desc" },
      take: 10,
    });
    const baseline = launchBaseline(peers.map((p) => ({ publishedAt: p.publishedAt.toISOString(), snapshots: p.snapshots.map((s) => ({ at: s.at.toISOString(), views: Number(s.views) })) })), checkpoint).views;
    const verdict = launchVerdict(views, baseline);
    if (!verdict || baseline === null || !shouldAlert(v.channel.kind, checkpoint, verdict.verdict)) continue;
    out.push({
      key: `youtube-launch:${v.videoId}:${checkpoint}`,
      kind: "youtube",
      text: launchAlertText({ kind: v.channel.kind, channel: v.channel.handle ?? v.channel.title, title: v.title, videoId: v.videoId, hours: checkpoint, views, baseline, verdict: verdict.verdict, ratio: verdict.ratio, appUrl }),
    });
  }
  return out;
}

// ── Point du lundi ───────────────────────────────────────────

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatBig(Math.abs(n))}`;
const evo = (cur: number, prev: number) => {
  const p = pctChange(cur, prev);
  return p === null ? "" : ` (${p >= 0 ? "+" : "−"}${Math.abs(p)} %)`;
};

export async function weeklyReport(now: Date, appUrl: string): Promise<string | null> {
  const channels = await prisma.youtubeChannel.findMany({ where: { kind: "OWNED", isDemo: false } });
  if (!channels.length) return null;
  const sections: string[] = [];
  for (const c of channels) {
    const days = await prisma.youtubeChannelDay.findMany({ where: { channelRef: c.id, contentType: "ALL" }, orderBy: { day: "desc" }, take: 21 });
    if (!days.length) continue;
    const last = days[0].day;
    const cur = sumTotals(days, addDays(last, -6), last);
    const prev = sumTotals(days, addDays(last, -13), addDays(last, -7));

    const videos = await prisma.youtubeVideo.findMany({ where: { channelRef: c.id, publishedAt: { gte: new Date(now.getTime() - 28 * 86_400_000) } }, orderBy: { views: "desc" }, take: 5 });
    const best = videos[0];
    const actions: string[] = [];
    for (const v of videos) {
      const f = diagnoseVideo({ format: v.format as VideoFormat, durationSec: v.durationSec, views: Number(v.views), impressions: null, ctr: null, avgViewPercent: v.avgViewPercent, retention30s: null, subscribersGained: v.subscribersGained, outlier: null, channel: { ctr: null, avgViewPercent: null, impressions: null, subsPer1000: null } }).find((x) => x.level !== "good");
      if (f) actions.push(`« ${v.title.slice(0, 50)} » : ${f.title.toLowerCase()}`);
      if (actions.length >= 2) break;
    }
    const idea = await prisma.youtubeIdea.findFirst({ where: { status: "NEW", OR: [{ channelRef: c.id }, { channelRef: null }] }, orderBy: { score: "desc" } });
    if (idea) actions.push(`idée à tourner : « ${idea.title.slice(0, 70)} »`);
    const uploads = await prisma.youtubeVideo.count({ where: { channelRef: c.id, publishedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } } });
    if (!uploads) actions.unshift("aucune vidéo publiée cette semaine : la régularité compte plus que tout pour l'algorithme");

    sections.push(
      [
        `📺 ${c.handle ?? c.title} — semaine jusqu'au ${last.slice(8, 10)}/${last.slice(5, 7)}`,
        `• Abonnés : ${signed(netSubscribers(cur))}${evo(netSubscribers(cur), netSubscribers(prev))} → ${formatBig(c.subscriberCount)} au total`,
        `• Vues : ${formatBig(cur.views)}${evo(cur.views, prev.views)} · Visionnage : ${formatHours(cur.minutesWatched)}`,
        best ? `• Meilleure vidéo récente : « ${best.title.slice(0, 60)} » (${formatBig(Number(best.views))} vues)` : null,
        actions.length ? `À faire :\n${actions.slice(0, 3).map((a, i) => `${i + 1}. ${a}`).join("\n")}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  return sections.length ? [...sections, link(appUrl, "/youtube")].join("\n\n") : null;
}

export async function collectYoutubeAlerts(settings: AlertSettings, o: { now: Date; since: Date; appUrl: string }): Promise<PendingAlert[]> {
  const out: PendingAlert[] = [];
  if (settings.alertYoutube) out.push(...(await launchAlerts(o.now, o.since, o.appUrl)));
  // Le lundi, à l'heure du résumé du matin.
  if (settings.youtubeWeekly && o.now.getDay() === 1 && isDigestDue(o.now, settings.digestTime, settings.enabledSince)) {
    const text = await weeklyReport(o.now, o.appUrl);
    if (text) out.push({ key: `youtube-weekly:${isoWeekKey(o.now)}`, kind: "youtube-weekly", text });
  }
  return out;
}
