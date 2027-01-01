"use client";

import { useId, useMemo, useState } from "react";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { formatShortDate } from "@/components/seo/ui/format";
import { SectionHeader } from "@/components/seo/ui/section-header";
import type { ChartMarker } from "@/components/seo/ui/chart-math";
import { TrendChart } from "@/components/seo/ui/trend-chart";
import { NativeSelect } from "@/components/ui/native-select";
import { OVERVIEW_INDICATORS, type OverviewIndicator, type WeeklyIndicators } from "@/lib/seo/rank-metrics-types";
import { ShareOfVoiceInvite } from "../landscape/share-of-voice-invite";
import { DEFAULT_INDICATORS, INDICATOR_DEFS, availableIndicators, effectiveIndicator, formatIndicator, hasEnoughWeeks, indicatorSeries, lastWeekBasisLabel } from "./logic";

const NO_MARKERS: ChartMarker[] = [];

/** Courbes hebdomadaires : un repère posé en cours de semaine se rattache au relevé de la semaine commencée avant lui. */
const WEEK_MARKER_SNAP_DAYS = 6;

/** Une courbe : liste de choix de l'indicateur, dernière valeur et graphique (une unité par graphique). */
function ChartSlot({
  index,
  indicator,
  onChange,
  series,
  previousSeries,
  compare,
  shareOfVoiceAvailable,
  markers,
}: {
  index: number;
  indicator: OverviewIndicator;
  onChange: (next: OverviewIndicator) => void;
  series: WeeklyIndicators[];
  previousSeries: WeeklyIndicators[];
  compare: boolean;
  shareOfVoiceAvailable: boolean;
  markers: ChartMarker[];
}) {
  const selectId = useId();
  const def = INDICATOR_DEFS[indicator];
  const trend = useMemo(() => indicatorSeries(indicator, series, previousSeries), [indicator, series, previousSeries]);
  const lastPoint = trend[0].points.at(-1);
  const last = lastPoint?.value ?? null;
  // La valeur est datée : une semaine non mesurée sort de la courbe, le dernier point n'est pas forcément le dernier relevé.
  const basisWeek = series.at(-1)?.week;
  const basis = useMemo(() => lastWeekBasisLabel(series), [series]);
  return (
    <div className="relative flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <label htmlFor={selectId} className="sr-only">
          Indicateur de la courbe n°{index + 1}
        </label>
        <NativeSelect id={selectId} value={indicator} onChange={(e) => onChange(e.target.value as OverviewIndicator)} className="min-w-0 flex-1">
          {availableIndicators(OVERVIEW_INDICATORS, shareOfVoiceAvailable).map((id) => (
            <option key={id} value={id}>
              {INDICATOR_DEFS[id].label}
            </option>
          ))}
        </NativeSelect>
        <InfoTip label={`À propos de « ${def.label} »`} text={def.hint} />
      </div>
      <p className="text-2xl font-semibold tracking-tight tabular-nums">
        {formatIndicator(indicator, last)}
        {lastPoint ? <span className="ml-2 text-xs font-normal text-muted-foreground">{`semaine du ${formatShortDate(lastPoint.date)}`}</span> : null}
      </p>
      <TrendChart
        series={trend}
        height={200}
        invertY={def.invertY}
        showPrevious={compare}
        markers={markers}
        markerSnapDays={WEEK_MARKER_SNAP_DAYS}
        stepLabel="par semaine"
        formatValue={(v) => formatIndicator(indicator, v)}
        emptyLabel="Aucune valeur pour cet indicateur."
      />
      {indicator === "position" && basis ? (
        <p className="text-xs text-muted-foreground" title={def.hint}>
          {basisWeek ? `Semaine du ${formatShortDate(basisWeek)}` : "Dernière semaine"} : {basis}. {def.hint}
        </p>
      ) : null}
    </div>
  );
}

/** Courbes de l'écran : trois indicateurs au choix, un graphique chacun (les unités diffèrent). */
export function OverviewCharts({
  series,
  previousSeries,
  compare,
  shareOfVoice,
  markers,
}: {
  series: WeeklyIndicators[];
  previousSeries: WeeklyIndicators[];
  compare: boolean;
  /** `view.shareOfVoice` et l'identifiant du site (lien d'invitation). Absent : la part de voix est proposée si une semaine a une valeur. */
  shareOfVoice?: { available: boolean; competitors: number; siteId: string };
  /** Tâches faites du plan d'actions sur l'étendue des semaines affichées (repères verticaux). */
  markers?: ChartMarker[];
}) {
  // Référence stable : sans repères, toujours le même tableau vide (le graphique ne recalcule rien à chaque rendu).
  const chartMarkers = useMemo(() => markers ?? NO_MARKERS, [markers]);
  const [chosen, setChosen] = useState<OverviewIndicator[]>([...DEFAULT_INDICATORS]);
  const enough = hasEnoughWeeks(series);
  const shareOfVoiceAvailable = shareOfVoice ? shareOfVoice.available : series.some((w) => w.shareOfVoicePct !== null);
  return (
    <section aria-label="Évolution des indicateurs" className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-3 sm:p-4">
      <SectionHeader as="h2" title="Évolution, semaine par semaine" description="Choisissez jusqu'à trois indicateurs. La période précédente est tracée en pointillé quand la comparaison est active." />
      {enough ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {chosen.map((indicator, i) => (
            <ChartSlot
              key={i}
              index={i}
              indicator={effectiveIndicator(indicator, shareOfVoiceAvailable)}
              shareOfVoiceAvailable={shareOfVoiceAvailable}
              onChange={(next) => setChosen((cur) => cur.map((c, j) => (j === i ? next : c)))}
              series={series}
              previousSeries={previousSeries}
              compare={compare}
              markers={chartMarkers}
            />
          ))}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">La courbe apparaîtra après le deuxième relevé.</p>
      )}
      {shareOfVoice && !shareOfVoice.available ? <ShareOfVoiceInvite siteId={shareOfVoice.siteId} /> : null}
    </section>
  );
}
