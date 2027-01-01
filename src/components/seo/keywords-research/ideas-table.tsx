"use client";

import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { formatCount } from "@/components/seo/ui/format";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { KeywordIdea } from "@/lib/seo/keywords-research/types";
import { cn } from "@/lib/utils";
import { DifficultyBadge } from "./difficulty-badge";
import { INDICATOR_HELP } from "./explorer-logic";
import { IntentBadge } from "./intent-badge";
import {
  PAGE_SIZE_OPTIONS,
  SORT_LABELS,
  ariaSortFor,
  clampPage,
  clearSelection,
  countSelected,
  nextSort,
  pageCount,
  pageRange,
  pageSelectionState,
  pageSlice,
  selectAllIdeas,
  selectedLabel,
  sortIdeas,
  toggleKeyword,
  togglePageSelection,
  type IdeaSort,
  type IdeaSortKey,
} from "./ideas-table-logic";
import { formatCpcUsd, formatVolume } from "./keyword-format";
import { SerpFeatureList } from "./serp-feature-list";
import { TrendMini } from "./trend-mini";

/** Colonnes secondaires : masquées sur mobile pour que la table tienne dans la largeur. */
const SECONDARY = "hidden sm:table-cell";

function SortHeader({
  sortKey,
  sort,
  onSort,
  align = "left",
  className,
  help,
  leading,
}: {
  help?: string;
  /** Contrôle placé avant le libellé (case « tout cocher »). */
  leading?: ReactNode;
  sortKey: IdeaSortKey;
  sort: IdeaSort | null;
  onSort: (key: IdeaSortKey) => void;
  align?: "left" | "right";
  className?: string;
}) {
  const state = ariaSortFor(sort, sortKey);
  const Icon = state === "ascending" ? ArrowUp : state === "descending" ? ArrowDown : ChevronsUpDown;
  return (
    <TableHead numeric={align === "right"} aria-sort={state} className={cn("px-2", className)}>
      {leading}
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "inline-flex items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10",
          state !== "none" && "text-foreground",
        )}
      >
        {SORT_LABELS[sortKey]}
        <Icon className="size-3.5 shrink-0" aria-hidden />
      </button>
      {help && <InfoTip label={SORT_LABELS[sortKey]} text={help} className="ml-1 align-middle" />}
    </TableHead>
  );
}

/**
 * Table des idées de mots-clés : tri, pagination et sélection (sur la clé `idea.keyword`).
 * Les valeurs inconnues s'affichent « — » et passent toujours en fin de tri.
 * `marketLabel` étiquette chaque idée par marché (idées élargies à un marché de référence : leurs volumes sont ceux de ce
 * marché) ; `selectable={false}` retire la sélection (table en lecture seule).
 */
