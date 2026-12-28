"use client";

/**
 * Conteneurs client de l'écran « Comparaison » : tout ce qui porte des fonctions (navigation, dépliants chargés à la
 * demande) vit ici ; la page serveur ne passe que des données sérialisables.
 */
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RefreshCw } from "lucide-react";
import { formatCount } from "@/components/seo/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { cn } from "@/lib/utils";
import { AuditPicker } from "../audit-picker";
import { auditDateLabel, scoreText } from "../compare-logic";
import { clampPage, pageIndicator, shortPath, totalPageCount } from "../problems/issue-pages-logic";
import { SeverityBadge } from "../severity-badge";
import type { AuditChoiceView } from "../types";
import {
  buildComparedListUrl,
  checkTotals,
  comparedListKey,
  comparisonHref,
  COMPARED_PAGE_SIZE,
  fixedCountText,
  loadComparedUrls,
  newCountText,
  pagesAddedText,
  pagesRemovedText,
  selectFromHistory,
  triggerLabel,
  type CheckComparisonRowView,
  type ComparedListQuery,
  type ComparedUrlsData,
  type ComparisonSelection,
} from "./comparison-logic";

const TOGGLE =
  "inline-flex min-h-8 items-center gap-1 rounded-md px-2 py-1 text-sm font-medium tabular-nums outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";

// --- Choix des audits ---

/** Deux listes de choix des audits ; chaque changement recharge l'écran avec `vers` et `depuis`. */
export function ComparisonPicker({ siteId, audits, selection }: { siteId: string; audits: AuditChoiceView[]; selection: ComparisonSelection | null }) {
  const router = useRouter();
  return (
    <AuditPicker
      audits={audits}
      fromId={selection?.fromId ?? ""}
      toId={selection?.toId ?? ""}
      onChange={(fromId, toId) => router.push(comparisonHref(siteId, { fromId, toId }))}
    />
  );
}

// --- Historique ---

