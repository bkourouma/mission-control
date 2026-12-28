/**
 * YouTube — types partagés et calculs purs (périodes, totaux, score « outlier », diagnostic, projections, rétention…).
 * Aucun accès réseau ni base ici : importable côté navigateur et testable tel quel. Le client Google est dans `google.ts`.
 */

// ─────────────────────────────────────────────────────────────
// Périodes
// ─────────────────────────────────────────────────────────────

export const YT_RANGES = ["7d", "28d", "90d", "365d"] as const;
export type YtRange = (typeof YT_RANGES)[number];
export const DEFAULT_YT_RANGE: YtRange = "28d";
export const YT_RANGE_LABEL: Record<YtRange, string> = { "7d": "7 jours", "28d": "28 jours", "90d": "90 jours", "365d": "12 mois" };
const RANGE_DAYS: Record<YtRange, number> = { "7d": 7, "28d": 28, "90d": 90, "365d": 365 };

export function parseYtRange(value: string | string[] | undefined): YtRange {
  const v = Array.isArray(value) ? value[0] : value;
  return (YT_RANGES as readonly string[]).includes(v ?? "") ? (v as YtRange) : DEFAULT_YT_RANGE;
}

const DAY_MS = 86_400_000;

/** « 2026-10-12 » + n jours (calcul en UTC : pas d'effet des changements d'heure). */
export function addDays(ymd: string, n: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Jour calendaire à Los Angeles : YouTube découpe ses statistiques en journées du Pacifique. */
export function pacificDay(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

export interface YtWindow {
  start: string;
  end: string;
  prevStart: string;
  prevEnd: string;
  days: number;
}

/** Période affichée : elle finit au dernier jour dont YouTube a livré les chiffres (2-3 jours de retard), la précédente la touche. */
export function ytWindow(range: YtRange, lastDay: string): YtWindow {
  const days = RANGE_DAYS[range];
  const start = addDays(lastDay, -(days - 1));
  return { start, end: lastDay, prevStart: addDays(start, -days), prevEnd: addDays(start, -1), days };
}

// ─────────────────────────────────────────────────────────────
// Totaux et séries
// ─────────────────────────────────────────────────────────────

export interface DayRow {
  day: string;
  contentType: string;
  views: number;
  minutesWatched: number;
  subscribersGained: number;
  subscribersLost: number;
  likes: number;
  comments: number;
  shares: number;
}

export interface YtTotals {
  views: number;
  minutesWatched: number;
  subscribersGained: number;
  subscribersLost: number;
  likes: number;
  comments: number;
  shares: number;
}

export const EMPTY_YT_TOTALS: YtTotals = { views: 0, minutesWatched: 0, subscribersGained: 0, subscribersLost: 0, likes: 0, comments: 0, shares: 0 };

const inRange = (day: string, start: string, end: string) => day >= start && day <= end;

export function sumTotals(rows: readonly DayRow[], start: string, end: string, contentType = "ALL"): YtTotals {
  const t = { ...EMPTY_YT_TOTALS };
  for (const r of rows) {
    if (r.contentType !== contentType || !inRange(r.day, start, end)) continue;
    t.views += r.views;
    t.minutesWatched += r.minutesWatched;
    t.subscribersGained += r.subscribersGained;
    t.subscribersLost += r.subscribersLost;
    t.likes += r.likes;
    t.comments += r.comments;
    t.shares += r.shares;
  }
  return t;
}

export const netSubscribers = (t: Pick<YtTotals, "subscribersGained" | "subscribersLost">) => t.subscribersGained - t.subscribersLost;

export interface YtSeriesPoint {
  day: string;
  views: number;
  minutesWatched: number;
  netSubscribers: number;
}

/** Une valeur par jour, jours manquants à zéro : la courbe garde une échelle de temps régulière. */
export function dailySeries(rows: readonly DayRow[], start: string, end: string): YtSeriesPoint[] {
  const byDay = new Map(rows.filter((r) => r.contentType === "ALL").map((r) => [r.day, r]));
  const out: YtSeriesPoint[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const r = byDay.get(d);
    out.push({ day: d, views: r?.views ?? 0, minutesWatched: r?.minutesWatched ?? 0, netSubscribers: r ? r.subscribersGained - r.subscribersLost : 0 });
  }
  return out;
}

export const CONTENT_TYPES = ["VIDEO_ON_DEMAND", "SHORTS", "LIVE_STREAM"] as const;

/** YouTube Analytics écrit les formats en camelCase (« videoOnDemand », « liveStream », « shorts », « story ») : on les ramène à nos constantes. */
export function normalizeContentType(value: unknown): string {
  const key = String(value ?? "").replace(/[_\s-]/g, "").toLowerCase();
  return ({ shorts: "SHORTS", videoondemand: "VIDEO_ON_DEMAND", livestream: "LIVE_STREAM", story: "STORY" } as Record<string, string>)[key] ?? "UNSPECIFIED";
}
export type ContentType = (typeof CONTENT_TYPES)[number];
export const CONTENT_TYPE_LABEL: Record<ContentType, string> = { VIDEO_ON_DEMAND: "Vidéos longues", SHORTS: "Shorts", LIVE_STREAM: "Lives" };

export interface ContentSplitRow {
  type: ContentType;
  views: number;
  minutesWatched: number;
  previousViews: number;
}

export function contentSplit(rows: readonly DayRow[], w: YtWindow): ContentSplitRow[] {
  return CONTENT_TYPES.map((type) => {
    const cur = sumTotals(rows, w.start, w.end, type);
    const prev = sumTotals(rows, w.prevStart, w.prevEnd, type);
    return { type, views: cur.views, minutesWatched: cur.minutesWatched, previousViews: prev.views };
  }).filter((r) => r.views > 0 || r.previousViews > 0);
}

// ─────────────────────────────────────────────────────────────
// Statistiques simples
// ─────────────────────────────────────────────────────────────

export function median(values: readonly number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Variation en % (arrondie) ; null si la période d'avant est vide (« nouveau »). */
export function pctChange(current: number, previous: number): number | null {
  if (previous <= 0) return current > 0 ? null : 0;
  return Math.round(((current - previous) / previous) * 100);
}

// ─────────────────────────────────────────────────────────────
// Format des vidéos
// ─────────────────────────────────────────────────────────────

export type VideoFormat = "SHORT" | "VIDEO" | "LIVE";
export const FORMAT_LABEL: Record<VideoFormat, string> = { SHORT: "Short", VIDEO: "Vidéo", LIVE: "Live" };

/** Durée ISO 8601 de YouTube (« PT1H2M3S », « P1DT2H ») → secondes. */
export function parseIsoDuration(iso: string | null | undefined): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? "");
  if (!m) return 0;
  const [, d, h, min, s] = m.map((x) => Number(x ?? 0));
  return d * 86_400 + h * 3600 + min * 60 + s;
}

/**
 * Format déduit des chiffres publics : un live a des détails de diffusion, un Short dure au plus 3 minutes (verticale non
 * connue de l'API — une vidéo classique très courte peut donc passer pour un Short ; pour TES chaînes, YouTube Analytics corrige).
 */
export function guessFormat(o: { durationSec: number; isLive: boolean }): VideoFormat {
  if (o.isLive) return "LIVE";
  return o.durationSec > 0 && o.durationSec <= 180 ? "SHORT" : "VIDEO";
}

// ─────────────────────────────────────────────────────────────
// Score « outlier » : cette vidéo par rapport à la normale de la chaîne
// ─────────────────────────────────────────────────────────────

export interface OutlierInput {
  id: string;
  format: VideoFormat;
  views: number;
  publishedAt: string; // ISO
}

/** Une vidéo de moins de 7 jours est « en lancement » : la comparer à des vidéos de plusieurs mois n'aurait pas de sens. */
export const LAUNCH_DAYS = 7;
const BASELINE_SIZE = 30;

/**
 * Score = vues ÷ médiane des vues des 30 vidéos précédentes du même format (hors lancement). ×2 = deux fois mieux que d'habitude.
 * C'est la mesure qu'utilisent 1of10 / Viewstats pour repérer les sujets qui « surperforment » : la médiane ignore les rares énormes succès.
 */
export function outlierScores(videos: readonly OutlierInput[], now: number): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const sorted = [...videos].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  for (let i = 0; i < sorted.length; i++) {
    const v = sorted[i];
    if (now - Date.parse(v.publishedAt) < LAUNCH_DAYS * DAY_MS) {
      out.set(v.id, null);
      continue;
    }
    // On compare aux vidéos qui l'entourent (avant ET après) : une chaîne qui grossit ne pénalise pas ses anciennes vidéos.
    const peers = sorted.filter((p, j) => j !== i && p.format === v.format && now - Date.parse(p.publishedAt) >= LAUNCH_DAYS * DAY_MS);
    const nearest = peers.sort((a, b) => Math.abs(Date.parse(a.publishedAt) - Date.parse(v.publishedAt)) - Math.abs(Date.parse(b.publishedAt) - Date.parse(v.publishedAt))).slice(0, BASELINE_SIZE);
    const base = median(nearest.map((p) => p.views));
    out.set(v.id, nearest.length >= 3 && base && base > 0 ? Math.round((v.views / base) * 10) / 10 : null);
  }
  return out;
}

