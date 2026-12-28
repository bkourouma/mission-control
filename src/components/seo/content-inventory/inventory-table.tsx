import { ArrowDown, ArrowUp, ChevronsUpDown, ExternalLink, Wand2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { safeExternalUrl } from "@/components/seo/search-console/logic";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { DASH, formatCount, formatPosition } from "@/components/seo/ui/format";
import { buttonVariants } from "@/components/ui/button";
import { ScrollRow } from "@/components/ui/scroll-row";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
];

/** Colonnes visibles sur une carte téléphone ; les autres sont rangées dans « Plus de mesures ». */
const CARD_KEYS = new Set<string>(["path", "status", "clicks90", "position90"]);

const LINK_RING = "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

const count = (v: number | null | undefined) => (v === null || v === undefined ? DASH : formatCount(v));

/** Valeur affichée des colonnes de mesure, dans l'ordre de COLS. */
function metrics(row: InventoryRow) {
  const g = row.gsc;
  const a = row.audit;
  return [
    count(g?.clicks28),
    count(g?.clicks90),
    count(g?.impressions90),
    g?.position90 == null ? DASH : formatPosition(g.position90, 1),
    g ? <DeltaBadge change={g.trend} showArrow={false} /> : DASH,
    count(row.ga4?.sessions90),
    count(row.ga4?.conversions90),
    count(a?.wordCount),
    count(a?.depth),
    count(a?.inlinks),
    a ? (a.indexable ? "Oui" : "Non") : DASH,
  ];
}
const METRIC_COLS = COLS.slice(2);

function Header({ siteId, query, col }: { siteId: string; query: InventoryQuery; col: Col }) {
  if (!col.key) return <TableHead>{col.header}</TableHead>;
  const active = query.sort === col.key;
  const Icon = !active ? ChevronsUpDown : query.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <TableHead numeric={col.numeric} aria-sort={ariaSort(query, col.key)}>
      <Link
        href={sortHref(siteId, query, col.key)}
        title={col.title}
        className={cn("inline-flex items-center gap-1 hover:text-foreground pointer-coarse:min-h-11", LINK_RING, active ? "text-foreground" : "text-muted-foreground")}
      >
        {col.header}
        <Icon className="size-3.5" aria-hidden />
        <span className="sr-only">{active ? (query.dir === "asc" ? ", tri croissant" : ", tri décroissant") : ", trier"}</span>
      </Link>
    </TableHead>
  );
}

/** Tris toujours visibles : les en-têtes disparaissent en cartes, et débordent à droite sur ordinateur. */
function SortRow({ siteId, query }: { siteId: string; query: InventoryQuery }) {
  return (
    <nav aria-label="Trier la liste">
      <ScrollRow contentClassName="gap-2 items-center lg:w-full lg:flex-wrap">
        <span className="shrink-0 text-xs text-muted-foreground">Trier :</span>
        {COLS.map((c) => {
          if (!c.key) return null;
          const active = query.sort === c.key;
          return (
            <Link
              key={c.key}
              href={sortHref(siteId, query, c.key)}
              aria-current={active ? "true" : undefined}
              className={cn(buttonVariants({ variant: active ? "secondary" : "outline", size: "sm" }), "shrink-0 pointer-coarse:min-h-11")}
            >
              {c.header}
              {active ? query.dir === "asc" ? <ArrowUp aria-label="croissant" /> : <ArrowDown aria-label="décroissant" /> : null}
            </Link>
          );
        })}
      </ScrollRow>
    </nav>
  );
}

function PageCell({ row }: { row: InventoryRow }) {
  const href = safeExternalUrl(row.url);
  return (
    <div className="flex w-full min-w-0 flex-col gap-0.5 md:w-64">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="block min-w-0 truncate font-medium" title={row.url}>
          {row.path}
        </span>
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Ouvrir ${row.url} dans un nouvel onglet`}
            className={cn("inline-flex shrink-0 items-center justify-center text-muted-foreground hover:text-foreground pointer-coarse:-my-3 pointer-coarse:size-11", LINK_RING)}
          >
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
function StatusCell({ row, action }: { row: InventoryRow; action: ReactNode }) {
  const [first, ...rest] = row.reasons;
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-1 md:w-64">
      <StatusBadge status={row.status} />
      {first ? <p className="text-xs text-muted-foreground">{first}</p> : null}
      {rest.length > 0 ? (
        <details className="text-xs text-muted-foreground">
          <summary className={cn("cursor-pointer font-medium text-foreground pointer-coarse:flex pointer-coarse:min-h-11 pointer-coarse:items-center", LINK_RING)}>
            {rest.length > 1 ? `${rest.length} autres raisons` : "1 autre raison"}
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {rest.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <div className="mt-1 max-md:hidden">{action}</div>
    </div>
  );
}

function Row({ siteId, row }: { siteId: string; row: InventoryRow }) {
  const values = metrics(row);
  const action = (
    <Link href={optimizePageHref(siteId, row.url, inventoryKeyword(row))} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:min-h-11 max-md:w-full")}>
      <Wand2 aria-hidden /> Optimiser cette page
    </Link>
  );
  return (
    <TableRow className="align-top">
      <TableCell className="align-top">
        <PageCell row={row} />
      </TableCell>
      <TableCell className="align-top">
        <StatusCell row={row} action={action} />
      </TableCell>
      {METRIC_COLS.map((c, i) => (
        <TableCell key={c.header} numeric={c.numeric} label={c.header} className={cn("align-top whitespace-nowrap", !CARD_KEYS.has(c.key ?? c.header) && "max-md:hidden!")}>
          {values[i]}
        </TableCell>
      ))}
      <TableCell className="align-top md:hidden">
        <details className="w-full text-xs">
          <summary className={cn("flex min-h-11 cursor-pointer items-center font-medium", LINK_RING)}>Plus de mesures</summary>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
            {METRIC_COLS.map((c, i) =>
              CARD_KEYS.has(c.key ?? c.header) ? null : (
                <div key={c.header} className="contents">
                  <dt className="text-muted-foreground">{c.header}</dt>
                  <dd className="text-right tabular-nums">{values[i]}</dd>
                </div>
              ),
            )}
          </dl>
        </details>
        {action}
      </TableCell>
    </TableRow>
  );
}

export function InventoryTable({ siteId, query, rows }: { siteId: string; query: InventoryQuery; rows: InventoryRow[] }) {
  return (
    <div className="min-w-0 space-y-2">
      <SortRow siteId={siteId} query={query} />
      <Table mobileCards stickyFirstColumn scrollLabel="Tableau des contenus (défilement horizontal)">
        <caption className="sr-only">Pages du site avec leur statut, leurs clics, leurs sessions et leurs mesures d&apos;audit</caption>
        <TableHeader>
          <TableRow>
            {COLS.map((c) => (
              <Header key={c.header} siteId={siteId} query={query} col={c} />
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <Row key={r.key} siteId={siteId} row={r} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
