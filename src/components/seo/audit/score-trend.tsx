"use client";

import { useMemo } from "react";
import { TrendChart } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { formatScore, hasEnoughScorePoints, SCORE_TREND_EMPTY, toScoreSeries } from "./score-trend-logic";
import type { ScorePointView } from "./types";

/**
 * Courbe d'évolution du score de santé d'un audit à l'autre (graphique du kit, une série).
 * Le graphique du kit n'impose pas l'axe 0-100 : l'échelle suit les valeurs.
 */
export function ScoreTrend({ points, height = 220, className }: { points: ScorePointView[]; height?: number; className?: string }) {
  const enough = hasEnoughScorePoints(points);
  const series = useMemo(() => toScoreSeries(points), [points]);

  if (!enough) {
    return (
      <p className={cn("rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground", className)}>
        {SCORE_TREND_EMPTY}
      </p>
    );
  }
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4", className)}>
      <TrendChart series={series} formatValue={formatScore} height={height} showPrevious={false} stepLabel="par audit" emptyLabel={SCORE_TREND_EMPTY} />
    </div>
  );
}
