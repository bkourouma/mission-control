import Link from "next/link";
import type { Insight } from "@/lib/seo/insights/types";
import { cn } from "@/lib/utils";
import { INSIGHTS_DESCRIPTION, INSIGHTS_EMPTY_TEXT, INSIGHTS_ERROR_TEXT, INSIGHTS_TITLE, SEVERITY_BADGE_CLASS, SEVERITY_LABEL } from "./labels";

/** Présentation des points d'attention : `insights` null = lecture en échec. */
export function InsightsPanel({ insights }: { insights: Insight[] | null }) {
  return (
    <section aria-labelledby="points-attention-titre" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <header>
        <h2 id="points-attention-titre" className="text-lg font-semibold tracking-tight text-balance">
          {INSIGHTS_TITLE}
        </h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">{INSIGHTS_DESCRIPTION}</p>
      </header>
      {insights === null ? (
        <p role="status" className="rounded-lg border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
          {INSIGHTS_ERROR_TEXT}
        </p>
      ) : insights.length === 0 ? (
        <p role="status" className="rounded-lg border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
          {INSIGHTS_EMPTY_TEXT}
        </p>
      ) : (
        <ul className="space-y-3">
          {insights.map((i) => (
            <li key={i.id} className="min-w-0 space-y-1.5 rounded-lg border border-border px-3 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", SEVERITY_BADGE_CLASS[i.severity])}>{SEVERITY_LABEL[i.severity]}</span>
                <span className="font-semibold tabular-nums">{i.figure}</span>
                <span className="text-xs text-muted-foreground">{i.period}</span>
              </div>
              <p className="font-medium text-pretty">{i.title}</p>
              <p className="max-w-prose text-muted-foreground">{i.action}</p>
              <Link
                href={i.href}
                className="inline-flex min-h-10 items-center rounded-md text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {i.hrefLabel}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
