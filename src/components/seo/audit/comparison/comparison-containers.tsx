"use client";

/**
 * Conteneurs client de l'écran « Comparaison » : tout ce qui porte des fonctions (navigation, dépliants chargés à la
 * demande) vit ici ; la page serveur ne passe que des données sérialisables.
 */
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RefreshCw } from "lucide-react";
import { formatCount } from "@/components/seo/ui";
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

const BTN =
  "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-10";
const TOGGLE =
  "inline-flex min-h-8 items-center gap-1 rounded-md px-2 py-1 text-sm font-medium tabular-nums outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10";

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
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[46rem] text-sm">
        <caption className="sr-only">Les 10 derniers audits terminés. Choisissez une ligne pour la comparer.</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-medium">Audit</th>
            <th scope="col" className="px-3 py-2 font-medium">Déclencheur</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Pages explorées</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Score de santé</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Score d&apos;optimisation</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Erreurs</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Avertissements</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Remarques</th>
          </tr>
        </thead>
        <tbody>
          {audits.map((a) => {
            const role = a.id === selection?.toId ? "Comparé" : a.id === selection?.fromId ? "Départ" : null;
            return (
              <tr key={a.id} className={cn("border-t border-border", role && "bg-muted/40")}>
                <th scope="row" className="px-3 py-1.5 text-left font-normal">
                  <button type="button" onClick={() => pick(a.id)} aria-current={role ? "true" : undefined} className={cn(TOGGLE, "-ml-2 text-left")}>
                    {auditDateLabel(a.date)}
                  </button>
                  <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
                    {role && <span className="rounded-md bg-info/10 px-1.5 py-0.5 text-xs font-medium text-info">{role}</span>}
                    {a.detailsPurged && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">Détails purgés</span>}
                  </span>
                </th>
                <td className="px-3 py-1.5">{triggerLabel(a.trigger)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{formatCount(a.pagesCrawled)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{scoreText(a.score)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{scoreText(a.optimizationScore)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{formatCount(a.errors)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{formatCount(a.warnings)}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{formatCount(a.notices)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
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
          <button type="button" onClick={onRetry} className={BTN}>
            <RefreshCw className="size-4" aria-hidden />
            Réessayer
          </button>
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
          <button type="button" className={BTN} disabled={current <= 1} onClick={() => onPage?.(current - 1)}>
            <ChevronLeft className="size-4" aria-hidden />
            Précédent
          </button>
          <span className="text-sm text-muted-foreground">{pageIndicator(current, pages)}</span>
          <button type="button" className={BTN} disabled={current >= pages} onClick={() => onPage?.(current + 1)}>
            Suivant
            <ChevronRight className="size-4" aria-hidden />
          </button>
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
  const totals = checkTotals(rows);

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
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-[36rem] text-sm">
        <caption className="sr-only">Problèmes par contrôle : nouveaux, corrigés et inchangés entre les deux audits</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-medium">Contrôle</th>
            <th scope="col" className="px-3 py-2 font-medium">Niveau</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Nouveaux</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Corrigés</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Inchangés</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const expanded = open && open.checkId === row.checkId ? open : null;
            return (
              <Fragment key={row.checkId}>
                <tr className="border-t border-border">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal">
                    <span className="break-words">{row.label}</span>
                    {row.isCustom && <span className="ml-1.5 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Personnalisé</span>}
                  </th>
                  <td className="px-3 py-1.5"><SeverityBadge severity={row.severity} /></td>
                  <td className="px-3 py-1.5 text-right">{cell(row, "nouveaux")}</td>
                  <td className="px-3 py-1.5 text-right">{cell(row, "corriges")}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatCount(row.unchangedCount)}</td>
                </tr>
                {expanded && (
                  <tr className="border-t border-border bg-muted/20">
                    <td colSpan={5} className="px-3 py-3" id={`cmp-${row.checkId}-${expanded.type}`}>
                      <p className="mb-2 text-xs text-muted-foreground">
                        {expanded.type === "nouveaux" ? "Pages où ce problème est apparu" : "Pages où ce problème a été corrigé"} : {row.label}
                      </p>
                      <ComparedUrlsList
                        query={{ source: "issues", siteId, fromId, toId, checkId: row.checkId, type: expanded.type }}
                        title={`${expanded.type === "nouveaux" ? "Nouveaux problèmes" : "Problèmes corrigés"} : ${row.label}`}
                        emptyText="Aucune page à afficher."
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-border text-xs text-muted-foreground">
            <th scope="row" colSpan={2} className="px-3 py-2 text-left font-normal">Total (pages, ou 1 par contrôle de site)</th>
            <td className="px-3 py-2 text-right tabular-nums">{formatCount(totals.newCount)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{formatCount(totals.fixedCount)}</td>
            <td className="px-3 py-2 text-right tabular-nums">{formatCount(totals.unchangedCount)}</td>
          </tr>
        </tfoot>
      </table>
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
