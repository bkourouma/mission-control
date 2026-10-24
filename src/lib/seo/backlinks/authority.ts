/**
 * Autorité de domaine : conversions et courbe d'évolution (module PUR).
 * Autorité 0-100 = rang DataForSEO (0-1000) / 10 : une estimation, pas une mesure officielle.
 */
import type { HistoryPoint, SnapshotSummary } from "./types";

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Rang DataForSEO (0-1000) → autorité entière 0-100 ; inconnu ou invalide → null. */
export function authorityFromRank(rank: number | null | undefined): number | null {
  if (!finite(rank)) return null;
  return Math.min(100, Math.max(0, Math.round(rank / 10)));
}

/** Écart d'autorité (courante moins précédente) ; null si l'une est inconnue. */
export function authorityDelta(current: number | null, previous: number | null): number | null {
  if (!finite(current) || !finite(previous)) return null;
  return current - previous;
}

/** Part des liens dofollow, 0-100 (1 décimale) ; null si inconnue ou si le total est nul. */
export function dofollowPercent(dofollow: number | null, nofollow: number | null): number | null {
  if (!finite(dofollow) || !finite(nofollow)) return null;
  const total = dofollow + nofollow;
  if (total <= 0) return null;
  return Math.round((dofollow / total) * 1000) / 10;
}

export interface AuthorityPoint {
  /** Date ISO (ou AAAA-MM-JJ pour l'historique). */
  date: string;
  authority: number | null;
  source: "snapshot" | "history";
}

const time = (date: string): number => {
  const t = Date.parse(date);
  return Number.isNaN(t) ? 0 : t;
};

/**
 * Courbe d'autorité : points de l'historique strictement antérieurs au premier instantané, puis un point par instantané
 * (les instantanés l'emportent). Triée par date croissante ; seuls les points d'autorité connue sont gardés.
 */
export function buildAuthorityCurve(series: SnapshotSummary[], history: HistoryPoint[]): AuthorityPoint[] {
  const snapshots: AuthorityPoint[] = series.map((s) => ({
    date: s.date,
    authority: finite(s.authority) ? s.authority : authorityFromRank(s.rank),
    source: "snapshot" as const,
  }));
  // Comparaison au jour près : un point d'historique du même jour que le premier instantané n'est pas « antérieur ».
  const firstDay = series.length > 0 ? series.map((s) => s.date.slice(0, 10)).sort()[0] : null;
  const past: AuthorityPoint[] = history
    .filter((h) => firstDay === null || h.date.slice(0, 10) < firstDay)
    .map((h) => ({ date: h.date, authority: authorityFromRank(h.rank), source: "history" as const }));
  return [...past, ...snapshots].filter((p) => p.authority !== null).sort((a, b) => time(a.date) - time(b.date));
}

export type AuthorityTone = "good" | "ok" | "weak" | "unknown";

/** Niveau d'autorité : ≥ 60 forte, 30 à 59 moyenne, < 30 faible. */
export function authorityLevel(authority: number | null): { label: string; tone: AuthorityTone } {
  if (!finite(authority)) return { label: "Inconnue", tone: "unknown" };
  if (authority >= 60) return { label: "Forte", tone: "good" };
  if (authority >= 30) return { label: "Moyenne", tone: "ok" };
  return { label: "Faible", tone: "weak" };
}