export type OutlierTier = "top" | "good" | "normal" | "weak";
export function outlierTier(score: number | null): OutlierTier | null {
  if (score === null) return null;
  if (score >= 3) return "top";
  if (score >= 1.5) return "good";
  if (score >= 0.6) return "normal";
  return "weak";
}

// ─────────────────────────────────────────────────────────────
// Projections et monétisation
// ─────────────────────────────────────────────────────────────

export const SUBSCRIBER_MILESTONES = [100, 500, 1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];

export interface Projection {
  target: number;
  /** Date estimée (AAAA-MM-JJ), ou null si la chaîne ne gagne pas d'abonnés à ce rythme. */
  date: string | null;
  days: number | null;
}

/** Prochains paliers d'abonnés au rythme moyen de la période (abonnés nets par jour). */
export function projectMilestones(current: number, netPerDay: number, today: string, count = 3): Projection[] {
  return SUBSCRIBER_MILESTONES.filter((m) => m > current)
    .slice(0, count)
    .map((target) => {
      if (netPerDay <= 0) return { target, date: null, days: null };
      const days = Math.ceil((target - current) / netPerDay);
      return { target, days, date: days > 3650 ? null : addDays(today, days) };
    });
}

export interface MonetizationInput {
  subscribers: number;
  /** Heures de visionnage public des vidéos longues sur 365 jours (les Shorts ne comptent pas). */
  longWatchHours365: number;
  shortsViews90: number;
  uploads90: number;
}

