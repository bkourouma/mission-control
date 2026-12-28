import { GitMerge } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { RecommendationStatus } from "@/lib/seo/superviseur/types";
import { cn } from "@/lib/utils";
import { STAGES, stageById, stageTotals } from "./logic";
import type { StageId } from "./types";

const CARD = "flex h-full w-full min-w-0 flex-col items-start justify-start gap-1 rounded-xl border bg-card p-2 text-left whitespace-normal sm:p-3";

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
    <section aria-label="Recommandations par étape" className="min-w-0 space-y-2">
      <ul className="grid grid-cols-3 gap-2 lg:grid-cols-5">
        {STAGES.map((stage) => {
          const total = totals?.[stage.id] ?? 0;
          const highlight = stage.id === "ready" && total > 0;
          const pressed = active === stage.id;
          return (
            <li key={stage.id} className={cn("min-w-0", stage.id === "closed" && "col-span-2 lg:col-span-1")}>
              {totals === null ? (
                <div className={cn(CARD, "border-border overflow-hidden")} role="status" aria-busy="true" aria-label={`${stage.label} : chargement`}>
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-7 w-10" />
                </div>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onSelect(stage.id)}
                  aria-pressed={pressed}
                  aria-label={`${stage.label} : ${total}`}
                  title={stage.hint}
                  className={cn(
                    CARD,
                    "pointer-coarse:h-full",
                    highlight && "border-ok bg-ok/10 dark:border-ok dark:bg-ok/10",
                    pressed && "border-primary ring-2 ring-primary/40 dark:border-primary",
                  )}
                >
                  <span className={cn("type-caption flex min-w-0 items-center gap-1.5 break-words", highlight ? "font-semibold text-foreground" : "text-muted-foreground")}>
                    {highlight && <GitMerge className="size-4 shrink-0 text-success" aria-hidden />}
                    {stage.label}
                  </span>
                  <span className={cn("type-metric max-sm:text-xl max-sm:leading-7", highlight && "text-success")}>{total}</span>
                  <span className="type-caption hidden font-normal text-muted-foreground sm:block">{stage.hint}</span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="type-caption min-w-0 text-muted-foreground">
          {active ? `Affiché : ${stageById(active).label}. ${stageById(active).hint}.` : "Choisissez une étape pour filtrer la liste."}
        </p>
        <Button type="button" variant="link" size="sm" onClick={() => onSelect("")} aria-pressed={active === ""} className="aria-pressed:underline">
          Tout afficher
        </Button>
      </div>
    </section>
  );
}
