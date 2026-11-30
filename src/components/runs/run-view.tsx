"use client";

import { ArrowDown, ArrowLeft, CircleAlert, CircleCheck, CircleX, Download, ExternalLink, FileText, Flag, GitBranch, GitPullRequest, Globe, Loader2, Pencil, Search, Sparkles, SquareTerminal, User, Wrench } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { RunStatusBadge } from "@/components/runs/run-status-badge";
import { SeoReportView } from "@/components/seo/agent/seo-report";
import { Button } from "@/components/ui/button";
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
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
      <pre className={cn("max-h-72 overflow-auto rounded-md bg-muted/60 p-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap", error && "text-urgent")}>{children}</pre>
    </div>
  );
}

function ToolRow({ item, live }: { item: TimelineItem; live: boolean }) {
  const Icon = (item.tool && TOOL_ICON[item.tool]) || Wrench;
  const failed = item.result?.isError;
  const running = !item.result && live;
  return (
    <details className="group rounded-lg border border-border bg-card/60 open:bg-card">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={item.title}>
          {item.title}
        </span>
        {running ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-high" aria-label="En cours" />
        ) : failed ? (
          <CircleX className="size-3.5 shrink-0 text-urgent" aria-label="Erreur" />
        ) : item.result ? (
          <CircleCheck className="size-3.5 shrink-0 text-ok" aria-label="Terminé" />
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
          <p className="min-w-0 text-sm leading-relaxed break-words whitespace-pre-wrap">{item.detail ?? item.title}</p>
        </div>
      );
    case "text":
      return (
        <div className="flex gap-2.5">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <p className="min-w-0 text-sm leading-relaxed break-words whitespace-pre-wrap">{item.detail ?? item.title}</p>
        </div>
      );
    case "tool_use":
      return <ToolRow item={item} live={live} />;
    case "result":
      return (
        <div className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium", item.isError ? "bg-urgent/10 text-urgent" : "bg-ok/10 text-ok")}>
          <Flag className="mt-0.5 size-4 shrink-0" aria-hidden />
          {item.title}
        </div>
      );
    default:
      // init, log du relais, résultat d'outil orphelin
      return (
        <p className={cn("flex items-start gap-2 text-xs", item.isError ? "text-urgent" : "text-muted-foreground")}>
          {item.isError ? <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <span className="mt-1.5 ml-1 size-1.5 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />}
          <span className="min-w-0 break-words">{item.title}</span>
        </p>
      );
  }
}

function Meta({ run, now }: { run: RunDto; now: number }) {
  const start = run.startedAt ? new Date(run.startedAt).getTime() : null;
  const end = run.finishedAt ? new Date(run.finishedAt).getTime() : now;
  return (
    <div role="group" aria-label="Informations sur le run" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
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
          Issue n°{run.issueNumber} <ExternalLink className="size-3" aria-hidden />
        </a>
      )}
      {!run.issueUrl && run.issueNumber && <span>Issue n°{run.issueNumber}</span>}
      {run.branch && (
        <span className="inline-flex items-center gap-1 font-mono">
          <GitBranch className="size-3" aria-hidden /> {run.branch}
        </span>
      )}
      {start !== null && <span>{isActive(run.status) ? "En cours depuis" : "Durée"} {formatDuration(end - start)}</span>}
      {run.turns !== null && <span>{run.turns} tour{run.turns > 1 ? "s" : ""}</span>}
      {run.costUsd !== null && <span>{run.costUsd < 0.01 ? "< 0,01" : run.costUsd.toFixed(2).replace(".", ",")} $</span>}
      {run.model && <span className="font-mono">{run.model}</span>}
      <span>Demandé {ago(run.createdAt)}</span>
    </div>
  );
}

