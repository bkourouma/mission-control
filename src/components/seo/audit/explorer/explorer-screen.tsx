"use client";

import { SearchX, SlidersHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ApiError, api } from "@/lib/api-client";
import { EmptyState } from "@/components/seo/ui";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";
import { ColumnPicker } from "../column-picker";
import { FilterBuilder } from "../filter-builder";
import { describeFilter } from "../filter-builder-logic";
import { cn } from "@/lib/utils";
import { filterFitsInUrl } from "../filter-url";
import { staleGscText } from "../issues-logic";
import {
  buildQueryBody,
  buildViewHref,
  buildViewSearch,
  filterKey,
  nextSort,
  paginate,
  visibleGscColumns,
  GSC_NOTE,
  GSC_TOGGLE_LABEL,
  resyncDraft,
  summaryLabel,
  toExplorerRow,
  type DraftState,
  type ExplorerRowView,
  type ExplorerView,
  type PagesQueryResponse,
} from "./explorer-logic";
import { ColumnGlossary } from "./column-glossary";
import { ExplorerPagination, ExplorerTable } from "./explorer-table";
import { ExportButton } from "./export-button";
import { SaveCheckButton } from "./save-check-dialog";

export type ExplorerScreenProps = {
  siteId: string;
  auditId: string;
  /** Affichage appliqué par le serveur. */
  view: ExplorerView;
  total: number;
  rows: ExplorerRowView[];
  /** Le site a des données Search Console : colonnes impressions et clics proposées (visibles par défaut). */
  hasGscData?: boolean;
  /** Dernier jour Search Console (AAAA-MM-JJ) quand ses données sont trop anciennes ; facultatif. */
  gscStaleLastDay?: string | null;
  /** Remarques sur les paramètres d'adresse ignorés ou sur un filtre refusé. */
  notices: string[];
};

/** Résultat obtenu par POST pour un filtre trop long pour l'adresse ; valable tant que l'adresse de la page n'a pas changé. */
type LocalResult = { key: string; view: ExplorerView; total: number; rows: ExplorerRowView[]; hasGscData: boolean; gscStaleLastDay: string | null };

/**
 * Conteneur client de l'explorateur : constructeur de filtres, colonnes, tableau trié et paginé par le serveur.
 * L'état de l'affichage vit dans l'adresse (partageable) ; seul un filtre trop long pour l'adresse est gardé localement.
 */
