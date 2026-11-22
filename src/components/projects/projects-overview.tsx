"use client";

import { AlertTriangle, CalendarClock, FolderKanban, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ProjectDialog } from "@/components/projects/project-dialog";
import { RepoSummary } from "@/components/projects/repo-status";
import { Button } from "@/components/ui/button";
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
          "group flex h-full flex-col gap-3 rounded-xl border bg-card p-4 outline-none transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring",
          p.blockers.length ? "border-urgent/30" : "border-border",
          p.status !== "ACTIVE" && "opacity-75",
        )}
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-1.5 size-3 shrink-0 rounded-full" style={{ backgroundColor: p.color }} aria-hidden />
          <div className="min-w-0 flex-1">
            <h3 className="font-semibold group-hover:text-primary">{p.name}</h3>
            {p.description && <p className="line-clamp-2 text-sm text-muted-foreground">{p.description}</p>}
          </div>
          {p.status === "PAUSED" && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">En pause</span>}
          {p.status === "DONE" && <span className="rounded-md bg-ok/12 px-1.5 py-0.5 text-xs font-medium text-ok">Terminé</span>}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between text-xs text-muted-foreground">
            <span>{total ? `${p.counts.DONE}/${total} tâches terminées` : "Aucune tâche"}</span>
            <span className="text-sm font-semibold text-foreground tabular-nums">{p.progress}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={p.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Avancement de ${p.name}`}>
            <div className="h-full rounded-full transition-all" style={{ width: `${p.progress}%`, backgroundColor: p.color }} />
          </div>
          {/* Répartition par colonne : un segment par tâche */}
          {total > 0 && (
            <div className="flex h-1 gap-px overflow-hidden rounded-full" aria-hidden>
              {CARD_STATUSES.filter((s) => p.counts[s]).map((s) => (
                <span key={s} className={STATUS_META[s].dot} style={{ flex: p.counts[s] }} />
              ))}
            </div>
          )}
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

        {p.repos.length > 0 && <RepoSummary projectName={p.name} repos={p.repos} lastCommitAt={p.lastCommitAt} />}

        {(p.blockers.length > 0 || p.overdue > 0) && (
          <div className="space-y-1 text-xs text-urgent">
            {p.overdue > 0 && (
              <p className="flex items-center gap-1.5 font-medium">
                <CalendarClock className="size-3.5" /> {p.overdue} tâche{p.overdue > 1 ? "s" : ""} en retard
              </p>
            )}
            {p.blockers.slice(0, 2).map((b) => (
              <p key={b.id} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span className="min-w-0">
                  <span className="font-medium">{b.title}</span>
                  {b.blocker ? ` — ${b.blocker}` : ""}
                </span>
              </p>
            ))}
            {p.blockers.length > 2 && <p className="pl-5 text-muted-foreground">+ {p.blockers.length - 2} autre{p.blockers.length > 3 ? "s" : ""} bloqueur{p.blockers.length > 3 ? "s" : ""}</p>}
          </div>
        )}

        <p className="mt-auto pt-1 text-xs text-muted-foreground">Mis à jour {ago(p.updatedAt)}</p>
      </Link>
    </li>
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

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Projets</h1>
          <p className="text-sm text-muted-foreground">
            {isLoading ? "Chargement…" : `${active.length} projet${active.length > 1 ? "s" : ""} en cours`}
            {blockedTotal > 0 && <span className="text-urgent"> · {blockedTotal} bloqueur{blockedTotal > 1 ? "s" : ""}</span>}
            {lateTotal > 0 && <span className="text-urgent"> · {lateTotal} tâche{lateTotal > 1 ? "s" : ""} en retard</span>}
            {ciFailing > 0 && <span className="text-urgent"> · {ciFailing} CI en échec</span>}
            {stale > 0 && (
              <span className="text-high">
                {" "}
                · {stale} sans commit depuis {STALE_AFTER_DAYS} j
              </span>
            )}
          </p>
        </div>
        <Button onClick={() => setCreating(true)} className="pointer-coarse:h-10">
          <Plus data-icon="inline-start" /> Nouveau projet
        </Button>
      </header>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" role="status" aria-busy="true" aria-label="Chargement des projets">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-52" />
          ))}
        </div>
      ) : error ? (
        <section role="alert" className="rounded-xl border border-urgent/30 bg-urgent/5 p-6 text-center">
          <h2 className="font-semibold">Impossible de charger les projets</h2>
          <p className="mt-1 text-sm text-muted-foreground">{error.message}</p>
          <Button variant="outline" className="mt-4 pointer-coarse:h-10" onClick={() => void refetch()}>
            Réessayer
          </Button>
        </section>
      ) : projects && projects.length === 0 ? (
        <section className="rounded-xl border border-dashed border-border p-10 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <FolderKanban className="size-6" />
          </span>
          <h2 className="mt-4 font-semibold">Crée ton premier projet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Un projet = un tableau Kanban (À faire · En cours · Bloqué · Terminé). Tu peux aussi transformer n&apos;importe quel email en tâche depuis la boîte globale.
          </p>
          <Button className="mt-5" onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" /> Nouveau projet
          </Button>
        </section>
      ) : (
        <>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {active.map((p) => (
              <ProjectCard key={p.id} p={p} />
            ))}
          </ul>
          {done.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer rounded py-1 text-sm font-medium text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2.5">Projets terminés ({done.length})</summary>
              <ul className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {done.map((p) => (
                  <ProjectCard key={p.id} p={p} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      <ProjectDialog open={creating} onOpenChange={setCreating} onSaved={(p) => router.push(`/projects/${p.id}`)} />
    </div>
  );
}
