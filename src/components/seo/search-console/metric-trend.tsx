"use client";

import { useMemo, useState } from "react";
import type { ChartMarker } from "@/components/seo/ui/chart-math";
import { TrendChart } from "@/components/seo/ui/trend-chart";
import { formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import { seoChartColor } from "@/components/seo/ui/palette";
import type { GscMetricKey, GscTrendSeries } from "@/lib/seo/gsc-queries-types";
import { toChartPoints } from "./logic";
import { SegmentedTabs, tabPanelProps, useTabIds, type TabItem } from "./segmented-tabs";

const METRICS: Array<TabItem<GscMetricKey>> = [
  { value: "clicks", label: "Clics" },
  { value: "impressions", label: "Impressions" },
  { value: "ctr", label: "CTR" },
  { value: "position", label: "Position" },
];

const COLOR_INDEX: Record<GscMetricKey, number> = { clicks: 0, impressions: 1, ctr: 2, position: 3 };

const FORMAT: Record<GscMetricKey, (v: number) => string> = {
  clicks: (v) => formatCount(v),
  impressions: (v) => formatCount(v),
  ctr: (v) => formatPercent(v, 1),
  position: (v) => formatPosition(v, 1),
};

/** Graphique de tendance d'un indicateur à la fois (les échelles diffèrent), avec choix de l'indicateur. */
export function MetricTrend({ series, comparing, markers }: { series: Record<GscMetricKey, GscTrendSeries>; comparing: boolean; markers?: ChartMarker[] }) {
  const [metric, setMetric] = useState<GscMetricKey>("clicks");
  const base = useTabIds();

  const chartSeries = useMemo(() => {
    const s = series[metric];
    return [
      {
        id: s.id,
        label: s.label,
        color: seoChartColor(COLOR_INDEX[metric]),
        points: toChartPoints(s.points) ?? [],
        previous: toChartPoints(s.previous),
      },
    ];
  }, [series, metric]);

  // Référence stable tant que la prop ne change pas (le graphique place les repères en useMemo sur ce tableau).
  const chartMarkers = useMemo(() => markers ?? [], [markers]);

  return (
    <div className="min-w-0 space-y-3">
      <SegmentedTabs base={base} label="Indicateur du graphique" items={METRICS} value={metric} onChange={setMetric} className="w-fit" />
      <div {...tabPanelProps(base, metric)} className="min-w-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <TrendChart
          key={metric}
          series={chartSeries}
          formatValue={FORMAT[metric]}
          showPrevious={comparing}
          markers={chartMarkers}
          invertY={metric === "position"}
          height={280}
          emptyLabel="Aucune donnée sur cette période."
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {metric === "position"
          ? "Axe inversé : la 1re position est en haut, une courbe qui monte signifie un meilleur classement. Les jours sans donnée laissent un trou dans la courbe."
          : metric === "ctr"
            ? "Le CTR est la part des impressions qui ont donné un clic. Les jours sans impression laissent un trou dans la courbe."
            : "Une valeur par jour."}
        {comparing ? " La courbe pointillée montre la période précédente." : ""}
      </p>
    </div>
  );
}
