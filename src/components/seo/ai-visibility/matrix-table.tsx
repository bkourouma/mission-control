"use client";

import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronsUpDown, Clock, Minus, Search } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import { InfoTip } from "../ui/info-tip";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { FilterBar } from "@/components/ui/toolbar";
import type { VisibilityMatrixRow, VisibilityModelDto } from "@/lib/seo/ai-visibility/api-types";
import { cn } from "@/lib/utils";
import {
  applyMatrixView,
  cellDescription,
  cellInsightText,
  cellShortText,
  citedCount,
  DEFAULT_MATRIX_VIEW,
  MATRIX_SENTIMENT_OPTIONS,
  MATRIX_STATUS_OPTIONS,
  MATRIX_TEXT_MENTION_OPTIONS,
  modelLabelOf,
  type CellState,
  type MatrixSentimentFilter,
  type MatrixSortKey,
  type MatrixStatusFilter,
  type MatrixTextMentionFilter,
  type MatrixView,
} from "./logic";

const CELL_STYLE: Record<CellState, { icon: ReactNode; className: string }> = {
  cited: { icon: <Check className="size-3.5 shrink-0" aria-hidden />, className: "text-ok" },
  not_cited: { icon: <Minus className="size-3.5 shrink-0" aria-hidden />, className: "text-muted-foreground" },
  failed: { icon: <AlertTriangle className="size-3.5 shrink-0" aria-hidden />, className: "text-destructive" },
  pending: { icon: <Clock className="size-3.5 shrink-0" aria-hidden />, className: "text-muted-foreground" },
};