/** `seoSiteId` : identifiant du site dans le module SEO (/seo/<id>), connu côté serveur pour une analyse SEO ; null sinon. */
export function RunView({ id, seoSiteId = null }: { id: string; seoSiteId?: string | null }) {
  const { run, events, report, error, notFound } = useRunStream(id);
  const invalidate = useInvalidateRuns();
  const invalidateSeo = useInvalidateSeo();
  const items = useMemo(() => buildTimeline(events), [events]);
  const files = useMemo(() => touchedFiles(events), [events]);
  const active = !!run && isActive(run.status);
  const now = useNow(active);
  const [follow, setFollow] = useState(true);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  // Suivi en direct : on reste en bas tant que l'utilisateur n'est pas remonté lire plus haut.
  useEffect(() => {
    const onScroll = () => setFollow(document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 160);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (follow && active) end.current?.scrollIntoView({ block: "end" });
  }, [items.length, follow, active]);

  const stop = async () => {
    setStopping(true);
    try {
      const updated = await api<RunDto>(`/api/runs/${id}/stop`, { method: "POST" });
      toast.success(updated.status === "STOPPED" ? "Run arrêté" : "Arrêt demandé : Claude s'interrompt dans quelques secondes");
      if (updated.projectId) invalidate(updated.projectId);
      if (updated.siteId) invalidateSeo(updated.siteId);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setStopping(false);
      setConfirmStop(false);
    }
  };

  if (notFound) {
    return (
      <div role="alert" className="mx-auto max-w-md p-10 text-center">
        <h1 className="font-medium">Run introuvable</h1>
        <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        <Link href="/projects" className="mt-4 inline-flex min-h-10 items-center rounded text-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          ← Retour aux projets
        </Link>
      </div>
    );
  }
  if (!run) {
    return (
      <div className="space-y-4 p-4 md:p-6" aria-busy="true" aria-label="Chargement du run">
        <Skeleton className="h-8 max-w-80" />
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-64" />
        {error && <p role="alert" className="text-sm text-urgent">{error}</p>}
      </div>
    );
  }

  const seo = run.kind === "SEO_AUDIT";
  const timeline = (
    <>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{active ? "Rien à afficher pour l'instant…" : "Aucun événement enregistré."}</p>
      ) : (
        <ol className="space-y-2.5" role={active ? "log" : undefined} aria-live={active ? "polite" : undefined} aria-relevant={active ? "additions" : undefined} aria-label="Déroulé de Claude">
          {items.map((item) => (
            <li key={item.seq}>
              <TimelineRow item={item} live={active} />
            </li>
          ))}
        </ol>
      )}
      {active && items.length > 0 && (
        <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden /> Claude travaille…
        </p>
      )}
    </>
  );

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
      <header className="space-y-3">
        {seo ? (
          <Link href={seoSiteId ? `/seo/${encodeURIComponent(seoSiteId)}` : "/seo"} className="inline-flex min-h-10 items-center gap-1 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:min-h-0">
            <ArrowLeft className="size-3.5" aria-hidden /> {run.siteDomain ?? "Module SEO"}
          </Link>
        ) : (
          <Link href={`/projects/${run.projectId}`} className="inline-flex min-h-10 items-center gap-1 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:min-h-0">
            <ArrowLeft className="size-3.5" aria-hidden /> {run.projectName}
          </Link>
        )}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <h1 className="min-w-0 flex-1 basis-64 text-lg font-semibold tracking-tight break-words md:text-xl">{run.title}</h1>
          <div className="flex items-center gap-2">
            <RunStatusBadge status={run.status} stopRequested={run.stopRequested} />
            {active &&
              !run.stopRequested &&
              (confirmStop ? (
                <span role="group" aria-label="Confirmer l'arrêt de Claude" className="flex flex-wrap items-center gap-1.5 text-sm">
                  Arrêter Claude ?
                  <Button size="sm" variant="destructive" className="max-md:min-h-10" onClick={stop} disabled={stopping} autoFocus>
                    {stopping && <Loader2 className="animate-spin" data-icon="inline-start" aria-hidden />} {stopping ? "Arrêt…" : "Oui, arrêter"}
                  </Button>
                  <Button size="sm" variant="ghost" className="max-md:min-h-10" onClick={() => setConfirmStop(false)} disabled={stopping}>
                    Non, continuer
                  </Button>
                </span>
              ) : (
                <Button size="sm" variant="outline" className="max-md:min-h-10" onClick={() => setConfirmStop(true)}>
                  Arrêter
                </Button>
              ))}
          </div>
        </div>
        <Meta run={run} now={now} />
        {run.body && (
          <details className="rounded-lg border border-border bg-card/60 text-sm">
            <summary className="flex min-h-10 cursor-pointer items-center rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">{seo ? "Données remises à Claude" : "Consigne donnée à Claude"}</summary>
            <p className="border-t border-border/60 p-3 leading-relaxed break-words whitespace-pre-wrap">{run.body}</p>
          </details>
        )}
        {run.prUrl && (
          <a
            href={run.prUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg border border-ok/40 bg-ok/10 px-3 py-2 text-sm font-medium text-ok underline-offset-2 hover:underline"
          >
            <GitPullRequest className="size-4" aria-hidden /> {seo ? `Rapport .md versé dans ${run.prUrl.split("/")[4] ?? "le dépôt"} : pull request à fusionner` : "Pull request à relire et fusionner"}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        )}
        {seo && report && (
          <Button variant="outline" size="sm" className="max-md:min-h-10" nativeButton={false} render={<a href={`/api/runs/${run.id}/markdown`} download />}>
            <Download data-icon="inline-start" aria-hidden /> Télécharger le rapport (.md)
          </Button>
        )}
      </header>

      {run.status === "QUEUED" && (
        <p role="status" className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          En attente : le relais du VPS (OpenClaw) n&apos;a pas encore pris cette demande. Cette page se met à jour toute seule.
        </p>
      )}
      {error && !notFound && (
        <p role="alert" className="rounded-lg bg-high/10 p-3 text-sm text-high ring-1 ring-high/25">
          Lecture interrompue ({error}). Nouvel essai en cours…
        </p>
      )}
      {run.error && (
        <p role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm break-words text-urgent ring-1 ring-urgent/25">
          {run.error}
        </p>
      )}

      {files.length > 0 && (
        <section aria-label="Fichiers modifiés" className="space-y-1.5 rounded-lg border border-border bg-card p-3">
          <h2 className="text-xs font-medium text-muted-foreground">
            {files.length} fichier{files.length > 1 ? "s" : ""} modifié{files.length > 1 ? "s" : ""}
          </h2>
          <ul className="flex flex-wrap gap-1.5">
            {files.map((f) => (
              <li key={f} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
                {f}
              </li>
            ))}
          </ul>
        </section>
      )}

      {seo && report ? (
        <>
          <SeoReportView report={report} siteId={run.siteId} domain={run.siteDomain ?? ""} positionsHref={seoSiteId ? `/seo/${encodeURIComponent(seoSiteId)}/positions` : null} auditUrl={typeof window === "undefined" ? null : window.location.href} date={DAY.format(new Date(run.finishedAt ?? run.createdAt))} />
          {/* Analyse terminée : le rapport passe d'abord, le déroulé reste consultable. */}
          <details className="group space-y-2.5 rounded-lg border border-border bg-card/60 p-3">
            <summary className="flex min-h-10 cursor-pointer items-center text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Déroulé de l&apos;analyse · {events.length} événement{events.length > 1 ? "s" : ""}
            </summary>
            <div className="space-y-2.5 pt-2.5">{timeline}</div>
          </details>
        </>
      ) : (
        <section aria-label="Déroulé" className="space-y-2.5">
          <h2 className="text-xs font-medium text-muted-foreground">Déroulé · {events.length} événement{events.length > 1 ? "s" : ""}</h2>
          {timeline}
        </section>
      )}

      {run.summary && !active && !(seo && report) && (
        <section aria-label="Résultat" className="space-y-1.5 rounded-lg border border-border bg-card p-3">
          <h2 className="text-xs font-medium text-muted-foreground">Dernier message de Claude</h2>
          <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{run.summary}</p>
        </section>
      )}

      <div ref={end} />
      {active && !follow && (
        <Button size="sm" aria-label="Revenir au bas et suivre en direct" className="fixed right-4 bottom-20 z-20 shadow-lg max-md:min-h-10 md:bottom-6" onClick={() => (setFollow(true), end.current?.scrollIntoView({ behavior: "smooth", block: "end" }))}>
          <ArrowDown data-icon="inline-start" /> Suivre en direct
        </Button>
      )}
    </div>
  );
}