export function IdeasTable({
  ideas,
  selected,
  onSelectionChange,
  pageSize: initialPageSize = 25,
  className,
  marketLabel,
  selectable = true,
}: {
  ideas: KeywordIdea[];
  selected: ReadonlySet<string>;
  onSelectionChange: (selected: Set<string>) => void;
  pageSize?: number;
  className?: string;
  /** Marché des idées (« France ») : étiquette sur chaque ligne et dans la légende de la table. */
  marketLabel?: string;
  /** Faux : pas de cases à cocher ni de barre de sélection. */
  selectable?: boolean;
}) {
  const uid = useId();
  const [sort, setSort] = useState<IdeaSort | null>(null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(initialPageSize > 0 ? Math.floor(initialPageSize) : 25);
  const [seenIdeas, setSeenIdeas] = useState(ideas);

  // Nouvelle liste d'idées (filtre, groupe, autre recherche) : retour à la première page.
  if (seenIdeas !== ideas) {
    setSeenIdeas(ideas);
    setPage(0);
  }

  const sorted = useMemo(() => sortIdeas(ideas, sort), [ideas, sort]);
  const safePage = clampPage(page, sorted.length, pageSize);
  const rows = useMemo(() => pageSlice(sorted, safePage, pageSize), [sorted, safePage, pageSize]);
  const pageKeywords = useMemo(() => rows.map((idea) => idea.keyword), [rows]);
  const pages = pageCount(sorted.length, pageSize);
  const range = pageRange(safePage, sorted.length, pageSize);
  const pageState = pageSelectionState(pageKeywords, selected);
  const selectedCount = countSelected(ideas, selected);
  const allSelected = ideas.length > 0 && selectedCount === ideas.length;
  const pageSizeOptions = PAGE_SIZE_OPTIONS.includes(pageSize) ? PAGE_SIZE_OPTIONS : [...PAGE_SIZE_OPTIONS, pageSize].sort((a, b) => a - b);

  if (ideas.length === 0) {
    return (
      <EmptyState
        bordered
        className={className}
        title="Aucune idée ne correspond à vos filtres"
        description="Élargissez ou réinitialisez les filtres, ou choisissez « Tous les mots-clés » dans les groupes."
      />
    );
  }

  return (
    <div className={cn("min-w-0 space-y-3", className)}>
      {selectable && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <p role="status" aria-live="polite" className="font-medium tabular-nums">
            {selectedLabel(selectedCount)}
          </p>
          <Button type="button" variant="outline" size="sm" disabled={allSelected} onClick={() => onSelectionChange(selectAllIdeas(ideas))}>
            Tout sélectionner ({formatCount(ideas.length)})
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={selectedCount === 0} onClick={() => onSelectionChange(clearSelection())}>
            Désélectionner
          </Button>
        </div>
      )}

      <Table stickyFirstColumn scrollLabel="Idées de mots-clés">
          <TableCaption className="sr-only">
            {marketLabel ? `Idées de mots-clés du marché ${marketLabel} (volumes : ${marketLabel}) : ` : "Idées de mots-clés : "}
            {selectable ? "sélection, " : ""}mot-clé, volume, difficulté, intention, coût par clic, nombre de mots, éléments de page de résultats et tendance
          </TableCaption>
          <TableHeader>
            <TableRow>
              <SortHeader
                sortKey="keyword"
                sort={sort}
                onSort={(k) => setSort((s) => nextSort(s, k))}
                leading={
                  selectable ? (
                    <Checkbox
                      className="mr-2 align-middle"
                      aria-label="Sélectionner les idées de cette page"
                      checked={pageState === "checked"}
                      indeterminate={pageState === "indeterminate"}
                      onCheckedChange={() => onSelectionChange(togglePageSelection(selected, pageKeywords))}
                    />
                  ) : undefined
                }
              />
              <SortHeader sortKey="volume" help={INDICATOR_HELP.volume} sort={sort} onSort={(k) => setSort((s) => nextSort(s, k))} align="right" />
              <SortHeader sortKey="difficulty" help={INDICATOR_HELP.difficulty} sort={sort} onSort={(k) => setSort((s) => nextSort(s, k))} />
              <TableHead className={cn("px-2", SECONDARY)}>
                Intention
                <InfoTip label="Intention" text={INDICATOR_HELP.intent} className="ml-1 align-middle" />
              </TableHead>
              <SortHeader sortKey="cpc" help={INDICATOR_HELP.cpc} sort={sort} onSort={(k) => setSort((s) => nextSort(s, k))} align="right" className={SECONDARY} />
              <SortHeader sortKey="wordCount" sort={sort} onSort={(k) => setSort((s) => nextSort(s, k))} align="right" className={SECONDARY} />
              <TableHead className={cn("px-2", SECONDARY)}>
                Éléments SERP
                <InfoTip label="Éléments SERP" text={INDICATOR_HELP.features} className="ml-1 align-middle" />
              </TableHead>
              <TableHead className={cn("px-2", SECONDARY)}>
                Tendance
                <InfoTip label="Tendance" text={INDICATOR_HELP.trend} className="ml-1 align-middle" />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((idea) => {
              const isSelected = selectable && selected.has(idea.keyword);
              return (
                <TableRow key={idea.keyword} data-state={isSelected ? "selected" : undefined}>
                  <TableCell className="min-w-0 max-w-[16rem] px-2 font-medium break-words">
                    <span className="flex min-w-0 items-start gap-2">
                      {selectable && (
                        <Checkbox
                          className="mt-0.5"
                          aria-label={`Sélectionner « ${idea.keyword} »`}
                          checked={isSelected}
                          onCheckedChange={() => onSelectionChange(toggleKeyword(selected, idea.keyword))}
                        />
                      )}
                      <span className="min-w-0">
                        {idea.keyword}
                        {marketLabel && (
                          <Badge variant="outline" className="ml-2 align-middle">
                            <span className="sr-only">Marché : </span>
                            {marketLabel}
                          </Badge>
                        )}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell numeric className="px-2">{formatVolume(idea.volume)}</TableCell>
                  <TableCell className="px-2">
                    <DifficultyBadge value={idea.difficulty} />
                  </TableCell>
                  <TableCell className={cn("px-2", SECONDARY)}>
                    <IntentBadge intent={idea.intent} />
                  </TableCell>
                  <TableCell numeric className={cn("px-2", SECONDARY)}>{formatCpcUsd(idea.cpc)}</TableCell>
                  <TableCell numeric className={cn("px-2", SECONDARY)}>{formatCount(idea.wordCount)}</TableCell>
                  <TableCell className={cn("px-2", SECONDARY)}>
                    <SerpFeatureList features={idea.serpFeatures} max={2} />
                  </TableCell>
                  <TableCell className={cn("px-2", SECONDARY)}>{idea.trend ? <TrendMini values={idea.trend} /> : <span className="text-muted-foreground">—</span>}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
      </Table>

      <nav aria-label="Pagination des idées" className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <p role="status" aria-live="polite" className="tabular-nums text-muted-foreground">
          {formatCount(range.from)}–{formatCount(range.to)} sur {formatCount(range.total)}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`${uid}-size`} className="text-xs text-muted-foreground">
            Lignes par page
          </label>
          <NativeSelect
            id={`${uid}-size`}
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(0);
            }}
            className="w-20"
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </NativeSelect>
          <Button type="button" variant="outline" size="sm" disabled={safePage <= 0} onClick={() => setPage(safePage - 1)}>
            <ChevronLeft aria-hidden />
            Précédent
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground">
            Page {formatCount(safePage + 1)} sur {formatCount(pages)}
          </span>
          <Button type="button" variant="outline" size="sm" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}>
            Suivant
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </nav>
    </div>
  );
}
