"use client";

import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { KeywordCluster } from "@/lib/seo/keywords-research/types";
import { DifficultyBadge } from "./difficulty-badge";
import {
  ALL_KEYWORDS_ID,
  clustersSignature,
  countClusterKeywords,
  defaultExpandedIds,
  formatAverageDifficulty,
  formatClusterVolume,
  selectionTarget,
  toggleExpanded,
  treeKeyAction,
  visibleRows,
  type TreeRow,
} from "./cluster-logic";

/** Décalage de chaque niveau (px) : reste lisible à 375 px de large. */
const INDENT_PX = 14;

function Row({
  row,
  selected,
  focusable,
  onActivate,
  onToggle,
  onKeyDown,
  onFocus,
  register,
}: {
  row: TreeRow;
  selected: boolean;
  focusable: boolean;
  onActivate: (id: string) => void;
  onToggle: (id: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>, id: string) => void;
  onFocus: (id: string) => void;
  register: (id: string, el: HTMLDivElement | null) => void;
}) {
  const cluster = row.cluster;
  const isAll = cluster === null;
  const count = cluster ? countClusterKeywords(cluster) : null;

  const handleChevron = (e: MouseEvent) => {
    e.stopPropagation();
    onToggle(row.id);
  };

  return (
    <div
      ref={(el) => register(row.id, el)}
      role="treeitem"
      aria-level={row.level}
      aria-selected={selected}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      tabIndex={focusable ? 0 : -1}
      data-cluster-id={row.id}
      title={cluster ? `${cluster.label} : ${formatAverageDifficulty(cluster.averageDifficulty)}` : undefined}
      onClick={() => onActivate(row.id)}
      onKeyDown={(e) => onKeyDown(e, row.id)}
      onFocus={() => onFocus(row.id)}
      style={{ paddingLeft: `${(row.level - 1) * INDENT_PX + 4}px` }}
      className={cn(
        "flex cursor-pointer items-start gap-1 rounded-lg border border-transparent py-1.5 pr-2 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10",
        selected && "border-primary/40 bg-primary/10",
      )}
    >
      {row.hasChildren ? (
        <span
          aria-hidden="true"
          onClick={handleChevron}
          className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted pointer-coarse:size-8"
        >
          {row.expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </span>
      ) : (
        <span aria-hidden="true" className="size-5 shrink-0 pointer-coarse:size-8" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className={cn("min-w-0 truncate text-sm", (selected || isAll) && "font-medium")}>{isAll ? "Tous les mots-clés" : cluster.label}</span>
          <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">
            {selected ? <Check className="size-3.5 text-primary" aria-hidden="true" /> : null}
            {count !== null ? (
              <>
                {count}
                <span className="sr-only"> mots-clés</span>
              </>
            ) : null}
          </span>
        </div>
        {cluster ? (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span className="tabular-nums">Volume {formatClusterVolume(cluster.totalVolume)}</span>
            <span className="inline-flex items-center gap-1">
              KD moyen
              <DifficultyBadge value={cluster.averageDifficulty} showLabel={false} />
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Arbre des groupes de mots-clés (trois niveaux). Clic ou Entrée/Espace : sélectionne le groupe (un second clic
 * le désélectionne) ; chevron ou flèches droite/gauche : déplie et replie ; « Tous les mots-clés » désélectionne.
 */
export function ClusterTree({
  clusters,
  selectedId,
  onSelect,
  className,
}: {
  clusters: KeywordCluster[];
  selectedId: string | null;
  onSelect: (cluster: KeywordCluster | null) => void;
  className?: string;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => defaultExpandedIds(clusters));
  const [focusedId, setFocusedId] = useState<string>(ALL_KEYWORDS_ID);
  const [seen, setSeen] = useState(() => clustersSignature(clusters));
  const refs = useRef(new Map<string, HTMLDivElement>());

  // Nouveau jeu de groupes : on repart de l'état de départ (ajustement pendant le rendu, sans effet).
  const signature = clustersSignature(clusters);
  if (signature !== seen) {
    setSeen(signature);
    setExpanded(defaultExpandedIds(clusters));
    setFocusedId(ALL_KEYWORDS_ID);
  }

  if (clusters.length === 0) {
    return (
      <p role="status" className={cn("rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground", className)}>
        Aucun groupe
      </p>
    );
  }

  const rows = visibleRows(clusters, expanded);
  const rowIds = new Set(rows.map((r) => r.id));
  // Si la ligne qui avait le focus a disparu (parent replié), la première ligne reprend la main.
  const tabStopId = rowIds.has(focusedId) ? focusedId : ALL_KEYWORDS_ID;

  const focusRow = (id: string) => {
    setFocusedId(id);
    refs.current.get(id)?.focus();
  };

  const activate = (id: string) => {
    setFocusedId(id);
    onSelect(selectionTarget(clusters, selectedId, id));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>, id: string) => {
    if (e.target !== e.currentTarget) return;
    const action = treeKeyAction(rows, id, e.key);
    if (!action) return;
    e.preventDefault();
    if (action.type === "focus") focusRow(action.id);
    else if (action.type === "select") activate(action.id);
    else setExpanded((prev) => toggleExpanded(prev, action.id));
  };

  return (
    <div
      role="tree"
      aria-label="Groupes de mots-clés"
      className={cn("max-h-96 space-y-0.5 overflow-y-auto rounded-xl border border-border bg-card p-1.5", className)}
    >
      {rows.map((row) => (
        <Row
          key={row.id}
          row={row}
          selected={row.id === ALL_KEYWORDS_ID ? selectedId === null : row.id === selectedId}
          focusable={row.id === tabStopId}
          onActivate={activate}
          onToggle={(rowId) => {
            setFocusedId(rowId);
            setExpanded((prev) => toggleExpanded(prev, rowId));
          }}
          onKeyDown={handleKeyDown}
          onFocus={setFocusedId}
          register={(rowId, el) => {
            if (el) refs.current.set(rowId, el);
            else refs.current.delete(rowId);
          }}
        />
      ))}
    </div>
  );
}
