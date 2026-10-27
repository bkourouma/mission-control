import { GitMerge } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { RecommendationStatus } from "@/lib/seo/superviseur/types";
import { cn } from "@/lib/utils";
import { STAGES, stageTotals } from "./logic";
import type { StageId } from "./types";

const CARD =
  "flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-3 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10";

/** Compteurs par grande étape, cliquables pour filtrer la liste. `counts` null = chargement. */
export function StatusCounters({
  counts,
  active,
  onSelect,
}: {
  counts: Record<RecommendationStatus, number> | null;
  active: StageId | "";
  onSelect: (stage: StageId | "") => void;
}) {
  const totals = counts ? stageTotals(counts) : null;

  return (
    <section aria-label="Recommandations par étape" className="space-y-2">
      <ul className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        {STAGES.map((stage) => {
          const total = totals?.[stage.id] ?? 0;
          const highlight = stage.id === "ready" && total > 0;
          const pressed = active === stage.id;
          return (
            <li key={stage.id} className={cn("min-w-0", stage.id === "closed" && "col-span-2 lg:col-span-1")}>
              {totals === null ? (
                <div className={cn(CARD, "border-border")} role="status" aria-busy="true" aria-label={`${stage.label} : chargement`}>
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-7 w-10" />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelect(stage.id)}
                  aria-pressed={pressed}
                  aria-label={`${stage.label} : ${total}`}
                  title={stage.hint}
                  className={cn(
                    CARD,
                    "w-full",
                    highlight ? "border-ok bg-ok/10 py-4 ring-1 ring-ok/40 hover:bg-ok/15" : "border-border",
                    pressed && "border-primary ring-2 ring-primary/40",
                  )}
                >
                  <span className={cn("flex items-center gap-1.5 text-xs leading-snug", highlight ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {highlight && <GitMerge className="size-4 shrink-0 text-ok" aria-hidden />}
                    {stage.label}
                  </span>
                  <span className={cn("font-semibold tracking-tight tabular-nums", highlight ? "text-3xl text-ok" : "text-2xl")}>{total}</span>
                  <span className="text-xs leading-snug text-muted-foreground">{stage.hint}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => onSelect("")}
        aria-pressed={active === ""}
        className="inline-flex min-h-8 items-center rounded-md px-1 text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:underline pointer-coarse:min-h-10"
      >
        Tout afficher
      </button>
    </section>
  );
}
