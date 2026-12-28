"use client";

import { ArrowDownRight, ArrowUpRight, ExternalLink, Minus } from "lucide-react";
import { useMemo } from "react";
import { DataTable, formatCount, type DataColumn } from "@/components/seo/ui";
import { formatPosition } from "@/components/seo/ui/format";
import type { VariationKind, VariationRow } from "@/lib/seo/competitors-types";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { cn } from "@/lib/utils";
import { formatRankChange, KIND_SYMBOL } from "./format";

const TONE: Record<VariationKind, string> = {
  gained: "bg-ok/10 text-ok",
  up: "bg-ok/10 text-ok",
  lost: "bg-urgent/10 text-urgent",
  down: "bg-urgent/10 text-urgent",
  same: "bg-muted text-muted-foreground",
};

/** Variation colorée ; jamais la couleur seule : flèche, signe et libellé. */
function ChangeBadge({ row }: { row: VariationRow }) {
  const Icon = row.kind === "gained" || row.kind === "up" ? ArrowUpRight : row.kind === "lost" || row.kind === "down" ? ArrowDownRight : Minus;
  const text = row.kind === "gained" ? "Gagné" : row.kind === "lost" ? "Perdu" : formatRankChange(row.change);
  const places = Math.abs(row.change ?? 0);
  return (
    <span className={cn("inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap tabular-nums", TONE[row.kind])}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span aria-hidden>{text}</span>
      <span className="sr-only">
        {row.kind === "gained" || row.kind === "lost" ? KIND_SYMBOL[row.kind] : `${KIND_SYMBOL[row.kind]} de ${formatPosition(places, 0)} ${places > 1 ? "places" : "place"}`}
      </span>
    </span>
  );
}

/** Tableau des variations d'un domaine, mot-clé par mot-clé. */
export function VariationsTable({ rows, depth, fileName }: { rows: VariationRow[]; depth: 20 | 100; fileName: string }) {
  const out = depth === 20 ? "Hors top 20" : "Hors top 100";
  const columns = useMemo<DataColumn<VariationRow>[]>(
    () => [
      { key: "query", header: "Mot-clé", accessor: (r) => r.query, render: (r) => <span className="break-words font-medium">{r.query}</span> },
      { key: "volume", header: "Volume", title: "Recherches par mois", numeric: true, hideOnMobile: true, accessor: (r) => r.volume, render: (r) => formatCount(r.volume) },
      {
        key: "before",
        header: "Avant",
        title: "Position au début de la fenêtre",
        numeric: true,
        accessor: (r) => r.before,
        render: (r) => (r.before === null ? <span className="text-xs text-muted-foreground">{out}</span> : formatPosition(r.before, 0)),
        csv: (r) => r.before,
      },
      {
        key: "after",
        header: "Après",
        title: "Position au dernier relevé",
        numeric: true,
        accessor: (r) => r.after,
        render: (r) => (r.after === null ? <span className="text-xs text-muted-foreground">{out}</span> : formatPosition(r.after, 0)),
        csv: (r) => r.after,
      },
      {
        key: "change",
        header: "Variation",
        numeric: true,
        title: "Places gagnées (+) ou perdues (−)",
        // Les gagnés et perdus (sans écart chiffré) se trient avec les plus fortes variations.
        accessor: (r) => (r.change !== null ? r.change : r.kind === "gained" ? 1000 : r.kind === "lost" ? -1000 : null),
        render: (r) => <ChangeBadge row={r} />,
        csv: (r) => (r.change !== null ? r.change : KIND_SYMBOL[r.kind]),
      },
      {
        key: "url",
        header: "Page",
        title: "Page du domaine qui se classe sur ce mot-clé",
        hideOnMobile: true,
        accessor: (r) => r.url,
        render: (r) => {
          const href = safeHttpUrl(r.url);
          if (!href) return <span className="text-muted-foreground">—</span>;
          return (
            <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-xs items-center gap-1 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60">
              <span className="truncate">{href.replace(/^https?:\/\//, "")}</span>
              <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span className="sr-only">(nouvel onglet)</span>
            </a>
          );
        },
      },
    ],
    [out],
  );

  return (
    <DataTable
      stickyFirstColumn
      columns={columns}
      rows={rows}
      getRowId={(r) => r.keywordId}
      defaultSort={{ key: "change", direction: "desc" }}
      searchable={{ placeholder: "Rechercher un mot-clé", keys: ["query"] }}
      exportFileName={fileName}
      caption="Variations de position par mot-clé"
      emptyLabel="Aucun mot-clé dans cette catégorie."
    />
  );
}