/** Tableau invite × modèle. Chaque cellule renseignée est un bouton qui ouvre le détail de la réponse. */
export function MatrixTable({
  rows,
  models,
  selectedResultId,
  onOpen,
}: {
  rows: VisibilityMatrixRow[];
  models: VisibilityModelDto[];
  selectedResultId?: string | null;
  onOpen: (resultId: string) => void;
}) {
  const uid = useId();
  const [view, setView] = useState<MatrixView>(DEFAULT_MATRIX_VIEW);
  const shown = useMemo(() => applyMatrixView(rows, view), [rows, view]);
  const activeFilters = [view.status !== DEFAULT_MATRIX_VIEW.status, view.textMention !== DEFAULT_MATRIX_VIEW.textMention, view.sentiment !== DEFAULT_MATRIX_VIEW.sentiment, view.hideInactive !== DEFAULT_MATRIX_VIEW.hideInactive].filter(Boolean).length;

  const toggleSort = (key: MatrixSortKey) =>
    setView((v) => (v.sort === key ? { ...v, direction: v.direction === "asc" ? "desc" : "asc" } : { ...v, sort: key, direction: key === "cited" ? "desc" : "asc" }));
  const sortIcon = (key: MatrixSortKey) =>
    view.sort !== key ? <ChevronsUpDown className="size-3.5" aria-hidden /> : view.direction === "asc" ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />;
  const ariaSort = (key: MatrixSortKey) => (view.sort !== key ? "none" : view.direction === "asc" ? "ascending" : "descending");

  return (
    <section aria-labelledby={`${uid}-title`} className="relative rounded-xl border border-border bg-card p-4">
      <h2 id={`${uid}-title`} className="flex items-center gap-1 text-base font-semibold">
        Réponses par question et par modèle
        <InfoTip
          label="matrice des réponses"
          text="Chaque question est posée à un assistant d'IA, comme le ferait un client. Chaque ligne est une question, chaque colonne un modèle d'IA. Une coche signale que le modèle cite votre site ; un tiret, qu'il répond sans vous citer ; un triangle, que la réponse n'a pas pu être obtenue."
        />
      </h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Cliquez sur une cellule pour lire la réponse du modèle et voir les sources citées. Le rang indique votre place parmi les marques nommées dans le texte ; la tonalité est une estimation automatique.</p>

      <FilterBar
        collapsible
        className="mb-3 lg:[&>[role=search]]:w-full lg:[&>[role=search]>div]:max-w-sm"
        activeCount={activeFilters}
        search={
          <div className="relative min-w-0">
            <label htmlFor={`${uid}-q`} className="sr-only">
              Rechercher une question
            </label>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id={`${uid}-q`} type="search" className="pl-8" placeholder="Rechercher une question" value={view.query} onChange={(e) => setView((v) => ({ ...v, query: e.target.value }))} />
          </div>
        }
        filters={
          <div className="flex flex-col gap-3 lg:w-0 lg:min-w-full lg:flex-row lg:flex-wrap lg:items-center lg:gap-2">
          <label htmlFor={`${uid}-status`} className="sr-only">
            Filtrer les questions
          </label>
          <NativeSelect className="max-lg:w-full lg:w-auto" id={`${uid}-status`} value={view.status} onChange={(e) => setView((v) => ({ ...v, status: e.target.value as MatrixStatusFilter }))}>
            {MATRIX_STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
          <label htmlFor={`${uid}-mention`} className="sr-only">
            Filtrer selon la citation de la marque dans le texte
          </label>
          <NativeSelect className="max-lg:w-full lg:w-auto" id={`${uid}-mention`} value={view.textMention} onChange={(e) => setView((v) => ({ ...v, textMention: e.target.value as MatrixTextMentionFilter }))}>
            {MATRIX_TEXT_MENTION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
          <label htmlFor={`${uid}-sentiment`} className="sr-only">
            Filtrer par tonalité estimée
          </label>
          <NativeSelect className="max-lg:w-full lg:w-auto" id={`${uid}-sentiment`} value={view.sentiment} onChange={(e) => setView((v) => ({ ...v, sentiment: e.target.value as MatrixSentimentFilter }))}>
            {MATRIX_SENTIMENT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        <label className="flex items-center gap-2 text-sm text-muted-foreground pointer-coarse:min-h-11">
          <input type="checkbox" className="size-4 accent-primary pointer-coarse:size-5" checked={view.hideInactive} onChange={(e) => setView((v) => ({ ...v, hideInactive: e.target.checked }))} />
          Masquer les questions désactivées
        </label>
          </div>
        }
      />

      <div tabIndex={0} role="region" aria-label="Matrice des réponses (défilable)" className="overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-ring">
        <table className="w-full min-w-[34rem] border-collapse text-sm">
          <caption className="sr-only">Pour chaque question, résultat obtenu avec chaque modèle d&apos;IA</caption>
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" aria-sort={ariaSort("prompt")} className="sticky left-0 z-1 bg-card shadow-[inset_-1px_0_0_var(--border)] px-3 py-2 font-medium">
                <button type="button" onClick={() => toggleSort("prompt")} className="inline-flex items-center gap-1 rounded outline-none focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:min-h-11">
                  Question {sortIcon("prompt")}
                </button>
              </th>
              {models.map((m) => (
                <th key={m.id} scope="col" className="px-3 py-2 font-medium">
                  {m.label}
                </th>
              ))}
              <th scope="col" aria-sort={ariaSort("cited")} className="px-3 py-2 text-right font-medium">
                <button type="button" onClick={() => toggleSort("cited")} className="inline-flex items-center gap-1 rounded outline-none focus-visible:ring-3 focus-visible:ring-ring pointer-coarse:min-h-11">
                  Citations {sortIcon("cited")}
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={models.length + 2} className="px-3 py-6 text-center text-muted-foreground">
                  {rows.length === 0 ? "Aucune question pour le moment." : "Aucune question ne correspond à ces critères."}
                </td>
              </tr>
            ) : (
              shown.map((row) => (
                <tr key={row.promptId} className={cn("border-t border-border align-top", !row.active && "text-muted-foreground")}>
                  <th scope="row" className="sticky left-0 z-1 bg-card shadow-[inset_-1px_0_0_var(--border)] w-64 max-w-64 min-w-36 px-3 py-2 text-left font-normal max-md:w-[40vw] max-md:max-w-[40vw]">
                    <span className="line-clamp-2 break-words">{row.promptText}</span>
                    {!row.active && <span className="mt-0.5 block text-xs">Désactivée</span>}
                  </th>
                  {models.map((m) => {
                    const cell = row.cells.find((c) => c.model === m.id);
                    if (!cell)
                      return (
                        <td key={m.id} className="px-3 py-2 text-muted-foreground">
                          —
                        </td>
                      );
                    const style = CELL_STYLE[cell.state];
                    const label = modelLabelOf(models, m.id);
                    const insight = cellInsightText(cell);
                    const content = (
                      <span className="block">
                        <span className={cn("inline-flex items-center gap-1", style.className)}>
                          {style.icon}
                          {cellShortText(cell)}
                        </span>
                        {insight && <span className="block text-xs text-muted-foreground">{insight}</span>}
                      </span>
                    );
                    return (
                      <td key={m.id} className="px-3 py-2">
                        {cell.resultId ? (
                          <button
                            type="button"
                            aria-label={`${row.promptText} — ${label} : ${cellDescription(cell)}${insight ? `. ${insight}` : ""}. Voir le détail de la réponse`}
                            aria-pressed={selectedResultId === cell.resultId}
                            onClick={() => onOpen(cell.resultId as string)}
                            className={cn(
                              "min-h-8 rounded-md px-1.5 pointer-coarse:min-h-11 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                              selectedResultId === cell.resultId && "bg-muted",
                            )}
                          >
                            {content}
                          </button>
                        ) : (
                          <span className="px-1.5" aria-label={`${label} : ${cellDescription(cell)}${insight ? `. ${insight}` : ""}`}>
                            {content}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-right tabular-nums">
                    {citedCount(row)}/{models.length}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
