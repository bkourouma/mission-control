import { ArrowDown, ArrowUp, ChevronsUpDown, ExternalLink, Wand2 } from "lucide-react";
import Link from "next/link";
import { safeExternalUrl } from "@/components/seo/search-console/logic";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { DASH, formatCount, formatPosition } from "@/components/seo/ui/format";
import type { InventoryQuery, InventorySortKey } from "@/lib/seo/content-inventory/list";
import { inventoryKeyword } from "@/lib/seo/content-inventory/links";
import { optimizePageHref } from "@/lib/seo/gsc-optimize-href";
import type { InventoryRow } from "@/lib/seo/content-inventory/types";
import { cn } from "@/lib/utils";
import { ariaSort, sortHref } from "./logic";
import { StatusBadge } from "./status-badge";

interface Col {
  key: InventorySortKey | null;
  header: string;
  title?: string;
  numeric?: boolean;
}

const COLS: Col[] = [
  { key: "path", header: "Page" },
  { key: "status", header: "Statut" },
  { key: "clicks28", header: "Clics 28 j", title: "Clics sur les 28 derniers jours", numeric: true },
  { key: "clicks90", header: "Clics 90 j", title: "Clics sur les 90 derniers jours", numeric: true },
  { key: "impressions90", header: "Impressions 90 j", title: "Impressions sur les 90 derniers jours", numeric: true },
  { key: "position90", header: "Position 90 j", title: "Position moyenne sur 90 jours (plus petit = mieux classé)", numeric: true },
  { key: "trend", header: "Tendance", title: "Variation des clics contre les 90 jours précédents", numeric: true },
  { key: "sessions90", header: "Sessions organiques 90 j", title: "Visites venues d'une recherche, d'après Google Analytics 4", numeric: true },
  { key: "conversions90", header: "Conversions 90 j", title: "Conversions d'après Google Analytics 4", numeric: true },
  { key: "wordCount", header: "Mots", numeric: true },
  { key: "depth", header: "Profondeur", title: "Nombre de clics depuis l'accueil", numeric: true },
  { key: "inlinks", header: "Liens entrants", title: "Pages du site qui pointent vers celle-ci", numeric: true },
  { key: null, header: "Indexable" },
  { key: null, header: "Action" },
];

const NUM = "px-2 py-2 text-right tabular-nums whitespace-nowrap";
const LINK_RING = "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60";

const count = (v: number | null | undefined) => (v === null || v === undefined ? DASH : formatCount(v));

function Header({ siteId, query, col }: { siteId: string; query: InventoryQuery; col: Col }) {
  const cls = cn("px-2 py-2 font-medium whitespace-nowrap", col.numeric ? "text-right" : "text-left");
  if (!col.key) {
    return (
      <th scope="col" className={cls}>
        {col.header}
      </th>
    );
  }
  const active = query.sort === col.key;
  const Icon = !active ? ChevronsUpDown : query.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={ariaSort(query, col.key)} className={cls}>
      <Link href={sortHref(siteId, query, col.key)} title={col.title} className={cn("inline-flex items-center gap-1 hover:text-foreground", LINK_RING, active ? "text-foreground" : "text-muted-foreground")}>
        {col.header}
        <Icon className="size-3.5" aria-hidden />
        <span className="sr-only">{active ? (query.dir === "asc" ? ", tri croissant" : ", tri décroissant") : ", trier"}</span>
      </Link>
    </th>
  );
}

function PageCell({ row }: { row: InventoryRow }) {
  const href = safeExternalUrl(row.url);
  return (
    <div className="flex min-w-0 max-w-[16rem] flex-col gap-0.5 sm:max-w-sm">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="block min-w-0 truncate font-medium" title={row.url}>
          {row.path}
        </span>
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Ouvrir ${row.url} dans un nouvel onglet`} className={cn("shrink-0 text-muted-foreground hover:text-foreground", LINK_RING)}>
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        ) : null}
      </span>
      {row.audit?.title ? (
        <span className="block truncate text-xs text-muted-foreground" title={row.audit.title}>
          {row.audit.title}
        </span>
      ) : null}
    </div>
  );
}

/** Statut puis raisons : la première est toujours visible, les suivantes se déplient (clavier : Entrée ou Espace sur le résumé). */
function StatusCell({ row }: { row: InventoryRow }) {
  const [first, ...rest] = row.reasons;
  return (
    <div className="flex min-w-[12rem] max-w-xs flex-col items-start gap-1">
      <StatusBadge status={row.status} />
      {first ? <p className="text-xs text-muted-foreground">{first}</p> : null}
      {rest.length > 0 ? (
        <details className="text-xs text-muted-foreground">
          <summary className={cn("cursor-pointer font-medium text-foreground", LINK_RING)}>
            {rest.length > 1 ? `${rest.length} autres raisons` : "1 autre raison"}
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {rest.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function Row({ siteId, row }: { siteId: string; row: InventoryRow }) {
  const g = row.gsc;
  const a = row.audit;
  return (
    <tr className="border-t border-border align-top">
      <td className="px-2 py-2 text-left">
        <PageCell row={row} />
      </td>
      <td className="px-2 py-2 text-left">
        <StatusCell row={row} />
      </td>
      <td className={NUM}>{count(g?.clicks28)}</td>
      <td className={NUM}>{count(g?.clicks90)}</td>
      <td className={NUM}>{count(g?.impressions90)}</td>
      <td className={NUM}>{g?.position90 == null ? DASH : formatPosition(g.position90, 1)}</td>
      <td className={NUM}>{g ? <DeltaBadge change={g.trend} showArrow={false} /> : DASH}</td>
      <td className={NUM}>{count(row.ga4?.sessions90)}</td>
      <td className={NUM}>{count(row.ga4?.conversions90)}</td>
      <td className={NUM}>{count(a?.wordCount)}</td>
      <td className={NUM}>{count(a?.depth)}</td>
      <td className={NUM}>{count(a?.inlinks)}</td>
      <td className="px-2 py-2 whitespace-nowrap">{a ? (a.indexable ? "Oui" : "Non") : DASH}</td>
      <td className="px-2 py-2">
        <Link
          href={optimizePageHref(siteId, row.url, inventoryKeyword(row))}
          className={cn("inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap text-primary underline-offset-2 hover:underline", LINK_RING)}
        >
          <Wand2 className="size-3.5" aria-hidden /> Optimiser cette page
        </Link>
      </td>
    </tr>
  );
}

export function InventoryTable({ siteId, query, rows }: { siteId: string; query: InventoryQuery; rows: InventoryRow[] }) {
  return (
    <div className="min-w-0 overflow-x-auto rounded-xl border border-border bg-card" tabIndex={0} role="region" aria-label="Tableau des contenus (défilement horizontal)">
      <table className="w-full min-w-[72rem] border-collapse text-sm">
        <caption className="sr-only">Pages du site avec leur statut, leurs clics, leurs sessions et leurs mesures d&apos;audit</caption>
        <thead className="bg-muted/40 text-xs">
          <tr>
            {COLS.map((c) => (
              <Header key={c.header} siteId={siteId} query={query} col={c} />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Row key={r.key} siteId={siteId} row={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
