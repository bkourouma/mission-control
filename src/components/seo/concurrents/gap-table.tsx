"use client";

/**
 * Tableau de l'écart de mots-clés. Composant client : les colonnes (accessors, rendus) sont définies ici.
 * Une colonne par domaine (le site d'abord), catégories en pastilles, bouton « Suivre » par ligne.
 */
import { STICKY_ACTION_WIDE } from "@/components/seo/search-console/sticky-action";
import { Check, Loader2, Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { formatCount, formatPosition } from "@/components/seo/ui/format";
import { KEYWORD_GAP_LABELS, KEYWORD_INTENT_LABELS } from "@/lib/seo/rank-types";
import type { GapRow } from "@/lib/seo/competitors-types";
import { buildGapColumnSpecs, normalizeQuery, trackedSet } from "./gap-logic";
import { trackKeyword, trackOutcomeMessage } from "./track-keyword";
import { readableMessage } from "@/components/seo/backlinks/hidden-message";

function PositionCell({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) {
    return (
      <span className="text-muted-foreground">
        —<span className="sr-only"> Hors top 100</span>
      </span>
    );
  }
  return <span className={value <= 3 ? "font-semibold" : undefined}>{formatPosition(value, 0)}</span>;
}

export function GapTable({
  siteId,
  site,
  competitors,
  rows,
  trackedQueries,
  exportFileName,
}: {
  siteId: string;
  site: string;
  competitors: string[];
  rows: GapRow[];
  trackedQueries: string[];
  exportFileName: string;
}) {
  const alreadyTracked = useMemo(() => trackedSet(trackedQueries), [trackedQueries]);
  const [added, setAdded] = useState<ReadonlySet<string>>(() => new Set());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());

  const track = useCallback(
    async (keyword: string) => {
      const key = normalizeQuery(keyword);
      if (pending.has(key)) return;
      setPending((s) => new Set(s).add(key));
      try {
        const outcome = await trackKeyword(siteId, keyword);
        setAdded((s) => new Set(s).add(key));
        toast.success(trackOutcomeMessage(keyword, outcome));
      } catch (error) {
        toast.error(readableMessage("concurrents", null, (error as Error).message));
      } finally {
        setPending((s) => {
          const next = new Set(s);
          next.delete(key);
          return next;
        });
      }
    },
    [siteId, pending],
  );

  const columns = useMemo<DataColumn<GapRow>[]>(() => {
    const specs = buildGapColumnSpecs(site, competitors);
    const cols: DataColumn<GapRow>[] = specs.map((spec): DataColumn<GapRow> => {
      switch (spec.kind) {
        case "keyword":
          return { key: spec.key, header: spec.header, accessor: (r) => r.keyword, className: "max-w-[11rem] break-words sm:max-w-xs" };
        case "volume":
          return { key: spec.key, header: spec.header, numeric: true, accessor: (r) => r.volume, render: (r) => formatCount(r.volume), title: "Recherches par mois" };
        case "difficulty":
          return { key: spec.key, header: spec.header, numeric: true, accessor: (r) => r.difficulty, render: (r) => formatCount(r.difficulty), hideOnMobile: true, title: "Difficulté de 0 à 100 : plus c'est haut, plus c'est dur de se classer" };
        case "intent":
          return { key: spec.key, header: spec.header, accessor: (r) => (r.intent ? KEYWORD_INTENT_LABELS[r.intent] : null), hideOnMobile: true, title: "Intention de recherche : ce que l'internaute cherche à faire (s'informer, comparer, acheter…)" };
        case "position": {
          const domain = spec.domain ?? "";
          return {
            key: spec.key,
            header: spec.header,
            numeric: true,
            accessor: (r) => r.positions[domain] ?? null,
            render: (r) => <PositionCell value={r.positions[domain]} />,
            hideOnMobile: !spec.isSite,
            title: `Position de ${domain} dans Google`,
          };
        }
        case "categories":
          return {
            key: spec.key,
            header: spec.header,
            accessor: (r) => r.categories.map((c) => KEYWORD_GAP_LABELS[c]).join(", "),
            render: (r) =>
              r.categories.length === 0 ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                <span className="flex flex-wrap gap-1">
                  {r.categories.map((c) => (
                    <Badge key={c} variant="outline">
                      {KEYWORD_GAP_LABELS[c]}
                    </Badge>
                  ))}
                </span>
              ),
            hideOnMobile: true,
            title: "Écart entre votre site et les concurrents sur ce mot-clé",
          };
      }
    });
    cols.push({
      key: "track",
      header: "Suivi",
      title: "Ajouter le mot-clé à ceux dont vous suivez le classement",
      sortable: false,
      accessor: () => null,
      csv: (r) => {
        const key = normalizeQuery(r.keyword);
        return alreadyTracked.has(key) || added.has(key) ? "Suivi" : "";
      },
      render: (r) => {
        const key = normalizeQuery(r.keyword);
        if (alreadyTracked.has(key)) {
          return (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Check className="size-3.5" aria-hidden /> Déjà suivi
            </span>
          );
        }
        if (added.has(key)) {
          return (
            <span className="inline-flex items-center gap-1 text-xs text-ok">
              <Check className="size-3.5" aria-hidden /> Suivi
            </span>
          );
        }
        const busy = pending.has(key);
        return (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void track(r.keyword)} aria-label={`Suivre le mot-clé ${r.keyword}`}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />}
            Suivre
          </Button>
        );
      },
    });
    return cols;
  }, [site, competitors, alreadyTracked, added, pending, track]);

  return (
    <DataTable
      stickyFirstColumn
      className={STICKY_ACTION_WIDE}
      columns={columns}
      rows={rows}
      getRowId={(r) => r.keyword}
      defaultSort={{ key: "volume", direction: "desc" }}
      pageSize={25}
      searchable={{ placeholder: "Rechercher un mot-clé…", keys: ["keyword"] }}
      exportFileName={exportFileName}
      caption={`Écart de mots-clés entre ${site} et ${competitors.join(", ")}`}
      emptyLabel="Aucun mot-clé dans cette catégorie."
    />
  );
}
