import { CircleAlert, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import type { Insight, InsightSeverity } from "@/lib/seo/insights/types";
import { cn } from "@/lib/utils";
import { INSIGHTS_DESCRIPTION, INSIGHTS_EMPTY_TEXT, INSIGHTS_ERROR_TEXT, INSIGHTS_TITLE, SEVERITY_BADGE_CLASS, SEVERITY_LABEL } from "./labels";

const SEVERITY_ICON: Record<InsightSeverity, LucideIcon> = { critical: CircleAlert, warning: TriangleAlert, info: Info };

const EMPTY_LINE = "rounded-lg bg-surface-sunken px-4 py-3 text-sm text-muted-foreground";

/** Présentation des points d'attention, en liste compacte : `insights` null = lecture en échec. */
export function InsightsPanel({ insights }: { insights: Insight[] | null }) {
  return (
    <section aria-labelledby="points-attention-titre" className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3 sm:p-4">
      <header>
        <h2 id="points-attention-titre" className="type-section-title text-balance">
          {INSIGHTS_TITLE}
        </h2>
        <p className="type-body mt-1 max-w-prose text-muted-foreground">{INSIGHTS_DESCRIPTION}</p>
      </header>
      {insights === null ? (
        <p role="status" className={EMPTY_LINE}>
          {INSIGHTS_ERROR_TEXT}
        </p>
      ) : insights.length === 0 ? (
        <p role="status" className={EMPTY_LINE}>
          {INSIGHTS_EMPTY_TEXT}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {insights.map((i) => {
            const Icon = SEVERITY_ICON[i.severity];
            return (
              <li key={i.id} className="flex min-w-0 flex-col gap-2 py-3 text-sm last:pb-0 sm:flex-row sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", SEVERITY_BADGE_CLASS[i.severity])}>
                      <Icon className="size-3 shrink-0" aria-hidden />
                      {SEVERITY_LABEL[i.severity]}
                    </span>
                    <span className="font-semibold tabular-nums">{i.figure}</span>
                    <span className="text-xs text-muted-foreground">{i.period}</span>
                  </div>
                  <p className="font-medium break-words text-pretty">{i.title}</p>
                  <p className="max-w-prose text-muted-foreground">{i.action}</p>
                </div>
                <Link href={i.href} className={cn(buttonVariants({ variant: "outline" }), "self-start sm:self-center")}>
                  {i.hrefLabel}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
