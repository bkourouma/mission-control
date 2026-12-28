"use client";

import { failureMessage } from "@/components/ui/failure-message";
import { CircleAlert, CircleCheck, CircleX, Download, ExternalLink, FileText, Flag, GitBranch, GitPullRequest, Globe, Loader2, Pencil, Search, SearchX, Sparkles, SquareTerminal, User, Wrench } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { FollowButton, useFollow } from "@/components/runs/follow";
import { readErrorText } from "@/components/runs/logic";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { TouchedFiles } from "@/components/runs/touched-files";
import { SeoReportView } from "@/components/seo/agent/seo-report";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { buildTimeline, formatDuration, isActive, touchedFiles, type TimelineItem } from "@/lib/claude-run-events";
import { ago } from "@/lib/format";
import { repoUrl } from "@/lib/repos";
import { useInvalidateRuns, useRunStream } from "@/lib/run-hooks";
import { useInvalidateSeo } from "@/lib/seo-hooks";
import type { RunDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const DAY = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });

const TOOL_ICON: Record<string, typeof Wrench> = { Read: FileText, Edit: Pencil, Write: Pencil, MultiEdit: Pencil, NotebookEdit: Pencil, Bash: SquareTerminal, Grep: Search, Glob: Search, WebFetch: Globe, WebSearch: Globe };

