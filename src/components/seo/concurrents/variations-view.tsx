"use client";

import { useMemo, useState } from "react";
import { RankMethodBreakNotice } from "@/components/seo/positions/method-break-notice";
import { formatCount } from "@/components/seo/ui";
import { formatShortDate } from "@/components/seo/ui/format";
import { VARIATION_KIND_LABELS, type VariationKind, type VariationsReport } from "@/lib/seo/competitors-types";
import { straddlesRankBreak } from "@/lib/seo/rank-method";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import { cn } from "@/lib/utils";
import { InlineNote } from "./empty-states";
import { DEPTH_NOTE, filterVariations, type VariationFilter } from "./format";
import { VariationsTable } from "./variations-table";

const PILLS: ReadonlyArray<{ id: VariationKind; sign: string }> = [
  { id: "gained", sign: "▲" },
  { id: "lost", sign: "▼" },
  { id: "up", sign: "↑" },
  { id: "down", sign: "↓" },
  { id: "same", sign: "=" },
];

const PILL_TONE: Partial<Record<VariationKind, string>> = { gained: "text-ok", up: "text-ok", lost: "text-urgent", down: "text-urgent" };

/** Variations d'un domaine : compteurs qui filtrent le tableau (filtre côté navigateur). */
export function VariationsView({ report }: { report: VariationsReport }) {
  const [filter, setFilter] = useState<VariationFilter>("all");
  const rows = useMemo(() => filterVariations(report.rows, filter), [report.rows, filter]);
  const total = report.rows.length;
  // Rien à comparer faute de mesure : des compteurs à zéro diraient « aucun changement ».
  const unmeasured = report.comparedKeywords === 0 && !!report.excludedCount;

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <p className="text-sm text-muted-foreground">
          {report.latestWeek && report.referenceWeek
            ? `${report.domain}${report.isSite ? " (votre site)" : ""} · ${RANK_DEVICE_LABELS[report.device]} · semaine du ${formatShortDate(report.referenceWeek)} → semaine du ${formatShortDate(report.latestWeek)} · ${formatCount(report.comparedKeywords)} mots-clés présents aux deux dates${report.excludedCount ? ` · ${excludedLabel(report.excludedCount)}` : ""}`
            : `${report.domain} · ${RANK_DEVICE_LABELS[report.device]}`}
        </p>
        {report.referenceWeek === null && (
          <InlineNote>Aucune semaine de référence n&apos;est disponible pour cette fenêtre : les variations apparaîtront quand des relevés plus anciens existeront.</InlineNote>
        )}
        {report.depth === 20 && <InlineNote>{DEPTH_NOTE}</InlineNote>}
        <RankMethodBreakNotice show={straddlesRankBreak(report.referenceWeek, report.latestWeek)} />
      </div>

      {unmeasured ? (
        <InlineNote>{"Aucun mot-clé mesuré aux deux dates : aucune variation n'est calculée. Elle reviendra dès que les relevés liront les résultats assez loin."}</InlineNote>
      ) : (
        <>
        <div role="group" aria-label="Filtrer les mots-clés par type de variation" className="flex flex-wrap gap-1.5">
          <button
            type="button"
            aria-pressed={filter === "all"}
            onClick={() => setFilter("all")}
            className={cn(
              "inline-flex min-h-7 items-center gap-1.5 rounded-full border px-3 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11",
              filter === "all" ? "border-primary bg-primary/12 font-semibold text-foreground" : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            Tous <span className="tabular-nums">{formatCount(total)}</span>
          </button>
          {PILLS.map((p) => {
            const active = filter === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(active ? "all" : p.id)}
                className={cn(
                  "inline-flex min-h-7 items-center gap-1.5 rounded-full border px-3 py-1 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11",
                  active ? "border-primary bg-primary/12 font-semibold text-foreground" : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                <span aria-hidden className={PILL_TONE[p.id]}>
                  {p.sign}
                </span>
                {VARIATION_KIND_LABELS[p.id]} <span className="tabular-nums">{formatCount(report.counts[p.id])}</span>
              </button>
            );
          })}
        </div>

        <section aria-labelledby="var-table" className="space-y-3">
          <h2 id="var-table" className="sr-only">
            Détail des mots-clés
          </h2>
          <VariationsTable rows={rows} depth={report.depth} fileName={`variations-${report.domain}`} />
        </section>
        </>
      )}
    </div>
  );
}
