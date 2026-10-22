"use client";

import Link from "next/link";
import { useMemo } from "react";
import { DataTable, formatCount, type DataColumn } from "@/components/seo/ui";
import { RatingBadge } from "./rating-badge";
import { scopeLabel } from "./speed-logic";
import type { SpeedPageRow } from "./speed-screen-logic";

const RANK = { good: 0, "needs-improvement": 1, poor: 2 } as const;

/** Tableau des pages mesurées (tri, recherche, export CSV). Les colonnes secondaires sont masquées sur téléphone. */
export function SpeedPagesTable({ rows, deviceLabel }: { rows: SpeedPageRow[]; deviceLabel: string }) {
  const columns = useMemo<DataColumn<SpeedPageRow>[]>(
    () => [
      {
        key: "page",
        header: "Page",
        accessor: (r) => r.path,
        render: (r) => (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <Link href={r.href} className="min-w-0 font-medium break-all underline-offset-2 hover:underline" title={r.url}>
              {r.path}
            </Link>
            {r.isHome && <span className="rounded-md bg-primary/15 px-1.5 py-0.5 text-[0.7rem] font-medium text-primary">Accueil</span>}
          </div>
        ),
        csv: (r) => r.url,
      },
      {
        key: "rating",
        header: "Note",
        title: "Pire des trois mesures de vrais visiteurs ; à défaut, note de laboratoire",
        accessor: (r) => (r.rating ? RANK[r.rating] : null),
        render: (r) =>
          r.rating ? (
            <div className="flex flex-col items-start gap-0.5">
              <RatingBadge rating={r.rating} />
              <span className="text-xs text-muted-foreground">{r.ratingSource === "crux" ? "Visiteurs réels" : "Laboratoire"}</span>
            </div>
          ) : r.error ? (
            // Visible aussi sur téléphone, où la colonne « Échec » est masquée.
            <span className="text-xs font-medium text-urgent">Mesure en échec</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        csv: (r) => (r.rating ? `${r.rating}${r.ratingSource ? ` (${r.ratingSource === "crux" ? "visiteurs réels" : "laboratoire"})` : ""}` : null),
      },
      {
        key: "lab",
        header: "Note labo",
        numeric: true,
        title: "Note de performance de laboratoire, de 0 à 100",
        accessor: (r) => r.labScore,
        render: (r) => formatCount(r.labScore),
        csv: (r) => (r.labScore === null ? null : Math.round(r.labScore)),
      },
      {
        key: "scope",
        header: "Portée",
        hideOnMobile: true,
        title: "Les données de visiteurs concernent la page ou, faute de visiteurs, le site entier",
        accessor: (r) => (r.scope ? scopeLabel(r.scope) : null),
      },
      {
        key: "error",
        header: "Échec",
        hideOnMobile: true,
        accessor: (r) => r.error,
        render: (r) => (r.error ? <span className="text-xs text-urgent">{r.error}</span> : <span className="text-muted-foreground">—</span>),
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      rows={rows}
      getRowId={(r) => r.url}
      searchable={{ placeholder: "Rechercher une page", keys: ["page"] }}
      pageSize={25}
      exportFileName="vitesse-pages"
      caption={`Pages mesurées sur ${deviceLabel}`}
      emptyLabel="Aucune page mesurée sur cet appareil."
    />
  );
}
