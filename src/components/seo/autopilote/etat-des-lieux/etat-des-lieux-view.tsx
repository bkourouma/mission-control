import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { SectionHeader } from "@/components/seo/ui";
import { cn } from "@/lib/utils";
import { emptyStateMessage, formatGeneratedAt, journalHref, PUBLISH_STATE_LABELS, reportHref, supervisorHref, type EmptyReason } from "./logic";
import { MarkdownBlock } from "./markdown-block";
import { ReportBlocks } from "./report-view";
import type { PublishDto, ReportDetailDto, ReportListItemDto } from "./types";

const linkClass = "inline-flex min-h-6 items-center pointer-coarse:min-h-10 text-info underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

const PUBLISH_TONE: Record<PublishDto["state"], string> = {
  NONE: "bg-muted text-foreground",
  PR_OPEN: "bg-info/15 text-info",
  MERGED: "bg-ok/15 text-ok",
  FAILED: "bg-urgent/15 text-urgent",
  SKIPPED: "bg-muted text-muted-foreground",
};

/** État du versement dans le dépôt : libellé français (jamais la couleur seule), lien vers la pull request, message d'échec. */
export function PublishStatus({ publish }: { publish: PublishDto }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <span data-publish-state={publish.state} className={cn("inline-flex min-h-5 items-center rounded-4xl px-2 py-0.5 text-xs font-medium", PUBLISH_TONE[publish.state])}>
        {PUBLISH_STATE_LABELS[publish.state]}
      </span>
      {publish.prUrl && (
        <p className="text-sm">
          <a href={publish.prUrl} target="_blank" rel="noopener noreferrer" className={cn(linkClass, "inline-flex items-center gap-1")}>
            Ouvrir la proposition de modification (PR)
            <ExternalLink className="size-3" aria-hidden />
            <span className="sr-only">(nouvel onglet)</span>
          </a>
        </p>
      )}
      {publish.state === "FAILED" && publish.error && <p className="break-words text-sm text-urgent">{publish.error}</p>}
    </div>
  );
}

/** Historique : une adresse par semaine (`?semaine=`), la page est rechargée côté serveur. */
export function HistoryList({ siteId, items, currentWeek }: { siteId: string; items: ReportListItemDto[]; currentWeek: string | null }) {
  return (
    <nav aria-labelledby="edl-historique" className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-4">
      <h2 id="edl-historique" className="text-base font-semibold">
        Semaines précédentes
      </h2>
      <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {items.map((it) => {
          const current = it.weekKey === currentWeek;
          return (
            <li key={it.weekKey}>
              <Link
                href={reportHref(siteId, it.weekKey)}
                aria-current={current ? "page" : undefined}
                className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50", current && "bg-muted font-medium")}
              >
                <span className="tabular-nums">Semaine {it.weekKey}</span>
                <span className="text-xs text-muted-foreground">{PUBLISH_STATE_LABELS[it.publish.state]}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export interface EtatDesLieuxViewProps {
  siteId: string;
  siteName: string;
  domain: string;
  /** Rapport affiché ; null si le site n'en a aucun. */
  detail: ReportDetailDto | null;
  history: ReportListItemDto[];
  /** Pourquoi il n'y a pas (encore) de rapport. */
  emptyReason: EmptyReason;
  /** Semaine demandée dans l'adresse mais introuvable (le dernier rapport est alors affiché). */
  missingWeek?: string | null;
}

/** Page « État des lieux » d'un site : en-tête et liens, dernier rapport (ou semaine choisie), blocs lisibles, fichier versé, historique. */
export function EtatDesLieuxView({ siteId, siteName, domain, detail, history, emptyReason, missingWeek }: EtatDesLieuxViewProps) {
  const empty = emptyStateMessage(emptyReason);
  return (
    <div className="min-w-0 space-y-6 p-4 md:p-6">
      <SectionHeader
        title="État des lieux"
        description={`Le bilan hebdomadaire de l'autopilote SEO pour ${siteName} (${domain}) : santé, trafic, positions, décisions prises et ce qui attend votre validation.`}
        actions={
          <>
            <Link href={journalHref(siteId)} className={cn(linkClass, "text-sm")}>
              Journal des actions
            </Link>
            <Link href={supervisorHref(siteId)} className={cn(linkClass, "text-sm")}>
              Superviseur du site
            </Link>
          </>
        }
      />

      {missingWeek && (
        <p role="status" className="rounded-lg border border-high/40 bg-high/5 px-3 py-2 text-sm">
          Aucun état des lieux pour la semaine « {missingWeek} » : voici le plus récent.
        </p>
      )}

      {!detail ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <p className="text-base font-semibold">{empty.title}</p>
          <p className="max-w-md text-sm text-muted-foreground">{empty.body}</p>
        </div>
      ) : (
        <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="min-w-0 space-y-4">
            <section aria-labelledby="edl-resume" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
              <h2 id="edl-resume" className="text-base font-semibold">
                Semaine {detail.weekKey}
              </h2>
              <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Généré le</dt>
                  <dd className="text-sm">
                    <time dateTime={detail.generatedAt}>{formatGeneratedAt(detail.generatedAt)}</time>
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Versement dans le dépôt</dt>
                  <dd>
                    <PublishStatus publish={detail.publish} />
                  </dd>
                </div>
              </dl>
            </section>
            <ReportBlocks report={detail.report} />
            <MarkdownBlock fileName={detail.fileName} markdown={detail.markdown} />
          </div>
          {history.length > 0 && (
            <aside className="min-w-0 xl:sticky xl:top-4 xl:self-start">
              <HistoryList siteId={siteId} items={history} currentWeek={detail.weekKey} />
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
