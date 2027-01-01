"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { KpiCard, TrendChart, formatCount, formatPosition } from "@/components/seo/ui";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { relativeChange } from "@/components/seo/ui/delta";
import { formatShortDate, pointsUnit } from "@/components/seo/ui/format";
import { placesUnit } from "@/components/seo/positions/landscape/logic";
import { SEO_CHART_VARS, seoChartColor } from "@/components/seo/ui/palette";
import { RankMethodBreakNotice } from "@/components/seo/positions/method-break-notice";
import type { ComparisonReport, CompetitorsContext } from "@/lib/seo/competitors-types";
import { RANKED_AVERAGE_DEFINITION, excludedLabel, rankedBasisLabel } from "@/lib/seo/rank-metrics-average";
import { SERP_FEATURE_LABELS, RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import { ComparisonTable } from "./comparison-table";
import { InsufficientHistory, InlineNote, NoCompetitors } from "./empty-states";
import { comparisonStraddlesRankBreak, competitorsSentence, diff, formatVisibility, positionGain, topCompetitorDomains, toTrendSeries } from "./format";

const HELP = {
  visibility: "Part des clics possibles que le site capte sur vos mots-clés suivis (la position 1 seule vaut environ 30 %), pondérée par le volume de recherche.",
  traffic: "Visites mensuelles estimées : somme, sur les mots-clés suivis, du volume de recherche multiplié par le taux de clic de la position.",
  top10: "Nombre de mots-clés suivis pour lesquels le site est dans les 10 premiers résultats.",
  serp: "Nombre de couples (mot-clé × élément de la page de résultats : extrait optimisé, images, vidéos…) occupés par le domaine, cette semaine.",
  serpMissing: "Ce relevé date d'avant l'enregistrement des occupants ; les prochains relevés les afficheront.",
} as const;

const MAX_COMPETITOR_LINES = 3;

/** Comparaison : indicateurs du site, courbe de visibilité, tableau comparatif et éléments de la page de résultats. */
export function ComparisonView({ siteId, context, report }: { siteId: string; context: CompetitorsContext; report: ComparisonReport }) {
  const competitorSeries = report.series.filter((s) => !s.isSite);
  const [selected, setSelected] = useState<string[]>(() => topCompetitorDomains(report.series, MAX_COMPETITOR_LINES));
  const chartSeries = useMemo(() => toTrendSeries(report.series, selected), [report.series, selected]);

  const site = report.rows.find((r) => r.isSite) ?? null;
  const cur = site?.current ?? null;
  const prev = site?.previous ?? null;
  const hasPrevious = prev !== null;
  const cmp = "vs semaine préc.";

  const toggle = (domain: string) =>
    setSelected((s) => (s.includes(domain) ? s.filter((d) => d !== domain) : s.length < MAX_COMPETITOR_LINES ? [...s, domain] : s));

  const visDelta = diff(cur?.visibilityPct, prev?.visibilityPct);
  const posGain = positionGain(cur?.averagePosition, prev?.averagePosition);
  const topDelta = diff(cur?.top10, prev?.top10);
  const noPrevious = report.previousWeek === null;
  // Dernière semaine sans aucun mot-clé mesuré : rien n'est connu de la page de résultats.
  const unmeasured = report.keywordCount === 0 && !!report.excludedCount;
  // Occupants inconnus pour au moins un concurrent : relevés d'avant leur enregistrement.
  const unknownHolders = report.rows.some((r) => !r.isSite && r.occupiedFeatures === null);
  const competitorCount = report.rows.filter((r) => !r.isSite).length;

  return (
    <div className="space-y-6">
      {report.latestWeek && (
        <p className="text-sm text-muted-foreground">
          {`Semaine du ${formatShortDate(report.latestWeek)} · ${RANK_DEVICE_LABELS[report.device]} · ${formatCount(report.keywordCount)} ${report.keywordCount > 1 ? "mots-clés mesurés" : "mot-clé mesuré"}${report.excludedCount ? ` · ${excludedLabel(report.excludedCount)}` : ""}`}
        </p>
      )}

      {!report.volumeWeighted && (
        <InlineNote>
          Indicateurs non pondérés : les volumes de recherche ne sont pas encore collectés, tous les mots-clés pèsent autant. Les chiffres seront affinés dès que les volumes seront connus.
        </InlineNote>
      )}
      {noPrevious && <InsufficientHistory />}
      {context.competitors.length === 0 && <NoCompetitors siteId={siteId} />}
      <RankMethodBreakNotice show={comparisonStraddlesRankBreak(report)} />

      <section aria-labelledby="cmp-kpis" className="space-y-3">
        <h2 id="cmp-kpis" className="text-sm font-semibold">
          Votre site
        </h2>
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
          <KpiCard
            label="Visibilité"
            value={formatVisibility(cur?.visibilityPct)}
            change={hasPrevious ? visDelta : undefined}
            deltaMode="absolute"
            deltaAbsolute={hasPrevious ? visDelta : undefined}
            deltaUnit={pointsUnit(visDelta)}
            comparisonLabel={cmp}
            help={HELP.visibility}
          />
          <KpiCard
            label="Position moyenne"
            value={formatPosition(cur?.averagePosition)}
            hint={cur ? rankedBasisLabel({ ranked: cur.ranked, total: cur.keywords, excluded: report.excludedCount }) : undefined}
            change={hasPrevious ? posGain : undefined}
            deltaMode="absolute"
            deltaAbsolute={hasPrevious ? posGain : undefined}
            deltaUnit={` ${placesUnit(posGain)}`}
            comparisonLabel={cmp}
            help={RANKED_AVERAGE_DEFINITION}
          />
          <KpiCard
            label="Trafic estimé"
            value={formatCount(cur?.estimatedTraffic, { compact: true })}
            hint="visites par mois"
            change={hasPrevious ? relativeChange(cur?.estimatedTraffic, prev?.estimatedTraffic) : undefined}
            comparisonLabel={cmp}
            help={HELP.traffic}
          />
          <KpiCard
            label="Mots-clés en top 10"
            value={formatCount(cur?.top10)}
            change={hasPrevious ? topDelta : undefined}
            deltaMode="absolute"
            deltaAbsolute={hasPrevious ? topDelta : undefined}
            deltaDecimals={0}
            comparisonLabel={cmp}
            help={HELP.top10}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Ces chiffres portent sur tous les lieux suivis et sur le volume de recherche seul, pour comparer votre site à ses concurrents à armes égales. Pour le lieu choisi et la demande mesurée dans Search Console, voir{" "}
          <Link href={`/seo/${encodeURIComponent(siteId)}/positions/vue-ensemble`} className="font-medium text-primary underline-offset-4 hover:underline">
            Positions
          </Link>
          .
        </p>
      </section>

      <section aria-labelledby="cmp-chart" className={cn(SEO_CHART_VARS, "space-y-3 rounded-xl border border-border bg-card p-4")}>
        <h2 id="cmp-chart" className="text-sm font-semibold">
          Visibilité dans le temps
        </h2>
        {competitorSeries.length > 0 && (
          <div role="group" aria-label="Concurrents affichés sur la courbe" className="flex flex-wrap gap-1.5">
            {competitorSeries.map((s) => {
              const on = selected.includes(s.domain);
              const idx = chartSeries.findIndex((c) => c.id === s.domain);
              const blocked = !on && selected.length >= MAX_COMPETITOR_LINES;
              return (
                <button
                  key={s.domain}
                  type="button"
                  aria-pressed={on}
                  disabled={blocked}
                  title={blocked ? `${MAX_COMPETITOR_LINES} concurrents au plus sur la courbe : désélectionnez-en un d'abord` : undefined}
                  onClick={() => toggle(s.domain)}
                  className={cn(
                    "inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10",
                    on ? "border-foreground/40 bg-muted text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                    blocked && "cursor-not-allowed opacity-50",
                  )}
                >
                  <span aria-hidden className="size-2.5 rounded-full border border-border" style={{ background: on && idx >= 0 ? seoChartColor(idx) : "transparent" }} />
                  <span className="break-all">{s.domain}</span>
                </button>
              );
            })}
          </div>
        )}
        <TrendChart series={chartSeries} stepLabel="par semaine" formatValue={formatVisibility} showPrevious={false} emptyLabel="Aucune visibilité relevée sur cette période." />
        {competitorSeries.length > MAX_COMPETITOR_LINES && (
          <InlineNote>La courbe affiche votre site et trois concurrents au plus (par défaut, les trois plus visibles).</InlineNote>
        )}
      </section>

      <section aria-labelledby="cmp-table" className="relative space-y-3">
        <div className="flex items-center gap-1">
          <h2 id="cmp-table" className="text-sm font-semibold">
            Tableau comparatif
          </h2>
          <InfoTip label="éléments de la page de résultats occupés" text={HELP.serp} />
        </div>
        <ComparisonTable rows={report.rows} siteDomain={context.site.domain} />
        <InlineNote>
          {unmeasured
            ? "Éléments SERP occupés : « n/d », aucun mot-clé mesuré cette semaine."
            : unknownHolders
              ? `Éléments SERP occupés : « n/d » pour les concurrents. ${HELP.serpMissing}`
              : HELP.serp}
        </InlineNote>
      </section>

      <section aria-labelledby="cmp-serp" className="space-y-3">
        <h2 id="cmp-serp" className="text-sm font-semibold">
          Éléments de la page de résultats pour votre site
        </h2>
        {report.serpFeatures.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {unmeasured ? "Non mesuré cette semaine." : "Aucun élément particulier (extrait optimisé, images, vidéos…) relevé cette semaine."}
          </p>
        ) : (
          <ul className="divide-y divide-border/60 rounded-xl border border-border bg-card">
            {report.serpFeatures.map((f) => (
              <li key={f.feature} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-2 text-sm">
                <span className="min-w-0 font-medium">{SERP_FEATURE_LABELS[f.feature]}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  présent sur {formatCount(f.present)} mot{f.present > 1 ? "s" : ""}-clé{f.present > 1 ? "s" : ""} · occupé par votre site sur {formatCount(f.owned)}
                  {competitorCount > 0 && ` · ${competitorsSentence(f.competitors, competitorCount)}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
