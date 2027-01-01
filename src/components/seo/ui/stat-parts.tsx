/** Éléments de statistiques partagés (écrans YouTube) : variation, tuile chiffrée et classement. */
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { formatCount, percentChange, type MetricRow } from "@/lib/analytics";
import { cn } from "@/lib/utils";

/** « +12 % » en vert, « −8 % » en orange (pour du trafic, baisser est mauvais) ; sans repère si la période d'avant était vide. */
export function Delta({ current, previous }: { current: number; previous: number }) {
  const change = percentChange(current, previous);
  if (change === null) return <span className="type-caption text-muted-foreground">nouveau</span>;
  if (change === 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
        <Minus className="size-3" aria-hidden /> stable
      </span>
    );
  }
  const up = change > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium tabular-nums", up ? "text-ok" : "text-high")}>
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{up ? "en hausse de" : "en baisse de"}</span>
      {up ? "+" : "−"}
      {Math.abs(change)} %
      <span className="sr-only"> par rapport à la période précédente</span>
    </span>
  );
}

export function StatTile({ label, value, hint, className, children }: { label: string; value: string; hint?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cn("min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs", className)}>
      <p className="type-caption text-muted-foreground">{label}</p>
      <p className="type-metric mt-1 break-words">{value}</p>
      <div className="mt-1 min-h-4">{children ?? (hint && <span className="text-xs text-muted-foreground">{hint}</span>)}</div>
    </div>
  );
}

/** Classement (pages, origines, pays…) : barre fine proportionnelle + chiffre aligné à droite. Le libellé vient d'Umami : texte, jamais du HTML. */
export function BarList({ title, valueLabel, rows, format = (r) => r.label, empty }: { title: string; valueLabel: string; rows: MetricRow[]; format?: (row: MetricRow) => string; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card shadow-xs">
      <header className="flex items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="type-card-title">{title}</h2>
        <span className="text-xs text-muted-foreground">{valueLabel}</span>
      </header>
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.label} className="relative px-4 py-2">
              <span aria-hidden className="absolute inset-y-1 left-2 rounded-md bg-primary/10 dark:bg-primary/20" style={{ width: `calc(${(row.value / max) * 100}% - 1rem)` }} />
              <div className="relative flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate" title={format(row)}>
                  {format(row)}
                </span>
                <span className="tabular-nums text-foreground">{formatCount(row.value)}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