/** Historique des audits : un clic sur une ligne sélectionne l'audit (comparé s'il est plus récent que le départ, sinon départ). */
export function HistoryTable({ siteId, audits, selection }: { siteId: string; audits: AuditChoiceView[]; selection: ComparisonSelection | null }) {
  const router = useRouter();

  const pick = (id: string) => {
    if (selection) {
      router.push(comparisonHref(siteId, selectFromHistory(audits, id, selection)));
      return;
    }
    router.push(`/seo/${encodeURIComponent(siteId)}/audit/comparaison?${new URLSearchParams({ vers: id }).toString()}`);
  };

  return (
    <Table mobileCards stickyFirstColumn scrollLabel="Historique des audits">
      <TableCaption className="sr-only">Les 10 derniers audits terminés. Choisissez une ligne pour la comparer.</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Audit</TableHead>
          <TableHead>Déclencheur</TableHead>
          <TableHead numeric>Pages explorées</TableHead>
          <TableHead numeric>Score de santé</TableHead>
          <TableHead numeric>Score d&apos;optimisation</TableHead>
          <TableHead numeric>Erreurs</TableHead>
          <TableHead numeric>Avertissements</TableHead>
          <TableHead numeric>Remarques</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {audits.map((a) => {
          const role = a.id === selection?.toId ? "Comparé" : a.id === selection?.fromId ? "Départ" : null;
          return (
            <TableRow key={a.id} data-state={role ? "selected" : undefined}>
              <TableCell role="rowheader">
                <button type="button" onClick={() => pick(a.id)} aria-current={role ? "true" : undefined} className={cn(TOGGLE, "-ml-2 text-left underline underline-offset-2")}>
                  {auditDateLabel(a.date)}
                </button>
                <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
                  {role && <Badge variant="info">{role}</Badge>}
                  {a.detailsPurged && <Badge variant="secondary">Détails purgés</Badge>}
                </span>
              </TableCell>
              <TableCell label="Déclencheur">{triggerLabel(a.trigger)}</TableCell>
              <TableCell numeric label="Pages explorées">{formatCount(a.pagesCrawled)}</TableCell>
              <TableCell numeric label="Score de santé">{scoreText(a.score)}</TableCell>
              <TableCell numeric label="Score d'optimisation">{scoreText(a.optimizationScore)}</TableCell>
              <TableCell numeric label="Erreurs">{formatCount(a.errors)}</TableCell>
              <TableCell numeric label="Avertissements">{formatCount(a.warnings)}</TableCell>
              <TableCell numeric label="Remarques">{formatCount(a.notices)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// --- Liste paginée chargée à la demande ---

type ListState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "purged"; message: string }
  | { status: "ready"; data: ComparedUrlsData };

function Notice({ title, children, alert, action }: { title: string; children?: ReactNode; alert?: boolean; action?: ReactNode }) {
  return (
    <div role={alert ? "alert" : undefined} className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-4 py-6 text-center">
      <p className="text-sm font-medium">{title}</p>
      {children ? <p className="max-w-md text-sm text-muted-foreground">{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

function UrlItem({ url }: { url: string }) {
  const href = safeHttpUrl(url);
  return (
    <li className="rounded-lg border border-border bg-background/40 px-3 py-2">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={url}
          className="inline-flex min-w-0 max-w-full items-center gap-1 rounded text-sm text-info outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10"
        >
          <span className="min-w-0 break-all">{shortPath(url)}</span>
          <ExternalLink className="size-3.5 shrink-0" aria-hidden />
          <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
        </a>
      ) : (
        <span title={url} className="min-w-0 break-all text-sm">
          {shortPath(url)}
        </span>
      )}
    </li>
  );
}

/** Affichage pur de la liste (l'état est fourni par `ComparedUrlsList`). */
export function ComparedUrlsBody({
  title,
  emptyText,
  state,
  onPage,
  onRetry,
}: {
  title: string;
  emptyText: string;
  state: ListState;
  onPage?: (page: number) => void;
  onRetry?: () => void;
}) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true">
        <p className="sr-only">Chargement de la liste…</p>
        <ul className="flex flex-col gap-2" aria-hidden>
          {[0, 1, 2].map((i) => (
            <li key={i} className="h-10 animate-pulse rounded-lg border border-border bg-muted/40" />
          ))}
        </ul>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <Notice
        alert
        title="Chargement impossible"
        action={
          <Button type="button" variant="outline" onClick={onRetry}>
            <RefreshCw aria-hidden />
            Réessayer
          </Button>
        }
      >
        {state.message}
      </Notice>
    );
  }
  if (state.status === "purged") {
    return (
      <Notice alert title="Détails indisponibles">
        {state.message}
      </Notice>
    );
  }
  const { data } = state;
  if (data.total === 0 || data.urls.length === 0) return <Notice title={emptyText} />;
  const pages = totalPageCount(data.total, data.pageSize);
  const current = clampPage(data.page, pages);
  return (
    <div aria-label={title}>
      <ul className="flex flex-col gap-2">
        {data.urls.map((u) => (
          <UrlItem key={u} url={u} />
        ))}
      </ul>
      {pages > 1 && (
        <nav aria-label={`Pagination : ${title}`} className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" disabled={current <= 1} onClick={() => onPage?.(current - 1)}>
            <ChevronLeft aria-hidden />
            Précédent
          </Button>
          <span className="text-sm text-muted-foreground">{pageIndicator(current, pages)}</span>
          <Button type="button" variant="outline" size="sm" disabled={current >= pages} onClick={() => onPage?.(current + 1)}>
            Suivant
            <ChevronRight aria-hidden />
          </Button>
        </nav>
      )}
    </div>
  );
}

/** Liste d'adresses (nouvelles, corrigées, ajoutées, disparues) chargée côté navigateur, par pages de 50. */
export function ComparedUrlsList({ query, title, emptyText }: { query: ComparedListQuery; title: string; emptyText: string }) {
  const scope = comparedListKey(query);
  const [pageState, setPageState] = useState<{ scope: string; page: number }>({ scope, page: 1 });
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<{ key: string; state: Exclude<ListState, { status: "loading" }> } | null>(null);
  const page = pageState.scope === scope ? pageState.page : 1;
  const key = `${scope}|${page}|${nonce}`;
  const latest = useRef(key);

  useEffect(() => {
    latest.current = key;
    const controller = new AbortController();
    void loadComparedUrls(fetch, buildComparedListUrl(query, page, COMPARED_PAGE_SIZE), controller.signal).then((outcome) => {
      if (outcome.kind === "aborted" || latest.current !== key) return;
      if (outcome.kind === "ok") setResult({ key, state: { status: "ready", data: outcome.data } });
      else setResult({ key, state: { status: outcome.kind, message: outcome.message } });
    });
    return () => controller.abort();
    // `query` est reconstruit à chaque rendu : `scope` (sa clé stable) suffit à détecter un changement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page]);

  const state: ListState = result && result.key === key ? result.state : { status: "loading" };
  return (
    <ComparedUrlsBody title={title} emptyText={emptyText} state={state} onPage={(p) => setPageState({ scope, page: Math.max(1, p) })} onRetry={() => setNonce((n) => n + 1)} />
  );
}

// --- Problèmes par contrôle ---

type OpenList = { checkId: string; type: "nouveaux" | "corriges" };

/** Tableau des contrôles : nouveaux, corrigés et inchangés ; « N nouveaux » et « N corrigés » déplient la liste des pages. */
export function ChecksComparison({ siteId, fromId, toId, rows }: { siteId: string; fromId: string; toId: string; rows: CheckComparisonRowView[] }) {
  const [open, setOpen] = useState<OpenList | null>(null);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const totals = checkTotals(rows);
  const isUnchanged = (r: CheckComparisonRowView) => r.newCount === 0 && r.fixedCount === 0;
  const unchanged = rows.filter(isUnchanged).length;
  // Les contrôles sans changement sont repliés, sauf s'il n'y a rien d'autre à montrer.
  const collapsible = unchanged > 0 && unchanged < rows.length;

  if (rows.length === 0) {
    return (
      <p role="note" className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
        Aucun problème dans l&apos;un ou l&apos;autre de ces deux audits.
      </p>
    );
  }

  const toggle = (checkId: string, type: OpenList["type"]) =>
    setOpen((cur) => (cur && cur.checkId === checkId && cur.type === type ? null : { checkId, type }));

  const cell = (row: CheckComparisonRowView, type: OpenList["type"]) => {
    const n = type === "nouveaux" ? row.newCount : row.fixedCount;
    const text = type === "nouveaux" ? newCountText(n) : fixedCountText(n);
    if (n === 0) return <span className="text-muted-foreground tabular-nums">0</span>;
    // Un problème de site n'a pas de page : pas de liste à déplier.
    if (row.scope === "site") return <span className="tabular-nums">{text} (site entier)</span>;
    const isOpen = open?.checkId === row.checkId && open.type === type;
    return (
      <button type="button" className={TOGGLE} aria-expanded={isOpen} aria-controls={`cmp-${row.checkId}-${type}`} onClick={() => toggle(row.checkId, type)}>
        {text}
        <ChevronDown className={cn("size-4 transition-transform", isOpen && "rotate-180")} aria-hidden />
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <Table mobileCards stickyFirstColumn scrollLabel="Problèmes par contrôle">
        <TableCaption className="sr-only">Problèmes par contrôle : nouveaux, corrigés et inchangés entre les deux audits</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Contrôle</TableHead>
            <TableHead>Niveau</TableHead>
            <TableHead numeric>Nouveaux</TableHead>
            <TableHead numeric>Corrigés</TableHead>
            <TableHead numeric>Inchangés</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const expanded = open && open.checkId === row.checkId ? open : null;
            return (
              <Fragment key={row.checkId}>
                <TableRow className={cn(collapsible && !showUnchanged && isUnchanged(row) && "!hidden")}>
                  <TableCell role="rowheader" className="font-medium">
                    <span className="wrap-break-word">{row.label}</span>
                    {row.isCustom && <Badge variant="secondary" className="ml-1.5">Personnalisé</Badge>}
                  </TableCell>
                  <TableCell label="Niveau"><SeverityBadge severity={row.severity} /></TableCell>
                  <TableCell numeric label="Nouveaux" className={cn(row.newCount === 0 && "max-md:!hidden")}>{cell(row, "nouveaux")}</TableCell>
                  <TableCell numeric label="Corrigés" className={cn(row.fixedCount === 0 && "max-md:!hidden")}>{cell(row, "corriges")}</TableCell>
                  <TableCell numeric label="Inchangés">{formatCount(row.unchangedCount)}</TableCell>
                </TableRow>
                {expanded && (
                  <TableRow>
                    <TableCell colSpan={5} id={`cmp-${row.checkId}-${expanded.type}`}>
                      <div className="w-full min-w-0 text-left">
                        <p className="mb-2 text-xs text-muted-foreground">
                          {expanded.type === "nouveaux" ? "Pages où ce problème est apparu" : "Pages où ce problème a été corrigé"} : {row.label}
                        </p>
                        <ComparedUrlsList
                          query={{ source: "issues", siteId, fromId, toId, checkId: row.checkId, type: expanded.type }}
                          title={`${expanded.type === "nouveaux" ? "Nouveaux problèmes" : "Problèmes corrigés"} : ${row.label}`}
                          emptyText="Aucune page à afficher."
                        />
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
      {collapsible && (
        <Button type="button" variant="outline" size="sm" aria-expanded={showUnchanged} onClick={() => setShowUnchanged((v) => !v)}>
          {showUnchanged ? "Masquer" : "Afficher"} les {formatCount(unchanged)} contrôles sans changement
        </Button>
      )}
      <p className="text-xs text-muted-foreground">
        Total (pages, ou 1 par contrôle de site) : {formatCount(totals.newCount)} nouveaux, {formatCount(totals.fixedCount)} corrigés, {formatCount(totals.unchangedCount)} inchangés.
      </p>
    </div>
  );
}

// --- Pages ajoutées et disparues ---

type PagesOpen = "ajoutees" | "disparues" | null;

/** « N pages ajoutées » et « N pages disparues » : chaque compteur déplie la liste paginée. */
export function ChangedPages({ siteId, fromId, toId, added, removed }: { siteId: string; fromId: string; toId: string; added: number; removed: number }) {
  const [open, setOpen] = useState<PagesOpen>(null);
  const toggle = (t: Exclude<PagesOpen, null>) => setOpen((cur) => (cur === t ? null : t));

  const block = (type: Exclude<PagesOpen, null>, count: number, text: string, empty: string) => {
    const isOpen = open === type;
    return (
      <section className="min-w-0 rounded-xl border border-border bg-card p-4" aria-label={type === "ajoutees" ? "Pages ajoutées" : "Pages disparues"}>
        {count === 0 ? (
          <p className="text-sm text-muted-foreground">{empty}</p>
        ) : (
          <button type="button" className={cn(TOGGLE, "-ml-2 text-base")} aria-expanded={isOpen} aria-controls={`cmp-pages-${type}`} onClick={() => toggle(type)}>
            {text}
            <ChevronDown className={cn("size-4 transition-transform", isOpen && "rotate-180")} aria-hidden />
          </button>
        )}
        {isOpen && count > 0 && (
          <div id={`cmp-pages-${type}`} className="mt-3">
            <ComparedUrlsList query={{ source: "pages", siteId, fromId, toId, type }} title={text} emptyText="Aucune page à afficher." />
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {block("ajoutees", added, pagesAddedText(added), "Aucune page ajoutée.")}
      {block("disparues", removed, pagesRemovedText(removed), "Aucune page disparue.")}
    </div>
  );
}
