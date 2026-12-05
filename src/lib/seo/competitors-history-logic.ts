/**
 * Historique mensuel des concurrents : logique PURE (aucun import serveur, testée dans competitors-history-logic.test.ts).
 *
 * Un instantané = les chiffres d'un domaine pour UN mois civil UTC (`AAAA-MM`), pris dans la « Vue d'un domaine » (Labs) et,
 * s'il existe en cache, dans le résumé Backlinks. Valeur inconnue = `null`, jamais 0. Rien n'est une tendance tant qu'un
 * domaine a moins de deux mois relevés.
 */
import type { DomainBucketStat, DomainViewData } from "./competitors-types";
import { authorityFromRank } from "./backlinks/authority";

/** Chiffres d'un instantané (colonnes de `SeoCompetitorSnapshot`). */
export interface SnapshotMetrics {
  organicTraffic: number | null;
  keywordsCount: number | null;
  top3: number | null;
  top10: number | null;
  authority: number | null;
  referringDomains: number | null;
}

export const SNAPSHOT_METRIC_KEYS = ["organicTraffic", "keywordsCount", "top3", "top10", "authority", "referringDomains"] as const satisfies ReadonlyArray<keyof SnapshotMetrics>;
export type SnapshotMetricKey = (typeof SNAPSHOT_METRIC_KEYS)[number];

export interface MonthlySnapshot extends SnapshotMetrics {
  /** `AAAA-MM` (UTC). */
  month: string;
}

/** Extrait du résumé Backlinks utile à l'instantané (rang DataForSEO 0-1000 et domaines référents). */
export interface BacklinksExtract {
  rank: number | null;
  referringDomains: number | null;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const isMonth = (value: unknown): value is string => typeof value === "string" && MONTH_RE.test(value);

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const num = (v: unknown): number | null => (finite(v) ? v : null);
const count = (v: unknown): number | null => (finite(v) && v >= 0 ? Math.round(v) : null);

/** Mois UTC (`AAAA-MM`) d'une date de collecte ; null si la date est illisible. C'est la date des DONNÉES, pas celle du jour. */
export function monthOf(collectedAt: Date | string | number | null | undefined): string | null {
  if (collectedAt === null || collectedAt === undefined) return null;
  const d = collectedAt instanceof Date ? collectedAt : new Date(collectedAt);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** `2026-10` → « octobre 2026 » ; une valeur illisible est rendue telle quelle. */
export function monthLabel(month: string): string {
  const names = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  if (!isMonth(month)) return month;
  return `${names[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

const bucketCount = (buckets: DomainBucketStat[] | undefined, id: string): number | null => count(buckets?.find((b) => b.id === id)?.count);

/**
 * Instantané d'une vue de domaine. `top3` = tranche 1-3 ; `top10` = tranches 1-3 + 4-10 (null si l'une des deux manque :
 * jamais une somme partielle). `authority` = rang Backlinks / 10 arrondi (0-100) ; `referringDomains` vient du résumé
 * Backlinks quand il est connu. Null si la date de collecte est illisible.
 */
export function snapshotFromDomainView(data: DomainViewData, collectedAt: Date | string | null | undefined, backlinks?: BacklinksExtract | null): MonthlySnapshot | null {
  const month = monthOf(collectedAt);
  if (!month) return null;
  const top3 = bucketCount(data.buckets, "top3");
  const mid = bucketCount(data.buckets, "4-10");
  return {
    month,
    organicTraffic: num(data.estimatedTraffic),
    keywordsCount: count(data.organicKeywords),
    top3,
    top10: top3 !== null && mid !== null ? top3 + mid : null,
    authority: authorityFromRank(backlinks?.rank),
    referringDomains: count(backlinks?.referringDomains),
  };
}

/**
 * Fusion au sein d'un mois : les valeurs connues de la nouvelle lecture remplacent les anciennes ; une valeur nouvelle
 * `null` n'écrase jamais une valeur connue.
 */
export function mergeMetrics(existing: SnapshotMetrics | null | undefined, incoming: SnapshotMetrics): SnapshotMetrics {
  const out = {} as SnapshotMetrics;
  for (const key of SNAPSHOT_METRIC_KEYS) out[key] = incoming[key] ?? existing?.[key] ?? null;
  return out;
}

/** Les deux jeux de chiffres sont-ils identiques ? */
export function sameMetrics(a: SnapshotMetrics | null | undefined, b: SnapshotMetrics): boolean {
  return a != null && SNAPSHOT_METRIC_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));
}

// ─────────────────────────────────────────────────────────────
// Séries pour les courbes
// ─────────────────────────────────────────────────────────────

export interface HistoryRow extends SnapshotMetrics {
  domain: string;
  month: string;
}

export interface DomainHistory {
  domain: string;
  /** Vrai pour le site lui-même. */
  isSite: boolean;
  /** Points triés du plus ancien au plus récent mois. */
  points: MonthlySnapshot[];
  /** Au moins deux mois relevés : seul cas où l'on peut parler d'évolution. */
  hasTrend: boolean;
}

export const hasTrend = (points: ReadonlyArray<unknown>): boolean => points.length >= 2;

/**
 * Séries par domaine : le site d'abord, puis les concurrents dans l'ordre donné. Un domaine sans relevé a une série vide.
 * Les lignes d'un mois illisible ou d'un domaine inconnu sont ignorées ; un doublon (même domaine et mois) garde la dernière ligne.
 */
export function buildHistorySeries(rows: ReadonlyArray<HistoryRow>, siteDomain: string, competitorDomains: ReadonlyArray<string>): DomainHistory[] {
  const order = [siteDomain, ...competitorDomains.filter((d, i) => d !== siteDomain && competitorDomains.indexOf(d) === i)];
  const byDomain = new Map<string, Map<string, MonthlySnapshot>>(order.map((d) => [d, new Map()]));
  for (const row of rows) {
    const months = byDomain.get(row.domain);
    if (!months || !isMonth(row.month)) continue;
    const { domain: _domain, ...rest } = row;
    void _domain;
    months.set(row.month, rest);
  }
  return order.map((domain) => {
    const points = [...(byDomain.get(domain)?.values() ?? [])].sort((a, b) => a.month.localeCompare(b.month));
    return { domain, isSite: domain === siteDomain, points, hasTrend: hasTrend(points) };
  });
}
