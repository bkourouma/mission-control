"use client";

import { ExternalLink, SearchX } from "lucide-react";
import Link from "next/link";
import { useMemo, type ReactNode } from "react";
import {
  DataTable,
  DeltaBadge,
  formatCount,
  formatPercent,
  formatPosition,
  type DataColumn,
} from "@/components/seo/ui";
import { relativeChange } from "@/components/seo/ui/delta";
import { TableSortRow } from "@/components/seo/search-console/table-sort-row";
import { DASH } from "@/components/seo/ui/format";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {
  conversionsCsvValue,
  formatConversions,
  ORGANIC_SESSIONS_HELP,
} from "@/components/seo/trafic/format";
import type { LandingPageRow } from "@/lib/seo/traffic-types";

/** Texte sans accents ni caractères spéciaux, pour un nom de fichier propre. */
function slug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Seules les adresses http(s) deviennent des liens (jamais javascript: ni autre schéma). */
function safeUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

function withDelta(
  value: string,
  current: number | null,
  previous: number | null | undefined,
  invert = false,
): ReactNode {
  const hasPrevious = previous !== undefined && previous !== null;
  const change =
    current === null || !hasPrevious ? null : relativeChange(current, previous);
  return (
    <div className="flex flex-col items-end gap-0.5">
      <span>{value}</span>
      {hasPrevious && (
        <DeltaBadge
          change={change}
          invert={invert}
          className="px-1 py-0 text-[11px]"
        />
      )}
    </div>
  );
}

function percentNumber(fraction: number | null): number | null {
  return fraction === null ? null : Math.round(fraction * 10000) / 100;
}

