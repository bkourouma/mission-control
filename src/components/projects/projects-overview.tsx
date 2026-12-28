"use client";

import { AlertTriangle, CalendarClock, FolderKanban, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { splitByAttention } from "@/components/projects/board-logic";
import { ProjectDialog } from "@/components/projects/project-dialog";
import { RepoSummary } from "@/components/projects/repo-status";
import { InfoTip } from "@/components/seo/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { CARD_STATUSES, STATUS_META } from "@/lib/kanban";
import { useProjects } from "@/lib/kanban-hooks";
import { ago } from "@/lib/format";
import { activityOf, STALE_AFTER_DAYS, worstCi } from "@/lib/repos";
import type { ProjectSummaryDto } from "@/lib/types";
import { cn } from "@/lib/utils";

function ProjectCard({ p }: { p: ProjectSummaryDto }) {
  const total = CARD_STATUSES.reduce((n, s) => n + p.counts[s], 0);
  return (
    <li>
      <Link
        href={`/projects/${p.id}`}
        className={cn(
          "group flex h-full min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring",
          p.blockers.length || p.overdue ? "border-urgent/40" : "border-border",
        )}
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-1.5 size-3 shrink-0 rounded-full" style={{ backgroundColor: p.color }} aria-hidden />
          <div className="min-w-0 flex-1">
            <h3 className="type-card-title break-words group-hover:text-primary">{p.name}</h3>
            {p.description && <p className="line-clamp-2 text-sm break-words text-muted-foreground">{p.description}</p>}
          </div>
          {p.status === "PAUSED" && <Badge variant="secondary">En pause</Badge>}
          {p.status === "DONE" && <Badge variant="success">Terminé</Badge>}
        </div>

        {(p.blockers.length > 0 || p.overdue > 0) && (
          <div className="space-y-1 rounded-lg bg-urgent/10 p-2 text-xs text-urgent">
            {p.overdue > 0 && (
              <p className="flex items-center gap-1.5 font-medium">
                <CalendarClock aria-hidden className="size-3.5" /> {p.overdue} tâche{p.overdue > 1 ? "s" : ""} en retard
              </p>
            )}
            {p.blockers.slice(0, 2).map((b) => (
              <p key={b.id} className="flex items-start gap-1.5">
                <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0 break-words">
                  <span className="font-medium">{b.title}</span>
                  {b.blocker ? ` — ${b.blocker}` : ""}
                </span>
              </p>
            ))}
            {p.blockers.length > 2 && <p className="pl-5 text-muted-foreground">+ {p.blockers.length - 2} autre{p.blockers.length > 3 ? "s" : ""} bloqueur{p.blockers.length > 3 ? "s" : ""}</p>}
          </div>
        )}

        {total === 0 ? (
          <p className="text-xs text-muted-foreground">Aucune tâche pour l&apos;instant.</p>
        ) : (
          <>
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between text-xs text-muted-foreground">
            <span>{`${p.counts.DONE}/${total} tâches terminées`}</span>
            <span className="text-sm font-semibold text-foreground tabular-nums">{p.progress}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={p.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Avancement de ${p.name}`}>
            <div className="h-full rounded-full transition-all" style={{ width: `${p.progress}%`, backgroundColor: p.color }} />
          </div>
          {/* Répartition par colonne : un segment par tâche */}
          <div className="flex h-1 gap-px overflow-hidden rounded-full" aria-hidden>
            {CARD_STATUSES.filter((s) => p.counts[s]).map((s) => (
              <span key={s} className={STATUS_META[s].dot} style={{ flex: p.counts[s] }} />
            ))}
          </div>
        </div>

        <ul className="flex flex-wrap gap-1.5 text-xs">
          {CARD_STATUSES.map((s) => (
            <li key={s} className="inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-2 py-0.5">
              <span className={cn("size-1.5 rounded-full", STATUS_META[s].dot)} aria-hidden />
              {STATUS_META[s].label}
              <strong className="font-semibold tabular-nums">{p.counts[s]}</strong>
            </li>
          ))}
        </ul>
          </>
        )}

        {p.repos.length > 0 && <RepoSummary projectName={p.name} repos={p.repos} lastCommitAt={p.lastCommitAt} />}

        <p className="mt-auto pt-1 text-xs text-muted-foreground">Mis à jour {ago(p.updatedAt)}</p>
      </Link>
    </li>
  );
}

function ProjectSection({ title, hint, hidden = false, projects }: { title: string; hint?: string; hidden?: boolean; projects: ProjectSummaryDto[] }) {
  return (
    <section className="space-y-3">
      <div className={cn(hidden && "sr-only")}>
        <h2 className="type-section-title">{title}</h2>
        {hint && <p className="type-caption text-muted-foreground">{hint}</p>}
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {projects.map((p) => (
          <ProjectCard key={p.id} p={p} />
        ))}
      </ul>
    </section>
  );
}

export function ProjectsOverview() {
  const router = useRouter();
  const { data: projects, isLoading, error, refetch } = useProjects();
  const [creating, setCreating] = useState(false);

  const active = (projects ?? []).filter((p) => p.status !== "DONE");
  const done = (projects ?? []).filter((p) => p.status === "DONE");
  const blockedTotal = active.reduce((n, p) => n + p.blockers.length, 0);
  const lateTotal = active.reduce((n, p) => n + p.overdue, 0);
  // Les projets en pause sont volontairement au repos : seuls les projets actifs comptent pour le code.
  const running = active.filter((p) => p.status === "ACTIVE");
  const ciFailing = running.filter((p) => worstCi(p.repos) === "FAILURE").length;
  const stale = running.filter((p) => activityOf(p.lastCommitAt) === "stale").length;

  const { attention, others } = splitByAttention(active);
  const summary = (
    <>
      {isLoading ? "Chargement…" : `${active.length} projet${active.length > 1 ? "s" : ""} en cours`}
      {blockedTotal > 0 && <span className="text-urgent"> · {blockedTotal} bloqueur{blockedTotal > 1 ? "s" : ""}</span>}
      {lateTotal > 0 && <span className="text-urgent"> · {lateTotal} tâche{lateTotal > 1 ? "s" : ""} en retard</span>}
      {ciFailing > 0 && <span className="text-urgent"> · {ciFailing} CI en échec</span>}
      {stale > 0 && (
        <span className="text-warning">
          {" "}
          · {stale} sans commit depuis {STALE_AFTER_DAYS} j
        </span>
      )}{" "}
      <InfoTip
        label="les mots du code"
        text="Commit : modification du code enregistrée sur GitHub. PR (pull request) : modification proposée, à relire avant de l'intégrer. CI : vérifications automatiques du code. Dépôt : le dossier du code d'un projet."
      />
    </>
  );

  return (
    <PageShell>
      <PageHeader
        className="relative"
        title="Projets"
        description={summary}
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" /> Nouveau projet
          </Button>
        }
      />

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-busy="true" aria-label="Chargement des projets">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-2 w-full" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          ))}
        </div>
      ) : error ? (
        <ErrorState title="Impossible de charger les projets" description={error.message} onRetry={() => void refetch()} />
      ) : projects && projects.length === 0 ? (
        <EmptyState
          bordered
          headingLevel={2}
          icon={<FolderKanban />}
          title="Créez votre premier projet"
          description="Un projet = un tableau Kanban (À faire · En cours · Bloqué · Terminé) pour suivre ses tâches. Vous pouvez aussi transformer n'importe quel email en tâche depuis la boîte globale."
          action={
            <Button variant="outline" onClick={() => setCreating(true)}>
              <Plus data-icon="inline-start" /> Nouveau projet
            </Button>
          }
        />
      ) : (
        <>
          {attention.length > 0 && <ProjectSection title={`À traiter en priorité (${attention.length})`} hint="Tâches bloquées ou en retard." projects={attention} />}
          {others.length > 0 && <ProjectSection title={attention.length > 0 ? `Autres projets (${others.length})` : "Projets en cours"} hidden={attention.length === 0} projects={others} />}
          {done.length > 0 && (
            <details>
              <summary className="cursor-pointer rounded py-1 text-sm font-medium text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-3">Projets terminés ({done.length})</summary>
              <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {done.map((p) => (
                  <ProjectCard key={p.id} p={p} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      <ProjectDialog open={creating} onOpenChange={setCreating} onSaved={(p) => router.push(`/projects/${p.id}`)} />
    </PageShell>
  );
}
