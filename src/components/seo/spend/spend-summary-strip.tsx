import { Gauge } from "lucide-react";
import Link from "next/link";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { alertLabel, collectionStateLabel, monthLabel, type SpendSummary } from "@/lib/seo/spend-summary-core";
import { cn } from "@/lib/utils";
import { alertTextClass, barClass, CAP_HELP, progressLabel, progressValueText, spentSentence } from "./logic";

/** Ligne compacte du compteur de dépense DataForSEO (page Projets). `settingsHref` : lien vers le détail, si pertinent. */
export function SpendSummaryStrip({ summary, settingsHref, className }: { summary: SpendSummary; settingsHref?: string; className?: string }) {
  const s = summary;
  const state =
    s.collection.state === "not_configured" ? collectionStateLabel("not_configured") : s.alertLevel === "cap_reached" ? collectionStateLabel("paused") : alertLabel(s.alertLevel);
  return (
    <section aria-label="Dépense DataForSEO du mois" className={cn("relative rounded-xl border border-border bg-card px-4 py-3 text-card-foreground", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Gauge className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 basis-56 space-y-1.5">
          <p className="text-sm">
            <span className="font-medium">{spentSentence(s)}</span> <span className="text-muted-foreground">({monthLabel(s.month)})</span>
          </p>
          <div
            role="progressbar"
            aria-label={progressLabel(s)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={s.percentUsed}
            aria-valuetext={progressValueText(s)}
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            <div className={cn("h-full rounded-full", barClass(s.alertLevel))} style={{ width: `${s.percentUsed}%` }} />
          </div>
        </div>
        <p className={cn("text-sm font-medium", alertTextClass(s.alertLevel))}>{state}</p>
        <InfoTip label="plafond mensuel" text={CAP_HELP} />
        {settingsHref && (
          <Link href={settingsHref} className="text-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-2">
            Voir le détail
          </Link>
        )}
      </div>
    </section>
  );
}