export function LandingPagesTable({
  siteId,
  domain,
  periodLabel,
  rows,
  totalPages,
  truncated,
  hasGa4,
  hasGscProperty,
  hasGscData,
  ga4NotSetSessions,
}: {
  siteId: string;
  domain: string;
  /** Clé de la période pour le nom du fichier (ex. « 28d »). */
  periodLabel: string;
  rows: LandingPageRow[];
  totalPages: number;
  truncated: boolean;
  hasGa4: boolean;
  hasGscProperty: boolean;
  hasGscData: boolean;
  /** Sessions sans page d'arrivée connue (« (not set) ») : comptées dans les indicateurs, absentes du tableau. */
  ga4NotSetSessions?: number;
}) {
  const columns = useMemo<DataColumn<LandingPageRow>[]>(() => {
    const cols: DataColumn<LandingPageRow>[] = [
      {
        key: "path",
        header: "Page d'arrivée",
        title: "Première page vue par le visiteur en arrivant sur le site",
        accessor: (r) => r.path,
        csv: (r) => r.url ?? r.path,
        className: "max-w-[14rem] sm:max-w-xs",
        render: (r) => {
          const href = safeUrl(r.url);
          return (
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-1">
                <span className="truncate font-medium" title={r.path}>
                  {r.path}
                </span>
                {href && (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="-m-2.5 shrink-0 rounded-sm p-2.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
                  >
                    <ExternalLink className="size-3.5" aria-hidden />
                    <span className="sr-only">
                      Ouvrir {r.path} dans un nouvel onglet
                    </span>
                  </a>
                )}
              </div>
              {r.topQueries.length > 0 && (
                <p className="truncate text-xs text-muted-foreground md:hidden">
                  {r.topQueries.map((q) => q.query).join(" · ")}
                </p>
              )}
            </div>
          );
        },
      },
      {
        key: "topQueries",
        header: "Requêtes principales",
        title: "Recherches Google qui affichent le plus cette page",
        accessor: (r) => r.topQueries.map((q) => q.query).join(" | "),
        sortable: false,
        hideOnMobile: true,
        className: "max-w-[16rem] truncate text-xs text-muted-foreground",
        render: (r) =>
          r.topQueries.length === 0 ? (
            <span className="text-muted-foreground">{DASH}</span>
          ) : (
            <span title={r.topQueries.map((q) => q.query).join(" | ")}>
              {r.topQueries.map((q) => q.query).join(" · ")}
            </span>
          ),
      },
      {
        key: "queryCount",
        header: "Requêtes",
        numeric: true,
        hideOnMobile: true,
        accessor: (r) => r.queryCount,
        render: (r) => (r.inGsc ? formatCount(r.queryCount) : DASH),
        title: "Nombre de requêtes distinctes qui ont affiché cette page",
      },
      {
        key: "clicks",
        header: "Clics",
        numeric: true,
        accessor: (r) => r.clicks,
        render: (r) =>
          withDelta(formatCount(r.clicks), r.clicks, r.previous?.clicks),
        title: "Clics depuis Google (Search Console)",
      },
      {
        key: "impressions",
        header: "Impressions",
        title: "Nombre d'affichages dans les résultats de Google",
        numeric: true,
        hideOnMobile: true,
        accessor: (r) => r.impressions,
        render: (r) =>
          withDelta(
            formatCount(r.impressions),
            r.impressions,
            r.previous?.impressions,
          ),
      },
      {
        key: "ctr",
        header: "CTR",
        numeric: true,
        hideOnMobile: true,
        accessor: (r) => r.ctr,
        render: (r) => (r.impressions > 0 ? formatPercent(r.ctr) : DASH),
        csv: (r) => (r.impressions > 0 ? percentNumber(r.ctr) : null),
        title: "Taux de clic : clics ÷ impressions",
      },
      {
        key: "position",
        header: "Position",
        numeric: true,
        hideOnMobile: true,
        accessor: (r) => r.position,
        render: (r) =>
          r.position === null ? DASH : formatPosition(r.position),
        csv: (r) =>
          r.position === null ? null : Math.round(r.position * 10) / 10,
        title: "Position moyenne dans Google (plus petit = mieux)",
      },
    ];
    if (hasGa4) {
      cols.push(
        {
          key: "sessions",
          header: "Sessions organiques",
          numeric: true,
          accessor: (r) => r.sessions,
          render: (r) =>
            r.sessions === null
              ? DASH
              : withDelta(
                  formatCount(r.sessions),
                  r.sessions,
                  r.previous?.sessions,
                ),
          title: ORGANIC_SESSIONS_HELP,
        },
        {
          key: "conversions",
          header: "Conversions",
          numeric: true,
          hideOnMobile: true,
          accessor: (r) => r.conversions,
          render: (r) =>
            r.conversions === null
              ? DASH
              : withDelta(
                  formatConversions(r.conversions),
                  r.conversions,
                  r.previous?.conversions,
                ),
          csv: (r) => conversionsCsvValue(r.conversions),
          title: "Actions importantes réalisées par les visiteurs (événements de conversion GA4)",
        },
        {
          key: "conversionRate",
          header: "Taux de conv.",
          numeric: true,
          hideOnMobile: true,
          accessor: (r) => r.conversionRate,
          render: (r) =>
            r.conversionRate === null ? DASH : formatPercent(r.conversionRate),
          csv: (r) => percentNumber(r.conversionRate),
          title: "Conversions ÷ sessions",
        },
      );
    }
    return cols;
  }, [hasGa4]);

  if (rows.length === 0) {
    return (
      <EmptyState
        bordered
        icon={<SearchX />}
        title={hasGscData ? "Aucune page d'arrivée sur cette période" : "Aucune donnée Search Console sur cette période"}
        description={
          hasGscProperty
            ? "La propriété Search Console est reliée, mais aucune donnée n'est arrivée pour ces dates. Essayez une période plus longue."
            : "Aucune propriété Search Console n'est reliée à ce site. Reliez-la pour croiser les clics Google avec le trafic."
        }
        action={
          hasGscProperty ? (
            <Link href={`/seo/${siteId}/search-console`} className={buttonVariants({ variant: "outline" })}>
              Voir le journal des collectes
            </Link>
          ) : (
            <Link href={`/seo/${siteId}/parametres`} className={buttonVariants({ variant: "outline" })}>
              Ouvrir les paramètres
            </Link>
          )
        }
      />
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <TableSortRow>
        <DataTable
          stickyFirstColumn
          columns={columns}
          rows={rows}
          getRowId={(r) => r.key}
          defaultSort={{ key: "clicks", direction: "desc" }}
          searchable={{
            placeholder: "Rechercher une page ou une requête…",
            keys: ["path", "topQueries"],
          }}
          exportFileName={`trafic-organique-${slug(domain) || "site"}-${slug(periodLabel)}`}
          caption="Analyse du trafic organique par page d'arrivée"
          emptyLabel="Aucune page d'arrivée sur cette période."
        />
      </TableSortRow>
      {ga4NotSetSessions !== undefined && ga4NotSetSessions > 0 && (
        <p className="text-xs text-muted-foreground" role="status">
          {ga4NotSetSessions > 1
            ? `${formatCount(ga4NotSetSessions)} sessions dont la page d'arrivée est inconnue (« (not set) ») ne figurent pas dans le tableau mais sont comptées dans les indicateurs.`
            : `${formatCount(ga4NotSetSessions)} session dont la page d'arrivée est inconnue (« (not set) ») ne figure pas dans le tableau mais est comptée dans les indicateurs.`}
        </p>
      )}
      {truncated && (
        <p className="text-xs text-muted-foreground" role="status">
          {formatCount(rows.length)} pages affichées sur{" "}
          {formatCount(totalPages)} : les pages les moins performantes ne
          figurent pas dans le tableau.
        </p>
      )}
    </div>
  );
}
