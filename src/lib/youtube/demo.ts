import { prisma } from "@/lib/db";
import { addDays, languageShares, pacificDay, type RetentionPoint } from "@/lib/youtube/core";
import type { BreakdownsDto } from "@/lib/youtube/dto";

/**
 * Données de démonstration YouTube : une chaîne « à toi » et deux concurrents, crédibles mais inventés (isDemo = true,
 * jamais synchronisés, jamais d'alerte). Servent à voir les pages sans relier de compte Google. `npm run db:seed-youtube`.
 */

// Générateur pseudo-aléatoire déterministe : la démo est la même à chaque fois.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const hash = (t: string) => [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

export function demoRetention(videoId: string): RetentionPoint[] {
  const r = rng(hash(videoId));
  const out: RetentionPoint[] = [];
  let y = 1;
  for (let i = 0; i <= 100; i++) {
    const x = i / 100;
    if (i > 0) y -= i < 6 ? 0.045 + r() * 0.02 : 0.002 + r() * 0.004 + (i === 38 || i === 71 ? 0.06 : 0);
    out.push([x, Math.max(0.05, Math.round(y * 1000) / 1000), Math.round((0.4 + r() * 0.3) * 100) / 100]);
  }
  return out;
}

export function demoBreakdowns(): BreakdownsDto {
  const countries = [
    { key: "FR", label: "France", views: 18_400 },
    { key: "CI", label: "Côte d'Ivoire", views: 9_200 },
    { key: "SN", label: "Sénégal", views: 6_100 },
    { key: "GN", label: "Guinée", views: 4_800 },
    { key: "US", label: "États-Unis", views: 3_900 },
    { key: "CA", label: "Canada", views: 2_700 },
    { key: "IN", label: "Inde", views: 2_100 },
    { key: "MX", label: "Mexique", views: 1_300 },
    { key: "BE", label: "Belgique", views: 1_200 },
  ];
  return {
    traffic: [
      { key: "RELATED_VIDEO", label: "Vidéos suggérées", views: 21_300 },
      { key: "YT_SEARCH", label: "Recherche YouTube", views: 14_800 },
      { key: "SUBSCRIBER", label: "Accueil et abonnements", views: 9_600 },
      { key: "SHORTS", label: "Flux des Shorts", views: 6_900 },
      { key: "EXT_URL", label: "Sites et applis externes", views: 2_400 },
      { key: "YT_CHANNEL", label: "Page de la chaîne", views: 1_900 },
      { key: "NO_LINK_OTHER", label: "Accès direct ou inconnu", views: 1_100 },
    ],
    searchTerms: [
      { key: "claude code", label: "claude code", views: 3_200 },
      { key: "automatiser son entreprise ia", label: "automatiser son entreprise ia", views: 1_900 },
      { key: "agent ia whatsapp", label: "agent ia whatsapp", views: 1_400 },
      { key: "créer une application sans coder", label: "créer une application sans coder", views: 1_100 },
      { key: "n8n tutoriel français", label: "n8n tutoriel français", views: 640 },
    ],
    suggestedBy: [
      { key: "demo-rel-1", label: "Les 10 outils IA indispensables en 2026", views: 4_100 },
      { key: "demo-rel-2", label: "J'ai remplacé mon assistant par une IA", views: 2_300 },
    ],
    external: [
      { key: "whatsapp.com", label: "whatsapp.com", views: 1_200 },
      { key: "linkedin.com", label: "linkedin.com", views: 700 },
    ],
    countries,
    devices: [
      { key: "MOBILE", label: "Mobile", views: 41_000 },
      { key: "DESKTOP", label: "Ordinateur", views: 13_200 },
      { key: "TV", label: "Télévision", views: 2_600 },
      { key: "TABLET", label: "Tablette", views: 1_200 },
    ],
    demographics: [
      { age: "18-24 ans", female: 4, male: 11, other: 0 },
      { age: "25-34 ans", female: 9, male: 31, other: 0.5 },
      { age: "35-44 ans", female: 6, male: 21, other: 0 },
      { age: "45-54 ans", female: 2, male: 9, other: 0 },
      { age: "55-64 ans", female: 1, male: 4, other: 0 },
    ],
    subscribed: { subscribed: 14_200, notSubscribed: 43_800 },
    languageShares: languageShares(countries.map((c) => ({ country: c.key, views: c.views }))),
    errors: [],
    fetchedAt: new Date().toISOString(),
  };
}

