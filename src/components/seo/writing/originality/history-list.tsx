import type { OriginalityHistoryItem } from "./overview";
import { cn } from "@/lib/utils";
import { LEVEL_LABELS, historyEntries, levelClasses } from "./logic";

/** Relevés précédents (du plus récent au plus ancien) avec note, niveau en texte et badge courant / périmé. */
export function HistoryList({ history, currentId, timeZone }: { history: OriginalityHistoryItem[]; currentId: string | null; timeZone?: string }) {
  const entries = historyEntries(history, currentId, timeZone ? { timeZone } : undefined);
  if (entries.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {entries.map((e) => (
        <li key={e.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-muted-foreground">{e.date}</span>
          <span className={cn("font-medium tabular-nums", levelClasses(e.level).text)}>{e.score}/100</span>
          <span className="text-muted-foreground">{LEVEL_LABELS[e.level]}</span>
          {e.current && <span className="rounded-full border border-border px-2 py-0.5 text-xs">courant</span>}
          {e.stale && <span className="rounded-full border border-amber-500/40 px-2 py-0.5 text-xs text-amber-500">périmé</span>}
        </li>
      ))}
    </ul>
  );
}
