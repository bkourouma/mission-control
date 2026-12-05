import { TrendChart } from "../ui/trend-chart";
import type { TrendSeries } from "@/lib/seo/types";

/** Courbe hebdomadaire des aperçus IA (extrait du panneau pour être testable sans réseau). Au moins 2 semaines, sinon un message. */
export function AiOverviewsTrend({ series, weeks }: { series: TrendSeries[]; weeks: number }) {
  if (weeks < 2) {
    return <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Une seule semaine relevée pour le moment : la courbe d&apos;évolution apparaîtra dès la semaine suivante.</p>;
  }
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold">Évolution par semaine</h3>
      <TrendChart series={series} showPrevious={false} stepLabel="par semaine" height={200} emptyLabel="Pas encore assez de relevés." />
    </div>
  );
}
