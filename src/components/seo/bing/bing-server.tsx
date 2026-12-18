import { AlertOctagon, AlertTriangle, ArrowRight, Lightbulb } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { BING_PERIODS } from "@/lib/seo/bing/logic";
import type { BingAdvice } from "@/lib/seo/bing/types";
import { cn } from "@/lib/utils";

/** Sélecteur de période (liens ?jours=), utilisable côté serveur. */
export function BingPeriodLinks({ basePath, days }: { basePath: string; days: number }) {
  return (
    <nav aria-label="Période" className="inline-flex w-fit flex-wrap gap-1 rounded-lg border border-border bg-card p-1">
      {BING_PERIODS.map((d) => (
        <Link
          key={d}
          href={`${basePath}?jours=${d}`}
          aria-current={d === days ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60",
            d === days ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {d} jours
        </Link>
      ))}
    </nav>
  );
}

export function Panel({ title, description, children, actions }: { title: string; description?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <SectionHeader as="h2" title={title} description={description} actions={actions} />
      {children}
    </section>
  );
}

const LEVEL = {
  urgent: { icon: AlertOctagon, label: "Urgent", tone: "border-urgent/40 bg-urgent/5", iconTone: "text-urgent" },
  important: { icon: AlertTriangle, label: "Important", tone: "border-border bg-muted/40", iconTone: "text-amber-600 dark:text-amber-400" },
  conseil: { icon: Lightbulb, label: "Conseil", tone: "border-border", iconTone: "text-muted-foreground" },
} as const;

/** Liste des conseils d'optimisation pour Bing, du plus urgent au simple conseil. */
export function BingAdviceList({ advice }: { advice: BingAdvice[] }) {
  if (advice.length === 0) {
    return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Rien à corriger pour l&apos;instant : sitemap, IndexNow et exploration sont en ordre.</p>;
  }
  return (
    <ul className="space-y-2">
      {advice.map((a) => {
        const l = LEVEL[a.level];
        const Icon = l.icon;
        return (
          <li key={a.id} className={cn("flex gap-3 rounded-lg border p-3", l.tone)}>
            <Icon className={cn("mt-0.5 size-4 shrink-0", l.iconTone)} aria-hidden />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">
                <span className="sr-only">{l.label} : </span>
                {a.title}
              </p>
              <p className="text-sm text-muted-foreground">{a.detail}</p>
              {a.href ? (
                <Link href={a.href} className="inline-flex items-center gap-1 text-sm font-medium underline-offset-2 hover:underline">
                  {a.hrefLabel ?? "Ouvrir"} <ArrowRight className="size-3.5" aria-hidden />
                </Link>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
