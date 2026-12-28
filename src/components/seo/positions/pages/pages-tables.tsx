"use client";

import { useMemo, useState } from "react";
import { PlacesChange, PositionValue } from "@/components/seo/rank/cells";
import { IMPRESSIONS_MENTION, impressionDemandTitle } from "@/components/seo/rank/estimation";
import { PageUrl } from "@/components/seo/rank/panel";
import { ScrollRow } from "@/components/ui/scroll-row";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { formatCount, formatPosition } from "@/components/seo/ui/format";
import { RANKED_AVERAGE_DEFINITION } from "@/lib/seo/rank-metrics-average";
import type { PageRow, TargetRow, TargetState } from "@/lib/seo/rank-metrics-types";
import { cn } from "@/lib/utils";
import { CheckedLine } from "../overview/row-freshness";
import {
  filterOptions,
  filterTargets,
  keywordCountLabel,
  sortPageKeywords,
  TARGET_STATE_HELP,
  TARGET_STATE_LABELS,
  TARGET_STATE_SYMBOL,
  TARGET_STATE_TONE,
  type TargetFilter,
} from "./logic";

const volumeText = (v: number | null) => (v === null ? "—" : formatCount(v));

// ── (a) Pages classées ─────────────────────────────────────────

const PAGE_COLUMNS: DataColumn<PageRow>[] = [
  {
    key: "url",
    header: "Page",
    accessor: (r) => r.url,
    render: (r) => (
      <details className="group min-w-0">
        <summary className="flex min-h-9 cursor-pointer list-none flex-col gap-0.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10 [&::-webkit-details-marker]:hidden">
          <PageUrl url={r.url} className="font-medium" />
          <span className="text-xs text-muted-foreground">
            <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
              ▸
            </span>{" "}
            {keywordCountLabel(r.keywords.length)} <span className="sr-only">(afficher ou masquer le détail)</span>
          </span>
        </summary>
        <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-muted/30">
          {sortPageKeywords(r.keywords).map((k) => (
            <li key={k.keywordId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 basis-40 font-medium break-words text-foreground">
                {k.query}
                {k.isTarget && <span className="ml-1.5 rounded bg-ok/15 px-1 py-0.5 text-[11px] font-medium text-ok">page cible</span>}
              </span>
              <span className="text-muted-foreground">
                Position <PositionValue position={k.position} className="text-foreground" />
              </span>
              <PlacesChange places={k.places} />
              <span className="text-muted-foreground">Volume {volumeText(k.volume)}</span>
              <span className="text-muted-foreground" title={impressionDemandTitle(k.impressionDemand) ?? undefined}>
                Trafic {k.estimatedTraffic === null ? "—" : formatCount(k.estimatedTraffic)}
                {k.estimatedTraffic !== null && impressionDemandTitle(k.impressionDemand) ? ` (${IMPRESSIONS_MENTION})` : ""}
              </span>
            </li>
          ))}
        </ul>
      </details>
    ),
  },
  { key: "keywords", header: "Mots-clés", numeric: true, accessor: (r) => r.keywords.length, render: (r) => formatCount(r.keywords.length) },
  { key: "avg", header: "Position moy.", title: RANKED_AVERAGE_DEFINITION, numeric: true, accessor: (r) => r.averagePosition, render: (r) => formatPosition(r.averagePosition, 1) },
  { key: "top3", header: "Top 3", title: "Nombre de mots-clés de cette page classés dans les 3 premières places de Google", numeric: true, hideOnMobile: true, accessor: (r) => r.top3, render: (r) => formatCount(r.top3) },
  { key: "traffic", header: "Trafic estimé", numeric: true, accessor: (r) => r.estimatedTraffic, render: (r) => formatCount(r.estimatedTraffic) },
];

export function RankedPagesTable({ pages }: { pages: PageRow[] }) {
  return (
    <DataTable
      columns={PAGE_COLUMNS}
      stickyFirstColumn
      rows={pages}
      getRowId={(r) => r.url}
      defaultSort={{ key: "traffic", direction: "desc" }}
      searchable={{ placeholder: "Rechercher une page…", keys: ["url"] }}
      exportFileName="positions-pages-classees"
      caption="Pages de votre site classées dans Google"
      emptyLabel="Aucune page de votre site n'est classée pour le moment."
      pageSize={10}
    />
  );
}

// ── (b) Page cible et page classée ─────────────────────────────

function StatePill({ state }: { state: TargetState }) {
  const tone = TARGET_STATE_TONE[state];
  return (
    <span
      title={TARGET_STATE_HELP[state]}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        tone === "good" && "bg-ok/10 text-ok",
        tone === "bad" && "bg-urgent/10 text-urgent",
        tone === "neutral" && "bg-muted text-muted-foreground",
      )}
    >
      <span aria-hidden>{TARGET_STATE_SYMBOL[state]}</span>
      {TARGET_STATE_LABELS[state]}
      <span className="sr-only"> : {TARGET_STATE_HELP[state]}</span>
    </span>
  );
}

