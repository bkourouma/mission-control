"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, ExternalLink, Globe, RefreshCw } from "lucide-react";
import { safeHttpUrl } from "@/lib/seo/safe-url";
import { cn } from "@/lib/utils";
import { SeverityBadge } from "../severity-badge";
import { TONE_TEXT } from "../tones";
import {
  buildIssuePagesCsvUrl,
  clampPage,
  describeDetail,
  impactPairText,
  ISSUE_PAGES_PAGE_SIZE,
  loadIssuePages,
  pageIndicator,
  shortPath,
  statusLabel,
  statusTone,
  totalLabel,
  totalPageCount,
  type DetailLine,
  type IssuePageRowView,
  type IssuePagesData,
} from "./issue-pages-logic";

export type IssuePagesState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "purged"; message: string }
  | { status: "ready"; data: IssuePagesData };

const BTN =
  "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-10";

const EXTERNAL_LINK =
  "inline-flex max-w-full items-center gap-1 rounded text-info outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10";

/** Une ligne de détail : texte et liens externes (même ouverture que les adresses des pages : nouvel onglet, rel sûr). */
function LineContent({ line }: { line: DetailLine }) {
  return (
    <>
      {line.map((part, i) =>
        part.href ? (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" title={part.href} className={EXTERNAL_LINK}>
            <span className="min-w-0 break-all">{part.text}</span>
            <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            <span className="sr-only">{"(s'ouvre dans un nouvel onglet)"}</span>
          </a>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

function DetailLines({ checkId, detail, className }: { checkId: string; detail: Record<string, unknown> | null; className?: string }) {
  const view = describeDetail(checkId, detail);
  if (view.lines.length === 0 && view.list.length === 0) return null;
  return (
    <>
      {view.lines.length > 0 && (
        <ul className={cn("mt-1.5 flex flex-col gap-0.5 text-xs text-muted-foreground", className)}>
          {view.lines.map((line, i) => (
            <li key={i} className="relative break-words">
              <LineContent line={line} />
            </li>
          ))}
        </ul>
      )}
      {view.list.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {view.list.map((line, i) => (
            <li key={i} className="break-words">
              <LineContent line={line} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function PageRow({ row, checkId, hasGscData }: { row: IssuePageRowView; checkId: string; hasGscData: boolean }) {
  const href = row.url ? safeHttpUrl(row.url) : null;
  const tone = statusTone(row.statusCode);
  return (
    <li className="rounded-lg border border-border bg-background/40 p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {row.url ? (
          href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={row.url}
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded text-sm font-medium text-info outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10"
            >
              <span className="min-w-0 break-all">{shortPath(row.url)}</span>
              <ExternalLink className="size-3.5 shrink-0" aria-hidden />
              <span className="sr-only">{"(s'ouvre dans un nouvel onglet)"}</span>
            </a>
          ) : (
            <span title={row.url} className="min-w-0 break-all text-sm font-medium">
              {shortPath(row.url)}
            </span>
          )
        ) : (
          <span className="text-sm text-muted-foreground">Adresse indisponible</span>
        )}
        <span className={cn("inline-flex items-center rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONE_TEXT[tone])}>
          {statusLabel(row.statusCode)}
        </span>
        <SeverityBadge severity={row.severity} />
      </div>
      {row.title ? <p className="mt-1 break-words text-sm text-muted-foreground">{row.title}</p> : null}
      {hasGscData ? (
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
          {row.impressions == null && row.clicks == null ? "Impressions et clics : — (page inconnue de Search Console)" : impactPairText(row.impressions, row.clicks)}
        </p>
      ) : null}
      <DetailLines checkId={checkId} detail={row.detail} />
    </li>
  );
}

function Skeleton() {
  return (
    <ul className="flex flex-col gap-2" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="h-16 animate-pulse rounded-lg border border-border bg-muted/40" />
      ))}
    </ul>
  );
}

function Notice({ title, children, alert, action }: { title: string; children?: ReactNode; alert?: boolean; action?: ReactNode }) {
  return (
    <div role={alert ? "alert" : undefined} className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border px-4 py-8 text-center">
      <p className="text-sm font-medium">{title}</p>
      {children ? <p className="max-w-md text-sm text-muted-foreground">{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Affichage pur du panneau (testable sans réseau) : l'état est fourni par `IssuePagesPanel`. */
export function IssuePagesBody({
  siteId,
  checkId,
  label,
  auditId,
  siteLevel,
  state,
  onPage,
  onRetry,
}: {
  siteId: string;
  checkId: string;
  label: string;
  auditId: string | null;
  siteLevel: boolean;
  state: IssuePagesState;
  onPage?: (page: number) => void;
  onRetry?: () => void;
}) {
  const busy = state.status === "loading";
  let body: ReactNode;
  let footer: ReactNode = null;
  let heading = "Pages concernées";

  if (siteLevel) heading = "Concerne le site entier";

  if (state.status === "loading") {
    body = (
      <>
        <p className="sr-only">Chargement des pages concernées…</p>
        <Skeleton />
      </>
    );
  } else if (state.status === "error") {
    body = (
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
  } else if (state.status === "purged") {
    body = (
      <Notice alert title="Détails indisponibles">
        {state.message}
      </Notice>
    );
  } else if (siteLevel) {
    const detail = state.data.rows[0]?.detail ?? null;
    const view = describeDetail(checkId, detail);
    const hasDetail = view.lines.length > 0 || view.list.length > 0;
    body = (
      <div className="rounded-lg border border-border bg-background/40 p-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <Globe className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          Ce problème concerne le site entier
        </p>
        {state.data.rows[0] ? <div className="mt-2"><SeverityBadge severity={state.data.rows[0].severity} /></div> : null}
        {hasDetail ? (
          <DetailLines checkId={checkId} detail={detail} className="mt-2 text-sm" />
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">{"Aucun détail complémentaire n'est disponible."}</p>
        )}
      </div>
    );
  } else if (state.data.total === 0 || state.data.rows.length === 0) {
    body = <Notice title="Aucune page concernée">Ce contrôle ne signale aucune page dans cet audit.</Notice>;
  } else {
    const { data } = state;
    const pages = totalPageCount(data.total, data.pageSize);
    const current = clampPage(data.page, pages);
    body = (
      <ul className="flex flex-col gap-2">
        {data.rows.map((row, i) => (
          <PageRow key={`${row.pageId ?? "x"}-${i}`} row={row} checkId={checkId} hasGscData={data.hasGscData} />
        ))}
      </ul>
    );
    footer = (
      <nav aria-label="Pagination des pages concernées" className="mt-3 flex flex-wrap items-center justify-between gap-2">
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
    );
  }

  const total = state.status === "ready" && !siteLevel ? state.data.total : null;

  return (
    <section aria-label={`Pages concernées par « ${label} »`} aria-busy={busy} className="rounded-xl border border-border bg-card p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{heading}</h3>
          {total !== null ? <p className="text-xs text-muted-foreground">{totalLabel(total)}</p> : null}
        </div>
        {!siteLevel ? (
          <a href={buildIssuePagesCsvUrl(siteId, checkId, auditId)} download className={BTN}>
            <Download className="size-4" aria-hidden />
            Exporter en CSV
          </a>
        ) : null}
      </div>
      <div aria-live="polite">{body}</div>
      {footer}
    </section>
  );
}

/** Pages concernées par un contrôle, paginées (50 par page), chargées côté navigateur. */
export function IssuePagesPanel({
  siteId,
  checkId,
  label,
  auditId,
  siteLevel,
}: {
  siteId: string;
  checkId: string;
  label: string;
  auditId: string | null;
  siteLevel: boolean;
}) {
  const scope = `${siteId}|${checkId}|${auditId ?? ""}`;
  const [pageState, setPageState] = useState<{ scope: string; page: number }>({ scope, page: 1 });
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<{ key: string; state: Exclude<IssuePagesState, { status: "loading" }> } | null>(null);
  const page = pageState.scope === scope ? pageState.page : 1;
  const key = `${scope}|${page}|${nonce}`;
  const latest = useRef(key);

  useEffect(() => {
    latest.current = key;
    const controller = new AbortController();
    void loadIssuePages(fetch, { siteId, checkId, auditId, page, pageSize: ISSUE_PAGES_PAGE_SIZE }, controller.signal).then((outcome) => {
      if (outcome.kind === "aborted" || latest.current !== key) return;
      if (outcome.kind === "ok") setResult({ key, state: { status: "ready", data: outcome.data } });
      else setResult({ key, state: { status: outcome.kind, message: outcome.message } });
    });
    return () => controller.abort();
  }, [key, siteId, checkId, auditId, page]);

  const state: IssuePagesState = result && result.key === key ? result.state : { status: "loading" };

  return (
    <IssuePagesBody
      siteId={siteId}
      checkId={checkId}
      label={label}
      auditId={auditId}
      siteLevel={siteLevel}
      state={state}
      onPage={(p) => setPageState({ scope, page: Math.max(1, p) })}
      onRetry={() => setNonce((n) => n + 1)}
    />
  );
}
