/** Rétention des instantanés de backlinks : calcul PUR des instantanés à supprimer. */
import { SNAPSHOT_RETENTION } from "./types";

/** Ids à supprimer : tous sauf les `keep` instantanés les plus récents (tri par date décroissante, puis id). */
export function snapshotIdsToPrune(
  snapshots: Array<{ id: string; date: Date | string }>,
  keep: number = SNAPSHOT_RETENTION,
): string[] {
  const keepCount = Math.max(0, Math.floor(keep));
  const time = (d: Date | string) => {
    const t = d instanceof Date ? d.getTime() : new Date(d).getTime();
    return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
  };
  const sorted = [...snapshots].sort((a, b) => {
    const diff = time(b.date) - time(a.date);
    if (diff !== 0 && !Number.isNaN(diff)) return diff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return sorted.slice(keepCount).map((s) => s.id);
}