export interface Requirement {
  label: string;
  current: number;
  target: number;
}

export interface MonetizationTier {
  name: string;
  perks: string;
  requirements: Requirement[];
  /** Une des deux voies (vidéos longues OU Shorts) suffit pour la dernière condition. */
  alternatives: Requirement[];
  reached: boolean;
}

/**
 * Programme Partenaire YouTube (règles publiques 2024-2026) :
 *  - niveau 1 (abonnements, Super Thanks, boutique) : 500 abonnés + 3 vidéos publiques en 90 jours + (3 000 h en 12 mois OU 3 M de vues Shorts en 90 jours) ;
 *  - niveau 2 (revenus publicitaires) : 1 000 abonnés + (4 000 h en 12 mois OU 10 M de vues Shorts en 90 jours).
 */
export function monetizationTiers(i: MonetizationInput): MonetizationTier[] {
  const tier = (name: string, perks: string, subs: number, extra: Requirement[], hours: number, shorts: number): MonetizationTier => {
    const requirements = [{ label: "Abonnés", current: i.subscribers, target: subs }, ...extra];
    const alternatives = [
      { label: "Heures de visionnage (12 mois, hors Shorts)", current: Math.floor(i.longWatchHours365), target: hours },
      { label: "Vues de Shorts (90 jours)", current: i.shortsViews90, target: shorts },
    ];
    const reached = requirements.every((r) => r.current >= r.target) && alternatives.some((r) => r.current >= r.target);
    return { name, perks, requirements, alternatives, reached };
  };
  return [
    tier("Premier palier", "abonnements à la chaîne, Super Thanks, boutique", 500, [{ label: "Vidéos publiées (90 jours)", current: i.uploads90, target: 3 }], 3_000, 3_000_000),
    tier("Revenus publicitaires", "part des revenus des publicités et de YouTube Premium", 1_000, [], 4_000, 10_000_000),
  ];
}

