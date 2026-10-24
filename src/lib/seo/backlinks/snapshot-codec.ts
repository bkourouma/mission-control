/**
 * Passage entre un relevé brut (`SurveyData`) et un instantané enregistrable (`SnapshotData`), et relecture défensive du
 * JSON des répartitions (module PUR).
 */
import { anchorDistribution, topAnchors } from "./anchors";
import { authorityFromRank } from "./authority";
import {
  ANCHOR_CATEGORIES,
  type AnchorCategory,
  type AnchorContext,
  type AnchorShare,
  type BacklinkRow,
  type HistoryPoint,
  type ReferringDomainRow,
  type SnapshotData,
  type SnapshotDistributions,
  type SnapshotSummary,
  type SurveyData,
  type TopAnchor,
} from "./types";

function sortedCounts(record: Record<string, number>): Array<[string, number]> {
  return Object.entries(record)
    .filter(([, n]) => typeof n === "number" && Number.isFinite(n))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function buildSnapshotData(survey: SurveyData, ctx: AnchorContext): SnapshotData {
  const { summary } = survey;
  const distributions: SnapshotDistributions = {
    v: 1,
    anchors: anchorDistribution(survey.anchors.items, ctx),
    topAnchors: topAnchors(survey.anchors.items, ctx, 20),
    countries: sortedCounts(summary.countries).map(([code, count]) => ({ code, count })),
    tlds: sortedCounts(summary.tlds).map(([tld, count]) => ({ tld, count })),
    linkTypes: sortedCounts(summary.linkTypes).map(([type, count]) => ({ type, count })),
    history: survey.history ?? [],
    truncated: {
      backlinks: survey.backlinks.total > survey.backlinks.items.length,
      referringDomains: survey.referringDomains.total > survey.referringDomains.items.length,
    },
    spamScore: summary.spamScore,
    brokenBacklinks: summary.brokenBacklinks,
    referringPages: summary.referringPages,
  };

  const backlinks: BacklinkRow[] = survey.backlinks.items
    .filter((b) => !b.isLost)
    .map((b) => ({
      urlFrom: b.urlFrom,
      urlTo: b.urlTo,
      domainFrom: b.domainFrom,
      anchor: b.anchor,
      dofollow: b.dofollow,
      firstSeen: b.firstSeen,
      lastSeen: b.lastSeen,
      domainRank: b.domainFromRank,
    }));

  const referringDomainRows: ReferringDomainRow[] = survey.referringDomains.items
    .filter((d) => !d.lostDate)
    .map((d) => ({
      domain: d.domain,
      rank: d.rank,
      backlinks: d.backlinks ?? 0,
      firstSeen: d.firstSeen,
      country: d.country,
    }));

  return {
    date: survey.collectedAt,
    totalBacklinks: summary.backlinks,
    referringDomains: summary.referringDomains,
    dofollow: summary.dofollowBacklinks,
    nofollow: summary.nofollowBacklinks,
    rank: summary.rank,
    costUsd: survey.costUsd,
    distributions,
    backlinks,
    referringDomainRows,
  };
}

export function toSnapshotSummary(
  id: string,
  data: Pick<SnapshotData, "date" | "totalBacklinks" | "referringDomains" | "dofollow" | "nofollow" | "rank" | "costUsd">,
): SnapshotSummary {
  return {
    id,
    date: data.date,
    totalBacklinks: data.totalBacklinks,
    referringDomains: data.referringDomains,
    dofollow: data.dofollow,
    nofollow: data.nofollow,
    rank: data.rank,
    authority: authorityFromRank(data.rank),
    costUsd: data.costUsd,
  };
}

// ─────────────────────────────────────────────────────────────
// Relecture défensive
// ─────────────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function mapDefined<T>(items: unknown[], fn: (r: Record<string, unknown>) => T | null): T[] {
  const out: T[] = [];
  for (const it of items) {
    if (!isRecord(it)) continue;
    const r = fn(it);
    if (r !== null) out.push(r);
  }
  return out;
}

/** Relit le JSON des répartitions (texte ou objet déjà analysé) ; null si illisible ou d'une version inconnue. */
export function parseDistributions(raw: unknown): SnapshotDistributions | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isRecord(value) || value.v !== 1) return null;

  const categories = new Set<string>(ANCHOR_CATEGORIES);
  const anchors = mapDefined<AnchorShare>(list(value.anchors), (r) => {
    const backlinks = num(r.backlinks);
    const percent = num(r.percent);
    if (typeof r.category !== "string" || !categories.has(r.category) || backlinks === null || percent === null) return null;
    return { category: r.category as AnchorCategory, backlinks, percent };
  });
  const top = mapDefined<TopAnchor>(list(value.topAnchors), (r) => {
    const anchor = str(r.anchor);
    const backlinks = num(r.backlinks);
    if (anchor === null || backlinks === null || typeof r.category !== "string" || !categories.has(r.category)) return null;
    return { anchor, category: r.category as AnchorCategory, backlinks, referringDomains: num(r.referringDomains) };
  });
  const countries = mapDefined(list(value.countries), (r) => {
    const code = str(r.code);
    const count = num(r.count);
    return code !== null && count !== null ? { code, count } : null;
  });
  const tlds = mapDefined(list(value.tlds), (r) => {
    const tld = str(r.tld);
    const count = num(r.count);
    return tld !== null && count !== null ? { tld, count } : null;
  });
  const linkTypes = mapDefined(list(value.linkTypes), (r) => {
    const type = str(r.type);
    const count = num(r.count);
    return type !== null && count !== null ? { type, count } : null;
  });
  const history = mapDefined<HistoryPoint>(list(value.history), (r) => {
    const date = str(r.date);
    if (date === null) return null;
    return {
      date,
      rank: num(r.rank),
      backlinks: num(r.backlinks),
      referringDomains: num(r.referringDomains),
      newBacklinks: num(r.newBacklinks),
      lostBacklinks: num(r.lostBacklinks),
      newReferringDomains: num(r.newReferringDomains),
      lostReferringDomains: num(r.lostReferringDomains),
    };
  });
  const truncated = isRecord(value.truncated) ? value.truncated : {};

  return {
    v: 1,
    anchors,
    topAnchors: top,
    countries,
    tlds,
    linkTypes,
    history,
    truncated: { backlinks: truncated.backlinks === true, referringDomains: truncated.referringDomains === true },
    spamScore: num(value.spamScore),
    brokenBacklinks: num(value.brokenBacklinks),
    referringPages: num(value.referringPages),
  };
}

export function serializeDistributions(d: SnapshotDistributions): string {
  return JSON.stringify(d);
}