/** « En cours » : se met à jour chaque seconde tant que le run est actif. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function Pre({ label, children, error }: { label: string; children: ReactNode; error?: boolean }) {
  return (
    <div className="space-y-1">
      <p className="type-caption font-medium text-muted-foreground">{label}</p>
      <pre tabIndex={0} aria-label={label} className={cn("max-h-72 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap outline-none [overflow-wrap:anywhere] focus-visible:ring-3 focus-visible:ring-ring/50", error && "text-urgent")}>
        {children}
      </pre>
    </div>
  );
}

function ToolRow({ item, live }: { item: TimelineItem; live: boolean }) {
  const Icon = (item.tool && TOOL_ICON[item.tool]) || Wrench;
  const failed = item.result?.isError;
  const running = !item.result && live;
  return (
    <details className="group min-w-0 rounded-lg border border-border bg-card/60 open:bg-card">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] pointer-coarse:min-h-11 outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={item.title}>
          {item.title}
        </span>
        {running ? (
          <Badge variant="warning">
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> En cours
          </Badge>
        ) : failed ? (
          <Badge variant="urgent">
            <CircleX aria-hidden /> Erreur
          </Badge>
        ) : item.result ? (
          <CircleCheck className="size-3.5 shrink-0 text-success" aria-label="Terminé" />
        ) : null}
      </summary>
      {item.result && !failed && <p className="-mt-1 truncate px-2.5 pb-2 pl-8 text-xs text-muted-foreground group-open:hidden">{item.result.title}</p>}
      {failed && item.result && <p className="-mt-1 truncate px-2.5 pb-2 pl-8 text-xs text-urgent group-open:hidden">{item.result.title}</p>}
      <div className="space-y-2 border-t border-border/60 p-2.5">
        {item.detail && <Pre label="Entrée">{item.detail}</Pre>}
        {item.result?.detail ? <Pre label="Résultat" error={failed}>{item.result.detail}</Pre> : <p className="text-xs text-muted-foreground">{item.result ? "Sortie vide." : "Pas encore de résultat."}</p>}
      </div>
    </details>
  );
}

/** Une ligne du déroulé (partagée avec la page d'une session Claude du PC). */
export function TimelineRow({ item, live }: { item: TimelineItem; live: boolean }) {
  switch (item.kind) {
    case "prompt":
      return (
        <div className="flex gap-2.5 rounded-lg bg-muted/60 px-3 py-2">
          <User className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="min-w-0 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{item.detail ?? item.title}</p>
        </div>
      );
    case "text":
      return (
        <div className="flex gap-2.5">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <p className="min-w-0 text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{item.detail ?? item.title}</p>
        </div>
      );
    case "tool_use":
      return <ToolRow item={item} live={live} />;
    case "result":
      return (
        <div className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium", item.isError ? "bg-urgent/10 text-urgent" : "bg-success/10 text-success")}>
          <Flag className="mt-0.5 size-4 shrink-0" aria-hidden />
          {item.title}
        </div>
      );
    default:
      // init, log du relais, résultat d'outil orphelin
      return (
        <p className={cn("flex items-start gap-2 text-xs", item.isError ? "text-urgent" : "text-muted-foreground")}>
          {item.isError ? <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <span className="mt-1.5 ml-1 size-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}</span>
        </p>
      );
  }
}

function Meta({ run, now }: { run: RunDto; now: number }) {
  const start = run.startedAt ? new Date(run.startedAt).getTime() : null;
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : now;
  return (
    <div role="group" aria-label="Informations sur le suivi" className="type-caption flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground [overflow-wrap:anywhere] pointer-coarse:[&_a]:min-h-11">
      {run.repo && (
        <a href={repoUrl(run.repo)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline">
          {run.repo} <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
          <span className="sr-only">(ouvre GitHub)</span>
        </a>
      )}
      {run.kind === "SEO_AUDIT" && run.siteDomain && (
        <a href={`https://${run.siteDomain}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline">
          {run.siteDomain} <ExternalLink className="size-3 text-muted-foreground" aria-hidden />
          <span className="sr-only">(ouvre le site)</span>
        </a>
      )}
      {run.issueUrl && run.issueNumber && (
        <a href={run.issueUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
          Demande GitHub n°{run.issueNumber} <ExternalLink className="size-3" aria-hidden />
        </a>
      )}
      {!run.issueUrl && run.issueNumber && <span>Demande GitHub n°{run.issueNumber}</span>}
      {run.branch && (
        <span className="inline-flex items-center gap-1 font-mono">
          <GitBranch className="size-3" aria-hidden /> {run.branch}
        </span>
      )}
      {start !== null && <span>{isActive(run.status) ? "En cours depuis" : "Durée"} {formatDuration(end - start)}</span>}
      {run.turns !== null && <span>{run.turns} tour{run.turns > 1 ? "s" : ""}</span>}
      {run.costUsd !== null && <span>Coût {run.costUsd < 0.01 ? "< 0,01" : run.costUsd.toFixed(2).replace(".", ",")} $</span>}
      {run.model && <span className="font-mono">{run.model}</span>}
      <span>Demandé {ago(run.createdAt)}</span>
    </div>
  );
}

/** `seoSiteId` : identifiant du site dans le module SEO (/seo/<id>), connu côté serveur pour une analyse SEO ; null sinon. */
export function RunView(props: { id: string; seoSiteId?: string | null }) {
  // « Réessayer » relance la lecture en repartant de zéro.
  const [attempt, setAttempt] = useState(0);
  return <RunContent key={`${props.id}-${attempt}`} {...props} onRetry={() => setAttempt((n) => n + 1)} />;
}

function RunSkeleton() {
  return (
    <PageShell className="max-w-4xl" aria-busy="true" aria-label="Chargement du suivi">
      <div className="space-y-2">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-8 w-full max-w-md" />
        <Skeleton className="h-4 w-2/3" />
      </div>
      <div className="space-y-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-11 w-full rounded-lg" />
        ))}
      </div>
    </PageShell>
  );
}

function RunContent({ id, seoSiteId = null, onRetry }: { id: string; seoSiteId?: string | null; onRetry: () => void }) {
  const { run, events, report, error, notFound } = useRunStream(id);
  const invalidate = useInvalidateRuns();
  const invalidateSeo = useInvalidateSeo();
  const items = useMemo(() => buildTimeline(events), [events]);
  const files = useMemo(() => touchedFiles(events), [events]);
  const active = !!run && isActive(run.status);
  const now = useNow(active);
  const { end, showResume, resume } = useFollow(active, items.length);

  // Un échec garde le dialogue de confirmation ouvert, avec le message.
  const stop = async () => {
    const updated = await api<RunDto>(`/api/runs/${id}/stop`, { method: "POST" });
    toast.success(updated.status === "STOPPED" ? "Claude est arrêté" : "Arrêt demandé : Claude s'interrompt dans quelques secondes");
    if (updated.projectId) invalidate(updated.projectId);
    if (updated.siteId) invalidateSeo(updated.siteId);
  };

  if (notFound) {
    return (
      <PageShell size="narrow">
        <h1 className="sr-only">Suivi introuvable</h1>
        <EmptyState
          bordered
          icon={<SearchX />}
          title="Suivi introuvable"
          description="Il a peut-être été supprimé, ou le lien est incomplet."
          action={
            <Link href="/projects" className={buttonVariants({ variant: "outline" })}>
              Retour aux projets
            </Link>
          }
        />
      </PageShell>
    );
  }
  if (!run) {
    if (!error) return <RunSkeleton />;
    return (
      <PageShell size="narrow">
        <ErrorState title="Impossible de charger ce suivi" description={`${readErrorText(error)}. Un nouvel essai est aussi fait automatiquement.`} onRetry={onRetry} />
      </PageShell>
    );
  }

  const seo = run.kind === "SEO_AUDIT";
  const seoHref = seoSiteId ? `/seo/${encodeURIComponent(seoSiteId)}` : "/seo";
  const breadcrumbs = seo
    ? [{ label: "SEO", href: "/seo" }, ...(run.siteDomain ? [{ label: run.siteDomain, href: seoHref }] : []), { label: "Suivi Claude" }]
    : [{ label: "Projets", href: "/projects" }, { label: run.projectName ?? "Projet", href: `/projects/${run.projectId}` }, { label: "Suivi Claude" }];
  const timeline = (
    <>
      {items.length === 0 ? (
        <p className="type-body rounded-xl border border-dashed border-border-strong px-4 py-8 text-center text-muted-foreground">
          {active ? "Les actions de Claude s'afficheront ici au fur et à mesure." : "Aucune action enregistrée pour cette demande."}
        </p>
      ) : (
        <ol className="space-y-2.5" role={active ? "log" : undefined} aria-live={active ? "polite" : undefined} aria-relevant={active ? "additions" : undefined} aria-label="Déroulé de Claude">
          {items.map((item) => (
            <li key={item.seq} className="min-w-0">
              <TimelineRow item={item} live={active} />
            </li>
          ))}
        </ol>
      )}
      {active && items.length > 0 && (
        <p role="status" className="type-caption flex items-center gap-2 text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Claude travaille…
        </p>
      )}
    </>
  );

  return (
    <PageShell className="max-w-4xl">
      <div className="space-y-3">
        <PageHeader
          breadcrumbs={breadcrumbs}
          title={<span className="[overflow-wrap:anywhere]">{run.title}</span>}
          actions={
            <>
              <RunStatusBadge status={run.status} stopRequested={run.stopRequested} />
              {active && !run.stopRequested && (
                <ConfirmDialog
                  destructive
                  trigger={<Button variant="outline">Arrêter</Button>}
                  title="Arrêter Claude ?"
                  description="Le travail en cours sera interrompu avant la fin. Le déroulé déjà enregistré reste consultable."
                  confirmLabel="Arrêter Claude"
                  cancelLabel="Laisser continuer"
                  errorMessage={failureMessage("L'arrêt de Claude a échoué.")}
                  onConfirm={stop}
                />
              )}
            </>
          }
        />
        <Meta run={run} now={now} />
        {run.body && (
          <details className="rounded-xl border border-border bg-card text-sm">
            <summary className="flex min-h-10 cursor-pointer items-center rounded-xl px-4 py-2 font-medium text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
              {seo ? "Données remises à Claude" : "Consigne donnée à Claude"}
            </summary>
            <p tabIndex={0} className="max-h-96 overflow-y-auto border-t border-border p-4 leading-relaxed whitespace-pre-wrap outline-none [overflow-wrap:anywhere] focus-visible:ring-3 focus-visible:ring-ring/50">
              {run.body}
            </p>
          </details>
        )}
        {(run.prUrl || (seo && report)) && (
          <div className="flex flex-wrap items-center gap-2">
            {run.prUrl && (
              <a href={run.prUrl} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants(), "h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal pointer-coarse:min-h-11")}>
                <GitPullRequest data-icon="inline-start" aria-hidden /> {seo ? `Rapport .md versé dans ${run.prUrl.split("/")[4] ?? "le dépôt"} : pull request à fusionner` : "Pull request à relire et fusionner"}
                <ExternalLink data-icon="inline-end" aria-hidden />
                <span className="sr-only">(ouvre GitHub)</span>
              </a>
            )}
            {seo && report && (
              <Button variant="outline" nativeButton={false} className="pointer-coarse:min-h-11" render={<a href={`/api/runs/${run.id}/markdown`} download />}>
                <Download data-icon="inline-start" aria-hidden /> Télécharger le rapport (.md)
              </Button>
            )}
          </div>
        )}
      </div>

      {run.status === "QUEUED" && (
        <Alert variant="info" title="En attente">
          Le relais Claude du serveur (OpenClaw) n&apos;a pas encore pris cette demande. Cette page se met à jour toute seule.
        </Alert>
      )}
      {error && (
        <Alert
          variant="warning"
          title="La mise à jour en direct est interrompue"
          action={
            <Button variant="outline" onClick={onRetry}>
              Réessayer
            </Button>
          }
        >
          {readErrorText(error)}. Un nouvel essai est aussi fait automatiquement.
        </Alert>
      )}
      {run.error && (
        <Alert variant="error" title="Claude a rencontré un problème">
          <p tabIndex={0} className="max-h-60 overflow-y-auto whitespace-pre-wrap outline-none [overflow-wrap:anywhere] focus-visible:ring-3 focus-visible:ring-ring/50">
            {run.error}
          </p>
        </Alert>
      )}

      <TouchedFiles files={files} />

      {seo && report ? (
        <>
          <SeoReportView report={report} siteId={run.siteId} domain={run.siteDomain ?? ""} positionsHref={seoSiteId ? `/seo/${encodeURIComponent(seoSiteId)}/positions` : null} auditUrl={typeof window === "undefined" ? null : window.location.href} date={DAY.format(new Date(run.finishedAt ?? run.createdAt))} />
          {/* Analyse terminée : le rapport passe d'abord, le déroulé reste consultable. */}
          <details className="group space-y-2.5 rounded-xl border border-border bg-card p-4">
            <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
              Déroulé de l&apos;analyse · {events.length} événement{events.length > 1 ? "s" : ""}
            </summary>
            <div className="space-y-2.5 pt-2.5">{timeline}</div>
          </details>
        </>
      ) : (
        <section aria-label="Déroulé" className="space-y-2.5">
          <h2 className="type-section-title">Déroulé</h2>
          <p className="type-caption text-muted-foreground">
            {events.length} événement{events.length > 1 ? "s" : ""}
          </p>
          {timeline}
        </section>
      )}

      {run.summary && !active && !(seo && report) && (
        <section aria-label="Résultat" className="space-y-2 rounded-xl border border-border bg-card p-4">
          <h2 className="type-card-title">Dernier message de Claude</h2>
          <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{run.summary}</p>
        </section>
      )}

      <div ref={end} />
      {showResume && <FollowButton onClick={resume} />}
    </PageShell>
  );
}