// ─────────────────────────────────────────────────────────────
// Lancement : les premières heures d'une vidéo
// ─────────────────────────────────────────────────────────────

export interface SnapshotPoint {
  at: string; // ISO
  views: number;
}

export const LAUNCH_CHECKPOINTS = [1, 6, 24, 48] as const;

/** Vues à un âge donné (heures après publication), par interpolation entre deux relevés ; null si on n'a pas de relevé de part et d'autre. */
export function viewsAtAge(snapshots: readonly SnapshotPoint[], publishedAt: string, ageHours: number): number | null {
  const target = Date.parse(publishedAt) + ageHours * 3_600_000;
  const pts = [...snapshots].map((s) => ({ t: Date.parse(s.at), v: s.views })).sort((a, b) => a.t - b.t);
  // Point de départ implicite : 0 vue à la publication.
  const all = [{ t: Date.parse(publishedAt), v: 0 }, ...pts.filter((p) => p.t > Date.parse(publishedAt))];
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1];
    const b = all[i];
    if (b.t >= target && a.t <= target) {
      // Un trou de plus de 6 h autour du repère rend l'estimation trop incertaine.
      if (b.t - a.t > 6 * 3_600_000 && ageHours < 24) return null;
      if (b.t - a.t > 12 * 3_600_000) return null;
      return Math.round(a.v + ((b.v - a.v) * (target - a.t)) / Math.max(1, b.t - a.t));
    }
  }
  return null;
}

export type LaunchVerdict = "rocket" | "above" | "normal" | "below" | "stalled";

export function launchVerdict(current: number, baseline: number | null): { verdict: LaunchVerdict; ratio: number } | null {
  if (baseline === null || baseline <= 0) return null;
  const ratio = Math.round((current / baseline) * 10) / 10;
  const verdict: LaunchVerdict = ratio >= 3 ? "rocket" : ratio >= 1.5 ? "above" : ratio >= 0.7 ? "normal" : ratio >= 0.4 ? "below" : "stalled";
  return { verdict, ratio };
}

export interface LaunchSubject {
  publishedAt: string;
  snapshots: readonly SnapshotPoint[];
}

/** Vues « normales » à cet âge : médiane des vidéos précédentes (au moins 3 relevées à cet âge, sinon pas de repère). */
export function launchBaseline(peers: readonly LaunchSubject[], ageHours: number): { views: number | null; count: number } {
  const values = peers.map((p) => viewsAtAge(p.snapshots, p.publishedAt, ageHours)).filter((v): v is number => v !== null);
  return { views: values.length >= 3 ? median(values) : null, count: values.length };
}

/** Le dernier repère (1, 6, 24, 48 h) atteint par une vidéo en lancement, comparé à ses aînées. */
export function launchCheckpoint(video: LaunchSubject, peers: readonly LaunchSubject[], now: number): { ageHours: number; checkpoint: number | null; verdict: LaunchVerdict | null; ratio: number | null } {
  const ageHours = (now - Date.parse(video.publishedAt)) / 3_600_000;
  const checkpoint = [...LAUNCH_CHECKPOINTS].reverse().find((h) => ageHours >= h) ?? null;
  if (checkpoint === null) return { ageHours, checkpoint, verdict: null, ratio: null };
  const views = viewsAtAge(video.snapshots, video.publishedAt, checkpoint);
  const v = views === null ? null : launchVerdict(views, launchBaseline(peers, checkpoint).views);
  return { ageHours, checkpoint, verdict: v?.verdict ?? null, ratio: v?.ratio ?? null };
}

