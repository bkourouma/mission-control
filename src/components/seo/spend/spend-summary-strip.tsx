import { Gauge } from "lucide-react";
import Link from "next/link";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Progress } from "@/components/ui/progress";
import { alertLabel, collectionStateLabel, monthLabel, type SpendSummary } from "@/lib/seo/spend-summary-core";
import { cn } from "@/lib/utils";
import { alertTextClass, alertWord, CAP_HELP, progressLabel, progressTone, progressValueText, spentSentence } from "./logic";

/** Ligne compacte du compteur de dépense DataForSEO (page Projets). `settingsHref` : lien vers le détail, si pertinent. */
export function SpendSummaryStrip({ summary, settingsHref, className }: { summary: SpendSummary; settingsHref?: string; className?: string }) {
  const s = summary;
  const state =
    s.collection.state === "not_configured" ? collectionStateLabel("not_configured") : s.alertLevel === "cap_reached" ? collectionStateLabel("paused") : (alertWord(s.alertLevel) ?? alertLabel(s.alertLevel));
  return (
    <section aria-label="Dépense DataForSEO du mois" className={cn("relative rounded-xl border border-border bg-card px-4 py-3 text-card-foreground", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Gauge className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 basis-56 space-y-1.5">
          <p className="text-sm">
            <span className="font-medium">{spentSentence(s)}</span> <span className="text-muted-foreground">({monthLabel(s.month)})</span>
          </p>
          <Progress
            value={s.percentUsed}
            label={progressLabel(s)}
            valueText={progressValueText(s)}
            tone={progressTone(s.alertLevel)}
            showValue={false}
            hideLabel
          />
        </div>
        <p className={cn("text-sm font-medium", alertTextClass(s.alertLevel))}>{state}</p>
        <InfoTip label="plafond mensuel" text={CAP_HELP} />
        {settingsHref && (
          <Link href={settingsHref} className="text-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:py-3">
            Voir le détail
          </Link>
        )}
      </div>
    </section>
  );
}
