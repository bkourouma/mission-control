/**
 * Logique pure des répartitions (temps de réponse, profondeur, codes HTTP) : tranches, pourcentages, vues.
 * Aucune dépendance React ni serveur.
 */
import type { DistributionBucketView, DistributionView } from "./types";

type Tone = DistributionBucketView["tone"];

/** Pourcentages entiers qui somment à 100 (méthode du plus grand reste). Total 0 : que des zéros. */
export function largestRemainderPercents(counts: readonly number[]): number[] {
  const safe = counts.map((c) => (Number.isFinite(c) && c > 0 ? c : 0));
  const total = safe.reduce((a, b) => a + b, 0);
  if (total <= 0) return safe.map(() => 0);
  const exact = safe.map((c) => (c / total) * 100);
  const floors = exact.map((x) => Math.floor(x));
  let reste = 100 - floors.reduce((a, b) => a + b, 0);
  // Les plus grands restes reçoivent l'unité manquante ; à égalité, la tranche la plus à gauche.
  const ordre = exact.map((x, i) => ({ i, frac: x - floors[i] })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of ordre) {
    if (reste <= 0) break;
    if (safe[i] > 0) {
      floors[i] += 1;
      reste -= 1;
    }
  }
  return floors;
}

/** Pourcentages d'une répartition, dans l'ordre de ses tranches. */
export function distributionPercents(view: DistributionView): number[] {
  return largestRemainderPercents(view.buckets.map((b) => b.count));
}

/** Largeur exacte (0-100) de chaque segment de la barre, proportionnelle au nombre. */
export function distributionWidths(view: DistributionView): number[] {
  const total = view.buckets.reduce((a, b) => a + Math.max(0, b.count), 0);
  return view.buckets.map((b) => (total > 0 ? (Math.max(0, b.count) / total) * 100 : 0));
}

/** Texte de l'alternative du graphique : « Temps de réponse : 0 à 0,5 s : 12 (60 %), … ». */
export function distributionSummary(view: DistributionView): string {
  if (view.total <= 0) return `${view.title} : aucune donnée.`;
  const pct = distributionPercents(view);
  const nf = new Intl.NumberFormat("fr-FR");
  return `${view.title} : ${view.buckets.map((b, i) => `${b.label} : ${nf.format(b.count)} (${pct[i]} %)`).join(", ")}.`;
}

// --- Temps de réponse ---

export const RESPONSE_TIME_BUCKETS: readonly { id: string; label: string; tone: Tone }[] = [
  { id: "rt-0-500", label: "0 à 0,5 s", tone: "good" },
  { id: "rt-500-1000", label: "0,5 à 1 s", tone: "good" },
  { id: "rt-1000-3000", label: "1 à 3 s", tone: "warn" },
  { id: "rt-3000-plus", label: "Plus de 3 s", tone: "bad" },
];

/** Indice de la tranche (0 à 3) d'un temps de réponse en ms ; null si la valeur est absente ou invalide. */
export function bucketResponseTime(ms: number | null | undefined): number | null {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return null;
  if (ms <= 500) return 0;
  if (ms <= 1000) return 1;
  if (ms <= 3000) return 2;
  return 3;
}

function toView(id: string, title: string, description: string, defs: readonly { id: string; label: string; tone: Tone }[], counts: number[]): DistributionView {
  const buckets = defs.map((d, i) => ({ id: d.id, label: d.label, tone: d.tone, count: counts[i] }));
  return { id, title, description, buckets, total: counts.reduce((a, b) => a + b, 0) };
}

export function buildResponseTimeDistribution(values: readonly (number | null)[]): DistributionView {
  const counts = RESPONSE_TIME_BUCKETS.map(() => 0);
  for (const v of values) {
    const i = bucketResponseTime(v);
    if (i !== null) counts[i] += 1;
  }
  return toView("response-time", "Temps de réponse", "Délai de réponse du serveur pour la page HTML.", RESPONSE_TIME_BUCKETS, counts);
}

// --- Profondeur ---

export const DEPTH_BUCKETS: readonly { id: string; label: string; tone: Tone }[] = [
  { id: "depth-0", label: "Niveau 0", tone: "good" },
  { id: "depth-1", label: "Niveau 1", tone: "good" },
  { id: "depth-2", label: "Niveau 2", tone: "good" },
  { id: "depth-3", label: "Niveau 3", tone: "neutral" },
  { id: "depth-4", label: "Niveau 4", tone: "warn" },
  { id: "depth-5-plus", label: "Niveau 5 et plus", tone: "bad" },
];

export function buildDepthDistribution(depths: readonly (number | null)[]): DistributionView {
  const counts = DEPTH_BUCKETS.map(() => 0);
  for (const d of depths) {
    if (d === null || d === undefined || !Number.isFinite(d) || d < 0) continue;
    counts[Math.min(5, Math.floor(d))] += 1;
  }
  return toView("depth", "Profondeur des pages", "Nombre de clics depuis la page d'accueil.", DEPTH_BUCKETS, counts);
}

// --- Codes HTTP ---

export const STATUS_BUCKETS: readonly { id: string; label: string; tone: Tone }[] = [
  { id: "status-2xx", label: "2xx (succès)", tone: "good" },
  { id: "status-3xx", label: "3xx (redirections)", tone: "neutral" },
  { id: "status-4xx", label: "4xx (erreurs client)", tone: "warn" },
  { id: "status-5xx", label: "5xx (erreurs serveur)", tone: "bad" },
  { id: "status-none", label: "Sans réponse", tone: "bad" },
];

/** Code absent, inférieur à 200 ou à partir de 600 : compté « sans réponse » (hypothèse prudente). */
export function buildStatusDistribution(codes: readonly (number | null)[]): DistributionView {
  const counts = STATUS_BUCKETS.map(() => 0);
  for (const c of codes) {
    if (c === null || c === undefined || !Number.isFinite(c) || c < 200 || c >= 600) counts[4] += 1;
    else counts[Math.floor(c / 100) - 2] += 1;
  }
  return toView("status", "Codes de réponse HTTP", "Réponse du serveur pour chaque page explorée.", STATUS_BUCKETS, counts);
}