export const LAUNCH_LABEL: Record<LaunchVerdict, string> = {
  rocket: "décolle",
  above: "au-dessus de la normale",
  normal: "dans la normale",
  below: "en dessous de la normale",
  stalled: "cale",
};

// ─────────────────────────────────────────────────────────────
// Rétention et transcription
// ─────────────────────────────────────────────────────────────

/** [part de la vidéo écoulée (0-1), part du public encore là (peut dépasser 1 : revisionnages), performance relative (0-1)] */
export type RetentionPoint = [number, number, number];

export interface Cue {
  start: number; // secondes
  end: number;
  text: string;
}

const srtTime = (t: string) => {
  const m = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(t);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000 : NaN;
};

/** Sous-titres SRT ou WebVTT (export Descript, YouTube…) → répliques horodatées. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const [a, b] = lines[i].split("-->");
    const start = srtTime(a);
    const end = srtTime(b);
    const body = lines.slice(i + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    if (Number.isFinite(start) && Number.isFinite(end) && body) cues.push({ start, end, text: body });
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** Ce qui est dit à cet instant : la réplique en cours (ou celle qui vient de finir) et celle qui commence juste après. */
export function cueAround(cues: readonly Cue[], atSec: number): string | null {
  const current = cues.filter((c) => c.start <= atSec).pop();
  const next = cues.find((c) => c.start > atSec);
  const parts = [current && atSec - current.end <= 10 ? current.text : null, next && next.start - atSec <= 8 ? next.text : null].filter(Boolean);
  return parts.length ? parts.join(" ").slice(0, 280) : null;
}

export interface RetentionDrop {
  atSec: number;
  /** Points de pourcentage de public perdus sur ce passage. */
  lossPts: number;
  said: string | null;
}

/** Part du public encore là à `sec` secondes (interpolée). */
export function retentionAt(curve: readonly RetentionPoint[], durationSec: number, sec: number): number | null {
  if (!curve.length || durationSec <= 0) return null;
  const x = Math.min(1, sec / durationSec);
  for (let i = 1; i < curve.length; i++) {
    const [x0, y0] = curve[i - 1];
    const [x1, y1] = curve[i];
    if (x >= x0 && x <= x1) return y0 + ((y1 - y0) * (x - x0)) / Math.max(1e-9, x1 - x0);
  }
  return curve[curve.length - 1][1];
}

/**
 * Les passages où le public décroche le plus (hors toute fin de vidéo, où il part naturellement), reliés aux paroles.
 * On mesure la perte sur une fenêtre glissante d'environ 5 % de la vidéo pour lisser le bruit.
 */
export function retentionDrops(curve: readonly RetentionPoint[], durationSec: number, cues: readonly Cue[], count = 3): RetentionDrop[] {
  if (curve.length < 10 || durationSec <= 0) return [];
  const span = Math.max(1, Math.round(curve.length * 0.05));
  const candidates: { i: number; loss: number }[] = [];
  for (let i = span; i < curve.length; i++) {
    const [x] = curve[i];
    if (x > 0.92) break; // le générique / l'écran de fin
    candidates.push({ i, loss: curve[i - span][1] - curve[i][1] });
  }
  const picked: { i: number; loss: number }[] = [];
  for (const c of candidates.sort((a, b) => b.loss - a.loss)) {
    if (c.loss <= 0.01) break;
    if (picked.some((p) => Math.abs(p.i - c.i) < span * 2)) continue;
    picked.push(c);
    if (picked.length >= count) break;
  }
  return picked
    .sort((a, b) => a.i - b.i)
    .map(({ i, loss }) => {
      const atSec = Math.round(((curve[i - span][0] + curve[i][0]) / 2) * durationSec);
      return { atSec, lossPts: Math.round(loss * 100), said: cueAround(cues, atSec) };
    });
}

