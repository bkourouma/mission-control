"use client";

import { ChevronLeft, ChevronRight, CircleAlert, Download, FileCode2, Search, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FilterBar } from "@/components/ui/toolbar";
import { api } from "@/lib/api-client";
import { SCHEMA_SYNTAXES } from "@/lib/seo/audit/structured-types";
import { cn } from "@/lib/utils";
import { DataTable, InfoTip, KpiCard, SectionHeader, formatCount, type DataColumn } from "@/components/seo/ui";
import { SEVERITY_BADGE } from "../tones";
import { pageLabel } from "@/components/seo/rank/url-text";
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
          <span className="font-medium wrap-break-word">{r.type}</span>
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
  if (loading)
    return (
      <div role="status" aria-busy="true" className="space-y-2">
        <span className="sr-only">Chargement des problèmes…</span>
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  if (rows.length === 0)
    return <EmptyState bordered title="Aucun problème à afficher" description="Aucun problème ne correspond à ces filtres." />;
  return (
    <Table mobileCards scrollLabel="Problèmes de données structurées">
      <TableCaption className="sr-only">Problèmes de données structurées</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Gravité</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Ce qui ne va pas</TableHead>
          <TableHead>Page</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id}>
            <TableCell label="Gravité" className="align-top">
              <SeverityTag severity={r.severity} />
            </TableCell>
            <TableCell label="Type" className="align-top wrap-break-word">
              {r.type}
            </TableCell>
            <TableCell className="min-w-56 align-top wrap-break-word">
              <span className="w-full">
                {r.message}
                {r.property && <span className="mt-0.5 block text-xs text-muted-foreground">Propriété : {r.property}</span>}
                {r.value && <span className="mt-0.5 block text-xs wrap-anywhere text-muted-foreground">Valeur trouvée : {r.value}</span>}
              </span>
            </TableCell>
            <TableCell label="Page" className="align-top">
              <button
                type="button"
                onClick={() => onOpenPage(r.pageUrl)}
                aria-label={`Voir les données structurées de ${r.pageUrl}`}
                title={r.pageUrl}
                className="max-w-full rounded-sm py-1 text-left font-medium wrap-anywhere underline underline-offset-2 outline-none pointer-coarse:min-h-11 focus-visible:ring-2 focus-visible:ring-ring md:max-w-72 md:min-w-56"
              >
                {pageLabel(r.pageUrl)}
              </button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function PageDetailPanel({ siteId, audit, pageUrl, onClose }: { siteId: string; audit: string | null; pageUrl: string; onClose: () => void }) {
  const { data, error, loading, retry } = useApi<PageDetail>(pageDetailUrl(siteId, audit, pageUrl));

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" responsive className="md:w-[min(40rem,100%)]">
        <SheetHeader>
          <SheetTitle>Détail de la page</SheetTitle>
          <SheetDescription className="break-all">{pageUrl}</SheetDescription>
        </SheetHeader>
        <SheetBody className="space-y-4" aria-busy={loading || undefined}>
          {loading && (
            <div role="status">
              <span className="sr-only">Chargement du détail de la page…</span>
              <Skeleton className="h-24 w-full" />
            </div>
          )}
          {error && <ErrorState title="Impossible de lire cette page" description={error} onRetry={retry} />}

          {data && (
            <>
              {!data.hasDetail && (
                <p role="status" className="text-sm text-muted-foreground">
                  Le détail des données structurées n&apos;est pas disponible pour cette page : relancez l&apos;audit pour l&apos;obtenir.
                </p>
              )}
              {data.truncated && (
                <div role="note">
                  <Alert variant="warning" role="none">
                    Les données de cette page ont été tronquées : seuls les premiers éléments et les premières valeurs sont conservés.
                  </Alert>
                </div>
              )}
              {data.schemaInvalidCount > 0 && (
                <p role="note" className="text-sm text-muted-foreground">
                  {data.schemaInvalidCount === 1
                    ? "1 bloc de données structurées de cette page est illisible."
                    : `${formatCount(data.schemaInvalidCount)} blocs de données structurées de cette page sont illisibles.`}
                </p>
              )}

              <div>
                <h3 className="text-sm font-semibold">Problèmes de la page ({data.issues.length})</h3>
                {data.issues.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">Aucun problème sur cette page.</p>
                ) : (
                  <ul className="mt-2 space-y-3">
                    {data.issues.map((r) => (
                      <li key={r.id} className="flex min-w-0 flex-col items-start gap-1 text-sm">
                        <SeverityTag severity={r.severity} />
                        <span className="min-w-0 wrap-anywhere">
                          <span className="font-medium">
                            {r.type}
                            {r.property ? ` · ${r.property}` : ""}
                          </span>{" "}
                          : {r.message}
                          {r.value && <span className="block text-xs text-muted-foreground">Valeur : {r.value}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold">Ce que la page déclare à Google ({data.items.length})</h3>
                {data.items.length === 0 ? (
                  <p className="mt-1 text-sm text-muted-foreground">Aucune donnée structurée détectée sur cette page.</p>
                ) : (
                  <ul className="mt-2 space-y-3">
                    {data.items.map((it, i) => (
                      <li key={i} className="min-w-0 rounded-lg bg-muted/40 p-3">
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
                                <dt className="wrap-break-word text-muted-foreground">{p.name}</dt>
                                <dd className="min-w-0 wrap-anywhere">{p.values.length === 0 ? <span className="text-muted-foreground">—</span> : p.values.join(" ; ")}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/** États de la synthèse : chargement, erreur (avec « Réessayer »), aucun audit, audit ancien à relancer. */
export function StructuredStatus({
  loading,
  error,
  view,
  onRetry,
  auditHref,
}: {
  loading: boolean;
  error: string | null;
  view: StructuredViewState | null;
  onRetry: () => void;
  /** Écran d'audit, pour lancer ou relancer l'audit. */
  auditHref?: string;
}) {
  const goToAudit = auditHref ? (
    <Link href={auditHref} className={buttonVariants({ variant: "outline" })}>
      Aller à l&apos;audit
    </Link>
  ) : undefined;
  return (
    <>
      {error && <ErrorState title="Impossible de lire les données structurées" description={error} onRetry={onRetry} />}
      {loading && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy="true" role="status">
          <span className="sr-only">Chargement du contrôle des données structurées…</span>
          {["Pages avec données", "Pages sans données", "Erreurs", "Avertissements"].map((l) => (
            <KpiCard key={l} label={l} value="" loading />
          ))}
        </div>
      )}
      {view?.kind === "empty" && (
        <EmptyState bordered icon={<FileCode2 />} title="Aucun audit" description="Lancez un audit de votre site pour contrôler ses données structurées." action={goToAudit} />
      )}
      {view?.kind === "old" && <EmptyState bordered icon={<FileCode2 />} title="Audit à relancer" description={view.message} action={goToAudit} />}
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
        description="Des informations invisibles dans vos pages (produit, avis, adresse…) qui aident Google à afficher des résultats plus riches : étoiles, prix, fil d'Ariane."
        actions={
          view?.kind === "ready" ? (
            <Button nativeButton={false} render={<a href={exportUrl(siteId, audit, filters)} download />} variant="outline" size="sm">
              <Download aria-hidden /> Exporter en CSV
            </Button>
          ) : undefined
        }
      />

      <StructuredStatus
        loading={overview.loading}
        error={overview.error}
        view={view}
        onRetry={overview.retry}
        auditHref={`/seo/${encodeURIComponent(siteId)}/audit`}
      />

      {o && view?.kind === "ready" && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Pages avec données structurées" value={formatCount(o.pagesWithData)} />
            <KpiCard label="Pages sans données structurées" value={formatCount(o.pagesWithoutData)} />
            <KpiCard label="Erreurs" value={formatCount(o.errors)} help="Données invalides ou propriétés obligatoires manquantes : la page risque de ne pas obtenir de résultat enrichi." />
            <KpiCard label="Avertissements" value={formatCount(o.warnings)} help="Propriétés recommandées absentes ou valeurs douteuses." />
          </div>

          {(o.errors > 0 || o.warnings > 0) && (
            <Alert
              variant="info"
              role="none"
              title="Quoi faire"
              action={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setFilters(setFilter(filters, "severity", o.errors > 0 ? "error" : "warning"));
                    document.getElementById(`${baseId}-problemes`)?.scrollIntoView({ block: "start" });
                  }}
                >
                  {o.errors > 0 ? "Voir les erreurs" : "Voir les avertissements"}
                </Button>
              }
            >
              {o.errors > 0
                ? "Commencez par les erreurs : transmettez la liste à la personne qui gère votre site (bouton « Exporter en CSV »)."
                : "Aucune erreur. Les avertissements sont des améliorations facultatives à confier à la personne qui gère votre site."}
            </Alert>
          )}

          <section className="min-w-0 space-y-2" aria-labelledby={`${baseId}-types`}>
            <h3 id={`${baseId}-types`} className="flex items-center gap-1 text-lg font-semibold">
              Par type <InfoTip label="Par type" text="Cliquez sur une ligne pour n'afficher que les problèmes de ce type." />
            </h3>
            <DataTable
              columns={typeColumns(filters.type)}
              rows={o.types}
              getRowId={(r) => r.type}
              pageSize={10}
              caption="Données structurées par type"
              emptyLabel="Aucun type de données structurées détecté."
              onRowClick={(r) => setFilters(toggleTypeFilter(filters, r.type))}
              stickyFirstColumn
            />
          </section>

          <section className="min-w-0 space-y-3" aria-labelledby={`${baseId}-problemes`}>
            <h3 id={`${baseId}-problemes`} className="scroll-mt-4 text-lg font-semibold">
              Problèmes
            </h3>
            <FilterBar
              collapsible
              // Sur ordinateur, les filtres passent à la ligne au lieu de défiler.
              className="md:items-start md:[&_[data-slot=scroll-row-content]]:w-full md:[&_[data-slot=scroll-row-content]]:flex-wrap"
              activeCount={[filters.type, filters.severity, filters.syntax].filter(Boolean).length}
              search={
                <form onSubmit={submitSearch} className="flex gap-2">
                  <Input
                    id={ids.search}
                    type="search"
                    aria-label="Adresse de la page"
                    value={searchDraft}
                    onChange={(e) => setSearchDraft(e.target.value)}
                    placeholder="Adresse de page…"
                    maxLength={200}
                  />
                  <Button type="submit" variant="outline" size="icon" aria-label="Rechercher">
                    <Search aria-hidden />
                  </Button>
                </form>
              }
              filters={
                <>
                  <NativeSelect aria-label="Type" id={ids.type} value={filters.type ?? ""} onChange={(e) => setFilters(setFilter(filters, "type", e.target.value || null))} className="w-44 max-w-full">
                    <option value="">Tous les types</option>
                    {typeOptions(o.types, filters.type).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect aria-label="Gravité" id={ids.severity} value={filters.severity ?? ""} onChange={(e) => setFilters(setFilter(filters, "severity", parseSeverity(e.target.value)))} className="w-48 max-w-full">
                    <option value="">Toutes les gravités</option>
                    <option value="error">Erreur</option>
                    <option value="warning">Avertissement</option>
                  </NativeSelect>
                  <NativeSelect aria-label="Format d'écriture" id={ids.syntax} value={filters.syntax ?? ""} onChange={(e) => setFilters(setFilter(filters, "syntax", parseSyntax(e.target.value)))} className="w-44 max-w-full">
                    <option value="">Tous les formats</option>
                    {SCHEMA_SYNTAXES.map((s) => (
                      <option key={s} value={s}>
                        {syntaxLabel(s)}
                      </option>
                    ))}
                  </NativeSelect>
                </>
              }
              actions={
                hasActiveFilter(filters) ? (
                  <Button type="button" variant="ghost" size="sm" onClick={reset}>
                    Effacer les filtres
                  </Button>
                ) : undefined
              }
            />

            {issues.error ? (
              <ErrorState title="Impossible de lire les problèmes" description={issues.error} onRetry={issues.retry} />
            ) : (
              <>
                <IssuesTable rows={issues.data?.rows ?? []} loading={issues.loading} onOpenPage={setOpenPage} />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <p aria-live="polite" className="tabular-nums">
                    {issues.loading ? "Chargement…" : rangeText(total, filters.pageNumber, STRUCTURED_SCREEN_PAGE_SIZE)}
                  </p>
                  <div className="flex items-center gap-1">
                    <Button type="button" variant="outline" size="icon-sm" aria-label="Page précédente" disabled={filters.pageNumber <= 1 || issues.loading} onClick={() => setFilters(setPageNumber(filters, filters.pageNumber - 1, pageCount))}>
                      <ChevronLeft aria-hidden />
                    </Button>
                    <span className="min-w-16 text-center tabular-nums">
                      {filters.pageNumber} / {pageCount}
                    </span>
                    <Button type="button" variant="outline" size="icon-sm" aria-label="Page suivante" disabled={filters.pageNumber >= pageCount || issues.loading} onClick={() => setFilters(setPageNumber(filters, filters.pageNumber + 1, pageCount))}>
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
