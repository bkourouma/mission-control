"use client";

import Link from "next/link";
import { DataTable, formatCount, type DataColumn } from "@/components/seo/ui";
import { RatingBadge } from "./rating-badge";
import { plainSpeedMessage, scopeLabel } from "./speed-logic";
import type { SpeedPageRow } from "./speed-screen-logic";

const RANK = { good: 0, "needs-improvement": 1, poor: 2 } as const;

/** Colonnes (intitulés et ordre figés : ils forment aussi l'en-tête de l'export CSV). */
export const SPEED_PAGE_COLUMNS: DataColumn<SpeedPageRow>[] = [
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
    title: "Point le plus faible chez vos vrais visiteurs (affichage, réactivité, stabilité) ; à défaut, note labo",
    accessor: (r) => (r.rating ? RANK[r.rating] : null),
    render: (r) =>
      r.rating ? (
        <div className="flex flex-col items-start gap-0.5">
          <RatingBadge rating={r.rating} />
          <span className="text-xs text-muted-foreground">{r.ratingSource === "crux" ? "Visiteurs réels" : "Note labo"}</span>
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
    title: "Note sur 100 donnée par le test automatique de Google (dit « de laboratoire »)",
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
    render: (r) => (r.error ? <span className="text-xs break-words text-urgent">{plainSpeedMessage(r.error)}</span> : <span className="text-muted-foreground">—</span>),
  },
];

/** Tableau des pages mesurées (tri, recherche, export CSV). Les colonnes secondaires sont masquées sur téléphone. */
export function SpeedPagesTable({ rows, deviceLabel }: { rows: SpeedPageRow[]; deviceLabel: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        Note labo : note sur 100 donnée par le test automatique de Google. Portée : les données de visiteurs concernent la page seule ou, faute de visiteurs, le site entier.
      </p>
      <DataTable
        columns={SPEED_PAGE_COLUMNS}
        rows={rows}
        getRowId={(r) => r.url}
        searchable={{ placeholder: "Rechercher une page", keys: ["page"] }}
        pageSize={25}
        stickyFirstColumn
        exportFileName="vitesse-pages"
        caption={`Pages mesurées sur ${deviceLabel}`}
        emptyLabel="Aucune page mesurée sur cet appareil."
      />
    </div>
  );
}