// ─────────────────────────────────────────────────────────────
// Diagnostic d'une vidéo
// ─────────────────────────────────────────────────────────────

export interface DiagnosisInput {
  format: VideoFormat;
  durationSec: number;
  views: number;
  impressions: number | null;
  ctr: number | null; // 0-1
  avgViewPercent: number | null; // 0-100
  retention30s: number | null; // 0-1 (part du public encore là à 30 s ; à 3 s pour un Short)
  subscribersGained: number | null;
  outlier: number | null;
  /** Normales de la chaîne (médianes de ses vidéos du même format). */
  channel: { ctr: number | null; avgViewPercent: number | null; impressions: number | null; subsPer1000: number | null };
}

export interface Finding {
  level: "good" | "warn" | "bad";
  area: "miniature" | "accroche" | "contenu" | "sujet" | "abonnement";
  title: string;
  advice: string;
}

const pct = (x: number) => `${Math.round(x * 1000) / 10} %`.replace(".", ",");

/**
 * Le « médecin de la vidéo » : quelle étape coince entre l'affichage de la miniature et l'abonnement ?
 *  miniature/titre (taux de clic) → accroche (premières secondes) → contenu (part regardée) → sujet (impressions) → abonnement.
 * Repères : moyennes publiques de YouTube (taux de clic 2-10 %), et surtout les normales de TA chaîne quand on les connaît.
 */