const TARGET_COLUMNS: DataColumn<TargetRow>[] = [
  {
    key: "query",
    header: "Mot-clé",
    accessor: (r) => r.query,
    render: (r) => (
      <div className="min-w-0">
        <span className="font-medium break-words">{r.query}</span>
        {/* Téléphone : les deux pages passent sous le mot-clé. */}
        <dl className="mt-1 space-y-0.5 text-xs text-muted-foreground md:hidden">
          <div className="flex gap-1">
            <dt className="shrink-0 whitespace-nowrap">Cible :</dt>
            <dd className="min-w-0">
              <PageUrl url={r.targetPage} />
            </dd>
          </div>
          <div className="flex gap-1">
            <dt className="shrink-0 whitespace-nowrap">Classée :</dt>
            <dd className="min-w-0">
              <PageUrl url={r.rankedUrl} />
            </dd>
          </div>
        </dl>
      </div>
    ),
  },
  {
    key: "position",
    header: "Position",
    numeric: true,
    accessor: (r) => r.position,
    render: (r) => (
      <div className="flex flex-col items-end">
        <PositionValue position={r.position} />
        <CheckedLine checkedAt={r.checkedAt} ageDays={r.ageDays} />
      </div>
    ),
  },
  { key: "target", header: "Page cible", hideOnMobile: true, accessor: (r) => r.targetPage ?? "", render: (r) => <PageUrl url={r.targetPage} />, csv: (r) => r.targetPage ?? "" },
  { key: "ranked", header: "Page classée", hideOnMobile: true, accessor: (r) => r.rankedUrl ?? "", render: (r) => <PageUrl url={r.rankedUrl} />, csv: (r) => r.rankedUrl ?? "" },
  { key: "state", header: "État", accessor: (r) => TARGET_STATE_LABELS[r.state], render: (r) => <StatePill state={r.state} /> },
  { key: "volume", header: "Volume", numeric: true, hideOnMobile: true, accessor: (r) => r.volume, render: (r) => volumeText(r.volume) },
];

export function TargetsTable({ targets, states }: { targets: TargetRow[]; states: Record<TargetState, number> }) {
  const [filter, setFilter] = useState<TargetFilter>("all");
  const options = useMemo(() => filterOptions(states), [states]);
  const rows = useMemo(() => filterTargets(targets, filter), [targets, filter]);

  return (
    <div className="space-y-3">
      <ScrollRow role="group" aria-label="Filtrer par état" contentClassName="gap-1.5">
        {options.map((o) => {
          const active = o.value === filter;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={active}
              onClick={() => setFilter(o.value)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1 text-xs whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11",
                active ? "border-primary bg-primary/15 font-medium text-foreground" : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {o.label} <span className="tabular-nums">({formatCount(o.count)})</span>
            </button>
          );
        })}
      </ScrollRow>
      <DataTable
        columns={TARGET_COLUMNS}
        stickyFirstColumn
        rows={rows}
        getRowId={(r) => r.keywordId}
        defaultSort={{ key: "volume", direction: "desc" }}
        searchable={{ placeholder: "Rechercher un mot-clé ou une page…" }}
        exportFileName="positions-page-cible"
        caption="Page cible prévue et page réellement classée, par mot-clé"
        emptyLabel="Aucun mot-clé dans cet état."
        pageSize={10}
      />
    </div>
  );
}