const TITLES = [
  "J'ai automatisé toute mon entreprise avec Claude Code",
  "Créer une application sans savoir coder (méthode complète)",
  "7 commandes secrètes de Claude que personne n'utilise",
  "Mon agent IA répond à mes clients sur WhatsApp",
  "N8N vs Make : lequel choisir en 2026 ?",
  "De l'idée au site en ligne en 2 heures",
  "L'IA va-t-elle remplacer les développeurs en Afrique ?",
  "Je teste les 5 meilleurs assistants IA pour PME",
  "Comment j'ai doublé ma productivité (sans travailler plus)",
  "Construire un tableau de bord pour piloter son activité",
  "Les erreurs qui tuent votre chaîne YouTube",
  "Un CRM gratuit avec l'IA : tuto pas à pas",
  "Facturation automatique : mon système complet",
  "Ce que personne ne vous dit sur l'IA générative",
  "Mon setup de développeur solo en 2026",
  "Comment trouver ses premiers clients en ligne",
  "Claude, ChatGPT ou Gemini : le vrai comparatif",
  "Lancer une formation en ligne de A à Z",
];

const SHORTS = ["Cette commande Claude va vous choquer", "L'astuce IA du jour", "3 secondes pour comprendre les agents IA", "Arrêtez de faire ça avec ChatGPT", "Le prompt parfait existe", "Ma routine du matin d'entrepreneur"];

interface DemoChannelSpec {
  channelId: string;
  title: string;
  handle: string;
  kind: "OWNED" | "COMPETITOR";
  subscribers: number;
  growthPerDay: number;
  medianViews: number;
  seed: number;
}

const SPECS: DemoChannelSpec[] = [
  { channelId: "UCdemo-mission-control-0001", title: "Baba IA & Business (démo)", handle: "@baba-ia-demo", kind: "OWNED", subscribers: 742, growthPerDay: 4.2, medianViews: 1_400, seed: 11 },
  { channelId: "UCdemo-competitor-alpha-001", title: "IA Facile (démo)", handle: "@iafacile-demo", kind: "COMPETITOR", subscribers: 48_300, growthPerDay: 61, medianViews: 9_800, seed: 23 },
  { channelId: "UCdemo-competitor-beta-0002", title: "Le Codeur Pressé (démo)", handle: "@codeurpresse-demo", kind: "COMPETITOR", subscribers: 12_900, growthPerDay: 18, medianViews: 3_100, seed: 37 },
];

const DAY = 86_400_000;
const HOUR = 3_600_000;

export async function clearYoutubeDemo(): Promise<number> {
  const r = await prisma.youtubeChannel.deleteMany({ where: { isDemo: true } });
  await prisma.youtubeIdea.deleteMany({ where: { dedupKey: { startsWith: "demo:" } } });
  return r.count;
}