export function diagnoseVideo(v: DiagnosisInput): Finding[] {
  const out: Finding[] = [];
  const isShort = v.format === "SHORT";
  const refCtr = v.channel.ctr ?? 0.045;

  if (!isShort && v.ctr !== null && (v.impressions ?? 0) >= 500) {
    if (v.ctr < Math.min(0.03, refCtr * 0.7)) {
      out.push({ level: "bad", area: "miniature", title: `Taux de clic faible (${pct(v.ctr)})`, advice: "Les gens voient la miniature mais ne cliquent pas. Testez 2 ou 3 miniatures et titres avec « Tester et comparer » dans YouTube Studio : un visage expressif, 3 mots maximum, une promesse claire." });
    } else if (v.ctr >= Math.max(0.07, refCtr * 1.4)) {
      out.push({ level: "good", area: "miniature", title: `Excellent taux de clic (${pct(v.ctr)})`, advice: "Ce couple miniature + titre fonctionne : réutilisez son style (cadrage, couleurs, formulation) sur les prochaines vidéos." });
    }
  }

  if (v.retention30s !== null) {
    const limit = isShort ? 0.7 : 0.6;
    if (v.retention30s < limit) {
      out.push({
        level: "bad",
        area: "accroche",
        title: `${pct(1 - v.retention30s)} du public part ${isShort ? "dans les premières secondes" : "avant 30 secondes"}`,
        advice: isShort ? "Commencez par l'image la plus forte, sans introduction : la première seconde décide." : "Supprimez le générique et les présentations. Annoncez tout de suite ce que la personne va obtenir, puis montrez un premier résultat dans les 15 premières secondes.",
      });
    }
  }

  if (v.avgViewPercent !== null) {
    const ref = v.channel.avgViewPercent ?? (isShort ? 70 : 40);
    if (v.avgViewPercent < ref * 0.75) {
      out.push({ level: "warn", area: "contenu", title: `Regardée à ${Math.round(v.avgViewPercent)} % en moyenne`, advice: "Le public décroche en route : regardez les passages signalés plus bas et resserrez le montage (coupes plus fréquentes, relances « dans un instant… »)." });
    } else if (v.avgViewPercent > ref * 1.25 && v.avgViewPercent >= (isShort ? 80 : 45)) {
      out.push({ level: "good", area: "contenu", title: `Très bien regardée (${Math.round(v.avgViewPercent)} %)`, advice: "Le rythme de cette vidéo est un modèle pour les suivantes." });
    }
  }

  // Bon taux de clic + bonne rétention mais peu d'impressions : YouTube n'a pas encore « poussé » la vidéo, ou le sujet est trop étroit.
  const goodHook = (v.ctr ?? 0) >= refCtr && (v.avgViewPercent ?? 0) >= (v.channel.avgViewPercent ?? 40);
  if (!isShort && goodHook && v.impressions !== null && v.channel.impressions && v.impressions < v.channel.impressions * 0.5) {
    out.push({ level: "warn", area: "sujet", title: "Peu d'impressions malgré de bons signaux", advice: "La vidéo plaît à ceux qui la voient, mais YouTube la montre peu : sujet trop niche ou mots-clés peu recherchés. Élargissez l'angle du titre, partagez-la (communauté, réseaux) et reliez-la depuis vos vidéos populaires (écran de fin, commentaire épinglé)." });
  }

  if (v.subscribersGained !== null && v.views >= 300 && v.channel.subsPer1000) {
    const per1000 = (v.subscribersGained / v.views) * 1000;
    if (per1000 < v.channel.subsPer1000 * 0.5) {
      out.push({ level: "warn", area: "abonnement", title: "Convertit peu en abonnés", advice: "Ajoutez une raison de s'abonner liée à la suite (« la partie 2 arrive… ») au moment le plus fort de la vidéo, pas à la fin." });
    } else if (per1000 > v.channel.subsPer1000 * 2) {
      out.push({ level: "good", area: "abonnement", title: `Recrute beaucoup d'abonnés (${Math.round(per1000 * 10) / 10} pour 1 000 vues)`, advice: "Ce sujet attire votre public cible : faites-en une série et mettez cette vidéo en avant sur la page de la chaîne." });
    }
  }

  if (v.outlier !== null && v.outlier >= 3) {
    out.push({ level: "good", area: "sujet", title: `×${String(v.outlier).replace(".", ",")} par rapport à vos vidéos habituelles`, advice: "Sujet gagnant : déclinez-le (suite, variante, version Short) tant que l'intérêt est là." });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Rapports d'impressions (Reporting API, CSV)
// ─────────────────────────────────────────────────────────────

export interface ReachRow {
  day: string;
  videoId: string;
  impressions: number;
  ctr: number;
}

/** CSV « channel_reach_basic_a1 » : date (AAAAMMJJ), channel_id, video_id, video_thumbnail_impressions, video_thumbnail_impressions_ctr. */
export function parseReachCsv(csv: string): ReachRow[] {
  const lines = csv.replace(/\r/g, "").split("\n").filter(Boolean);
  if (lines.length < 2) return [];
  const head = lines[0].split(",").map((h) => h.trim());
  const col = (name: string) => head.indexOf(name);
  const [iDate, iVideo, iImp, iCtr] = [col("date"), col("video_id"), col("video_thumbnail_impressions"), col("video_thumbnail_impressions_ctr")];
  if (iDate < 0 || iVideo < 0 || iImp < 0) return [];
  const rows: ReachRow[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    const d = c[iDate]?.trim() ?? "";
    const day = /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d;
    const impressions = Number(c[iImp]);
    let ctr = iCtr >= 0 ? Number(c[iCtr]) : 0;
    if (ctr > 1) ctr /= 100; // certaines versions l'expriment en pourcentage
    if (c[iVideo] && Number.isFinite(impressions)) rows.push({ day, videoId: c[iVideo].trim(), impressions, ctr: Number.isFinite(ctr) ? ctr : 0 });
  }
  return rows;
}

/** Taux de clic global d'un ensemble de jours : moyenne pondérée par les impressions. */
export function weightedCtr(rows: readonly Pick<ReachRow, "impressions" | "ctr">[]): number | null {
  const imp = rows.reduce((s, r) => s + r.impressions, 0);
  return imp > 0 ? rows.reduce((s, r) => s + r.impressions * r.ctr, 0) / imp : null;
}

// ─────────────────────────────────────────────────────────────
// Doublage : quelle part des vues vient des pays de chaque langue
// ─────────────────────────────────────────────────────────────

export const DUB_LANGUAGES = ["en", "es", "hi"] as const;
export type DubLanguage = (typeof DUB_LANGUAGES)[number];
export const DUB_LABEL: Record<DubLanguage, string> = { en: "Anglais", es: "Espagnol", hi: "Hindi" };

export const LANGUAGE_COUNTRIES: Record<DubLanguage, string[]> = {
  en: ["US", "GB", "CA", "AU", "NZ", "IE", "ZA", "NG", "GH", "KE", "PH", "SG", "JM", "UG", "ZM", "ZW"],
  es: ["ES", "MX", "AR", "CO", "PE", "CL", "VE", "EC", "GT", "CU", "BO", "DO", "HN", "PY", "SV", "NI", "CR", "PA", "UY", "PR"],
  hi: ["IN"],
};

export function languageShares(countries: readonly { country: string; views: number }[]): Record<DubLanguage, number> {
  const total = countries.reduce((s, c) => s + c.views, 0);
  const share = (lang: DubLanguage) => (total > 0 ? countries.filter((c) => LANGUAGE_COUNTRIES[lang].includes(c.country)).reduce((s, c) => s + c.views, 0) / total : 0);
  return { en: share("en"), es: share("es"), hi: share("hi") };
}

export function parseLanguages(value: string | null | undefined): DubLanguage[] {
  return (value ?? "").split(",").map((s) => s.trim()).filter((s): s is DubLanguage => (DUB_LANGUAGES as readonly string[]).includes(s));
}

// ─────────────────────────────────────────────────────────────
// Commentaires et idées
// ─────────────────────────────────────────────────────────────

const QUESTION_WORDS = /\b(comment|pourquoi|combien|quand|quel(le)?s?|est-ce que|peux-tu|pouvez-vous|tu peux|vous pouvez|how|why|what|which|when|can you|could you|cómo|por qué|cuál|qué)\b/i;

/** Un commentaire qui pose une question (ou demande une vidéo) : souvent une idée de prochaine vidéo. */
export function isQuestion(text: string): boolean {
  const t = text.trim();
  if (t.length < 12) return false;
  return t.includes("?") || QUESTION_WORDS.test(t) || /\b(fais|faites|fait) (une|un) (vidéo|tuto)|\bune vidéo sur\b|\bmake a video\b/i.test(t);
}

/**
 * Intérêt d'une idée venue d'un concurrent (0-100) : force du score outlier (×3 → 50, ×10 → 100) et fraîcheur
 * (un sujet qui explose cette semaine vaut plus qu'il y a trois mois).
 */
export function competitorIdeaScore(outlier: number, ageDays: number): number {
  const strength = Math.min(1, Math.log(Math.max(1, outlier)) / Math.log(10));
  const freshness = Math.max(0.3, 1 - ageDays / 120);
  return Math.round(strength * freshness * 100);
}

/** Intérêt d'un terme de recherche YouTube qui t'amène déjà des vues : plus il en amène, plus c'est un sujet à creuser. */
export function searchIdeaScore(views: number, maxViews: number): number {
  if (maxViews <= 0) return 0;
  return Math.round(20 + 60 * (Math.log(1 + views) / Math.log(1 + maxViews)));
}

// ─────────────────────────────────────────────────────────────
// Formats d'affichage
// ─────────────────────────────────────────────────────────────

const NF = new Intl.NumberFormat("fr-FR");
export function formatBig(n: number): string {
  const abs = Math.abs(n);
  const short = (v: number, unit: string) => `${(Math.round(v * 10) / 10).toString().replace(".", ",")} ${unit}`;
  if (abs >= 1e9) return short(n / 1e9, "Md");
  if (abs >= 1e6) return short(n / 1e6, "M");
  if (abs >= 10_000) return short(n / 1e3, "k");
  return NF.format(n);
}

export const formatHours = (minutes: number) => `${formatBig(Math.round(minutes / 60))} h`;

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export const formatPct = (ratio: number | null, digits = 1) => (ratio === null ? "—" : `${(Math.round(ratio * 100 * 10 ** digits) / 10 ** digits).toString().replace(".", ",")} %`);
export const formatRatio = (x: number) => `×${String(x).replace(".", ",")}`;
