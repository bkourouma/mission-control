"use client";

import { ChevronLeft, ChevronRight, CircleAlert, Download, FileCode2, Search, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { SCHEMA_SYNTAXES } from "@/lib/seo/audit/structured-types";
import { cn } from "@/lib/utils";
import { DataTable, InfoTip, KpiCard, SectionHeader, formatCount, type DataColumn } from "@/components/seo/ui";
import { SEVERITY_BADGE } from "../tones";
import { severityLabel, syntaxLabel, type DescribedItem, type StructuredIssueView, type StructuredTypeSummary } from "./structured-logic";
import {
  EMPTY_FILTERS,
  STRUCTURED_SCREEN_PAGE_SIZE,
  errorMessage,
  exportUrl,
  hasActiveFilter,
  issuesUrl,
  overviewUrl,
  pageCountOf,
  pageDetailUrl,
  parseSeverity,
  parseSyntax,
  rangeText,
  setFilter,
  setPageNumber,
  toggleTypeFilter,
  typeOptions,
  viewStateOf,
  type StructuredViewState,
  type StructuredFilters,
  type StructuredIssuesResponse,
  type StructuredOverviewResponse,
} from "./structured-screen-logic";

type PageDetail = {
  audit: string | null;
  url: string;
  hasDetail: boolean;
  items: DescribedItem[];
  issues: StructuredIssueView[];
  truncated: boolean;
  schemaInvalidCount: number;
};

/** Résultat d'une requête, rattaché à la clé de la demande : « chargement » = pas encore de résultat pour la clé courante. */
type Loaded<T> = { key: string; data: T | null; error: string | null };

/** Charge `url` quand elle change ; renvoie le résultat, l'état de chargement et une fonction pour réessayer. */
function useApi<T>(url: string | null): { data: T | null; error: string | null; loading: boolean; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Loaded<T> | null>(null);
  const key = url ? `${attempt}|${url}` : "";

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    const k = `${attempt}|${url}`;
    api<T>(url)
      .then((data) => {
        if (!cancelled) setResult({ key: k, data, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) setResult({ key: k, data: null, error: errorMessage(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [url, attempt]);

  const ready = Boolean(url) && result?.key === key;
  return {
    data: ready ? (result?.data ?? null) : null,
    error: ready ? (result?.error ?? null) : null,
    loading: Boolean(url) && !ready,
    retry: () => setAttempt((n) => n + 1),
  };
}

function ErrorBox({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-urgent/40 bg-urgent/5 px-6 py-8 text-center">
      <CircleAlert className="size-5 text-urgent" aria-hidden />
      <p className="max-w-md text-sm">{message}</p>
      <Button type="button" variant="outline" className="pointer-coarse:min-h-10" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}

function StateBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <FileCode2 className="size-5" aria-hidden />
      </span>
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

function SeverityTag({ severity }: { severity: StructuredIssueView["severity"] }) {
  const Icon = severity === "error" ? CircleAlert : TriangleAlert;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        severity === "error" ? SEVERITY_BADGE.ERROR : SEVERITY_BADGE.WARNING,
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {severityLabel(severity)}
    </span>
  );
}

function typeColumns(selected: string | null): DataColumn<StructuredTypeSummary>[] {
  return [
    {
      key: "type",
      header: "Type",
      accessor: (r) => r.type,
      render: (r) => (
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="font-medium break-all">{r.type}</span>
          {selected === r.type && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium">Filtre actif</span>}
        </span>
      ),
    },
    { key: "pages", header: "Pages", accessor: (r) => r.pages, numeric: true },
    { key: "errors", header: "Erreurs", accessor: (r) => r.errors, numeric: true },
    { key: "warnings", header: "Avertissements", accessor: (r) => r.warnings, numeric: true },
  ];
}

function IssuesTable({ rows, loading, onOpenPage }: { rows: StructuredIssueView[]; loading: boolean; onOpenPage: (url: string) => void }) {
  return (
    <div role="region" aria-label="Problèmes de données structurées (défilement horizontal possible)" tabIndex={0} className="max-w-full overflow-x-auto rounded-lg border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
      <table className="w-full border-collapse text-sm" aria-busy={loading || undefined}>
        <caption className="sr-only">Problèmes de données structurées</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-medium">Gravité</th>
            <th scope="col" className="px-3 py-2 font-medium">Type</th>
            <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">Propriété</th>
            <th scope="col" className="px-3 py-2 font-medium">Message</th>
            <th scope="col" className="hidden px-3 py-2 font-medium lg:table-cell">Valeur</th>
            <th scope="col" className="px-3 py-2 font-medium">Page</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            Array.from({ length: 5 }, (_, i) => (
              <tr key={i} className="border-t border-border">
                <td colSpan={6} className="px-3 py-3">
                  <Skeleton className="h-4 w-full" />
                </td>
              </tr>
            ))
          ) : rows.length === 0 ? (
            <tr className="border-t border-border">
              <td colSpan={6} className="px-3 py-10 text-center text-muted-foreground">
                Aucun problème ne correspond à ces filtres.
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id} className="border-t border-border align-top">
                <td className="px-3 py-2">
                  <SeverityTag severity={r.severity} />
                </td>
                <td className="px-3 py-2 break-words">{r.type}</td>
                <td className="hidden px-3 py-2 break-words md:table-cell">{r.property ?? <span className="text-muted-foreground">—</span>}</td>
                <td className="min-w-40 px-3 py-2 break-words">
                  {r.message}
                  {r.property && <span className="mt-0.5 block text-xs text-muted-foreground md:hidden">Propriété : {r.property}</span>}
                </td>
                <td className="hidden max-w-56 px-3 py-2 break-words lg:table-cell">{r.value ?? <span className="text-muted-foreground">—</span>}</td>
                <td className="px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onOpenPage(r.pageUrl)}
                    aria-label={`Voir les données structurées de ${r.pageUrl}`}
                    className="max-w-48 rounded-sm py-1 text-left break-all underline-offset-2 outline-none pointer-coarse:min-h-10 hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 sm:max-w-72"
                  >
                    {r.pageUrl}
                  </button>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function PageDetailPanel({ siteId, audit, pageUrl, onClose }: { siteId: string; audit: string | null; pageUrl: string; onClose: () => void }) {
  const { data, error, loading, retry } = useApi<PageDetail>(pageDetailUrl(siteId, audit, pageUrl));
  const headingId = useId();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: "nearest" });
  }, [pageUrl]);

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby={headingId}
      aria-busy={loading || undefined}
      className="min-w-0 space-y-4 rounded-xl border border-border bg-card p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={headingId} className="text-base font-semibold">
            Détail de la page
          </h3>
          <p className="text-sm break-all text-muted-foreground">{pageUrl}</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="pointer-coarse:min-h-10" onClick={onClose}>
          <X aria-hidden /> Fermer
        </Button>
      </div>

      {loading && (
        <div role="status">
          <span className="sr-only">Chargement du détail de la page…</span>
          <Skeleton className="h-24 w-full" />
        </div>
      )}
      {error && <ErrorBox message={error} onRetry={retry} />}

      {data && (
        <>
          {!data.hasDetail && (
            <p role="status" className="text-sm text-muted-foreground">
              Le détail des données structurées n&apos;est pas disponible pour cette page : relancez l&apos;audit pour l&apos;obtenir.
            </p>
          )}
          {data.truncated && (
            <p role="note" className="flex items-start gap-2 rounded-lg border border-high/40 bg-high/5 p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-high" aria-hidden />
              Les données de cette page ont été tronquées : seuls les premiers éléments et les premières valeurs sont conservés.
            </p>
          )}
          {data.schemaInvalidCount > 0 && (
            <p role="note" className="text-sm text-muted-foreground">
              {data.schemaInvalidCount === 1
                ? "1 bloc de données structurées de cette page est illisible."
                : `${formatCount(data.schemaInvalidCount)} blocs de données structurées de cette page sont illisibles.`}
            </p>
          )}

          <div>
            <h4 className="text-sm font-medium">Éléments décrits ({data.items.length})</h4>
            {data.items.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">Aucune donnée structurée détectée sur cette page.</p>
            ) : (
              <ul className="mt-2 space-y-3">
                {data.items.map((it, i) => (
                  <li key={i} className="min-w-0 rounded-lg border border-border p-3">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      <span>{it.types.length ? it.types.join(", ") : "Élément sans type"}</span>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{it.syntaxLabel || syntaxLabel(it.syntax)}</span>
                    </p>
                    {it.id && <p className="text-xs break-all text-muted-foreground">Identifiant : {it.id}</p>}
                    {it.properties.length === 0 ? (
                      <p className="mt-1 text-xs text-muted-foreground">Aucune propriété.</p>
                    ) : (
                      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,12rem)_1fr]">
                        {it.properties.map((p) => (
                          <div key={p.name} className="contents">
                            <dt className="break-words text-muted-foreground">{p.name}</dt>
                            <dd className="min-w-0 break-words">{p.values.length === 0 ? <span className="text-muted-foreground">—</span> : p.values.join(" ; ")}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <h4 className="text-sm font-medium">Problèmes de la page ({data.issues.length})</h4>
            {data.issues.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">Aucun problème sur cette page.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {data.issues.map((r) => (
                  <li key={r.id} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-1 text-sm">
                    <SeverityTag severity={r.severity} />
                    <span className="min-w-0 flex-1 basis-56 break-words">
                      <span className="font-medium">
                        {r.type}
                        {r.property ? ` · ${r.property}` : ""}
                      </span>{" "}
                      — {r.message}
                      {r.value && <span className="block text-xs text-muted-foreground">Valeur : {r.value}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** États de la synthèse : chargement, erreur (avec « Réessayer »), aucun audit, audit ancien à relancer. */
export function StructuredStatus({ loading, error, view, onRetry }: { loading: boolean; error: string | null; view: StructuredViewState | null; onRetry: () => void }) {
  return (
    <>
      {error && <ErrorBox message={error} onRetry={onRetry} />}
      {loading && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true" role="status">
          <span className="sr-only">Chargement du contrôle des données structurées…</span>
          {["Pages avec données", "Pages sans données", "Erreurs", "Avertissements"].map((l) => (
            <KpiCard key={l} label={l} value="" loading />
          ))}
        </div>
      )}
      {view?.kind === "empty" && <StateBox title="Aucun audit">Lancez un audit de votre site pour contrôler ses données structurées.</StateBox>}
      {view?.kind === "old" && <StateBox title="Audit à relancer">{view.message}</StateBox>}
    </>
  );
}

export function StructuredScreen({ siteId }: { siteId: string }) {
  const [filters, setFilters] = useState<StructuredFilters>(EMPTY_FILTERS);
  const [searchDraft, setSearchDraft] = useState("");
  const [openPage, setOpenPage] = useState<string | null>(null);
  const baseId = useId();
  const ids = { type: `${baseId}-type`, severity: `${baseId}-gravite`, syntax: `${baseId}-syntaxe`, search: `${baseId}-recherche` };

  const overview = useApi<StructuredOverviewResponse>(overviewUrl(siteId, null));
  const view = overview.data ? viewStateOf(overview.data) : null;
  const audit = overview.data?.audit ?? null;
  const issues = useApi<StructuredIssuesResponse<StructuredIssueView>>(view?.kind === "ready" ? issuesUrl(siteId, audit, filters) : null);

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    setFilters(setFilter(filters, "search", searchDraft.trim()));
  }
  function reset() {
    setSearchDraft("");
    setFilters(EMPTY_FILTERS);
  }

  const total = issues.data?.total ?? 0;
  const pageCount = pageCountOf(total, STRUCTURED_SCREEN_PAGE_SIZE);
  const o = overview.data;

  return (
    <div className="min-w-0 space-y-6">
      <SectionHeader
        as="h2"
        title="Données structurées"
        description="Informations cachées dans vos pages (produit, avis, adresse…) qui permettent à Google d'afficher des résultats enrichis. Sont contrôlés ici le JSON-LD, les microdonnées et le RDFa, trois façons de les écrire, avec les erreurs et avertissements à corriger."
        actions={
          view?.kind === "ready" ? (
            <Button nativeButton={false} render={<a href={exportUrl(siteId, audit, filters)} download />} variant="outline" size="sm" className="pointer-coarse:min-h-10">
              <Download aria-hidden /> Exporter en CSV
            </Button>
          ) : undefined
        }
      />

      <StructuredStatus loading={overview.loading} error={overview.error} view={view} onRetry={overview.retry} />

      {o && view?.kind === "ready" && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Pages avec données structurées" value={formatCount(o.pagesWithData)} />
            <KpiCard label="Pages sans données structurées" value={formatCount(o.pagesWithoutData)} />
            <KpiCard label="Erreurs" value={formatCount(o.errors)} help="Données invalides ou propriétés obligatoires manquantes : la page risque de ne pas obtenir de résultat enrichi." />
            <KpiCard label="Avertissements" value={formatCount(o.warnings)} help="Propriétés recommandées absentes ou valeurs douteuses." />
          </div>

          <section className="min-w-0 space-y-2" aria-labelledby={`${baseId}-types`}>
            <h2 id={`${baseId}-types`} className="flex items-center gap-1 text-lg font-semibold">
              Par type <InfoTip label="Par type" text="Cliquez sur une ligne pour n'afficher que les problèmes de ce type." />
            </h2>
            <DataTable
              columns={typeColumns(filters.type)}
              rows={o.types}
              getRowId={(r) => r.type}
              pageSize={10}
              caption="Données structurées par type"
              emptyLabel="Aucun type de données structurées détecté."
              onRowClick={(r) => setFilters(toggleTypeFilter(filters, r.type))}
            />
          </section>

          <section className="min-w-0 space-y-3" aria-labelledby={`${baseId}-problemes`}>
            <h2 id={`${baseId}-problemes`} className="text-lg font-semibold">
              Problèmes
            </h2>
            <form onSubmit={submitSearch} className="flex flex-wrap items-end gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={ids.type} className="text-xs text-muted-foreground">
                  Type
                </label>
                <NativeSelect id={ids.type} value={filters.type ?? ""} onChange={(e) => setFilters(setFilter(filters, "type", e.target.value || null))} className="w-44 max-w-full">
                  <option value="">Tous les types</option>
                  {typeOptions(o.types, filters.type).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={ids.severity} className="text-xs text-muted-foreground">
                  Gravité
                </label>
                <NativeSelect id={ids.severity} value={filters.severity ?? ""} onChange={(e) => setFilters(setFilter(filters, "severity", parseSeverity(e.target.value)))} className="w-40 max-w-full">
                  <option value="">Toutes</option>
                  <option value="error">Erreur</option>
                  <option value="warning">Avertissement</option>
                </NativeSelect>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={ids.syntax} className="text-xs text-muted-foreground">
                  Syntaxe
                </label>
                <NativeSelect id={ids.syntax} value={filters.syntax ?? ""} onChange={(e) => setFilters(setFilter(filters, "syntax", parseSyntax(e.target.value)))} className="w-40 max-w-full">
                  <option value="">Toutes</option>
                  {SCHEMA_SYNTAXES.map((s) => (
                    <option key={s} value={s}>
                      {syntaxLabel(s)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
                <label htmlFor={ids.search} className="text-xs text-muted-foreground">
                  Adresse de la page
                </label>
                <div className="flex gap-2">
                  <Input id={ids.search} type="search" value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} placeholder="Partie de l'adresse…" maxLength={200} className="pointer-coarse:h-10" />
                  <Button type="submit" variant="outline" size="sm" className="pointer-coarse:h-10">
                    <Search aria-hidden /> Rechercher
                  </Button>
                </div>
              </div>
              {hasActiveFilter(filters) && (
                <Button type="button" variant="ghost" size="sm" className="pointer-coarse:min-h-10" onClick={reset}>
                  Effacer les filtres
                </Button>
              )}
            </form>

            {issues.error ? (
              <ErrorBox message={issues.error} onRetry={issues.retry} />
            ) : (
              <>
                <IssuesTable rows={issues.data?.rows ?? []} loading={issues.loading} onOpenPage={setOpenPage} />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <p aria-live="polite" className="tabular-nums">
                    {issues.loading ? "Chargement…" : rangeText(total, filters.pageNumber, STRUCTURED_SCREEN_PAGE_SIZE)}
                  </p>
                  <div className="flex items-center gap-1">
                    <Button type="button" variant="outline" size="icon-sm" className="pointer-coarse:size-10" aria-label="Page précédente" disabled={filters.pageNumber <= 1 || issues.loading} onClick={() => setFilters(setPageNumber(filters, filters.pageNumber - 1, pageCount))}>
                      <ChevronLeft aria-hidden />
                    </Button>
                    <span className="min-w-16 text-center tabular-nums">
                      {filters.pageNumber} / {pageCount}
                    </span>
                    <Button type="button" variant="outline" size="icon-sm" className="pointer-coarse:size-10" aria-label="Page suivante" disabled={filters.pageNumber >= pageCount || issues.loading} onClick={() => setFilters(setPageNumber(filters, filters.pageNumber + 1, pageCount))}>
                      <ChevronRight aria-hidden />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>

          {openPage && <PageDetailPanel key={openPage} siteId={siteId} audit={audit} pageUrl={openPage} onClose={() => setOpenPage(null)} />}
        </>
      )}
    </div>
  );
}