export function ExplorerScreen({ siteId, auditId, view, total, rows, hasGscData = false, gscStaleLastDay = null, notices }: ExplorerScreenProps) {
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const [draftState, setDraftState] = useState<DraftState>({ key: filterKey(view.filter), draft: view.filter });
  const [local, setLocal] = useState<LocalResult | null>(null);
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [gscShown, setGscShown] = useState(true);
  // Téléphone : les filtres sont repliés pour que les pages arrivent vite.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const requestId = useRef(0);

  // Le filtre appliqué a changé de l'extérieur (bouton Précédent, filtre retiré ou corrigé par le serveur) : le brouillon suit.
  const appliedKey = filterKey(view.filter);
  const synced = resyncDraft(draftState, appliedKey, view.filter);
  if (synced !== draftState) setDraftState(synced);
  const draft = synced.draft;
  const setDraft = (next: FilterGroup | null) => setDraftState({ key: appliedKey, draft: next });

  const basePath = `/seo/${encodeURIComponent(siteId)}/audit/pages`;
  const propsKey = buildViewSearch(view);
  const shown = local && local.key === propsKey ? local : null;
  const cur = shown?.view ?? view;
  const curTotal = shown?.total ?? total;
  const curRows = shown?.rows ?? rows;
  const curHasGsc = shown?.hasGscData ?? hasGscData;
  const curStale = shown ? shown.gscStaleLastDay : gscStaleLastDay;
  const staleText = curHasGsc ? null : staleGscText(curStale);
  const gscColumns = visibleGscColumns(curHasGsc, gscShown);
  const busy = navigating || fetching;
  const info = paginate(curTotal, cur.page, cur.pageSize);
  const longFilter = Boolean(shown && cur.filter && !filterFitsInUrl(cur.filter));

  function go(next: ExplorerView) {
    const mine = ++requestId.current;
    setFetchError(null);
    if (next.filter && !filterFitsInUrl(next.filter)) {
      // Filtre trop long pour l'adresse : interrogation par POST, sans partage d'adresse.
      setFetching(true);
      api<PagesQueryResponse>(`/api/seo/${encodeURIComponent(siteId)}/audit/pages`, { method: "POST", body: buildQueryBody(auditId, next) })
        .then((res) => {
          if (mine !== requestId.current) return;
          setLocal({ key: propsKey, view: { ...next, page: res.page }, total: res.total, rows: res.rows.map((r) => toExplorerRow(r, res.columns)), hasGscData: res.hasGscData === true, gscStaleLastDay: typeof res.gscStaleLastDay === "string" ? res.gscStaleLastDay : null });
        })
        .catch((e: unknown) => {
          if (mine !== requestId.current) return;
          setFetchError(e instanceof ApiError ? e.message : "Les pages n'ont pas pu être lues pour le moment. Réessayez dans un instant.");
        })
        .finally(() => {
          if (mine === requestId.current) setFetching(false);
        });
      return;
    }
    setFetching(false);
    setLocal(null);
    startNavigation(() => router.push(buildViewHref(basePath, next)));
  }

  function clearFilter() {
    setDraft(null);
    go({ ...cur, filter: null, page: 1 });
  }

  const hasFilter = cur.filter !== null;

  return (
    <div className="min-w-0 space-y-4">
      {notices.length > 0 ? (
        <ul role="status" className="space-y-1 rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">
          {notices.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}

      <ColumnGlossary />

      <div className="space-y-2 md:hidden">
        <Button type="button" variant="outline" className="w-full" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((o) => !o)}>
          <SlidersHorizontal aria-hidden />
          {filtersOpen ? "Masquer les filtres" : hasFilter ? "Modifier les filtres (actifs)" : "Filtrer les pages"}
        </Button>
        {!filtersOpen && cur.filter ? <p className="text-xs break-words text-muted-foreground">Filtre : {describeFilter(cur.filter)}</p> : null}
      </div>

      <FilterBuilder
        className={cn(!filtersOpen && "max-md:hidden")}
        value={draft}
        onChange={(next) => {
          setDraft(next);
          if (next === null && cur.filter) go({ ...cur, filter: null, page: 1 });
        }}
        onApply={(f) => go({ ...cur, filter: f, page: 1 })}
        allowLongFilter
        disabled={busy}
      />

      {longFilter ? (
        <p role="status" className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">
          Ce filtre est trop long pour l&apos;adresse de la page : il est appliqué sans partage d&apos;adresse. Le lien de la page ne le contient pas ; l&apos;export CSV, lui, en tient compte.
        </p>
      ) : null}

      {fetchError ? (
        <Alert variant="error">{fetchError}</Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-live="polite" className="text-sm font-medium">
          {summaryLabel(curTotal, hasFilter)}
          {busy ? <span className="ml-2 font-normal text-muted-foreground">Mise à jour…</span> : null}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {curHasGsc ? (
            <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm pointer-coarse:min-h-10">
              <input type="checkbox" checked={gscShown} onChange={(e) => setGscShown(e.target.checked)} className="size-4 shrink-0 accent-primary pointer-coarse:size-5" />
              {GSC_TOGGLE_LABEL}
            </label>
          ) : null}
          <ColumnPicker value={cur.columns} onChange={(columns) => go({ ...cur, columns })} disabled={busy} />
          <SaveCheckButton siteId={siteId} filter={cur.filter} auditId={auditId} disabled={busy || !cur.filter} />
          <ExportButton siteId={siteId} auditId={auditId} view={cur} />
        </div>
      </div>

      {staleText ? <p className="text-xs text-muted-foreground">{staleText}</p> : null}

      {curTotal === 0 ? (
        <EmptyState
          icon={SearchX}
          title={hasFilter ? "Aucune page ne correspond à ce filtre" : "Aucune page dans cet audit"}
          description={hasFilter ? "Élargissez ou retirez une condition pour voir davantage de pages." : "Lancez un nouvel audit pour explorer les pages de votre site."}
          action={
            hasFilter ? (
              <Button type="button" variant="outline" disabled={busy} onClick={clearFilter}>
                Effacer le filtre
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          <ExplorerTable
            columns={cur.columns}
            rows={curRows}
            sort={cur.sort}
            dir={cur.dir}
            loading={busy}
            gscColumns={gscColumns}
            onSort={(key) => go({ ...cur, ...nextSort(cur, key), page: 1 })}
          />
          {gscColumns.length > 0 ? <p className="text-xs text-muted-foreground">{GSC_NOTE}</p> : null}
          <ExplorerPagination
            info={info}
            pageSize={cur.pageSize}
            disabled={busy}
            onPage={(page) => go({ ...cur, page })}
            onPageSize={(pageSize) => go({ ...cur, pageSize, page: 1 })}
          />
        </div>
      )}
    </div>
  );
}
