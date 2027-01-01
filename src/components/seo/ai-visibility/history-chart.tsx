"use client";

import { useMemo } from "react";
import { PROMPT_METHOD_BREAK_AT, PROMPT_METHOD_NOTICE } from "@/lib/seo/ai-visibility/method";
import type { VisibilityHistoryPoint } from "@/lib/seo/ai-visibility/api-types";
import { TrendChart } from "../ui/trend-chart";
import { formatScorePercent, historyToSeries } from "./logic";

const METHOD_MARKERS = [{ date: PROMPT_METHOD_BREAK_AT.slice(0, 10), label: PROMPT_METHOD_NOTICE }];

/** Courbe d'évolution du score global, relevé après relevé. */
export function HistoryChart({ history }: { history: VisibilityHistoryPoint[] }) {
  const series = useMemo(() => historyToSeries(history), [history]);
  const enough = series.points.length >= 2;
  const hasOldMethod = history.some((h) => Date.parse(h.date) < Date.parse(PROMPT_METHOD_BREAK_AT));
  return (
    <section aria-labelledby="visibility-history" className="rounded-xl border border-border bg-card p-4">
      <h2 id="visibility-history" className="text-base font-semibold">
        Évolution du score
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Part des réponses qui citent votre site, relevé après relevé.</p>
      {hasOldMethod && <p className="mb-3 text-xs text-muted-foreground">{PROMPT_METHOD_NOTICE}</p>}
      {enough ? (
        <TrendChart markers={METHOD_MARKERS} series={[series]} showPrevious={false} height={220} stepLabel="par relevé" formatValue={(v) => formatScorePercent(v)} emptyLabel="Pas encore assez de relevés." />
      ) : (
        <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Lancez au moins deux relevés pour voir une courbe d&apos;évolution.</p>
      )}
    </section>
  );
}