export async function seedYoutubeDemo(now = Date.now()): Promise<void> {
  await clearYoutubeDemo();
  const today = pacificDay(now);
  let ownedId = "";

  for (const spec of SPECS) {
    const r = rng(spec.seed);
    const channel = await prisma.youtubeChannel.create({
      data: {
        kind: spec.kind,
        channelId: spec.channelId,
        title: spec.title,
        handle: spec.handle,
        isDemo: true,
        subscriberCount: spec.subscribers,
        viewCount: BigInt(spec.medianViews * 140),
        videoCount: 24,
        publishedAt: new Date(now - 700 * DAY),
        competitorOfId: spec.kind === "COMPETITOR" ? ownedId || null : null,
        lastSyncAt: new Date(now - 12 * 60_000),
        lastAnalyticsAt: spec.kind === "OWNED" ? new Date(now - 2 * HOUR) : null,
        lastReachAt: spec.kind === "OWNED" ? new Date(now - 3 * HOUR) : null,
      },
    });
    if (spec.kind === "OWNED") ownedId = channel.id;

    // Relevés quotidiens d'abonnés (90 jours).
    await prisma.youtubeChannelSnapshot.createMany({
      data: Array.from({ length: 90 }, (_, i) => {
        const day = addDays(today, -(89 - i));
        return { channelRef: channel.id, day, subscribers: Math.round(spec.subscribers - spec.growthPerDay * (89 - i) * (0.8 + r() * 0.4)), views: BigInt(spec.medianViews * 100 + i * spec.medianViews), videos: 20 + Math.floor(i / 20) };
      }),
    });

    // Vidéos : une tous les ~6 jours, quelques Shorts, une vidéo en lancement (publiée il y a 20 h) sur la chaîne « à toi ».
    const videos: { id: string; videoId: string; publishedAt: Date; views: number; format: string; durationSec: number }[] = [];
    const count = spec.kind === "OWNED" ? 24 : 18;
    for (let i = 0; i < count; i++) {
      const isShort = i % 4 === 1;
      const ageDays = spec.kind === "OWNED" && i === 0 ? 20 / 24 : i * 6 + 2 + r() * 2;
      const publishedAt = new Date(now - ageDays * DAY);
      const hit = i === 5 || i === 11 ? 4 + r() * 3 : 0.4 + r() * 1.4;
      const base = spec.medianViews * (isShort ? 2.2 : 1) * hit;
      const views = Math.round(ageDays < 7 ? base * Math.min(1, ageDays / 7) * 0.6 : base);
      const durationSec = isShort ? 30 + Math.floor(r() * 30) : 480 + Math.floor(r() * 900);
      const videoId = `demo${spec.seed}v${String(i).padStart(2, "0")}`.padEnd(11, "x").slice(0, 11);
      const title = isShort ? SHORTS[i % SHORTS.length] : TITLES[(i + spec.seed) % TITLES.length];
      const v = await prisma.youtubeVideo.create({
        data: {
          videoId,
          channelRef: channel.id,
          title,
          description: "Vidéo de démonstration.",
          publishedAt,
          durationSec,
          format: isShort ? "SHORT" : "VIDEO",
          views: BigInt(views),
          likes: Math.round(views * (0.03 + r() * 0.02)),
          comments: Math.round(views * (0.002 + r() * 0.004)),
          statsAt: new Date(now - 12 * 60_000),
          ...(spec.kind === "OWNED"
            ? {
                minutesWatched: Math.round((views * durationSec * (0.3 + r() * 0.25)) / 60),
                avgViewDurationSec: durationSec * (0.3 + r() * 0.25),
                avgViewPercent: isShort ? 70 + r() * 30 : 28 + r() * 25,
                subscribersGained: Math.round(views * (0.002 + r() * 0.008) * (hit > 3 ? 2.5 : 1)),
                shares: Math.round(views * 0.004),
                analyticsAt: new Date(now - 2 * HOUR),
                dubbedLanguages: i % 3 === 0 && !isShort ? "en,es,hi" : null,
              }
            : {}),
        },
      });
      videos.push({ id: v.id, videoId, publishedAt, views, format: v.format, durationSec });

      // Relevés de lancement (toutes les heures sur 7 jours) pour les vidéos des 120 derniers jours.
      if (ageDays < 120) {
        const total = views / Math.min(1, ageDays < 7 ? Math.min(1, ageDays / 7) * 0.6 : 1);
        const hours = Math.min(168, Math.floor(ageDays * 24));
        const curve = (h: number) => Math.round(total * (1 - Math.exp(-h / (isShort ? 30 : 55))));
        await prisma.youtubeVideoSnapshot.createMany({
          data: Array.from({ length: hours }, (_, h) => ({ videoRef: v.id, at: new Date(publishedAt.getTime() + (h + 1) * HOUR), views: BigInt(curve(h + 1)), likes: 0, comments: 0 })),
        });
      }
    }

    if (spec.kind !== "OWNED") continue;

    // Statistiques quotidiennes (2 ans), par format, avec une légère croissance.
    const rows: { channelRef: string; day: string; contentType: string; views: number; minutesWatched: number; subscribersGained: number; subscribersLost: number; likes: number; comments: number; shares: number }[] = [];
    const lastDay = addDays(today, -2);
    for (let i = 0; i < 730; i++) {
      const day = addDays(lastDay, -i);
      const trend = Math.max(0.15, 1 - i / 600);
      const weekly = [1.08, 0.95, 0.92, 0.95, 1, 1.12, 1.18][new Date(`${day}T00:00:00Z`).getUTCDay()];
      const long = Math.round(1_350 * trend * weekly * (0.85 + r() * 0.3));
      const shorts = Math.round(900 * trend * weekly * (0.7 + r() * 0.6));
      const gained = Math.round(6 * trend * (0.6 + r() * 0.8));
      const lost = Math.round(gained * (0.15 + r() * 0.2));
      const longMin = Math.round(long * 4.6);
      const shortMin = Math.round(shorts * 0.4);
      rows.push(
        { channelRef: channel.id, day, contentType: "ALL", views: long + shorts, minutesWatched: longMin + shortMin, subscribersGained: gained, subscribersLost: lost, likes: Math.round((long + shorts) * 0.04), comments: Math.round((long + shorts) * 0.004), shares: Math.round((long + shorts) * 0.003) },
        { channelRef: channel.id, day, contentType: "VIDEO_ON_DEMAND", views: long, minutesWatched: longMin, subscribersGained: Math.round(gained * 0.7), subscribersLost: lost, likes: 0, comments: 0, shares: 0 },
        { channelRef: channel.id, day, contentType: "SHORTS", views: shorts, minutesWatched: shortMin, subscribersGained: Math.round(gained * 0.3), subscribersLost: 0, likes: 0, comments: 0, shares: 0 },
      );
    }
    for (let i = 0; i < rows.length; i += 500) await prisma.youtubeChannelDay.createMany({ data: rows.slice(i, i + 500) });

    // Impressions et taux de clic (60 jours).
    const reach: { channelRef: string; videoId: string; day: string; impressions: number; ctr: number }[] = [];
    for (const v of videos) {
      for (let d = 0; d < 60; d++) {
        const day = addDays(lastDay, -d);
        if (day < pacificDay(v.publishedAt.getTime())) continue;
        const ctrBase = v.videoId.endsWith("3x") || v.videoId.includes("v07") ? 0.021 : 0.038 + (hash(v.videoId) % 40) / 1000;
        reach.push({ channelRef: channel.id, videoId: v.videoId, day, impressions: Math.round((v.views / 8) * (0.4 + r())), ctr: ctrBase * (0.85 + r() * 0.3) });
      }
    }
    for (let i = 0; i < reach.length; i += 500) await prisma.youtubeReachDay.createMany({ data: reach.slice(i, i + 500) });
  }

  await prisma.youtubeIdea.createMany({
    data: [
      { dedupKey: "demo:1", source: "COMPETITOR", title: "J'ai laissé une IA gérer mon business pendant 30 jours", detail: "IA Facile (démo) · ×6,2 par rapport à ses vidéos habituelles · 61 000 vues", score: 78, channelRef: ownedId },
      { dedupKey: "demo:2", source: "SEARCH", title: "Une vidéo dédiée à « claude code »", detail: "Cette recherche YouTube vous a amené 3 200 vues en 28 jours sans vidéo pensée pour elle.", score: 72, channelRef: ownedId },
      { dedupKey: "demo:3", source: "COMMENT", title: "Pourriez-vous faire une vidéo sur comment connecter Claude à WhatsApp ?", detail: "Question de Mariam K. (14 j'aime) : si plusieurs personnes la partagent, elle mérite une vidéo.", score: 90, channelRef: ownedId },
      { dedupKey: "demo:4", source: "COMPETITOR", title: "5 automatisations qui m'économisent 10 h par semaine", detail: "Le Codeur Pressé (démo) · ×3,4 par rapport à ses vidéos habituelles · 10 500 vues", score: 51, channelRef: ownedId },
    ],
  });
}
