"use client";

/** Courbe d'évolution de l'autorité (historique DataForSEO puis relevés), avec résumé texte pour lecteurs d'écran. */
import { useId, useMemo } from "react";
import { SectionHeader, TrendChart } from "@/components/seo/ui";
import { buildAuthorityCurve } from "@/lib/seo/backlinks/authority";
import { AUTHORITY_LABEL, type SnapshotDistributions, type SnapshotSummary } from "@/lib/seo/backlinks/types";
import type { TrendSeries } from "@/lib/seo/types";
import { ExportButton } from "./export-button";
import { curveSummary, formatDay } from "./screen-logic";

export function AuthorityChart({ siteId, series, distributions }: { siteId: string; series: SnapshotSummary[]; distributions: SnapshotDistributions | null }) {
  const summaryId = useId();
  const points = useMemo(() => buildAuthorityCurve(series, distributions?.history ?? []), [series, distributions]);
  const trend: TrendSeries[] = useMemo(
    () => [
      {
        id: "authority",
        label: "Autorité (0-100)",
        points: points.map((p) => ({ date: p.date.slice(0, 10), value: p.authority as number })),
      },
    ],
    [points],
  );
  const summary = curveSummary(points, formatDay);

  return (
    <section aria-labelledby={`${summaryId}-t`} className="space-y-3 rounded-xl border border-border bg-card p-4">
      <SectionHeader
        as="h2"
        title="Évolution de l'autorité"
        description={`${AUTHORITY_LABEL} : la force de votre site sur 100. Plus la courbe monte, mieux c'est. Les mois passés viennent de DataForSEO.`}
        actions={<ExportButton siteId={siteId} type="evolution" label="Exporter l'évolution" />}
      />
      <span id={`${summaryId}-t`} className="sr-only">
        Courbe d’évolution de l’autorité
      </span>
      <p id={summaryId} className="sr-only">
        {summary}
      </p>
      {points.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune donnée d’autorité pour le moment.</p>
      ) : points.length === 1 ? (
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          Un seul point pour l’instant ({points[0].authority} / 100 au {formatDay(points[0].date)}). La courbe apparaîtra dès le prochain relevé.
        </p>
      ) : (
        <div aria-describedby={summaryId} role="group" aria-label="Courbe d'évolution de l'autorité">
          <TrendChart series={trend} formatValue={(v) => String(Math.round(v))} height={220} showPrevious={false} stepLabel="par relevé" emptyLabel="Aucune donnée d'autorité." />
        </div>
      )}
    </section>
  );
}
