"use client";

import { useMemo } from "react";
import { TrendChart } from "@/components/seo/ui";
import type { SpeedHistoryPoint } from "@/lib/seo/speed/read-types";
import { cn } from "@/lib/utils";
import { formatVital } from "./speed-logic";
import { hasEnoughSpeedPoints, labScoreSeries, lcpSeries, SPEED_CHART_EMPTY } from "./speed-screen-logic";

function Empty() {
  return <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{SPEED_CHART_EMPTY}</p>;
}

/** Historique d'une page : note de laboratoire dans le temps, puis LCP en laboratoire et chez les vrais visiteurs. */
export function SpeedHistoryChart({ points, className }: { points: SpeedHistoryPoint[]; className?: string }) {
  const score = useMemo(() => labScoreSeries(points), [points]);
  const lcp = useMemo(() => lcpSeries(points), [points]);

  return (
    <div className={cn("grid min-w-0 gap-4 lg:grid-cols-2", className)}>
      <section className="min-w-0 rounded-xl border border-border bg-card p-4">
        <h3 className="text-sm font-semibold">Note labo, jour après jour</h3>
        <p className="mb-3 text-xs text-muted-foreground">Note sur 100 donnée par le test automatique de Google.</p>
        {hasEnoughSpeedPoints(score) ? (
          <TrendChart series={score} formatValue={(v) => formatVital("labScore", v)} height={220} showPrevious={false} stepLabel="par mesure" emptyLabel={SPEED_CHART_EMPTY} />
        ) : (
          <Empty />
        )}
      </section>
      <section className="min-w-0 rounded-xl border border-border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold">Temps d&apos;affichage (LCP), jour après jour</h3>
        {hasEnoughSpeedPoints(lcp) ? (
          <TrendChart series={lcp} formatValue={(v) => formatVital("lcp", v)} height={220} showPrevious={false} stepLabel="par mesure" emptyLabel={SPEED_CHART_EMPTY} />
        ) : (
          <Empty />
        )}
      </section>
    </div>
  );
}
