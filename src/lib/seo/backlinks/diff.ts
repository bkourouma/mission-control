/**
 * Nouveaux et perdus entre deux instantanés (module PUR).
 */
import type { BacklinkRow, BacklinksDiff, BacklinksDiffCounts, ReferringDomainRow } from "./types";

export interface SnapshotDiffSide {
  backlinks: BacklinkRow[];
  referringDomainRows: ReferringDomainRow[];
  truncated: { backlinks: boolean; referringDomains: boolean };
}

/** Clé stable d'un lien : adresses sans espaces ni fragment. */
export function linkKey(row: Pick<BacklinkRow, "urlFrom" | "urlTo">): string {
  const clean = (u: string) => u.replace(/\s+/g, "").replace(/#.*$/, "");
  return `${clean(row.urlFrom)}\u0000${clean(row.urlTo)}`;
}

const domainKey = (domain: string): string => domain.trim().toLowerCase().replace(/^www\./, "");

function uniqueBy<T>(rows: T[], key: (r: T) => string): Map<string, T> {
  const map = new Map<string, T>();
  for (const r of rows) {
    const k = key(r);
    if (!map.has(k)) map.set(k, r);
  }
  return map;
}

function onlyIn<T>(from: Map<string, T>, other: Map<string, T>): T[] {
  return [...from].filter(([k]) => !other.has(k)).map(([, v]) => v);
}

/** Rang décroissant, inconnu en dernier, puis ordre stable par clé. */
function byRankDesc<T>(rank: (r: T) => number | null, tie: (r: T) => string) {
  return (a: T, b: T): number => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra === null && rb !== null) return 1;
    if (ra !== null && rb === null) return -1;
    if (ra !== null && rb !== null && ra !== rb) return rb - ra;
    return tie(a).localeCompare(tie(b));
  };
}

export function diffSnapshots(previous: SnapshotDiffSide, current: SnapshotDiffSide): BacklinksDiff {
  const prevLinks = uniqueBy(previous.backlinks, linkKey);
  const curLinks = uniqueBy(current.backlinks, linkKey);
  const prevDomains = uniqueBy(previous.referringDomainRows, (r) => domainKey(r.domain));
  const curDomains = uniqueBy(current.referringDomainRows, (r) => domainKey(r.domain));

  const linkSort = byRankDesc<BacklinkRow>((r) => r.domainRank, linkKey);
  const domainSort = byRankDesc<ReferringDomainRow>((r) => r.rank, (r) => domainKey(r.domain));

  return {
    newLinks: onlyIn(curLinks, prevLinks).sort(linkSort),
    lostLinks: onlyIn(prevLinks, curLinks).sort(linkSort),
    newDomains: onlyIn(curDomains, prevDomains).sort(domainSort),
    lostDomains: onlyIn(prevDomains, curDomains).sort(domainSort),
    approximate:
      previous.truncated.backlinks ||
      current.truncated.backlinks ||
      previous.truncated.referringDomains ||
      current.truncated.referringDomains,
  };
}

export function diffCounts(diff: BacklinksDiff, previousDate: string): BacklinksDiffCounts {
  return {
    newLinks: diff.newLinks.length,
    lostLinks: diff.lostLinks.length,
    newDomains: diff.newDomains.length,
    lostDomains: diff.lostDomains.length,
    approximate: diff.approximate,
    previousDate,
  };
}
