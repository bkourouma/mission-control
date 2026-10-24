/**
 * Comparaison d'autorité du site avec ses concurrents suivis (module PUR).
 */
import { authorityFromRank, dofollowPercent } from "./authority";
import type { AuthorityComparison, AuthorityRow, BacklinksSummary } from "./types";

export interface SummaryEntry {
  summary: BacklinksSummary;
  /** Date de collecte (ISO). */
  collectedAt: string;
}

const domainKey = (d: string): string => d.trim().toLowerCase().replace(/^www\./, "");

function toRow(domain: string, entry: SummaryEntry | null, isOwn: boolean): AuthorityRow {
  const s = entry?.summary;
  return {
    domain,
    isOwn,
    authority: authorityFromRank(s?.rank),
    rank: s?.rank ?? null,
    backlinks: s?.backlinks ?? null,
    referringDomains: s?.referringDomains ?? null,
    dofollowPercent: s ? dofollowPercent(s.dofollowBacklinks, s.nofollowBacklinks) : null,
    collectedAt: entry?.collectedAt ?? null,
    gapToOwn: null,
  };
}

export function buildAuthorityComparison(
  own: { domain: string; entry: SummaryEntry | null },
  competitors: Array<{ domain: string; entry: SummaryEntry | null }>,
): AuthorityComparison {
  const ownRow = toRow(own.domain, own.entry, true);
  const seen = new Set<string>([domainKey(own.domain)]);
  const rows: AuthorityRow[] = [ownRow];
  const missing: string[] = [];

  for (const c of competitors) {
    const key = domainKey(c.domain);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!c.entry) {
      missing.push(c.domain);
      continue;
    }
    const row = toRow(c.domain, c.entry, false);
    row.gapToOwn = row.authority !== null && ownRow.authority !== null ? row.authority - ownRow.authority : null;
    rows.push(row);
  }

  rows.sort((a, b) => {
    if (a.authority === null && b.authority !== null) return 1;
    if (a.authority !== null && b.authority === null) return -1;
    if (a.authority !== null && b.authority !== null && a.authority !== b.authority) return b.authority - a.authority;
    if (a.isOwn !== b.isOwn) return a.isOwn ? -1 : 1;
    return a.domain.localeCompare(b.domain);
  });

  return { rows, missing };
}
